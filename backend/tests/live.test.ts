/**
 * Canlı mod: EPİAŞ/hava ayrıştırma, karbon, talep günü seçimi ve gerçek Java motoruyla 24 saatlik plan.
 * Ağ ve veritabanı kullanılmaz (sahte fetch ve bellek içi depo). Yanıt biçimleri EPİAŞ dokümanındandır.
 */
import './test-no-db';
import './test-env';
import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../src/app';
import { computeCarbon } from '../src/live/carbon';
import { DemandProfileService, pickSimilarDays, seasonalDistance } from '../src/live/demand-profile.service';
import { EpiasClient, OutageRecord, recordInstant } from '../src/live/epias.client';
import { InMemoryLiveDataRepository } from '../src/live/live-data.repository';
import { listLocationsResponse, resolveLocation } from '../src/live/locations';
import { matchesLocation, toHourWindow } from '../src/live/outage';
import { deriveSmartConfig, LivePlanService, percentile } from '../src/live/live-plan.service';
import { LiveStatusService } from '../src/live/live-status.service';
import { LiveSyncService } from '../src/live/live-sync.service';
import { hourInstant, trDateString, trHour } from '../src/live/time';
import { WeatherClient } from '../src/live/weather.client';
import { JavaProcessSimulationEngineClient } from '../src/services/java-engine.client';
import { BuildingType } from '../src/types/energy.types';
import { parseCsv } from '../src/utils/csv';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const DATE = '2026-12-09';
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

const ptfBody = {
  items: Array.from({ length: 24 }, (_, h) => ({
    date: `${DATE}T${hh(h)}:00+03:00`,
    hour: hh(h),
    price: h >= 17 && h <= 21 ? 3200 : 1800,
    priceUsd: 50,
    priceEur: 45,
  })),
};
const genBody = (upTo: number) => ({
  items: Array.from({ length: upTo + 1 }, (_, h) => ({
    date: `${DATE}T${hh(h)}:00+03:00`,
    hour: hh(h),
    lignite: 6000,
    naturalGas: 5000,
    wind: 3000,
    sun: h >= 8 && h <= 16 ? 2000 : 0,
    dammedHydro: 4000,
    importExport: -200,
    total: 20000,
  })),
});
const lepBody = {
  items: Array.from({ length: 24 }, (_, h) => ({
    date: `${DATE}T${hh(h)}:00+03:00`,
    hour: hh(h),
    lep: 38000,
  })),
};
const weatherBody = {
  hourly: {
    time: Array.from({ length: 24 }, (_, h) => `${DATE}T${hh(h)}`),
    cloud_cover: Array.from({ length: 24 }, () => 60),
    shortwave_radiation: Array.from({ length: 24 }, (_, h) => (h >= 7 && h <= 17 ? 300 : 0)),
    temperature_2m: Array.from({ length: 24 }, () => 11),
  },
};

describe('Karbon hesabı', () => {
  it('kaynak payına göre yoğunluk ve yenilenebilir oranı üretir', () => {
    const r = computeCarbon({ lignite: 1000, wind: 1000 })!;
    assert.ok(Math.abs(r.kgPerKwh - 0.55) < 1e-9);
    assert.strictEqual(r.renewableSharePercent, 50);
  });

  it('ihracat salım sayılmaz, ithalat sayılır', () => {
    assert.strictEqual(computeCarbon({ wind: 1000, importExport: -500 })!.kgPerKwh, 0);
    assert.ok(computeCarbon({ wind: 1000, importExport: 1000 })!.kgPerKwh > 0.2);
  });

  it('bilinmeyen kaynağı işaretler, boş karışımda null döner', () => {
    assert.deepStrictEqual(computeCarbon({ wind: 10, newFuel: 10 })!.unknownSources, ['newFuel']);
    assert.strictEqual(computeCarbon({}), null);
  });
});

