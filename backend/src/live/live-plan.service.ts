/**
 * Canlı plan: bugünün (veya geçmiş bir günün) GERÇEK fiyat / şebeke karışımı / hava verisiyle
 * 24 saatlik girdiyi hazırlar ve karar işini mevcut Java motoruna (Basic / Smart) bırakır.
 * Strateji mantığı burada DEĞİL, Core Engine'dedir; burası yalnızca girdiyi hazırlar ve sonucu ölçer.
 */
import { randomUUID } from 'node:crypto';
import { ENV } from '../config/env';
import { AppError } from '../middlewares/error.middleware';
import { DayValues } from '../repositories/simulation-data.repository';
import { BuildingType } from '../types/energy.types';
import {
  BatteryConfig,
  BuildingLoad,
  CustomStrategyConfig,
  HourlyInput,
  ScenarioCondition,
  SimulationEngineRequest,
  StrategySimulationResult,
} from '../types/simulation-contract';
import { SimulationEngineClient } from '../services/core-engine.client';
import { toEngineDemand } from '../services/simulation-input.service';
import { ghiToGenerationKwh } from '../utils/nsrdb';
import { computeCarbon } from './carbon';
import { BuildingConfigInput } from './building-profiles';
import { DemandProfileService } from './demand-profile.service';
import { LiveDataRepository, LiveDay } from './live-data.repository';
import { LiveDemandModelService } from './live-demand-model.service';
import { WeatherEnsurer } from './live-status.service';
import { CustomLocationInput, LiveLocation, resolveLocation } from './locations';
import { matchesLocation, summarizeOutageCoverage, toHourWindow } from './outage';
import { addDays, isValidDate, trDateString, trHour } from './time';

export const DEFAULT_CARBON_KG_PER_KWH = 0.45;

const round = (v: number, digits = 2): number => Number(v.toFixed(digits));
const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

export interface LivePlanOptions {
  batteryConfig?: BatteryConfig;
  /** YYYY-MM-DD (Türkiye günü). Verilmezse bugün. */
  date?: string;
  /** Ön tanımlı lokasyon kimliği (örn: 'antalya', 'manisa-alasehir'). */
  locationId?: string;
  /** Özel lokasyon koordinatları (locationId yerine kullanılabilir). */
  location?: CustomLocationInput;
  /** Dinamik Türkiye bina yapılandırması (bina tipi, m², asansör, HVAC, yalıtım, EV, kritik altyapı). */
  buildingConfig?: BuildingConfigInput;
  /** Çatı güneş paneli kurulu gücü (kWp). Verilmezse ortam varsayılanı kullanılır. */
  solarKwp?: number;
  batteryCapacityKwh?: number;
  /** Başlangıç batarya doluluğu, kapasitenin yüzdesi (varsayılan 50). */
  initialSocPercent?: number;
  /** Elle eklenen kesinti senaryosu ("ya kesinti olsaydı"). EPİAŞ kesintilerine eklenir. */
  outage?: { startHour: number; durationHours: number };
  customStrategyConfig?: CustomStrategyConfig;
  now?: Date;
}

export interface LivePlanConfig {
  solarKwp: number;
  solarPerformanceRatio: number;
  batteryCapacityKwh: number;
  criticalBuildings: BuildingType[];
  minimumReservePercent: number;
  outageLookAheadHours: number;
}

export function liveConfigFromEnv(): LivePlanConfig {
  return {
    solarKwp: ENV.LIVE.SOLAR_KWP,
    solarPerformanceRatio: ENV.LIVE.SOLAR_PERFORMANCE_RATIO,
    batteryCapacityKwh:
      ENV.LIVE.BATTERY_CAPACITY_KWH ||
      ENV.SIMULATION.SCENARIO_BATTERY_CAPACITY_KWH ||
      ENV.STRATEGY_DEFAULTS.BATTERY_MAX_CAPACITY_KWH,
    criticalBuildings: ENV.SIMULATION.CRITICAL_BUILDINGS,
    minimumReservePercent: ENV.STRATEGY_DEFAULTS.BATTERY_MIN_RESERVE_PERCENT,
    outageLookAheadHours: ENV.SIMULATION.OUTAGE_LOOKAHEAD_HOURS,
  };
}

