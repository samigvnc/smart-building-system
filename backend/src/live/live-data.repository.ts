import { dbPool } from '../config/database';
import { GenerationMix } from './carbon';
import { PriceRow, GenerationRow, OutageRecord } from './epias.client';
import { WeatherRow } from './weather.client';
import { hourInstant, toTrDayHour } from './time';

export type DaySeries<T> = (T | undefined)[];

export interface LiveDay {
  /** ptf: TL/MWh */
  ptfTlPerMwh: DaySeries<number>;
  mix: DaySeries<GenerationMix>;
  ghiWm2: DaySeries<number>;
  cloudCoverPercent: DaySeries<number>;
  temperatureC: DaySeries<number>;
  /** Bu gün için en son veri çekilme zamanı. */
  lastFetchedAt: Date | null;
}

export interface LiveDataRepository {
  savePrices(rows: PriceRow[]): Promise<void>;
  saveGeneration(rows: GenerationRow[]): Promise<void>;
  saveWeather(rows: WeatherRow[]): Promise<void>;
  saveOutages(rows: OutageRecord[]): Promise<void>;
  /** O Türkiye gününe değen kesintiler. */
  getOutages(date: string): Promise<OutageRecord[]>;
  /** Türkiye günü (YYYY-MM-DD) için 24 saatlik diziler. */
  getDay(date: string): Promise<LiveDay>;
}

const empty = <T>(): DaySeries<T> => new Array<T | undefined>(24).fill(undefined);

export function emptyLiveDay(): LiveDay {
  return {
    ptfTlPerMwh: empty(),
    mix: empty(),
    ghiWm2: empty(),
    cloudCoverPercent: empty(),
    temperatureC: empty(),
    lastFetchedAt: null,
  };
}

export class PgLiveDataRepository implements LiveDataRepository {
  public async savePrices(rows: PriceRow[]): Promise<void> {
    for (const r of rows) {
      await dbPool.query(
        `INSERT INTO live_price_hourly (time, ptf_tl_per_mwh) VALUES ($1, $2)
         ON CONFLICT (time) DO UPDATE SET ptf_tl_per_mwh = EXCLUDED.ptf_tl_per_mwh, fetched_at = NOW()`,
        [r.time, r.ptfTlPerMwh]
      );
    }
  }

  public async saveGeneration(rows: GenerationRow[]): Promise<void> {
    for (const r of rows) {
      await dbPool.query(
        `INSERT INTO live_generation_hourly (time, mix) VALUES ($1, $2::jsonb)
         ON CONFLICT (time) DO UPDATE SET mix = EXCLUDED.mix, fetched_at = NOW()`,
        [r.time, JSON.stringify(r.mix)]
      );
    }
  }

  public async saveWeather(rows: WeatherRow[]): Promise<void> {
    for (const r of rows) {
      await dbPool.query(
        `INSERT INTO live_weather_hourly (time, cloud_cover_percent, ghi_wm2, temperature_c) VALUES ($1, $2, $3, $4)
         ON CONFLICT (time) DO UPDATE SET cloud_cover_percent = EXCLUDED.cloud_cover_percent,
           ghi_wm2 = EXCLUDED.ghi_wm2, temperature_c = EXCLUDED.temperature_c, fetched_at = NOW()`,
        [r.time, r.cloudCoverPercent, r.ghiWm2, r.temperatureC]
      );
    }
  }

  public async saveOutages(rows: OutageRecord[]): Promise<void> {
    for (const r of rows) {
      await dbPool.query(
        `INSERT INTO live_outages (kind, epias_id, province, district, start_time, end_time, reason, affected_subscribers)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (kind, epias_id) DO UPDATE SET province = EXCLUDED.province, district = EXCLUDED.district,
           start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, reason = EXCLUDED.reason,
           affected_subscribers = EXCLUDED.affected_subscribers, fetched_at = NOW()`,
        [r.kind, r.epiasId, r.province, r.district, r.start, r.end, r.reason, r.affectedSubscribers]
      );
    }
  }

