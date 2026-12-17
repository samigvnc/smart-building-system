/**
 * Standart Tabanlı Türkiye Bina Enerji Talep Modeli (Canlı Mod).
 *
 * 2017 ABD (BDG2) verisi yerine:
 *  - CIBSE TM46 / BEP-TR taban EUI (kWh/m²·yıl)
 *  - BDEW hafta içi / hafta sonu 24 saatlik kullanım profilleri
 *  - EN ISO 52016-1 & Büyükalaca vd. (2001) 18°C / 22°C derece-saat HVAC hesabı (Open-Meteo sıcaklığı)
 *  - TS 825 yalıtım çarpanı, ISO 25745-2 asansör, IEC 61851-1 EV şarjı ve 7/24 kritik altyapı
 *  - Opsiyonel EPİAŞ load-estimation-plan makro yük çarpanı [0.85, 1.15]
 */
import { BuildingType } from '../types/energy.types';
import {
  BUILDING_PROFILES,
  BuildingConfig,
  BuildingConfigInput,
  COMFORT_BAND_C,
  CRITICAL_INFRA_SPEC,
  ELEVATOR_SPEC,
  EV_CHARGER_SPEC,
  HVAC_SYSTEM_SPECS,
  INSULATION_SPECS,
  normalizeBuildingConfig,
} from './building-profiles';

const round = (v: number, digits = 2): number => Number(v.toFixed(digits));
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** Türkiye saatlik ortalama elektrik tüketimi referansı (MWh/saat, EPİAŞ ~330 TWh/yıl). */
export const EPIAS_REFERENCE_HOURLY_LOAD_MWH = 38000;

export interface DemandModelInput {
  date: string; // YYYY-MM-DD
  buildingConfig?: BuildingConfigInput;
  /** Open-Meteo 24 saatlik sıcaklık (°C); eksik saatler konfor sıcaklığı (20°C) sayılır. */
  temperaturesC: readonly (number | null | undefined)[];
  /** EPİAŞ 24 saatlik ulusal yük tahmini (MWh); boş/eksikse makro çarpan 1.0 olur. */
  epiasLoadMwh?: readonly (number | null | undefined)[];
}

export interface DemandBreakdown {
  totalKwh: number;
  baseKwh: number;
  hvacKwh: number;
  elevatorKwh: number;
  evKwh: number;
  criticalInfraKwh: number;
  criticalSharePercent: number;
}

export interface DemandModelResult {
  config: BuildingConfig;
  standard: string;
  dayType: 'weekday' | 'saturday' | 'sunday';
  epiasLoadMultiplier: number;
  criticalShare: number;
  hourlyTotalKwh: number[];
  /** Java Core Engine'in beklediği 4 bölgeye eşlenmiş 24 saatlik tüketimler. */
  byBuilding: Map<BuildingType, number[]>;
  breakdown: DemandBreakdown;
}

function normalizeWeights(weights: readonly number[]): number[] {
  const total = sum(weights);
  if (total <= 0) return new Array(24).fill(1 / 24);
  return weights.map((w) => w / total);
}

/** YYYY-MM-DD tarihinin hafta içi / cumartesi / pazar tipini döner (UTC öğlen referansıyla gün kayması önlenir). */
export function dayTypeOf(date: string): 'weekday' | 'saturday' | 'sunday' {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0)).getUTCDay();
  if (dow === 6) return 'saturday';
  if (dow === 0) return 'sunday';
  return 'weekday';
}

/**
 * EPİAŞ ulusal yük tahmininden [0.85, 1.15] aralığında yumuşak makro çarpan üretir.
 * Tatil/bayram veya ülke geneli yüksek talep günlerini yansıtır; veri yoksa 1.0 döner.
 */
export function computeEpiasLoadMultiplier(loadMwh?: readonly (number | null | undefined)[]): number {
  if (!loadMwh || loadMwh.length === 0) return 1.0;
  const valid = loadMwh.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (valid.length < 6) return 1.0;
  const avg = sum(valid) / valid.length;
  const ratio = avg / EPIAS_REFERENCE_HOURLY_LOAD_MWH;
  const smoothed = 1 + (ratio - 1) * 0.4;
  return round(clamp(smoothed, 0.85, 1.15), 4);
}

export function computeCriticalShare(config: BuildingConfig): number {
  const profile = BUILDING_PROFILES[config.type];
  const elevatorBonus =
    config.hasElevator && config.elevatorCount > 0
      ? Math.min(
          ELEVATOR_SPEC.maxCriticalBonus,
          ELEVATOR_SPEC.baseCriticalBonus + config.elevatorCount * ELEVATOR_SPEC.perUnitCriticalBonus
        )
      : 0;
  const criticalInfraBonus = config.hasCriticalInfra ? CRITICAL_INFRA_SPEC.criticalShareBonus : 0;
  return clamp(profile.baseCriticalShare + elevatorBonus + criticalInfraBonus, 0.1, 0.85);
}

