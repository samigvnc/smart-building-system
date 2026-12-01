/**
 * Frontend'in (index.html) gönderdiği isteklerin birebir benzerleriyle HTTP testi.
 * Veritabanı bilinçli olarak erişilemez porta yönlendirilir: butonlar DB olmadan da çalışmalıdır.
 */
import './test-no-db';
import './test-env';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { createApp } from '../src/app';

let server: Server;
let base: string;

before(() => {
  server = createApp().listen(0);
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
});

const post = async (url: string, body: unknown) => {
  const res = await fetch(base + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
};

// index.html -> buildFourBuildings(): iki bina DORMITORY tipinde
const environment = (isGridAvailable: boolean, solar: number) => ({
  timestamp: new Date().toISOString(),
  solarGenerationKWh: solar,
  isGridAvailable,
  gridElectricityPrice: 0.18,
  priceThresholdCheap: 0.15,
  battery: { currentCapacityKWh: 60, maxCapacityKWh: 120, minReservePercent: 20 },
  buildings: [
    { id: 'bld-lab-01', name: 'Laboratuvar', type: 'LABORATORY', isCritical: true, demandKWh: 31 },
    { id: 'bld-lib-01', name: 'Merkez Kütüphane', type: 'LIBRARY', isCritical: true, demandKWh: 17 },
    { id: 'bld-dorm-01', name: 'Öğrenci Yurtları', type: 'DORMITORY', isCritical: false, demandKWh: 35 },
    { id: 'bld-caf-01', name: 'Yemekhane', type: 'DORMITORY', isCritical: false, demandKWh: 21 },
  ],
});

describe('Frontend uç noktaları', () => {
  for (const strategy of ['BASIC', 'SMART']) {
    it(`simulate-step ${strategy}: normal çalışmada tüm binalar beslenir`, async () => {
      const { status, json } = await post('/api/energy/simulate-step', { strategy, environment: environment(true, 85) });
      assert.strictEqual(status, 200, JSON.stringify(json));
      assert.strictEqual(json.persisted, false);
      assert.strictEqual(json.data.totalDemandKWh, 104);
      assert.strictEqual(json.data.solarUsedKWh, 85);
      assert.strictEqual(json.data.batteryDischargedKWh, 19);
      assert.strictEqual(json.data.allocations.length, 4);
      assert.ok(json.data.allocations.every((a: any) => !a.isShedded));
    });
  }

  it('simulate-step SMART: kesintide kritik binalar önceliklidir', async () => {
    // 10 güneş + 60 batarya = 70 kWh; kritik talep 48 kWh
    const { json } = await post('/api/energy/simulate-step', { strategy: 'SMART', environment: environment(false, 10) });
    const [lab, lib, dorm, cafe] = json.data.allocations;
    assert.strictEqual(lab.unservedKWh + lib.unservedKWh, 0);
    assert.ok(dorm.isShedded && cafe.isShedded);
    assert.strictEqual(json.data.unservedEnergyKWh, 34);
    assert.strictEqual(json.data.gridImportKWh, 0);
  });

  it('run-scenario: DB yokken CSV verisiyle rapor döner', async () => {
    const { status, json } = await post('/api/energy/run-scenario', {
      scenarioName: 'Deneme',
      durationHours: 24,
      gridOutageStartHour: 18,
      gridOutageDurationHours: 3,
      cloudyDayFactor: 0.85,
      batteryCapacityKWh: 120,
      initialBatteryKWh: 60,
      priceModel: 'TIME_OF_USE',
      saveToDatabase: false,
    });
    assert.strictEqual(status, 200, JSON.stringify(json));
    assert.strictEqual(json.dataSource, 'csv');
    assert.ok(json.report.summaryVerdict.length > 0);
    assert.ok(json.report.basicStrategyReport.totalElectricityCostUSD > 0);
    assert.ok(json.report.smartStrategyReport.totalElectricityCostUSD > 0);
  });

  it('kök adres arayüzü sunar', async () => {
    const res = await fetch(base + '/');
    assert.strictEqual(res.status, 200);
    assert.match(await res.text(), /api\/energy\/simulate-step/);
  });
});
