import { EpiasClient, OutageRecord } from './epias.client';
import { LiveDataRepository } from './live-data.repository';
import { LiveLocation, LocationSelector, resolveLocation } from './locations';
import { addDays, trDateString } from './time';
import { WeatherClient } from './weather.client';

export interface SyncPart {
  status: 'ok' | 'skipped' | 'error';
  rows: number;
  message?: string;
}

export interface SyncReport {
  date: string;
  locationId: string;
  price: SyncPart;
  generation: SyncPart;
  loadForecast: SyncPart;
  weather: SyncPart;
  /** Ülke geneli kaydedilen EPİAŞ kesinti sayısı; il/ilçe filtrelemesi okuma anında yapılır. */
  outages: SyncPart;
}

export const DEFAULT_WEATHER_CACHE_TTL_MS = 60 * 60 * 1000; // 60 dakika

/** Her kaynak birbirinden bağımsızdır: biri başarısız olursa diğerleri yine de kaydedilir. */
export class LiveSyncService {
  private readonly inFlightWeather = new Map<string, Promise<boolean>>();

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

  public async syncDay(date: string, selector?: LocationSelector): Promise<SyncReport> {
    const loc = resolveLocation(selector);
    const noEpias = 'EPİAŞ kullanıcı bilgileri tanımlı değil.';
    const configured = this.epias.isConfigured();
    return {
      date,
      locationId: loc.id,
      price: await this.part(configured, noEpias, () => this.epias.fetchPrices(date), (r) => this.repository.savePrices(r)),
      generation: await this.part(
        configured,
        noEpias,
        () => this.epias.fetchGenerationMix(date),
        (r) => this.repository.saveGeneration(r)
      ),
      loadForecast: await this.part(
        configured,
        noEpias,
        () => this.epias.fetchLoadEstimationPlan(date),
        (r) => this.repository.saveLoadForecast(r)
      ),
      weather: await this.part(
        true,
        '',
        () => this.weather.fetchDay(date, { lat: loc.lat, lon: loc.lon }),
        (r) => this.repository.saveWeather(r, loc.id)
      ),
      outages: await this.part(
        configured,
        noEpias,
        async (): Promise<OutageRecord[]> => [
          ...(await this.epias.fetchOutages('planned', date)),
          ...(await this.epias.fetchOutages('unplanned', date)),
        ],
        (r) => this.repository.saveOutages(r)
      ),
    };
  }

  /**
   * On-demand hava önbelleği: Seçilen lokasyon + gün için 24 saatlik hava verisi eksikse
   * veya bugünün verisi TTL süresini (varsayılan 60 dk) geçtiyse Open-Meteo'dan çekip kaydeder.
   * Eşzamanlı çağrılar tek bir dış istekte birleştirilir.
   * @returns true ise dış servisten yeni veri çekildi, false ise önbellek kullanıldı.
   */
  public async ensureWeather(
    date: string,
    location: LiveLocation,
    options?: { now?: Date; ttlMs?: number }
  ): Promise<boolean> {
    const now = options?.now ?? new Date();
    const ttlMs = options?.ttlMs ?? DEFAULT_WEATHER_CACHE_TTL_MS;
    const day = await this.repository.getDay(date, location.id);
    const complete = day.ghiWm2.every((v) => v !== undefined);
    const isPastDay = date < trDateString(now);
    const fresh =
      complete &&
      (isPastDay || (day.weatherFetchedAt !== null && now.getTime() - day.weatherFetchedAt.getTime() < ttlMs));

    if (fresh) return false;

    const key = `${location.id}:${date}`;
    const existing = this.inFlightWeather.get(key);
    if (existing) return existing;

    const job = (async () => {
      const rows = await this.weather.fetchDay(date, { lat: location.lat, lon: location.lon });
      if (rows.length > 0) {
        await this.repository.saveWeather(rows, location.id);
      }
      return true;
    })().finally(() => {
      this.inFlightWeather.delete(key);
    });

    this.inFlightWeather.set(key, job);
    return job;
  }

  /** Dün (eksik kalmış saatleri tamamlamak için) ve bugün. */
  public async syncRecent(now: Date = new Date(), selector?: LocationSelector): Promise<SyncReport[]> {
    const today = trDateString(now);
    return [await this.syncDay(addDays(today, -1), selector), await this.syncDay(today, selector)];
  }
}
