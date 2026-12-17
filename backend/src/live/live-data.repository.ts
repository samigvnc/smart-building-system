import { dbPool } from '../config/database';
import { GenerationMix } from './carbon';
import { PriceRow, GenerationRow, LoadForecastRow, OutageRecord } from './epias.client';
import { DEFAULT_LOCATION_ID } from './locations';
import { matchesLocation } from './outage';
import { WeatherRow } from './weather.client';
import { hourInstant, toTrDayHour } from './time';

export type DaySeries<T> = (T | undefined)[];

export interface OutageLocationFilter {
  province?: string;
  district?: string;
}

export interface LiveDay {
  /** ptf: TL/MWh */
  ptfTlPerMwh: DaySeries<number>;
  mix: DaySeries<GenerationMix>;
  /** EPİAŞ ulusal yük tahmin planı (MWh). */
  loadForecastMwh: DaySeries<number>;
  ghiWm2: DaySeries<number>;
  cloudCoverPercent: DaySeries<number>;
  temperatureC: DaySeries<number>;
  /** Bu gün ve lokasyon için hava verisinin son çekilme zamanı. */
  weatherFetchedAt: Date | null;
  /** Bu gün için en son veri çekilme zamanı (herhangi bir kaynak). */
  lastFetchedAt: Date | null;
}

export interface LiveDataRepository {
  savePrices(rows: PriceRow[]): Promise<void>;
  saveGeneration(rows: GenerationRow[]): Promise<void>;
  saveLoadForecast(rows: LoadForecastRow[]): Promise<void>;
  saveWeather(rows: WeatherRow[], locationId?: string): Promise<void>;
  saveOutages(rows: OutageRecord[]): Promise<void>;
  /** O Türkiye gününe değen kesintiler (il/ilçe filtresi isteğe bağlı; verilmezse tümü döner). */
  getOutages(date: string, filter?: OutageLocationFilter): Promise<OutageRecord[]>;
  /** Türkiye günü (YYYY-MM-DD) için 24 saatlik diziler (fiyat/üretim ulusal, hava lokasyon bazlı). */
  getDay(date: string, locationId?: string): Promise<LiveDay>;
}

const empty = <T>(): DaySeries<T> => new Array<T | undefined>(24).fill(undefined);

export function emptyLiveDay(): LiveDay {
  return {
    ptfTlPerMwh: empty(),
    mix: empty(),
    loadForecastMwh: empty(),
    ghiWm2: empty(),
    cloudCoverPercent: empty(),
    temperatureC: empty(),
    weatherFetchedAt: null,
    lastFetchedAt: null,
  };
}