  public async getOutages(date: string): Promise<OutageRecord[]> {
    const start = hourInstant(date, 0);
    const end = new Date(start.getTime() + 24 * 3600 * 1000);
    const res = await dbPool.query(
      `SELECT kind, epias_id, province, district, start_time, end_time, reason, affected_subscribers
         FROM live_outages WHERE end_time > $1 AND start_time < $2 ORDER BY start_time`,
      [start, end]
    );
    return res.rows.map((r) => ({
      kind: r.kind,
      epiasId: Number(r.epias_id),
      province: r.province,
      district: r.district,
      start: r.start_time,
      end: r.end_time,
      reason: r.reason,
      affectedSubscribers: r.affected_subscribers === null ? null : Number(r.affected_subscribers),
    }));
  }

  public async getDay(date: string): Promise<LiveDay> {
    const start = hourInstant(date, 0);
    const end = new Date(start.getTime() + 24 * 3600 * 1000);
    const day = emptyLiveDay();
    let last: Date | null = null;
    const touch = (d: Date) => {
      if (!last || d > last) last = d;
    };
    const hourOf = (t: Date) => toTrDayHour(t).hour;

    const price = await dbPool.query(
      'SELECT time, ptf_tl_per_mwh, fetched_at FROM live_price_hourly WHERE time >= $1 AND time < $2',
      [start, end]
    );
    for (const r of price.rows) {
      day.ptfTlPerMwh[hourOf(r.time)] = Number(r.ptf_tl_per_mwh);
      touch(r.fetched_at);
    }

    const gen = await dbPool.query(
      'SELECT time, mix, fetched_at FROM live_generation_hourly WHERE time >= $1 AND time < $2',
      [start, end]
    );
    for (const r of gen.rows) {
      day.mix[hourOf(r.time)] = r.mix as GenerationMix;
      touch(r.fetched_at);
    }

    const weather = await dbPool.query(
      'SELECT time, cloud_cover_percent, ghi_wm2, temperature_c, fetched_at FROM live_weather_hourly WHERE time >= $1 AND time < $2',
      [start, end]
    );
    for (const r of weather.rows) {
      const h = hourOf(r.time);
      day.ghiWm2[h] = Number(r.ghi_wm2);
      if (r.cloud_cover_percent !== null) day.cloudCoverPercent[h] = Number(r.cloud_cover_percent);
      if (r.temperature_c !== null) day.temperatureC[h] = Number(r.temperature_c);
      touch(r.fetched_at);
    }

    day.lastFetchedAt = last;
    return day;
  }
}

/** Testler ve DB'siz çalışma için. */
export class InMemoryLiveDataRepository implements LiveDataRepository {
  constructor(private readonly clock: () => Date = () => new Date()) {}
  private price = new Map<number, number>();
  private gen = new Map<number, GenerationMix>();
  private weather = new Map<number, WeatherRow>();
  private outages = new Map<string, OutageRecord>();
  private fetchedAt = new Date(0);

  async savePrices(rows: PriceRow[]) {
    rows.forEach((r) => this.price.set(r.time.getTime(), r.ptfTlPerMwh));
    this.fetchedAt = this.clock();
  }
  async saveGeneration(rows: GenerationRow[]) {
    rows.forEach((r) => this.gen.set(r.time.getTime(), r.mix));
    this.fetchedAt = this.clock();
  }
  async saveWeather(rows: WeatherRow[]) {
    rows.forEach((r) => this.weather.set(r.time.getTime(), r));
    this.fetchedAt = this.clock();
  }
  async saveOutages(rows: OutageRecord[]) {
    rows.forEach((r) => this.outages.set(`${r.kind}:${r.epiasId}`, r));
  }
  async getOutages(date: string): Promise<OutageRecord[]> {
    const start = hourInstant(date, 0);
    const end = new Date(start.getTime() + 24 * 3600 * 1000);
    return [...this.outages.values()].filter((o) => o.end > start && o.start < end);
  }
  async getDay(date: string): Promise<LiveDay> {
    const day = emptyLiveDay();
    for (let h = 0; h < 24; h++) {
      const t = hourInstant(date, h).getTime();
      day.ptfTlPerMwh[h] = this.price.get(t);
      day.mix[h] = this.gen.get(t);
      const w = this.weather.get(t);
      if (w) {
        day.ghiWm2[h] = w.ghiWm2;
        if (w.cloudCoverPercent !== null) day.cloudCoverPercent[h] = w.cloudCoverPercent;
        if (w.temperatureC !== null) day.temperatureC[h] = w.temperatureC;
      }
    }
    const any = [...this.price.keys(), ...this.gen.keys(), ...this.weather.keys()].length > 0;
    day.lastFetchedAt = any ? this.fetchedAt : null;
    return day;
  }
}