export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

/**
 * Smart stratejinin ayarları günün gerçek fiyat dağılımından türetilir:
 *  - yüksek fiyat eşiği: günün en pahalı %25'lik dilimi başlar (75. yüzdelik). Fiyat alt seviyede düzse
 *    (75. yüzdelik en düşük fiyata eşitse) her saat "pahalı" sayılırdı; bu durumda eşik min ile max'ın ortasıdır.
 *  - rezerv: fiyat çok dalgalıysa (max / ortalama >= 1.5) kesinti riskine karşı +10 puan
 */
export function deriveSmartConfig(prices: number[], baseReservePercent: number, lookAheadHours: number) {
  const mean = sum(prices) / prices.length;
  const volatile = mean > 0 && Math.max(...prices) / mean >= 1.5;
  const min = Math.min(...prices);
  const p75 = percentile(prices, 0.75);
  const threshold = p75 > min + 1e-9 ? p75 : (min + Math.max(...prices)) / 2;
  return {
    minimumReservePercent: Math.min(50, baseReservePercent + (volatile ? 10 : 0)),
    highPriceThreshold: round(threshold, 4),
    outageLookAheadHours: lookAheadHours,
    reason: volatile ? 'Fiyat dalgalanması yüksek: rezerv artırıldı.' : 'Fiyat dalgalanması normal: varsayılan rezerv.',
  };
}

type Kind = 'real' | 'fallback' | 'estimated';

interface DayInputs {
  prices: number[]; // TL/kWh
  priceKinds: Kind[];
  carbon: number[]; // kg CO2/kWh
  carbonKinds: Kind[];
  renewableShare: (number | null)[];
  loadForecastMwh: (number | null)[];
  solarKwh: number[];
  cloudCover: (number | null)[];
  temperature: (number | null)[];
}

export class LivePlanService {
  constructor(
    private readonly engine: SimulationEngineClient,
    private readonly live: LiveDataRepository,
    /** @deprecated Canlı mod artık 2017 BDG2 yerine standart tabanlı LiveDemandModelService kullanır. */
    _legacyDemand: DemandProfileService | undefined,
    private readonly fallbackPrices: () => Promise<DayValues>,
    private readonly config: LivePlanConfig = liveConfigFromEnv(),
    private readonly ensureWeather?: WeatherEnsurer,
    private readonly demandModel: LiveDemandModelService = new LiveDemandModelService()
  ) {}