describe('EPİAŞ istemcisi', () => {
  const config = { username: 'u', password: 'p', authUrl: 'https://auth.test', apiBase: 'https://api.test' };

  it('TGT alır, PTF ve üretim karışımını ayrıştırır, TGT yeniden kullanılır', async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url.endsWith('/cas/v1/tickets')) return new Response('TGT-abc', { status: 201 });
      assert.strictEqual((init!.headers as Record<string, string>)['TGT'], 'TGT-abc');
      if (url.includes('/mcp')) return json(ptfBody);
      if (url.includes('/load-estimation-plan')) return json(lepBody);
      return json(genBody(10));
    }) as unknown as typeof fetch;

    const client = new EpiasClient(config, fetchFn);
    const prices = await client.fetchPrices(DATE);
    const gen = await client.fetchGenerationMix(DATE);
    const lep = await client.fetchLoadEstimationPlan(DATE);

    assert.strictEqual(prices.length, 24);
    assert.strictEqual(prices[18]!.ptfTlPerMwh, 3200);
    assert.strictEqual(prices[18]!.time.toISOString(), hourInstant(DATE, 18).toISOString());
    assert.strictEqual(gen.length, 11);
    assert.strictEqual(gen[10]!.mix['sun'], 2000);
    assert.strictEqual(lep.length, 24);
    assert.strictEqual(lep[12]!.loadMwh, 38000);
    assert.strictEqual(calls.filter((c) => c.endsWith('/tickets')).length, 1);
  });

  it('geçersiz TGT (yönlendirme) gelirse bir kez yenileyip tekrar dener', async () => {
    let tickets = 0;
    let apiCalls = 0;
    const fetchFn = (async (url: string) => {
      if (url.endsWith('/tickets')) return new Response(`TGT-${++tickets}`, { status: 201 });
      return ++apiCalls === 1 ? new Response(null, { status: 302 }) : json(ptfBody);
    }) as unknown as typeof fetch;

    const prices = await new EpiasClient(config, fetchFn).fetchPrices(DATE);
    assert.strictEqual(prices.length, 24);
    assert.strictEqual(tickets, 2);
  });

  it('kullanıcı bilgisi yoksa ağa çıkmadan 503 verir; girişte hata olursa 502', async () => {
    const never = (async () => assert.fail('ağa çıkılmamalı')) as unknown as typeof fetch;
    await assert.rejects(new EpiasClient({ ...config, username: '' }, never).fetchPrices(DATE), { statusCode: 503 });

    const denied = (async () => new Response('no', { status: 401 })) as unknown as typeof fetch;
    await assert.rejects(new EpiasClient(config, denied).fetchPrices(DATE), { statusCode: 502 });
  });

  it('kayıt zamanını date veya hour alanından bulur', () => {
    assert.strictEqual(recordInstant({ date: `${DATE}T05:00:00+03:00` })!.toISOString(), hourInstant(DATE, 5).toISOString());
    assert.strictEqual(recordInstant({ date: `${DATE}T00:00:00+03:00`, hour: '07:00' })!.toISOString(), hourInstant(DATE, 7).toISOString());
    assert.strictEqual(recordInstant({ hour: '07:00' }), null);
  });
});

describe('Hava istemcisi ve senkronizasyon', () => {
  const weather = () =>
    new WeatherClient(
      { baseUrl: 'https://weather.test/v1/forecast', lat: 37.97, lon: 28.75 },
      (async () => json(weatherBody)) as unknown as typeof fetch
    );

  it('saatlik ışınımı ayrıştırır', async () => {
    const rows = await weather().fetchDay(DATE);
    assert.strictEqual(rows.length, 24);
    assert.strictEqual(rows[12]!.ghiWm2, 300);
    assert.strictEqual(rows[0]!.ghiWm2, 0);
  });

  it('EPİAŞ hesabı yokken hava yine kaydedilir, biri çökse diğerleri etkilenmez', async () => {
    const repo = new InMemoryLiveDataRepository();
    const epias = new EpiasClient({ username: '', password: '', authUrl: '', apiBase: '' });
    const report = await new LiveSyncService(epias, weather(), repo).syncDay(DATE);
    assert.strictEqual(report.price.status, 'skipped');
    assert.strictEqual(report.weather.status, 'ok');
    assert.strictEqual((await repo.getDay(DATE)).ghiWm2[12], 300);

    const failing = new WeatherClient({ baseUrl: 'https://weather.test', lat: 0, lon: 0 }, (async () =>
      new Response('x', { status: 500 })) as unknown as typeof fetch);
    const ok = new EpiasClient(
      { username: 'u', password: 'p', authUrl: 'https://a', apiBase: 'https://b' },
      (async (url: string) =>
        url.endsWith('/tickets') ? new Response('TGT-1', { status: 201 }) : json(ptfBody)) as unknown as typeof fetch
    );
    const second = await new LiveSyncService(ok, failing, new InMemoryLiveDataRepository()).syncDay(DATE);
    assert.strictEqual(second.price.status, 'ok');
    assert.strictEqual(second.weather.status, 'error');
  });
});

