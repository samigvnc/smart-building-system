/**
 * Frontend'in 24 saatlik senaryo isteğini Core Engine'de çalıştırır ve rapor biçimine çevirir.
 * Girdi veritabanından gelir; veritabanı kapalı/boşsa geliştirme CSV'leri kullanılır.
 */
import { randomUUID } from 'node:crypto';
import { ENV } from '../config/env';
import { AppError } from '../middlewares/error.middleware';
import { CsvSimulationDataRepository } from '../repositories/csv-simulation-data.repository';
import {
  PgSimulationDataRepository,
  PgSimulationRunsRepository,
  SimulationDataRepository,
  SimulationRunsRepository,
} from '../repositories/simulation-data.repository';
import { ScenarioCondition, SimulationEngineRequest, StrategySimulationResult } from '../types/simulation-contract';
import { RunScenarioBody } from '../validators/energy.validator';
import { SimulationEngineClient } from './core-engine.client';
import { createSimulationEngineClient } from './engine-client.factory';
import { BuiltInputs, SimulationInputService } from './simulation-input.service';

const round = (v: number): number => Number(v.toFixed(2));

export function toScenarioConditions(body: RunScenarioBody): ScenarioCondition[] {
  const conditions: ScenarioCondition[] = [];
  if (body.cloudyDayFactor < 1) {
    conditions.push({ type: 'CLOUDY_DAY', startHour: 0, endHour: 23, factor: body.cloudyDayFactor });
  }
  if (body.gridOutageStartHour !== undefined && body.gridOutageDurationHours) {
    const endHour = Math.min(23, body.gridOutageStartHour + body.gridOutageDurationHours - 1);
    conditions.push({ type: 'GRID_OUTAGE', startHour: body.gridOutageStartHour, endHour, factor: 1 });
  }
  return conditions;
}

function toMetrics(strategy: StrategySimulationResult) {
  const { summary, hourlyResults } = strategy;
  const critical = hourlyResults.flatMap((h) => h.buildingResults.filter((b) => b.critical));
  const uptime = critical.length
    ? (critical.filter((b) => b.unservedEnergyKwh < 0.01).length / critical.length) * 100
    : 100;
  return {
    totalDemandKWh: round(hourlyResults.reduce((sum, h) => sum + h.demandKwh, 0)),
    totalSolarUsedKWh: round(summary.solarUsageKwh),
    totalBatteryDischargedKWh: round(summary.batteryUsageKwh),
    totalGridImportKWh: round(summary.gridUsageKwh),
    totalUnservedEnergyKWh: round(summary.unservedEnergyKwh),
    totalElectricityCostUSD: round(summary.totalCost),
    criticalBuildingsUptimePercent: Number(uptime.toFixed(1)),
    renewableUtilizationPercent: round(summary.renewableUtilizationPercent),
  };
}

export class ScenarioService {
  constructor(
    private readonly engine: SimulationEngineClient = createSimulationEngineClient(),
    private readonly database: SimulationDataRepository = new PgSimulationDataRepository(),
    private readonly runs: SimulationRunsRepository = new PgSimulationRunsRepository(),
    private readonly fallback: SimulationDataRepository = new CsvSimulationDataRepository()
  ) {}

  private async loadInputs(): Promise<BuiltInputs & { dataSource: 'database' | 'csv' }> {
    const params = { criticalBuildings: ENV.SIMULATION.CRITICAL_BUILDINGS, source: ENV.SIMULATION.DATA_SOURCE };
    try {
      const built = await new SimulationInputService(this.database).buildInputs(params);
      return { ...built, dataSource: 'database' };
    } catch (err: any) {
      console.warn('[Senaryo] Veritabanı verisi kullanılamadı, CSV verisine geçiliyor:', err.message);
      const built = await new SimulationInputService(this.fallback).buildInputs(params);
      return { ...built, dataSource: 'csv' };
    }
  }

  public async run(body: RunScenarioBody) {
    const { date, hourlyInputs, dataSource } = await this.loadInputs();

    // FLAT tarife: günlük ortalama fiyat her saate uygulanır
    if (body.priceModel === 'FLAT') {
      const average = hourlyInputs.reduce((sum, h) => sum + h.gridPricePerKwh, 0) / hourlyInputs.length;
      for (const h of hourlyInputs) h.gridPricePerKwh = average;
    }

    // Arayüz 120 kWh'yi sabit gönderiyor; gerçek bina ölçeği için .env ile değiştirilebilir.
    // Başlangıç doluluk oranı arayüzün gönderdiği oranda korunur.
    const capacity = ENV.SIMULATION.SCENARIO_BATTERY_CAPACITY_KWH || body.batteryCapacityKWh;
    const initialSoc = capacity * (body.initialBatteryKWh / body.batteryCapacityKWh);

    const request: SimulationEngineRequest = {
      taskId: randomUUID(),
      requestedAt: new Date().toISOString(),
      batteryCapacityKwh: capacity,
      initialBatterySocKwh: initialSoc,
      criticalBuildings: ENV.SIMULATION.CRITICAL_BUILDINGS,
      scenarioConditions: toScenarioConditions(body),
      smartStrategyConfig: {
        minimumReservePercent: ENV.STRATEGY_DEFAULTS.BATTERY_MIN_RESERVE_PERCENT,
        highPriceThreshold: ENV.SIMULATION.HIGH_PRICE_THRESHOLD,
        outageLookAheadHours: ENV.SIMULATION.OUTAGE_LOOKAHEAD_HOURS,
      },
      hourlyInputs,
    };

    const response = await this.engine.run(request);
    if (response.status === 'ERROR' || !response.result) {
      throw new AppError(`Core Engine simülasyonu reddetti: ${response.errorMessage ?? 'sonuç yok'}`, 422);
    }

    let runId: string | null = null;
    try {
      runId = await this.runs.save(date, request, response.result);
    } catch (err: any) {
      console.warn('[Senaryo] Sonuç veritabanına yazılamadı:', err.message);
    }

    const basic = toMetrics(response.result.basic);
    const smart = toMetrics(response.result.smart);
    const savings = round(basic.totalElectricityCostUSD - smart.totalElectricityCostUSD);
    const summaryVerdict =
      `Smart strateji, Basic'e göre ${Math.abs(savings)} ${savings >= 0 ? 'daha az' : 'daha fazla'} maliyet oluşturdu. ` +
      `Karşılanamayan enerji: Smart ${smart.totalUnservedEnergyKWh} kWh, Basic ${basic.totalUnservedEnergyKWh} kWh. ` +
      `Kritik bina kesintisiz çalışma: Smart %${smart.criticalBuildingsUptimePercent}, Basic %${basic.criticalBuildingsUptimePercent}. ` +
      `(Veri günü: ${date}, batarya: ${capacity} kWh)`;

    return {
      runId,
      dataSource,
      report: {
        scenarioName: body.scenarioName,
        durationHours: body.durationHours,
        basicStrategyReport: basic,
        smartStrategyReport: smart,
        savingsUSD: savings,
        summaryVerdict,
      },
    };
  }
}