function filterOutages(records: OutageRecord[], filter?: OutageLocationFilter): OutageRecord[] {
  if (!filter || !filter.province || filter.province.trim() === '') return records;
  return records.filter((o) => matchesLocation(o, filter.province!, filter.district ?? ''));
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

  public async saveLoadForecast(rows: LoadForecastRow[]): Promise<void> {
    for (const r of rows) {
      await dbPool.query(
        `INSERT INTO live_load_forecast_hourly (time, load_mwh) VALUES ($1, $2)
         ON CONFLICT (time) DO UPDATE SET load_mwh = EXCLUDED.load_mwh, fetched_at = NOW()`,
        [r.time, r.loadMwh]
      );
    }
  }

  public async saveWeather(rows: WeatherRow[], locationId: string = DEFAULT_LOCATION_ID): Promise<void> {
    for (const r of rows) {
      await dbPool.query(
        `INSERT INTO live_weather_hourly (location_id, time, cloud_cover_percent, ghi_wm2, temperature_c)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (location_id, time) DO UPDATE SET cloud_cover_percent = EXCLUDED.cloud_cover_percent,
           ghi_wm2 = EXCLUDED.ghi_wm2, temperature_c = EXCLUDED.temperature_c, fetched_at = NOW()`,
        [locationId, r.time, r.cloudCoverPercent, r.ghiWm2, r.temperatureC]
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

  public async getOutages(date: string, filter?: OutageLocationFilter): Promise<OutageRecord[]> {
    const start = hourInstant(date, 0);
    const end = new Date(start.getTime() + 24 * 3600 * 1000);
    const res = await dbPool.query(
      `SELECT kind, epias_id, province, district, start_time, end_time, reason, affected_subscribers
         FROM live_outages WHERE end_time > $1 AND start_time < $2 ORDER BY start_time`,
      [start, end]
    );
    const all: OutageRecord[] = res.rows.map((r) => ({
      kind: r.kind,
      epiasId: Number(r.epias_id),
      province: r.province,
      district: r.district,
      start: r.start_time,
      end: r.end_time,
      reason: r.reason,
      affectedSubscribers: r.affected_subscribers === null ? null : Number(r.affected_subscribers),
    }));
    return filterOutages(all, filter);
  }

  public async getDay(date: string, locationId: string = DEFAULT_LOCATION_ID): Promise<LiveDay> {
    const start = hourInstant(date, 0);
    const end = new Date(start.getTime() + 24 * 3600 * 1000);
    const day = emptyLiveDay();
    let last: Date | null = null;
    let lastWeather: Date | null = null;
    const touch = (d: Date) => {
      if (!last || d > last) last = d;
    };
    const touchWeather = (d: Date) => {
      touch(d);
      if (!lastWeather || d > lastWeather) lastWeather = d;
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

    const loadForecast = await dbPool.query(
      'SELECT time, load_mwh, fetched_at FROM live_load_forecast_hourly WHERE time >= $1 AND time < $2',
      [start, end]
    );
    for (const r of loadForecast.rows) {
      day.loadForecastMwh[hourOf(r.time)] = Number(r.load_mwh);
      touch(r.fetched_at);
    }

    const weather = await dbPool.query(
      `SELECT time, cloud_cover_percent, ghi_wm2, temperature_c, fetched_at
         FROM live_weather_hourly
        WHERE location_id = $1 AND time >= $2 AND time < $3`,
      [locationId, start, end]
    );
    for (const r of weather.rows) {
      const h = hourOf(r.time);
      day.ghiWm2[h] = Number(r.ghi_wm2);
      if (r.cloud_cover_percent !== null) day.cloudCoverPercent[h] = Number(r.cloud_cover_percent);
      if (r.temperature_c !== null) day.temperatureC[h] = Number(r.temperature_c);
      touchWeather(r.fetched_at);
    }

    day.weatherFetchedAt = lastWeather;
    day.lastFetchedAt = last;
    return day;
  }
}

/** Testler ve DB'siz çalışma için. */
export class InMemoryLiveDataRepository implements LiveDataRepository {
  constructor(private readonly clock: () => Date = () => new Date()) {}
  private price = new Map<number, { value: number; fetchedAt: Date }>();
  private gen = new Map<number, { value: GenerationMix; fetchedAt: Date }>();
  private loadForecast = new Map<number, { value: number; fetchedAt: Date }>();
  private weather = new Map<string, Map<number, { row: WeatherRow; fetchedAt: Date }>>();
  private outages = new Map<string, OutageRecord>();

  async savePrices(rows: PriceRow[]) {
    const now = this.clock();
    rows.forEach((r) => this.price.set(r.time.getTime(), { value: r.ptfTlPerMwh, fetchedAt: now }));
  }

  async saveGeneration(rows: GenerationRow[]) {
    const now = this.clock();
    rows.forEach((r) => this.gen.set(r.time.getTime(), { value: r.mix, fetchedAt: now }));
  }

  async saveLoadForecast(rows: LoadForecastRow[]) {
    const now = this.clock();
    rows.forEach((r) => this.loadForecast.set(r.time.getTime(), { value: r.loadMwh, fetchedAt: now }));
  }

  async saveWeather(rows: WeatherRow[], locationId: string = DEFAULT_LOCATION_ID) {
    const now = this.clock();
    let locMap = this.weather.get(locationId);
    if (!locMap) {
      locMap = new Map();
      this.weather.set(locationId, locMap);
    }
    rows.forEach((r) => locMap!.set(r.time.getTime(), { row: r, fetchedAt: now }));
  }

  async saveOutages(rows: OutageRecord[]) {
    rows.forEach((r) => this.outages.set(`${r.kind}:${r.epiasId}`, r));
  }

  async getOutages(date: string, filter?: OutageLocationFilter): Promise<OutageRecord[]> {
    const start = hourInstant(date, 0);
    const end = new Date(start.getTime() + 24 * 3600 * 1000);
    const dayRecords = [...this.outages.values()].filter((o) => o.end > start && o.start < end);
    return filterOutages(dayRecords, filter);
  }

  async getDay(date: string, locationId: string = DEFAULT_LOCATION_ID): Promise<LiveDay> {
    const day = emptyLiveDay();
    let last: Date | null = null;
    let lastWeather: Date | null = null;
    const touch = (d: Date) => {
      if (!last || d > last) last = d;
    };
    const touchWeather = (d: Date) => {
      touch(d);
      if (!lastWeather || d > lastWeather) lastWeather = d;
    };
    const locWeather = this.weather.get(locationId);

    for (let h = 0; h < 24; h++) {
      const t = hourInstant(date, h).getTime();
      const p = this.price.get(t);
      if (p) {
        day.ptfTlPerMwh[h] = p.value;
        touch(p.fetchedAt);
      }
      const g = this.gen.get(t);
      if (g) {
        day.mix[h] = g.value;
        touch(g.fetchedAt);
      }
      const lf = this.loadForecast.get(t);
      if (lf) {
        day.loadForecastMwh[h] = lf.value;
        touch(lf.fetchedAt);
      }
      const w = locWeather?.get(t);
      if (w) {
        day.ghiWm2[h] = w.row.ghiWm2;
        if (w.row.cloudCoverPercent !== null) day.cloudCoverPercent[h] = w.row.cloudCoverPercent;
        if (w.row.temperatureC !== null) day.temperatureC[h] = w.row.temperatureC;
        touchWeather(w.fetchedAt);
      }
    }

    day.weatherFetchedAt = lastWeather;
    day.lastFetchedAt = last;
    return day;
  }
}