describe('Talep günü seçimi', () => {
  it('aynı gün tipinden, mevsimsel olarak en yakın günleri seçer', () => {
    // 2026-12-09 Çarşamba (hafta içi)
    const picked = pickSimilarDays('2026-12-09', ['2017-12-06', '2017-12-10', '2017-07-05', '2017-12-13', '2017-01-04'], 2);
    assert.deepStrictEqual(picked, ['2017-12-06', '2017-12-13']);
  });

  it('yıl sınırında dairesel mesafe kullanır', () => {
    assert.ok(seasonalDistance('2026-12-30', '2017-01-02') < 10);
  });

  it('hafta sonu hedefinde hafta sonu günlerini tercih eder', () => {
    // 2026-12-12 Cumartesi
    assert.deepStrictEqual(pickSimilarDays('2026-12-12', ['2017-12-09', '2017-12-11', '2017-12-10'], 2), ['2017-12-10', '2017-12-09']);
  });
});

describe('Kesintiler', () => {
  const rec = (province: string, district: string | null) => ({ province, district });

  it('konuma göre süzer (Türkçe büyük/küçük harf duyarsız)', () => {
    assert.ok(matchesLocation(rec('AYDIN', 'Buharkent'), 'AYDIN', 'BUHARKENT'));
    assert.ok(matchesLocation(rec('Aydın', null), 'AYDIN', 'BUHARKENT')); // ilçe yok: il geneli
    assert.ok(!matchesLocation(rec('AYDIN', 'Nazilli'), 'AYDIN', 'BUHARKENT'));
    assert.ok(!matchesLocation(rec('MANİSA', 'Salihli'), 'AYDIN', 'BUHARKENT'));
    assert.ok(matchesLocation(rec('AYDIN', 'Nazilli'), 'AYDIN', '')); // ilçe süzgeci kapalı
  });

  it('kesintinin o güne düşen saat aralığını bulur', () => {
    const t = (iso: string) => new Date(iso);
    assert.deepStrictEqual(toHourWindow(t(`${DATE}T09:00:00+03:00`), t(`${DATE}T15:00:00+03:00`), DATE), { startHour: 9, endHour: 14 });
    assert.deepStrictEqual(toHourWindow(t(`${DATE}T09:40:00+03:00`), t(`${DATE}T17:30:00+03:00`), DATE), { startHour: 9, endHour: 17 });
    assert.deepStrictEqual(toHourWindow(t('2026-12-08T22:00:00+03:00'), t(`${DATE}T02:00:00+03:00`), DATE), { startHour: 0, endHour: 1 });
    assert.deepStrictEqual(toHourWindow(t(`${DATE}T20:00:00+03:00`), t('2026-12-10T03:00:00+03:00'), DATE), { startHour: 20, endHour: 23 });
    assert.strictEqual(toHourWindow(t('2026-12-08T10:00:00+03:00'), t('2026-12-08T12:00:00+03:00'), DATE), null);
  });

  it('EPİAŞ yanıtını ayrıştırır, senkronizasyon tüm illeri kaydeder ve okuma konuma göre süzer', async () => {
    const item = (id: number, province: string, district: string) => ({
      id,
      province,
      district,
      startTime: `${DATE}T09:00:00+03:00`,
      endTime: `${DATE}T15:00:00+03:00`,
      reason: 'Bakım',
      effectedSubscribers: 100,
    });
    const fetchFn = (async (url: string) => {
      if (url.endsWith('/tickets')) return new Response('TGT-1', { status: 201 });
      if (url.includes('unplanned')) return json({ items: [] });
      if (url.includes('planned')) return json({ items: [item(1, 'MANİSA', 'Alaşehir'), item(2, 'MANİSA', 'Salihli'), item(3, 'İZMİR', 'Bornova')] });
      return json({ items: [] });
    }) as unknown as typeof fetch;
    const epias = new EpiasClient({ username: 'u', password: 'p', authUrl: 'https://a', apiBase: 'https://b' }, fetchFn);
    const all = await epias.fetchOutages('planned', DATE);
    assert.strictEqual(all.length, 3);

    const repo = new InMemoryLiveDataRepository();
    const weather = new WeatherClient({ baseUrl: 'https://w', lat: 0, lon: 0 }, (async () => json(weatherBody)) as unknown as typeof fetch);
    const report = await new LiveSyncService(epias, weather, repo).syncDay(DATE);
    assert.strictEqual(report.outages.rows, 3);
    assert.strictEqual((await repo.getOutages(DATE, { province: 'MANİSA', district: 'ALAŞEHİR' })).length, 1);
    assert.strictEqual((await repo.getOutages(DATE, { province: 'MANİSA', district: 'ALAŞEHİR' }))[0]!.district, 'Alaşehir');
    assert.strictEqual((await repo.getOutages(DATE, { province: 'İZMİR', district: '' }))[0]!.district, 'Bornova');
  });
});

