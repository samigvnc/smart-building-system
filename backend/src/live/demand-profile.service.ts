import { dbPool } from '../config/database';
import { AppError } from '../middlewares/error.middleware';
import { SimulationDataRepository } from '../repositories/simulation-data.repository';
import { BuildingType } from '../types/energy.types';
import { dayOfYear, isWeekend } from './time';

/** Talep verisi bulunan tam günlerin (24 saat x tüm bina tipleri) listesi. */
export interface DemandDayCatalog {
  listCompleteDays(source?: string): Promise<string[]>;
}

export class PgDemandDayCatalog implements DemandDayCatalog {
  public async listCompleteDays(source?: string): Promise<string[]> {
    const res = await dbPool.query(
      `WITH t AS (
         SELECT COUNT(DISTINCT building_type) AS n FROM building_demand_readings
          WHERE ($1::text IS NULL OR source = $1)
       )
       SELECT (time AT TIME ZONE 'UTC')::date::text AS day
         FROM building_demand_readings, t
        WHERE ($1::text IS NULL OR source = $1)
        GROUP BY day, t.n
       HAVING COUNT(DISTINCT (building_type, EXTRACT(HOUR FROM time AT TIME ZONE 'UTC'))) = 24 * t.n
        ORDER BY day`,
      [source ?? null]
    );
    return res.rows.map((r) => r.day as string);
  }
}

/** İki yılın günü arasındaki dairesel mesafe (yılın başı/sonu komşudur). */
export function seasonalDistance(a: string, b: string): number {
  const d = Math.abs(dayOfYear(a) - dayOfYear(b));
  return Math.min(d, 365 - d);
}

/**
 * Hedef güne (Türkiye günü) en çok benzeyen tarihsel günler: aynı gün tipi (hafta içi / hafta sonu),
 * mevsimsel olarak en yakın olanlar. Eşit mesafede daha yeni tarih seçilir.
 */
export function pickSimilarDays(target: string, candidates: string[], count: number): string[] {
  const sameType = candidates.filter((d) => isWeekend(d) === isWeekend(target));
  const pool = sameType.length > 0 ? sameType : candidates;
  return [...pool]
    .sort((x, y) => seasonalDistance(target, x) - seasonalDistance(target, y) || (x < y ? 1 : -1))
    .slice(0, count);
}

export interface DemandProfile {
  /** Bina tipi başına 24 saatlik ortalama talep (kWh). */
  byBuilding: Map<BuildingType, number[]>;
  basedOnDays: string[];
}

export class DemandProfileService {
  constructor(
    private readonly catalog: DemandDayCatalog,
    private readonly demand: SimulationDataRepository,
    private readonly source: string | undefined,
    private readonly days: number
  ) {}

  public async forDate(target: string): Promise<DemandProfile> {
    const chosen = pickSimilarDays(target, await this.catalog.listCompleteDays(this.source), this.days);
    if (chosen.length === 0) {
      throw new AppError(
        'Talep profili bulunamadı. Önce bina verisini içe aktarın (npm run profiles:build veya npm run seed:dev).',
        422
      );
    }

    const sums = new Map<BuildingType, number[]>();
    for (const day of chosen) {
      const byType = await this.demand.getDemandForDay(day, this.source);
      for (const [type, values] of byType) {
        const acc = sums.get(type) ?? new Array<number>(24).fill(0);
        values.forEach((v, h) => (acc[h] = acc[h]! + (v ?? 0)));
        sums.set(type, acc);
      }
    }
    const byBuilding = new Map<BuildingType, number[]>();
    for (const [type, acc] of sums) byBuilding.set(type, acc.map((v) => v / chosen.length));
    return { byBuilding, basedOnDays: [...chosen].sort() };
  }
}