export class LiveDemandModelService {
  public generate(input: DemandModelInput): DemandModelResult {
    const config = normalizeBuildingConfig(input.buildingConfig);
    const profile = BUILDING_PROFILES[config.type];
    const hvacSpec = HVAC_SYSTEM_SPECS[config.hvacSystem];
    const insulation = INSULATION_SPECS[config.insulationLevel];

    const dayType = dayTypeOf(input.date);
    const dayFactor = profile.dayTypeFactors[dayType];
    const rawHourly = dayType === 'weekday' ? profile.hourlyWeights.weekday : profile.hourlyWeights.weekend;
    const normHourly = normalizeWeights(rawHourly);
    const maxWeight = Math.max(...rawHourly);
    const normEv = normalizeWeights(profile.evHourlyWeights);

    const epiasMultiplier = computeEpiasLoadMultiplier(input.epiasLoadMwh);
    const criticalShare = computeCriticalShare(config);

    // Günlük taban elektrik tüketimi (kWh/gün)
    const dailyBaseKwh = ((config.areaSqm * profile.euiKwhPerSqmYear) / 365) * dayFactor;
    const criticalInfraKw = config.hasCriticalInfra
      ? Math.max(CRITICAL_INFRA_SPEC.minKw, config.areaSqm * CRITICAL_INFRA_SPEC.kwPerSqm)
      : 0;

    let baseSum = 0;
    let hvacSum = 0;
    let elevatorSum = 0;
    let evSum = 0;
    let criticalInfraSum = 0;

    const hourlyTotalKwh: number[] = [];
    const labSeries: number[] = [];
    const dormSeries: number[] = [];
    const libSeries: number[] = [];
    const cafSeries: number[] = [];

    for (let h = 0; h < 24; h++) {
      const baseH = dailyBaseKwh * normHourly[h]!;

      // Doluluk çarpanı [0.35, 1.0]: boş saatlerde HVAC kısmi setback modundadır
      const occupancy = 0.35 + 0.65 * (rawHourly[h]! / maxWeight);
      const tempC = input.temperaturesC[h];
      let hvacH = 0;
      if (typeof tempC === 'number' && Number.isFinite(tempC)) {
        const cdh = Math.max(0, tempC - COMFORT_BAND_C.coolingBaseC);
        const hdh = Math.max(0, COMFORT_BAND_C.heatingBaseC - tempC);
        hvacH =
          config.areaSqm *
          (hvacSpec.coolKwhPerSqmDegHour * cdh + hvacSpec.heatKwhPerSqmDegHour * hdh) *
          insulation.factor *
          occupancy;
      }

      // ISO 25745-2: E_d = E_rd + E_sd
      const elevatorH =
        config.hasElevator && config.elevatorCount > 0
          ? config.elevatorCount * (ELEVATOR_SPEC.standbyKwPerUnit + ELEVATOR_SPEC.runningKwhPerDayPerUnit * normHourly[h]!)
          : 0;

      // IEC 61851-1 AC 7.4 kW şarj profili
      const evH = config.evChargerCount * EV_CHARGER_SPEC.avgDailyKwhPerCharger * normEv[h]!;

      // 7/24 sabit kritik altyapı yükü
      const criticalInfraH = criticalInfraKw;

      const scaledBase = baseH * epiasMultiplier;
      const scaledHvac = hvacH * epiasMultiplier;
      const scaledElevator = elevatorH * epiasMultiplier;
      const scaledEv = evH * epiasMultiplier;
      const scaledInfra = criticalInfraH * epiasMultiplier;

      baseSum += scaledBase;
      hvacSum += scaledHvac;
      elevatorSum += scaledElevator;
      evSum += scaledEv;
      criticalInfraSum += scaledInfra;

      const totalH = scaledBase + scaledHvac + scaledElevator + scaledEv + scaledInfra;
      hourlyTotalKwh.push(totalH);

      // Java Core Engine 4 bölge eşlemesi: LABORATORY = kritik yük, diğer 3 bölge = standart/esnek yükler
      const criticalH = totalH * criticalShare;
      const standardH = totalH - criticalH;
      labSeries.push(criticalH);
      dormSeries.push(standardH * 0.45);
      libSeries.push(standardH * 0.35);
      cafSeries.push(standardH * 0.2);
    }

    const byBuilding = new Map<BuildingType, number[]>([
      [BuildingType.LABORATORY, labSeries],
      [BuildingType.DORMITORY, dormSeries],
      [BuildingType.LIBRARY, libSeries],
      [BuildingType.CAFETERIA, cafSeries],
    ]);

    const totalKwh = baseSum + hvacSum + elevatorSum + evSum + criticalInfraSum;

    return {
      config,
      standard: `${profile.standard} • ISO 52016-1`,
      dayType,
      epiasLoadMultiplier: epiasMultiplier,
      criticalShare,
      hourlyTotalKwh,
      byBuilding,
      breakdown: {
        totalKwh: round(totalKwh),
        baseKwh: round(baseSum),
        hvacKwh: round(hvacSum),
        elevatorKwh: round(elevatorSum),
        evKwh: round(evSum),
        criticalInfraKwh: round(criticalInfraSum),
        criticalSharePercent: round(criticalShare * 100, 1),
      },
    };
  }
}
