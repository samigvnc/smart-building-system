import { ENV } from '../config/env';
import { computeCarbon } from './carbon';
import { LiveDataRepository } from './live-data.repository';
import { trDateString, trHour } from './time';
import { ghiToGenerationKwh } from '../utils/nsrdb';

const round = (v: number, d = 2): number => Number(v.toFixed(d));
const STALE_AFTER_MS = 3 * 3600 * 1000;

/** Panelin üst kartları: şu anki saatin gerçek fiyatı, en son yayınlanmış şebeke karışımı ve hava. */
export class LiveStatusService {
  constructor(private readonly repository: LiveDataRepository) {}

  public async status(now: Date = new Date()) {
    const date = trDateString(now);
    const hour = trHour(now);
    const day = await this.repository.getDay(date);

    const ptf = day.ptfTlPerMwh[hour];

    // En son yayınlanmış saat (genelde ~2 saat geride): geriye doğru ilk dolu saat
    let carbonHour = -1;
    for (let h = hour; h >= 0; h--) {
      if (day.mix[h] && computeCarbon(day.mix[h]!)) {
        carbonHour = h;
        break;
      }
    }
    const carbon = carbonHour >= 0 ? computeCarbon(day.mix[carbonHour]!) : null;

    const solarToday = day.ghiWm2.every((v) => v !== undefined)
      ? (day.ghiWm2 as number[]).reduce(
          (s, g) => s + ghiToGenerationKwh(g, ENV.LIVE.SOLAR_KWP, ENV.LIVE.SOLAR_PERFORMANCE_RATIO),
          0
        )
      : null;
    const solarNow = day.ghiWm2[hour];

    const last = day.lastFetchedAt;
    const stale = !last || now.getTime() - last.getTime() > STALE_AFTER_MS;

    return {
      updatedAt: last ? last.toISOString() : null,
      date,
      hour,
      dataDelayHours: ENV.LIVE.DATA_DELAY_HOURS,
      location: { name: ENV.LIVE.LOCATION_NAME, lat: ENV.LIVE.LAT, lon: ENV.LIVE.LON },
      price: ptf !== undefined ? { tlPerKwh: round(ptf / 1000, 4), source: 'EPIAS-PTF', kind: 'real' } : { tlPerKwh: null, source: 'EPIAS-PTF', kind: 'missing' },
      carbon: carbon
        ? {
            kgPerKwh: round(carbon.kgPerKwh, 4),
            renewableSharePercent: round(carbon.renewableSharePercent, 1),
            asOfHour: carbonHour,
            kind: 'real',
          }
        : { kgPerKwh: null, renewableSharePercent: null, asOfHour: null, kind: 'missing' },
      weather: {
        cloudCoverPercent: day.cloudCoverPercent[hour] ?? null,
        temperatureC: day.temperatureC[hour] ?? null,
        kind: 'forecast',
      },
      solar: {
        forecastKwhNow:
          solarNow !== undefined
            ? round(ghiToGenerationKwh(solarNow, ENV.LIVE.SOLAR_KWP, ENV.LIVE.SOLAR_PERFORMANCE_RATIO))
            : null,
        forecastKwhToday: solarToday !== null ? round(solarToday) : null,
        kind: 'forecast',
      },
      stale,
    };
  }
}