describe('Canlı plan (gerçek Java motoruyla)', () => {
  const dataDir = path.resolve(__dirname, '../../src/main/resources/data');
  const csv = (file: string): number[] =>
    parseCsv(fs.readFileSync(path.join(dataDir, file), 'utf-8')).map((r) => Number(r['value']));

  const demandRepo = {
    getDemandForDay: async () => new Map(Object.values(BuildingType).map((t) => [t, csv(`dev/${t.toLowerCase()}.csv`)])),
    getSolarForDay: async () => [],
    getPriceProfile: async () => csv('price.csv'),
    findLatestCompleteDay: async () => null,
  };
  const demand = new DemandProfileService({ listCompleteDays: async () => ['2017-12-06', '2017-12-13'] }, demandRepo, undefined, 2);

  const config = {
    solarKwp: 500,
    solarPerformanceRatio: 0.8,
    batteryCapacityKwh: 1000,
    criticalBuildings: [BuildingType.LABORATORY],
    minimumReservePercent: 25,
    outageLookAheadHours: 3,
  };

  const filled = async (publishedUpTo: number) => {
    const repo = new InMemoryLiveDataRepository(() => new Date(hourInstant(DATE, 13).getTime()));
    const epias = new EpiasClient(
      { username: 'u', password: 'p', authUrl: 'https://a', apiBase: 'https://b' },
      (async (url: string) =>
        url.endsWith('/tickets')
          ? new Response('TGT-1', { status: 201 })
          : json(url.includes('/mcp') ? ptfBody : genBody(publishedUpTo))) as unknown as typeof fetch
    );
    const weather = new WeatherClient({ baseUrl: 'https://w', lat: 0, lon: 0 }, (async () => json(weatherBody)) as unknown as typeof fetch);
    await new LiveSyncService(epias, weather, repo).syncDay(DATE);
    return repo;
  };

  const service = (repo: InMemoryLiveDataRepository) =>
    new LivePlanService(new JavaProcessSimulationEngineClient(), repo, demand, async () => csv('price.csv'), config);

  it('gerçek fiyat, karbon ve hava ile 24 saatlik plan, maliyet ve CO2 üretir', async () => {
    const now = new Date(hourInstant(DATE, 14).getTime() + 5 * 60000);
    const plan = await service(await filled(12)).plan({ date: DATE, now, batteryCapacityKwh: 100 });

    assert.strictEqual(plan.mode, 'live');
    assert.strictEqual(plan.hours.length, 24);
    assert.strictEqual(plan.sources.realPriceHours, 24);
    assert.strictEqual(plan.sources.realCarbonHours, 13);
    assert.strictEqual(plan.hours[18]!.priceTlPerKwh, 3.2);
    assert.strictEqual(plan.hours[20]!.carbonKind, 'estimated');
    assert.strictEqual(plan.demandProfile.kind, 'physical-model');
    assert.strictEqual(plan.demandProfile.buildingConfig.type, 'COMMERCIAL');
    assert.ok(plan.demandProfile.breakdown.totalKwh > 0);
    assert.ok(plan.basic.costTl > 0 && plan.basic.co2Kg > 0);
    // Not: Smart'ın Basic'ten ucuz olması garanti değildir (strateji Java'dadır); burada yalnızca tutarlılık denetlenir.
    assert.ok(plan.smart.costTl > 0 && plan.smart.co2Kg > 0);
    assert.strictEqual(plan.savings.costTl, Number((plan.basic.costTl - plan.smart.costTl).toFixed(2)));
    assert.strictEqual(plan.recommendation!.hour, 14);
    // Fiyat 19 saat 1.8, 5 saat 3.2: 75. yüzdelik tabana eşit olduğundan eşik ortadadır
    assert.strictEqual(plan.strategyConfig.highPriceThreshold, 2.5);
  });

  it('geçmiş gün gerçekleşmiş olarak işaretlenir, gelecek gün reddedilir', async () => {
    const repo = await filled(23);
    const now = new Date(hourInstant('2026-12-10', 10).getTime());
    assert.strictEqual((await service(repo).plan({ date: DATE, now })).mode, 'realized');
    await assert.rejects(service(repo).plan({ date: '2026-12-11', now }), { statusCode: 400 });
  });

  it('hava verisi yoksa açıklayıcı 503 verir; PTF yoksa tarifeye düşer', async () => {
    const now = new Date(hourInstant(DATE, 9).getTime());
    await assert.rejects(service(new InMemoryLiveDataRepository()).plan({ date: DATE, now }), { statusCode: 503 });

    const repo = new InMemoryLiveDataRepository();
    await repo.saveWeather(
      weatherBody.hourly.time.map((_, h) => ({ time: hourInstant(DATE, h), cloudCoverPercent: 50, ghiWm2: 200, temperatureC: 10 }))
    );
    const plan = await service(repo).plan({ date: DATE, now: new Date(hourInstant(DATE, 9).getTime()) });
    assert.strictEqual(plan.sources.realPriceHours, 0);
    assert.ok(plan.hours.every((h) => h.priceKind === 'fallback'));
  });


  it('EPİAŞ kesintisi ve elle kesinti plana kesinti senaryosu olarak girer', async () => {
    const repo = await filled(23);
    const outage: OutageRecord = {
      kind: 'planned', epiasId: 1, province: 'MANİSA', district: 'Alaşehir',
      start: new Date(`${DATE}T18:00:00+03:00`), end: new Date(`${DATE}T21:00:00+03:00`),
      reason: 'Bakım', affectedSubscribers: 50,
    };
    await repo.saveOutages([outage]);
    const now = new Date(hourInstant('2026-12-10', 1).getTime());
    const plain = await service(await filled(23)).plan({ date: DATE, now, batteryCapacityKwh: 100 });
    const withOutage = await service(repo).plan({ date: DATE, now, batteryCapacityKwh: 100 });
    assert.strictEqual(plain.outages.length, 0);
    assert.deepStrictEqual(withOutage.outages.map((o) => [o.source, o.startHour, o.endHour]), [['epias', 18, 20]]);
    assert.strictEqual(withOutage.hours[19]!.smartGridKwh, 0);
    assert.strictEqual(withOutage.hours[19]!.basicGridKwh, 0);
    assert.ok(withOutage.smart.unservedKwh > 0 || withOutage.basic.unservedKwh > 0, 'kesintide karşılanamayan enerji oluşmalı');

    const manual = await service(await filled(23)).plan({ date: DATE, now, outage: { startHour: 10, durationHours: 2 } });
    assert.deepStrictEqual(manual.outages.map((o) => [o.source, o.startHour, o.endHour]), [['manual', 10, 11]]);
  });

  it('applies battery power limits and reports energy losses', async () => {
    const repo = await filled(23);

    const batteryConfig = {
      maxChargePowerKw: 10,
      maxDischargePowerKw: 10,
      chargeEfficiency: 0.95,
      dischargeEfficiency: 0.95,
    };

    const plan = await service(repo).plan({
      date: DATE,
      now: new Date(hourInstant(DATE, 14).getTime()),
      batteryCapacityKwh: 100,
      initialSocPercent: 50,
      batteryConfig,
      outage: { startHour: 0, durationHours: 2 },
    });

    assert.deepStrictEqual(plan.battery.config, batteryConfig);

    for (const hour of [...plan.hours, ...plan.custom.hours]) {
      assert.ok(hour.solarToBatteryKwh + hour.gridToBatteryKwh <= 10.01);
      assert.ok(hour.batteryToLoadKwh <= 10.01);
      assert.ok(hour.batteryLossKwh >= 0);
      assert.ok(hour.batterySocKwh >= 0);
      assert.ok(hour.batterySocKwh <= 100);
    }

    const smartLoss = plan.hours.reduce(
      (total, hour) => total + hour.batteryLossKwh, 0
    );

    assert.ok(Math.abs(smartLoss - plan.smart.totalBatteryLossKwh) < 0.14);

    for (const strategy of [plan.basic, plan.smart, plan.custom]) {
      assert.ok(strategy.totalBatteryLossKwh >= 0);
    }

    assert.ok(plan.basic.totalBatteryLossKwh > 0);
  });

  it('Custom strategy uses Java and respects critical building priority', async () => {
    const repo = await filled(23);
    const options = {
      date: DATE,
      now: new Date(hourInstant(DATE, 14).getTime()),
      batteryCapacityKwh: 10,
      initialSocPercent: 50,
      outage: { startHour: 0, durationHours: 2 },
      customStrategyConfig: {
        minimumReservePercent: 25,
        highPriceThreshold: 2.5,
        outagePreparationHours: 3,
        useBatteryForHighPrice: true,
        prioritizeCriticalBuildings: true,
      },
    };

    const prioritized = await service(repo).plan(options);

    const proportional = await service(repo).plan({
      ...options,
      customStrategyConfig: {
        ...options.customStrategyConfig,
        prioritizeCriticalBuildings: false,
      },
    });

    assert.strictEqual(prioritized.custom.hours.length, 24);
    assert.strictEqual(prioritized.custom.hours[0]!.customGridKwh, 0);

    const critical = prioritized.custom.hours[0]!.buildingResults.find(
      (b) => b.buildingType === BuildingType.LABORATORY
    )!;

    const normal = proportional.custom.hours[0]!.buildingResults.find(
      (b) => b.buildingType === BuildingType.LABORATORY
    )!;

    assert.ok(critical.servedEnergyKwh > normal.servedEnergyKwh);
  });

  it('durum kartları şu anki saati ve en son yayınlanmış karışımı verir', async () => {
    const now = new Date(hourInstant(DATE, 14).getTime() + 60000);
    const repo = await filled(12);
    const s = await new LiveStatusService(repo).status(now);
    assert.strictEqual(s.hour, 14);
    assert.strictEqual(s.price.kind, 'real');
    assert.strictEqual(s.carbon.asOfHour, 12);
    assert.strictEqual(s.stale, false);
    assert.ok(s.solar.forecastKwhToday! > 0);
  });

  it('çoklu lokasyon: farklı şehirlerin hava verisi izole edilir ve kesinti konuma göre filtrelenir', async () => {
    const now = new Date(hourInstant(DATE, 14).getTime() + 60000);
    const repo = await filled(23);

    // Antalya: çok güneşli (700 W/m2), Trabzon: yoğun bulutlu (50 W/m2)
    await repo.saveWeather(
      Array.from({ length: 24 }, (_, h) => ({
        time: hourInstant(DATE, h),
        cloudCoverPercent: 10,
        ghiWm2: h >= 7 && h <= 17 ? 700 : 0,
        temperatureC: 24,
      })),
      'antalya'
    );
    await repo.saveWeather(
      Array.from({ length: 24 }, (_, h) => ({
        time: hourInstant(DATE, h),
        cloudCoverPercent: 95,
        ghiWm2: h >= 7 && h <= 17 ? 50 : 0,
        temperatureC: 8,
      })),
      'trabzon'
    );

    // Yalnızca Manisa/Alaşehir'de EPİAŞ kesintisi var
    await repo.saveOutages([
      {
        kind: 'planned',
        epiasId: 99,
        province: 'MANİSA',
        district: 'Alaşehir',
        start: new Date(`${DATE}T18:00:00+03:00`),
        end: new Date(`${DATE}T21:00:00+03:00`),
        reason: 'Hat Bakımı',
        affectedSubscribers: 120,
      },
    ]);

    const svc = service(repo);
    const antalyaPlan = await svc.plan({ date: DATE, now, locationId: 'antalya', batteryCapacityKwh: 500 });
    const trabzonPlan = await svc.plan({ date: DATE, now, locationId: 'trabzon', batteryCapacityKwh: 500 });
    const manisaPlan = await svc.plan({ date: DATE, now, locationId: 'manisa-alasehir', batteryCapacityKwh: 500 });

    assert.strictEqual(antalyaPlan.location.id, 'antalya');
    assert.strictEqual(trabzonPlan.location.id, 'trabzon');
    assert.ok(antalyaPlan.weather.forecastSolarKwh > trabzonPlan.weather.forecastSolarKwh * 5);

    assert.strictEqual(manisaPlan.outages.length, 1);
    assert.strictEqual(manisaPlan.outageCoverage.status, 'active');
    assert.strictEqual(antalyaPlan.outages.length, 0);
    assert.strictEqual(antalyaPlan.outageCoverage.status, 'no_outages_reported');
  });

  it('on-demand Open-Meteo: seçilen şehir için eksik hava verisini çekip önbellekler', async () => {
    const now = new Date(hourInstant(DATE, 14).getTime());
    const repo = new InMemoryLiveDataRepository(() => now);
    await repo.savePrices(
      ptfBody.items.map((item, h) => ({ time: hourInstant(DATE, h), ptfTlPerMwh: item.price }))
    );

    const requestedUrls: string[] = [];
    const weather = new WeatherClient(
      { baseUrl: 'https://weather.test/v1/forecast', lat: 38.35, lon: 28.52 },
      (async (url: string) => {
        requestedUrls.push(url);
        return json({
          hourly: {
            time: Array.from({ length: 24 }, (_, h) => `${DATE}T${hh(h)}`),
            cloud_cover: Array.from({ length: 24 }, () => 15),
            shortwave_radiation: Array.from({ length: 24 }, (_, h) => (h >= 7 && h <= 17 ? 550 : 0)),
            temperature_2m: Array.from({ length: 24 }, () => 21),
          },
        });
      }) as unknown as typeof fetch
    );
    const epias = new EpiasClient({ username: '', password: '', authUrl: '', apiBase: '' });
    const sync = new LiveSyncService(epias, weather, repo);
    const ensureWeather = (d: string, loc: Parameters<LiveSyncService['ensureWeather']>[1], opts?: { now?: Date }) =>
      sync.ensureWeather(d, loc, opts);

    const planSvc = new LivePlanService(
      new JavaProcessSimulationEngineClient(),
      repo,
      demand,
      async () => csv('price.csv'),
      config,
      ensureWeather
    );

    // 1. istek: Antalya verisi yok -> Open-Meteo'dan Antalya koordinatlarıyla (36.89, 30.71) çekilir
    const first = await planSvc.plan({ date: DATE, now, locationId: 'antalya', batteryCapacityKwh: 200 });
    assert.strictEqual(requestedUrls.length, 1);
    assert.ok(requestedUrls[0]!.includes('latitude=36.89'));
    assert.ok(requestedUrls[0]!.includes('longitude=30.71'));
    assert.strictEqual(first.location.id, 'antalya');
    assert.ok(first.weather.forecastSolarKwh > 0);

    // 2. istek: aynı gün içinde TTL dolmadan önbellekten gelir (yeni ağ isteği olmaz)
    const statusSvc = new LiveStatusService(repo, ensureWeather);
    const st = await statusSvc.status(now, { locationId: 'antalya' });
    assert.strictEqual(requestedUrls.length, 1);
    assert.strictEqual(st.location.id, 'antalya');
    assert.strictEqual(st.weather.temperatureC, 21);
  });

  it('özel koordinat (custom location) ve il bilgisi yokken outageCoverage = no_province çalışır', async () => {
    const now = new Date(hourInstant(DATE, 14).getTime());
    const repo = new InMemoryLiveDataRepository(() => now);
    const customLoc = resolveLocation({ location: { name: 'Özel Saha', lat: 37.1234, lon: 33.5678 } });
    assert.strictEqual(customLoc.isCustom, true);
    assert.strictEqual(customLoc.id, 'custom:37.123,33.568');

    await repo.saveWeather(
      Array.from({ length: 24 }, (_, h) => ({
        time: hourInstant(DATE, h),
        cloudCoverPercent: 20,
        ghiWm2: h >= 8 && h <= 16 ? 400 : 0,
        temperatureC: 16,
      })),
      customLoc.id
    );

    const plan = await service(repo).plan({
      date: DATE,
      now,
      location: { name: 'Özel Saha', lat: 37.1234, lon: 33.5678 },
      batteryCapacityKwh: 200,
    });
    assert.strictEqual(plan.location.name, 'Özel Saha');
    assert.strictEqual(plan.location.isCustom, true);
    assert.strictEqual(plan.outageCoverage.status, 'no_province');
  });

  it('buildingConfig (Hastane vs Konut + EV + Yalıtım) ve solarKwp plan sonuçlarını değiştirir', async () => {
    const now = new Date(hourInstant(DATE, 14).getTime());
    const repo = await filled(23);

    const smallRes = await service(repo).plan({
      date: DATE,
      now,
      solarKwp: 100,
      batteryCapacityKwh: 200,
      buildingConfig: {
        type: 'RESIDENTIAL',
        areaSqm: 2000,
        hasElevator: false,
        hvacSystem: 'NATURAL_VENTILATION',
        insulationLevel: 'HIGH',
        evChargerCount: 0,
        hasCriticalInfra: false,
      },
    });
    const bigHospital = await service(repo).plan({
      date: DATE,
      now,
      solarKwp: 600,
      batteryCapacityKwh: 2000,
      buildingConfig: {
        type: 'HEALTHCARE',
        areaSqm: 10000,
        hasElevator: true,
        elevatorCount: 4,
        hvacSystem: 'ELECTRIC_HEAT_PUMP',
        insulationLevel: 'LOW',
        evChargerCount: 4,
        hasCriticalInfra: true,
      },
    });

    assert.strictEqual(smallRes.solar.capacityKwp, 100);
    assert.strictEqual(bigHospital.solar.capacityKwp, 600);
    assert.ok(bigHospital.weather.forecastSolarKwh > smallRes.weather.forecastSolarKwh * 5);
    assert.ok(bigHospital.demandProfile.breakdown.totalKwh > smallRes.demandProfile.breakdown.totalKwh * 5);
    assert.ok(bigHospital.demandProfile.breakdown.criticalSharePercent >= 70);
    assert.ok(bigHospital.demandProfile.breakdown.evKwh > 0);
  });
});