  /** Günün 24 saatlik gerçek girdileri; eksik saatler kaynağıyla birlikte işaretlenir. */
  public async loadDayInputs(
    date: string,
    location: LiveLocation = resolveLocation(),
    now: Date = new Date(),
    solarKwp?: number
  ): Promise<{ inputs: DayInputs; day: LiveDay }> {
    if (this.ensureWeather) {
      await this.ensureWeather(date, location, { now });
    }
    const day = await this.live.getDay(date, location.id);

    // --- Fiyat: gerçek PTF (TL/MWh -> TL/kWh); eksik saatte ekibin tarifesi ---
    let tariff: DayValues | null = null;
    const prices: number[] = [];
    const priceKinds: Kind[] = [];
    for (let h = 0; h < 24; h++) {
      const ptf = day.ptfTlPerMwh[h];
      if (ptf !== undefined) {
        prices.push(ptf / 1000);
        priceKinds.push('real');
      } else {
        tariff ??= await this.fallbackPrices().catch(() => new Array<number | undefined>(24).fill(undefined));
        const t = tariff[h];
        if (t === undefined) throw new AppError(`${date} için ${h}. saat fiyatı bulunamadı (PTF ve tarife yok).`, 503);
        prices.push(t);
        priceKinds.push('fallback');
      }
    }

    // --- Karbon: yayınlanmış saatler gerçek; yayınlanmamışlar dünün aynı saatinden tahmin ---
    const carbon: (number | undefined)[] = new Array(24).fill(undefined);
    const share: (number | null)[] = new Array(24).fill(null);
    for (let h = 0; h < 24; h++) {
      const mix = day.mix[h];
      const c = mix ? computeCarbon(mix) : null;
      if (c) {
        carbon[h] = c.kgPerKwh;
        share[h] = c.renewableSharePercent;
      }
    }
    const carbonKinds: Kind[] = carbon.map((v) => (v !== undefined ? 'real' : 'estimated'));
    if (carbon.some((v) => v === undefined)) {
      const yesterday = await this.live.getDay(addDays(date, -1));
      const known = carbon.filter((v): v is number => v !== undefined);
      const yKnown: number[] = [];
      const yCarbon = yesterday.mix.map((mix) => (mix ? computeCarbon(mix)?.kgPerKwh : undefined));
      yCarbon.forEach((v) => v !== undefined && yKnown.push(v));
      const mean = known.length ? sum(known) / known.length : yKnown.length ? sum(yKnown) / yKnown.length : DEFAULT_CARBON_KG_PER_KWH;
      for (let h = 0; h < 24; h++) if (carbon[h] === undefined) carbon[h] = yCarbon[h] ?? mean;
    }

    // --- Güneş: hava tahmininden (GHI) çatı üretimi ---
    const missingWeather = day.ghiWm2.map((v, h) => (v === undefined ? h : -1)).filter((h) => h >= 0);
    if (missingWeather.length > 0) {
      throw new AppError(
        `${date} (${location.name}) hava verisi eksik (saatler: ${missingWeather.join(', ')}). Önce POST /api/live/sync çalıştırın.`,
        503
      );
    }
    const effectiveSolarKwp = solarKwp ?? this.config.solarKwp;
    const solarKwh = day.ghiWm2.map((g) =>
      ghiToGenerationKwh(g as number, effectiveSolarKwp, this.config.solarPerformanceRatio)
    );

    return {
      day,
      inputs: {
        prices,
        priceKinds,
        carbon: carbon as number[],
        carbonKinds,
        renewableShare: share,
        loadForecastMwh: day.loadForecastMwh.map((v) => v ?? null),
        solarKwh,
        cloudCover: day.cloudCoverPercent.map((v) => v ?? null),
        temperature: day.temperatureC.map((v) => v ?? null),
      },
    };
  }

  private buildHourlyInputs(inputs: DayInputs, demand: Map<BuildingType, number[]>): HourlyInput[] {
    const order = Object.values(BuildingType).filter((t) => demand.has(t));
    const critical = new Set(this.config.criticalBuildings);
    return Array.from({ length: 24 }, (_, hour) => {
      const buildingLoads: BuildingLoad[] = order.map((type) => ({
        buildingType: type,
        critical: critical.has(type),
        demandKwh: toEngineDemand(demand.get(type)![hour]!),
      }));
      return {
        hour,
        demandKwh: sum(buildingLoads.map((l) => l.demandKwh)),
        buildingLoads,
        solarGenerationKwh: inputs.solarKwh[hour]!,
        gridAvailable: true,
        batteryAvailable: true,
        gridPricePerKwh: inputs.prices[hour]!,
      };
    });
  }

  private metrics(strategy: StrategySimulationResult, carbon: number[]) {
    const { summary, hourlyResults } = strategy;
    return {
      costTl: round(summary.totalCost),
      co2Kg: round(sum(hourlyResults.map((h) => (h.gridToLoadKwh + (h.gridToBatteryKwh ?? 0)) * carbon[h.hour]!))),
      gridKwh: round(summary.gridUsageKwh),
      solarUsedKwh: round(summary.solarUsageKwh),
      batteryUsedKwh: round(summary.batteryUsageKwh),
      totalBatteryLossKwh: round(summary.totalBatteryLossKwh ?? 0),
      unservedKwh: round(summary.unservedEnergyKwh),
      renewableUtilizationPercent: round(summary.renewableUtilizationPercent),
    };
  }

