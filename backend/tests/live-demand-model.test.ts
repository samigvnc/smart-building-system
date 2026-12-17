/**
 * Standart tabanlı Türkiye Bina Enerji Talep Modeli birim testleri.
 * CIBSE TM46 / BEP-TR EUI, BDEW saatlik profiller, ISO 52016-1 HDD/CDD,
 * TS 825 yalıtım, ISO 25745-2 asansör, IEC 61851 EV şarjı ve EPİAŞ makro yük çarpanını doğrular.
 */
import './test-no-db';
import './test-env';
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  BUILDING_PROFILE_TYPES,
  BUILDING_PROFILES,
  buildBuildingPresetsResponse,
  recommendSystemScale,
} from '../src/live/building-profiles';
import {
  computeEpiasLoadMultiplier,
  LiveDemandModelService,
} from '../src/live/live-demand-model.service';
import { addDays } from '../src/live/time';

const model = new LiveDemandModelService();
const WEEKDAY = '2026-12-09'; // Çarşamba
const WEEKEND = '2026-12-13'; // Pazar
const flatTemp = (c: number) => new Array<number>(24).fill(c);

describe('LiveDemandModelService — Türkiye Dinamik Bina Talep Modeli', () => {
  it('sıcaklık 22°C üstüne çıkınca soğutma (CDD) yükü artar, konfor bandında (20°C) 0 olur', () => {
    const mild = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'COMMERCIAL', areaSqm: 10000, hvacSystem: 'AC_COOLING_GAS_HEATING' },
      temperaturesC: flatTemp(20),
    });
    const hot = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'COMMERCIAL', areaSqm: 10000, hvacSystem: 'AC_COOLING_GAS_HEATING' },
      temperaturesC: flatTemp(35),
    });

    assert.strictEqual(mild.breakdown.hvacKwh, 0);
    assert.ok(hot.breakdown.hvacKwh > 500, '35°C yaz gününde belirgin soğutma yükü oluşmalı');
    assert.ok(hot.breakdown.totalKwh > mild.breakdown.totalKwh);
  });

  it('soğuk kış gününde (-5°C) Isı Pompası, Doğalgaz+Klima sistemine göre çok daha fazla elektrik çeker', () => {
    const gas = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'RESIDENTIAL', areaSqm: 5000, hvacSystem: 'AC_COOLING_GAS_HEATING' },
      temperaturesC: flatTemp(-5),
    });
    const heatPump = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'RESIDENTIAL', areaSqm: 5000, hvacSystem: 'ELECTRIC_HEAT_PUMP' },
      temperaturesC: flatTemp(-5),
    });
    const natural = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'RESIDENTIAL', areaSqm: 5000, hvacSystem: 'NATURAL_VENTILATION' },
      temperaturesC: flatTemp(-5),
    });

    assert.ok(heatPump.breakdown.hvacKwh > gas.breakdown.hvacKwh * 4);
    assert.ok(gas.breakdown.hvacKwh > natural.breakdown.hvacKwh);
  });

  it('TS 825 yalıtım sınıfı (HIGH / MEDIUM / LOW) HVAC yükünü 0.75 / 1.00 / 1.35 oranında değiştirir', () => {
    const run = (insulationLevel: 'HIGH' | 'MEDIUM' | 'LOW') =>
      model.generate({
        date: WEEKDAY,
        buildingConfig: { type: 'OFFICE', areaSqm: 8000, hvacSystem: 'ELECTRIC_HEAT_PUMP', insulationLevel },
        temperaturesC: flatTemp(34),
      });

    const high = run('HIGH');
    const med = run('MEDIUM');
    const low = run('LOW');

    assert.ok(Math.abs(high.breakdown.hvacKwh / med.breakdown.hvacKwh - 0.75) < 0.01);
    assert.ok(Math.abs(low.breakdown.hvacKwh / med.breakdown.hvacKwh - 1.35) < 0.01);
  });

  it('ISO 25745-2 asansör ve 7/24 kritik altyapı hem tüketimi hem kritik yük payını artırır', () => {
    const plain = model.generate({
      date: WEEKDAY,
      buildingConfig: {
        type: 'OFFICE',
        areaSqm: 8000,
        hasElevator: false,
        elevatorCount: 0,
        hasCriticalInfra: false,
      },
      temperaturesC: flatTemp(20),
    });
    const equipped = model.generate({
      date: WEEKDAY,
      buildingConfig: {
        type: 'OFFICE',
        areaSqm: 8000,
        hasElevator: true,
        elevatorCount: 4,
        hasCriticalInfra: true,
      },
      temperaturesC: flatTemp(20),
    });

    assert.strictEqual(plain.breakdown.elevatorKwh, 0);
    assert.strictEqual(plain.breakdown.criticalInfraKwh, 0);
    assert.ok(equipped.breakdown.elevatorKwh > 60, '4 asansör günlük ~72 kWh eklemeli');
    assert.ok(equipped.breakdown.criticalInfraKwh >= 190, '8.000 m² için 8 kW * 24h = 192 kWh kritik altyapı');
    assert.ok(equipped.breakdown.criticalSharePercent > plain.breakdown.criticalSharePercent + 15);
  });

  it('IEC 61851 EV şarjı konutta akşam (18–23), ofiste gündüz (09–17) pik oluşturur', () => {
    const resNoEv = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'RESIDENTIAL', areaSqm: 5000, evChargerCount: 0 },
      temperaturesC: flatTemp(20),
    });
    const resEv = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'RESIDENTIAL', areaSqm: 5000, evChargerCount: 5 },
      temperaturesC: flatTemp(20),
    });
    const offNoEv = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'OFFICE', areaSqm: 5000, evChargerCount: 0 },
      temperaturesC: flatTemp(20),
    });
    const offEv = model.generate({
      date: WEEKDAY,
      buildingConfig: { type: 'OFFICE', areaSqm: 5000, evChargerCount: 5 },
      temperaturesC: flatTemp(20),
    });

    const resEveningDelta = resEv.hourlyTotalKwh[20]! - resNoEv.hourlyTotalKwh[20]!;
    const resMiddayDelta = resEv.hourlyTotalKwh[11]! - resNoEv.hourlyTotalKwh[11]!;
    assert.ok(resEveningDelta > resMiddayDelta * 5, 'Konutta EV şarjı akşam belirgin yüksek olmalı');

    const offMiddayDelta = offEv.hourlyTotalKwh[11]! - offNoEv.hourlyTotalKwh[11]!;
    const offEveningDelta = offEv.hourlyTotalKwh[20]! - offNoEv.hourlyTotalKwh[20]!;
    assert.ok(offMiddayDelta > 10 && offEveningDelta === 0, 'Ofiste EV şarjı gündüz mesai saatlerinde olmalı');
  });

  it('hafta sonu ofis talebi düşerken konut talebi artar', () => {
    const offWeekday = model.generate({ date: WEEKDAY, buildingConfig: { type: 'OFFICE', areaSqm: 8000 }, temperaturesC: flatTemp(20) });
    const offWeekend = model.generate({ date: WEEKEND, buildingConfig: { type: 'OFFICE', areaSqm: 8000 }, temperaturesC: flatTemp(20) });
    assert.ok(offWeekend.breakdown.baseKwh < offWeekday.breakdown.baseKwh * 0.6);

    const resWeekday = model.generate({ date: WEEKDAY, buildingConfig: { type: 'RESIDENTIAL', areaSqm: 5000 }, temperaturesC: flatTemp(20) });
    const resWeekend = model.generate({ date: WEEKEND, buildingConfig: { type: 'RESIDENTIAL', areaSqm: 5000 }, temperaturesC: flatTemp(20) });
    assert.ok(resWeekend.breakdown.baseKwh > resWeekday.breakdown.baseKwh);
  });

  it('yıllık 365 günlük taban kapanışı tüm 5 bina tipinde CIBSE TM46 hedef EUI değerine yakınsar', () => {
    for (const type of BUILDING_PROFILE_TYPES) {
      const profile = BUILDING_PROFILES[type];
      let annualBaseKwh = 0;
      let cur = '2026-01-01';
      for (let i = 0; i < 365; i++) {
        const res = model.generate({
          date: cur,
          buildingConfig: { type, areaSqm: 1000, hasElevator: false, evChargerCount: 0, hasCriticalInfra: false },
          temperaturesC: flatTemp(20),
        });
        annualBaseKwh += res.breakdown.baseKwh;
        cur = addDays(cur, 1);
      }
      const realizedEui = annualBaseKwh / 1000;
      const relError = Math.abs(realizedEui - profile.euiKwhPerSqmYear) / profile.euiKwhPerSqmYear;
      assert.ok(
        relError < 0.015,
        `${type}: yıllık EUI ${realizedEui.toFixed(2)} hedef ${profile.euiKwhPerSqmYear} ile örtüşmeli (sapma ${(relError * 100).toFixed(2)}%)`
      );
    }
  });

  it('EPİAŞ ulusal yük çarpanı [0.85, 1.15] sınırlarında kalır, veri yoksa 1.0 döner', () => {
    assert.strictEqual(computeEpiasLoadMultiplier(undefined), 1.0);
    assert.strictEqual(computeEpiasLoadMultiplier([]), 1.0);
    assert.strictEqual(computeEpiasLoadMultiplier(new Array(24).fill(38000)), 1.0);
    assert.ok(computeEpiasLoadMultiplier(new Array(24).fill(28000)) < 0.95);
    assert.ok(computeEpiasLoadMultiplier(new Array(24).fill(48000)) > 1.05);
    assert.strictEqual(computeEpiasLoadMultiplier(new Array(24).fill(90000)), 1.15);
    assert.strictEqual(computeEpiasLoadMultiplier(new Array(24).fill(5000)), 0.85);
  });

  it('building-presets yanıtı 5 bina tipi ve kullanıcı dostu "Nasıl Hesaplıyoruz?" metodolojisi döner', () => {
    const presets = buildBuildingPresetsResponse();
    assert.strictEqual(presets.buildingTypes.length, 5);
    assert.strictEqual(presets.methodology.steps.length, 4);
    assert.ok(presets.methodology.standards.length >= 7);
    const serialized = JSON.stringify(presets.methodology).toLowerCase();
    assert.ok(!serialized.includes('hoca') && !serialized.includes('jüri') && !serialized.includes('ödev'));
    assert.deepStrictEqual(recommendSystemScale(10000), { solarKwp: 500, batteryCapacityKwh: 2000 });
  });
});
