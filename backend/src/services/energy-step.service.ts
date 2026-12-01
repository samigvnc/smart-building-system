/**
 * Frontend'in tek adımlık isteğini Core Engine'in girdisine, motor sonucunu da frontend'in beklediği
 * biçime çevirir. Enerji kararı BURADA VERİLMEZ; Java'daki BasicStrategy / SmartStrategy verir.
 */
import { BuildingType } from '../types/energy.types';
import { BuildingLoad, HourlyResult } from '../types/simulation-contract';
import { SimulateStepBody } from '../validators/energy.validator';
import { EngineStepRequest } from './java-engine.client';
import { toEngineDemand } from './simulation-input.service';

type Environment = SimulateStepBody['environment'];

const round = (v: number): number => Number(v.toFixed(2));

/**
 * Motor binaları tipe göre ayırır; frontend ise aynı tipte birden çok bina gönderebiliyor.
 * Bu yüzden aynı tipteki binalar tek yükte toplanır (biri kritikse yük kritiktir).
 */
export function toStepRequest(taskId: string, body: SimulateStepBody): EngineStepRequest {
  const { environment: env, strategy } = body;
  const loads = new Map<BuildingType, BuildingLoad>();
  for (const b of env.buildings) {
    const load = loads.get(b.type) ?? { buildingType: b.type, critical: false, demandKwh: 0 };
    load.demandKwh += toEngineDemand(b.demandKWh);
    load.critical ||= b.isCritical;
    loads.set(b.type, load);
  }
  return {
    taskId,
    strategy,
    customStrategyConfig: body.customStrategyConfig,
    batteryCapacityKwh: env.battery.maxCapacityKWh,
    batterySocKwh: env.battery.currentCapacityKWh,
    smartStrategyConfig: {
      minimumReservePercent: env.battery.minReservePercent,
      // Frontend'in "ucuz fiyat eşiği" = motorun "pahalı fiyat eşiği" (motor eşiğe eşit fiyatı pahalı sayar)
      highPriceThreshold: env.priceThresholdCheap ?? 0.15,
      outageLookAheadHours: 0,
    },
    solarGenerationKwh: env.solarGenerationKWh,
    gridAvailable: env.isGridAvailable,
    gridPricePerKwh: env.gridElectricityPrice,
    buildingLoads: [...loads.values()],
  };
}

/** Tipe göre toplanmış enerjiyi binalara geri paylaştırır: önce kritikler, grup içinde oransal. */
function allocate(env: Environment, result: HourlyResult) {
  const served = new Map<string, number>();
  for (const typeResult of result.buildingResults) {
    let remaining = typeResult.servedEnergyKwh;
    for (const critical of [true, false]) {
      const group = env.buildings.filter((b) => b.type === typeResult.buildingType && b.isCritical === critical);
      const demand = group.reduce((sum, b) => sum + b.demandKWh, 0);
      const supplied = Math.min(remaining, demand);
      for (const b of group) served.set(b.id, demand === 0 ? 0 : (supplied * b.demandKWh) / demand);
      remaining -= supplied;
    }
  }
  return env.buildings.map((b) => {
    const allocated = Math.min(served.get(b.id) ?? 0, b.demandKWh);
    // Motora yuvarlanmış talep gittiği için birkaç Wh'lik farklar "kesinti" sayılmaz
    const unserved = b.demandKWh - allocated < 0.01 ? 0 : b.demandKWh - allocated;
    return {
      buildingId: b.id,
      buildingName: b.name,
      type: b.type,
      requestedKWh: b.demandKWh,
      allocatedKWh: round(b.demandKWh - unserved),
      unservedKWh: round(unserved),
      isShedded: unserved > 0,
    };
  });
}

export function toDecision(body: SimulateStepBody, result: HourlyResult) {
  const { environment: env, strategy } = body;
  const notes = [
    `[Core Engine / ${strategy}] Talep ${round(result.demandKwh)} kWh, güneş ${round(result.solarAvailableKwh)} kWh, şebeke ${env.isGridAvailable ? 'aktif' : 'KESİK'}.`,
    `Kaynaklar: güneş ${round(result.solarToLoadKwh)} kWh, batarya ${round(result.batteryToLoadKwh)} kWh, şebeke ${round(result.gridToLoadKwh)} kWh.`,
    `Bataryaya ${round(result.solarToBatteryKwh)} kWh şarj edildi; maliyet ${round(result.cost)}.`,
  ];
  if (result.unservedEnergyKwh > 0) {
    notes.push(`UYARI: ${round(result.unservedEnergyKwh)} kWh talep karşılanamadı.`);
  }
  return {
    timestamp: env.timestamp,
    strategyUsed: strategy,
    totalDemandKWh: round(result.demandKwh),
    solarUsedKWh: round(result.solarToLoadKwh),
    batteryChargedKWh: round(result.solarToBatteryKwh),
    batteryDischargedKWh: round(result.batteryToLoadKwh),
    gridImportKWh: round(result.gridToLoadKwh),
    unservedEnergyKWh: round(result.unservedEnergyKwh),
    finalBatteryCapacityKWh: round(result.batterySocEndKwh),
    finalBatteryPercentage: Number(((result.batterySocEndKwh / env.battery.maxCapacityKWh) * 100).toFixed(1)),
    cost: round(result.cost),
    allocations: allocate(env, result),
    notes,
  };
}