  public async plan(options: LivePlanOptions = {}) {
    const now = options.now ?? new Date();
    const today = trDateString(now);
    const date = options.date ?? today;
    if (!isValidDate(date)) throw new AppError('Tarih YYYY-MM-DD biçiminde olmalıdır.', 400);
    if (date > today) throw new AppError('Gelecekteki bir gün için plan hesaplanamaz.', 400);

    const location = resolveLocation({ locationId: options.locationId, location: options.location });
    const effectiveSolarKwp = options.solarKwp ?? this.config.solarKwp;
    const { inputs } = await this.loadDayInputs(date, location, now, effectiveSolarKwp);
    const demandResult = this.demandModel.generate({
      date,
      buildingConfig: options.buildingConfig,
      temperaturesC: inputs.temperature,
      epiasLoadMwh: inputs.loadForecastMwh,
    });
    const hourlyInputs = this.buildHourlyInputs(inputs, demandResult.byBuilding);
    // Kesintiler: EPİAŞ'ın duyurduğu (seçilen konuma ait) kesintiler + isteğe bağlı elle senaryo
    const outages: {
      source: 'epias' | 'manual';
      kind: string;
      startHour: number;
      endHour: number;
      district: string | null;
      reason: string | null;
      affectedSubscribers: number | null;
    }[] = [];
    const allOutages = await this.live.getOutages(date);
    const matchedOutages = location.province
      ? allOutages.filter((o) => matchesLocation(o, location.province, location.district))
      : [];
    const outageCoverage = summarizeOutageCoverage(location.province, allOutages.length, matchedOutages.length);
    for (const o of matchedOutages) {
      const w = toHourWindow(o.start, o.end, date);
      if (w) outages.push({ source: 'epias', kind: o.kind, ...w, district: o.district, reason: o.reason, affectedSubscribers: o.affectedSubscribers });
    }
    if (options.outage) {
      const endHour = Math.min(23, options.outage.startHour + options.outage.durationHours - 1);
      outages.push({ source: 'manual', kind: 'what-if', startHour: options.outage.startHour, endHour, district: null, reason: null, affectedSubscribers: null });
    }
    const scenarioConditions: ScenarioCondition[] = outages.map((o) => ({
      type: 'GRID_OUTAGE',
      startHour: o.startHour,
      endHour: o.endHour,
      factor: 1,
    }));

    const smartConfig = deriveSmartConfig(inputs.prices, this.config.minimumReservePercent, this.config.outageLookAheadHours);

    const capacity = options.batteryCapacityKwh ?? this.config.batteryCapacityKwh;
    const socPercent = options.initialSocPercent ?? 50;
    const customConfig: CustomStrategyConfig = options.customStrategyConfig ?? {
      minimumReservePercent: 25,
      highPriceThreshold: 2.5,
      outagePreparationHours: 3,
      useBatteryForHighPrice: true,
      prioritizeCriticalBuildings: true,
    };

    const request: SimulationEngineRequest = {
      customStrategyConfig: customConfig,
      taskId: randomUUID(),
      requestedAt: now.toISOString(),
      batteryCapacityKwh: capacity,
      batteryConfig: options.batteryConfig,
      initialBatterySocKwh: (capacity * socPercent) / 100,
      criticalBuildings: this.config.criticalBuildings,
      scenarioConditions,
      smartStrategyConfig: {
        minimumReservePercent: smartConfig.minimumReservePercent,
        highPriceThreshold: smartConfig.highPriceThreshold,
        outageLookAheadHours: smartConfig.outageLookAheadHours,
        gridChargingEnabled: true,
      },
      hourlyInputs,
    };

    const response = await this.engine.run(request);
    if (response.status === 'ERROR' || !response.result) {
      throw new AppError(`Core Engine simülasyonu reddetti: ${response.errorMessage ?? 'sonuç yok'}`, 422);
    }
    const { basic, smart, custom } = response.result;

    if (!custom) {
      throw new AppError('Custom strateji sonucu bulunamadi.', 502);
    }

    const hours = smart.hourlyResults.map((h) => {
      const action = (h.gridToBatteryKwh ?? 0) > 0.01
        ? 'CHARGE_GRID'
        : h.solarToBatteryKwh > 0.01
          ? 'CHARGE'
          : h.batteryToLoadKwh > 0.01
            ? 'DISCHARGE'
            : 'HOLD';
      return {
        hour: h.hour,
        priceTlPerKwh: round(inputs.prices[h.hour]!, 4),
        priceKind: inputs.priceKinds[h.hour]!,
        carbonKgPerKwh: round(inputs.carbon[h.hour]!, 4),
        carbonKind: inputs.carbonKinds[h.hour]!,
        cloudCoverPercent: inputs.cloudCover[h.hour],
        temperatureC: inputs.temperature[h.hour],
        solarKwh: round(inputs.solarKwh[h.hour]!),
        demandKwh: round(h.demandKwh),
        batterySocKwh: round(h.batterySocEndKwh),
        batteryLossKwh: round(h.batteryLossKwh ?? 0),
        solarToBatteryKwh: round(h.solarToBatteryKwh),
        batteryToLoadKwh: round(h.batteryToLoadKwh),
        basicGridKwh: round(basic.hourlyResults[h.hour]!.gridToLoadKwh),
        smartGridKwh: round(h.gridToLoadKwh + (h.gridToBatteryKwh ?? 0)),
        gridToBatteryKwh: round(h.gridToBatteryKwh ?? 0),
        action,
      };
    });

    const basicM = this.metrics(basic, inputs.carbon);
    const smartM = this.metrics(smart, inputs.carbon);
    const currentHour = date === today ? trHour(now) : null;
    const dayShare = inputs.renewableShare.filter((v): v is number => v !== null);
    const daylight = inputs.cloudCover.filter((_, h) => inputs.solarKwh[h]! > 0);

    return {
      date,
      mode: date === today ? 'live' : 'realized',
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
      demandProfile: {
        kind: 'physical-model',
        standard: demandResult.standard,
        dayType: demandResult.dayType,
        epiasLoadMultiplier: demandResult.epiasLoadMultiplier,
        buildingConfig: demandResult.config,
        breakdown: demandResult.breakdown,
      },
      solar: {
        capacityKwp: effectiveSolarKwp,
        performanceRatio: this.config.solarPerformanceRatio,
      },
      battery: {
        capacityKwh: capacity,
        initialSocPercent: socPercent,
        model: options.batteryConfig ? 'configured' : 'ideal',
        config: options.batteryConfig ?? null,
      },
      strategyConfig: smartConfig,
      outages,
      sources: {
        realPriceHours: inputs.priceKinds.filter((k) => k === 'real').length,
        realCarbonHours: inputs.carbonKinds.filter((k) => k === 'real').length,
        weatherKind: date === today ? 'forecast' : 'observed',
      },
      weather: {
        avgDaylightCloudCoverPercent: daylight.length
          ? round(sum(daylight.filter((v): v is number => v !== null)) / daylight.length, 0)
          : null,
        forecastSolarKwh: round(sum(inputs.solarKwh)),
      },
      grid: {
        avgRenewableSharePercent: dayShare.length ? round(sum(dayShare) / dayShare.length, 1) : null,
        avgCarbonKgPerKwh: round(sum(inputs.carbon) / 24, 4),
      },
      hours,
      basic: basicM,
      smart: smartM,
      custom: {
        ...this.metrics(custom, inputs.carbon),
        config: customConfig,
        hours: custom.hourlyResults.map((h) => ({
          hour: h.hour,
          priceTlPerKwh: round(inputs.prices[h.hour]!, 4),
          carbonKgPerKwh: round(inputs.carbon[h.hour]!, 4),
          solarKwh: round(h.solarAvailableKwh),
          demandKwh: round(h.demandKwh),
          batterySocKwh: round(h.batterySocEndKwh),
          batteryLossKwh: round(h.batteryLossKwh ?? 0),
          solarToBatteryKwh: round(h.solarToBatteryKwh),
          batteryToLoadKwh: round(h.batteryToLoadKwh),
          customGridKwh: round(h.gridToLoadKwh + (h.gridToBatteryKwh ?? 0)),
          gridToBatteryKwh: round(h.gridToBatteryKwh ?? 0),
          unservedKwh: round(h.unservedEnergyKwh),
          buildingResults: h.buildingResults,
          action: (h.gridToBatteryKwh ?? 0) > 0.01
            ? 'CHARGE_GRID'
            : h.solarToBatteryKwh > 0.01
              ? 'CHARGE'
              : h.batteryToLoadKwh > 0.01
                ? 'DISCHARGE'
                : 'HOLD',
        })),
      },
      savings: {
        costTl: round(basicM.costTl - smartM.costTl),
        co2Kg: round(basicM.co2Kg - smartM.co2Kg),
      },
      recommendation: currentHour === null ? null : { hour: currentHour, action: hours[currentHour]!.action },
    };
  }
}
