/**
 * Backend -> gerçek Java simülasyonu -> backend akışı. Önce engine:build çalışmış olmalıdır
 * (npm test bunu kendisi yapar). Girdi, Core Engine'in geliştirme CSV'lerinden okunur.
 */
import './test-env';
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { JavaProcessSimulationEngineClient } from '../src/services/java-engine.client';
import { SimulationInputService } from '../src/services/simulation-input.service';
import { DayValues } from '../src/repositories/simulation-data.repository';
import { BuildingType } from '../src/types/energy.types';
import { ScenarioCondition, SimulationEngineRequest } from '../src/types/simulation-contract';
import { parseCsv } from '../src/utils/csv';

const dataDir = path.resolve(__dirname, '../../src/main/resources/data');
const csv = (file: string): number[] =>
  parseCsv(fs.readFileSync(path.join(dataDir, file), 'utf-8')).map((r) => Number(r['value']));

async function devRequest(
  scenarioConditions: ScenarioCondition[] = [],
  scale = 1
): Promise<SimulationEngineRequest> {
  const inputs = new SimulationInputService({
    getDemandForDay: async () =>
      new Map(
        Object.values(BuildingType).map((type) => [
          type,
          csv(`dev/${type.toLowerCase()}.csv`).map((v) => v * scale),
        ])
      ),
    getSolarForDay: async () => csv('solar.csv'),
    getPriceProfile: async () => csv('price.csv'),
    findLatestCompleteDay: async () => '2026-01-01',
  });
  const { hourlyInputs } = await inputs.buildInputs({ criticalBuildings: [BuildingType.LABORATORY] });
  return {
    taskId: randomUUID(),
    requestedAt: new Date().toISOString(),
    batteryCapacityKwh: 100,
    initialBatterySocKwh: 50,
    criticalBuildings: [BuildingType.LABORATORY],
    scenarioConditions,
    smartStrategyConfig: { minimumReservePercent: 25, highPriceThreshold: 2.5, outageLookAheadHours: 3 },
    hourlyInputs,
  };
}

const engine = new JavaProcessSimulationEngineClient();

describe('Java simülasyon motoru entegrasyonu', () => {
  it('kesinti senaryosunda Basic ve Smart için 24 saatlik sonuç döner', async () => {
    const request = await devRequest([{ type: 'GRID_OUTAGE', startHour: 18, endHour: 20, factor: 1 }]);
    const response = await engine.run(request);

    assert.strictEqual(response.status, 'OK', response.errorMessage);
    assert.strictEqual(response.taskId, request.taskId);
    for (const strategy of [response.result!.basic, response.result!.smart]) {
      assert.strictEqual(strategy.hourlyResults.length, 24);
      assert.strictEqual(strategy.hourlyResults[18]!.gridToLoadKwh, 0);
      assert.strictEqual(strategy.hourlyResults[0]!.buildingResults.length, 4);
    }
  });

  it('simülasyonun reddettiği isteği ERROR yanıtı olarak iletir', async () => {
    const request = await devRequest();
    const response = await engine.run({ ...request, hourlyInputs: request.hourlyInputs.slice(0, 23) });

    assert.strictEqual(response.status, 'ERROR');
    assert.strictEqual(response.taskId, request.taskId);
    assert.match(response.errorMessage!, /24 hourly inputs/);
  });

  it('ondalıklı tüketim değerlerinde de sonuç üretir', async () => {
    for (const scale of [0.1, 1.37, 13.7, 97.3]) {
      const response = await engine.run(await devRequest([], scale));
      assert.strictEqual(response.status, 'OK', `scale=${scale}: ${response.errorMessage}`);
    }
  });

  it('Custom ayarlari sonucu degistirir', async () => {
    const request = await devRequest([
      {
        type: 'GRID_OUTAGE',
        startHour: 18,
        endHour: 20,
        factor: 1
      }
    ]);

    const response = await engine.run({
      ...request,
      customStrategyConfig: {
        minimumReservePercent: 0,
        highPriceThreshold: 0,
        outagePreparationHours: 0,
        useBatteryForHighPrice: true,
        prioritizeCriticalBuildings: true
      }
    });

    assert.strictEqual(response.status, 'OK');
    assert.ok(response.result?.custom);
    assert.strictEqual(response.result.custom.hourlyResults.length, 24);
    assert.strictEqual(response.result.custom.summary.unservedEnergyKwh, 325);
    assert.strictEqual(response.result.smart.summary.unservedEnergyKwh, 230);
  });
});
it('Smart grid charging works through the Java bridge', async () => {
  const request = await devRequest();

  const response = await engine.run({
    ...request,
    batteryCapacityKwh: 1000,
    initialBatterySocKwh: 250,
    smartStrategyConfig: {
      minimumReservePercent: 25,
      highPriceThreshold: 3,
      outageLookAheadHours: 3,
      gridChargingEnabled: true
    },
    hourlyInputs: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      demandKwh: hour === 18 ? 500 : 100,
      buildingLoads: [{
        buildingType: BuildingType.LABORATORY,
        critical: true,
        demandKwh: hour === 18 ? 500 : 100
      }],
      solarGenerationKwh: 0,
      gridAvailable: true,
      batteryAvailable: true,
      gridPricePerKwh: hour < 6 ? 1 : hour < 18 ? 2 : 4
    }))
  });

  assert.strictEqual(response.status, 'OK', response.errorMessage);

  const smart = response.result!.smart;

  assert.strictEqual(smart.hourlyResults[0]!.gridToBatteryKwh, 750);
  assert.strictEqual(smart.hourlyResults[0]!.cost, 850);
  assert.strictEqual(smart.hourlyResults[18]!.batteryToLoadKwh, 500);
  assert.strictEqual(smart.hourlyResults[18]!.gridToLoadKwh, 0);
  assert.strictEqual(response.result!.basic.hourlyResults[0]!.gridToBatteryKwh, 0);

  const totalGrid = smart.hourlyResults.reduce(
    (sum, h) => sum + h.gridToLoadKwh + (h.gridToBatteryKwh ?? 0), 0
  );

  assert.ok(Math.abs(smart.summary.gridUsageKwh - totalGrid) < 0.0001);
});
