/** Canlı modun bileşenlerini ortam ayarlarıyla bir kez bağlar (controller ve zamanlayıcı ortak kullanır). */
import { ENV } from '../config/env';
import { CsvSimulationDataRepository } from '../repositories/csv-simulation-data.repository';
import { PgSimulationDataRepository } from '../repositories/simulation-data.repository';
import { createSimulationEngineClient } from '../services/engine-client.factory';
import { DemandProfileService, PgDemandDayCatalog } from './demand-profile.service';
import { EpiasClient } from './epias.client';
import { LiveDataRepository, PgLiveDataRepository } from './live-data.repository';
import { LivePlanService } from './live-plan.service';
import { LiveStatusService } from './live-status.service';
import { LiveSyncService } from './live-sync.service';
import { WeatherClient } from './weather.client';

export interface LiveServices {
  repository: LiveDataRepository;
  sync: LiveSyncService;
  status: LiveStatusService;
  plan: LivePlanService;
}

let instance: LiveServices | null = null;

export function getLiveServices(): LiveServices {
  if (instance) return instance;

  const repository = new PgLiveDataRepository();
  const epias = new EpiasClient({
    username: ENV.LIVE.EPIAS.USERNAME,
    password: ENV.LIVE.EPIAS.PASSWORD,
    authUrl: ENV.LIVE.EPIAS.AUTH_URL,
    apiBase: ENV.LIVE.EPIAS.API_BASE,
  });
  const weather = new WeatherClient({ baseUrl: ENV.LIVE.WEATHER_URL, lat: ENV.LIVE.LAT, lon: ENV.LIVE.LON });

  const demandRepository = new PgSimulationDataRepository();
  const demand = new DemandProfileService(
    new PgDemandDayCatalog(),
    demandRepository,
    ENV.LIVE.DEMAND_SOURCE || undefined,
    ENV.LIVE.DEMAND_DAYS
  );

  // Fiyat eksikse ekibin tarifesi (DB, yoksa CSV)
  const csv = new CsvSimulationDataRepository();
  const fallbackPrices = () => demandRepository.getPriceProfile().catch(() => csv.getPriceProfile());

  const sync = new LiveSyncService(epias, weather, repository);
  const ensureWeather = (date: string, location: Parameters<LiveSyncService['ensureWeather']>[1], opts?: { now?: Date }) =>
    sync.ensureWeather(date, location, opts);

  instance = {
    repository,
    sync,
    status: new LiveStatusService(repository, ensureWeather),
    plan: new LivePlanService(createSimulationEngineClient(), repository, demand, fallbackPrices, undefined, ensureWeather),
  };
  return instance;
}

/** Sunucu açılışında bir kez, sonra düzenli aralıkla veriyi çeker. Hata sunucuyu düşürmez. */
export function startLiveSync(): void {
  if (!ENV.LIVE.SYNC_ENABLED) return;
  const { sync } = getLiveServices();
  const run = () =>
    sync
      .syncRecent()
      .then((reports) =>
        reports.forEach((r) =>
          console.log(
            `[Canlı] ${r.date} fiyat:${r.price.status}(${r.price.rows}) üretim:${r.generation.status}(${r.generation.rows}) yük:${r.loadForecast.status}(${r.loadForecast.rows}) hava:${r.weather.status}(${r.weather.rows}) kesinti:${r.outages.status}(${r.outages.rows})`
          )
        )
      )
      .catch((err) => console.warn('[Canlı] Senkronizasyon hatası:', err.message));
  void run();
  setInterval(run, ENV.LIVE.SYNC_INTERVAL_MINUTES * 60 * 1000).unref();
}
