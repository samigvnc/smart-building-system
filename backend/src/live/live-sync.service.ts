import { ENV } from '../config/env';
import { EpiasClient, OutageRecord } from './epias.client';
import { LiveDataRepository } from './live-data.repository';
import { matchesLocation } from './outage';
import { addDays, trDateString } from './time';
import { WeatherClient } from './weather.client';

export interface SyncPart {
  status: 'ok' | 'skipped' | 'error';
  rows: number;
  message?: string;
}

export interface SyncReport {
  date: string;
  price: SyncPart;
  generation: SyncPart;
  weather: SyncPart;
  /** Yalnızca bina konumuna (il/ilçe) ait kesintiler kaydedilir; rows = kaydedilen kesinti sayısı. */
  outages: SyncPart;
}

/** Her kaynak birbirinden bağımsızdır: biri başarısız olursa diğerleri yine de kaydedilir. */
export class LiveSyncService {
  constructor(
    private readonly epias: EpiasClient,
    private readonly weather: WeatherClient,
    private readonly repository: LiveDataRepository
  ) {}

  private async part<T>(
    enabled: boolean,
    skipMessage: string,
    fetchRows: () => Promise<T[]>,
    save: (rows: T[]) => Promise<void>
  ): Promise<SyncPart> {
    if (!enabled) return { status: 'skipped', rows: 0, message: skipMessage };
    try {
      const rows = await fetchRows();
      await save(rows);
      return { status: 'ok', rows: rows.length };
    } catch (err: any) {
      return { status: 'error', rows: 0, message: err.message };
    }
  }

  public async syncDay(date: string): Promise<SyncReport> {
    const noEpias = 'EPİAŞ kullanıcı bilgileri tanımlı değil.';
    const configured = this.epias.isConfigured();
    return {
      date,
      price: await this.part(configured, noEpias, () => this.epias.fetchPrices(date), (r) => this.repository.savePrices(r)),
      generation: await this.part(
        configured,
        noEpias,
        () => this.epias.fetchGenerationMix(date),
        (r) => this.repository.saveGeneration(r)
      ),
      weather: await this.part(true, '', () => this.weather.fetchDay(date), (r) => this.repository.saveWeather(r)),
      outages: await this.part(
        configured,
        noEpias,
        async (): Promise<OutageRecord[]> => {
          const all = [...(await this.epias.fetchOutages('planned', date)), ...(await this.epias.fetchOutages('unplanned', date))];
          return all.filter((o) => matchesLocation(o, ENV.LIVE.OUTAGE_PROVINCE, ENV.LIVE.OUTAGE_DISTRICT));
        },
        (r) => this.repository.saveOutages(r)
      ),
    };
  }

  /** Dün (eksik kalmış saatleri tamamlamak için) ve bugün. */
  public async syncRecent(now: Date = new Date()): Promise<SyncReport[]> {
    const today = trDateString(now);
    return [await this.syncDay(addDays(today, -1)), await this.syncDay(today)];
  }
}
