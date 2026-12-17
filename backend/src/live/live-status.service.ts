import { ENV } from '../config/env';
import { computeCarbon } from './carbon';
import { LiveDataRepository } from './live-data.repository';
import { LiveLocation, LocationSelector, resolveLocation } from './locations';
import { matchesLocation, summarizeOutageCoverage } from './outage';
import { trDateString, trHour } from './time';
import { ghiToGenerationKwh } from '../utils/nsrdb';

const round = (v: number, d = 2): number => Number(v.toFixed(d));
const STALE_AFTER_MS = 3 * 3600 * 1000;

export type WeatherEnsurer = (date: string, location: LiveLocation, options?: { now?: Date }) => Promise<boolean>;

/** Panelin üst kartları: şu anki saatin gerçek fiyatı, en son yayınlanmış şebeke karışımı ve seçilen lokasyonun havası. */
export class LiveStatusService {
  constructor(
    private readonly repository: LiveDataRepository,
    private readonly ensureWeather?: WeatherEnsurer
  ) {}

  public async status(now: Date = new Date(), selector?: LocationSelector, solarKwp?: number) {
    const location = resolveLocation(selector);
    const date = trDateString(now);
    const hour = trHour(now);
    const effectiveSolarKwp = solarKwp ?? ENV.LIVE.SOLAR_KWP;

    if (this.ensureWeather) {
      await this.ensureWeather(date, location, { now }).catch(() => false);
    }

    const day = await this.repository.getDay(date, location.id);
    const allOutages = await this.repository.getOutages(date);
    const matchedOutages = location.province
      ? allOutages.filter((o) => matchesLocation(o, location.province, location.district))
      : [];
    const outageCoverage = summarizeOutageCoverage(location.province, allOutages.length, matchedOutages.length);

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
          (s, g) => s + ghiToGenerationKwh(g, effectiveSolarKwp, ENV.LIVE.SOLAR_PERFORMANCE_RATIO),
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
      location: {
        id: location.id,
        name: location.name,
        province: location.province,
        district: location.district,
        lat: location.lat,
        lon: location.lon,
        region: location.region,
        isCustom: Boolean(location.isCustom),
      },
      outageCoverage,
      price:
        ptf !== undefined
          ? { tlPerKwh: round(ptf / 1000, 4), source: 'EPIAS-PTF', kind: 'real' }
          : { tlPerKwh: null, source: 'EPIAS-PTF', kind: 'missing' },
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
        capacityKwp: effectiveSolarKwp,
        forecastKwhNow:
          solarNow !== undefined
            ? round(ghiToGenerationKwh(solarNow, effectiveSolarKwp, ENV.LIVE.SOLAR_PERFORMANCE_RATIO))
            : null,
        forecastKwhToday: solarToday !== null ? round(solarToday) : null,
        kind: 'forecast',
      },
      stale,
    };
  }
}