describe('Canlı lokasyon HTTP uçları ve doğrulama', () => {
  const listen = async () => {
    const server = http.createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    return {
      url: `http://127.0.0.1:${port}`,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  };

  it('GET /api/live/locations ön tanımlı şehir listesini döner', async () => {
    const srv = await listen();
    try {
      const res = await fetch(`${srv.url}/api/live/locations`);
      assert.strictEqual(res.status, 200);
      const body: any = await res.json();
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.defaultLocationId, listLocationsResponse().defaultLocationId);
      assert.strictEqual(body.supportsCustomCoordinates, true);
      assert.ok(Array.isArray(body.locations) && body.locations.length >= 10);
      assert.ok(body.locations.some((l: any) => l.id === 'antalya'));
      assert.ok(body.locations.some((l: any) => l.id === 'trabzon'));
    } finally {
      await srv.close();
    }
  });

  it('geçersiz locationId veya geçersiz koordinatta 400 döner', async () => {
    const srv = await listen();
    try {
      // Bilinmeyen lokasyon ID
      const unknown = await fetch(`${srv.url}/api/live/status?locationId=bilinmeyen-sehir`);
      assert.strictEqual(unknown.status, 400);

      // Enlem sınır dışı
      const badCoords = await fetch(`${srv.url}/api/live/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location: { lat: 120, lon: 30 } }),
      });
      assert.strictEqual(badCoords.status, 400);

      // Yalnızca lat verilip lon eksik bırakılması
      const missingLon = await fetch(`${srv.url}/api/live/status?lat=38.5`);
      assert.strictEqual(missingLon.status, 400);

      // Geçersiz buildingConfig alanı (alan < 100 m²)
      const badArea = await fetch(`${srv.url}/api/live/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ buildingConfig: { areaSqm: 20 } }),
      });
      assert.strictEqual(badArea.status, 400);
    } finally {
      await srv.close();
    }
  });

  it('GET /api/live/building-presets 5 bina tipi ve metodoloji verisini döner', async () => {
    const srv = await listen();
    try {
      const res = await fetch(`${srv.url}/api/live/building-presets`);
      assert.strictEqual(res.status, 200);
      const body: any = await res.json();
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.defaultConfig.type, 'COMMERCIAL');
      assert.strictEqual(body.buildingTypes.length, 5);
      assert.strictEqual(body.hvacSystems.length, 3);
      assert.strictEqual(body.insulationLevels.length, 3);
      assert.ok(Array.isArray(body.methodology.standards) && body.methodology.standards.length >= 7);
    } finally {
      await srv.close();
    }
  });
});

describe('Yardımcılar', () => {
  it('yüzdelik ve dinamik ayar', () => {
    assert.strictEqual(percentile([1, 2, 3, 4, 5], 0.5), 3);
    const calm = deriveSmartConfig(new Array(24).fill(2), 25, 3);
    assert.strictEqual(calm.minimumReservePercent, 25);
    const volatile = deriveSmartConfig([...new Array(20).fill(1), 5, 5, 5, 5], 25, 3);
    assert.strictEqual(volatile.minimumReservePercent, 35);
  });

  it('Türkiye saati UTC+3', () => {
    const t = new Date('2026-12-09T21:30:00Z');
    assert.strictEqual(trDateString(t), '2026-12-10');
    assert.strictEqual(trHour(t), 0);
  });
});
