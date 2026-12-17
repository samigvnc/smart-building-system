/**
 * Türkiye binaları için uluslararası/ulusal enerji mühendisliği standartlarına dayalı
 * bina profilleri, katsayıları ve "Nasıl Hesaplıyoruz?" sayfası metadata kataloğu.
 *
 * Referanslar:
 *  - EUI (kWh/m²·yıl): CIBSE TM46:2008, BEP-TR, ASHRAE 90.1 / 100
 *  - 24 Saatlik Kullanım Profilleri: BDEW Standart Yük Profilleri (H0, G0, G1, G4) & EPDK
 *  - Sıcaklık & HVAC (HDD/CDD): EN ISO 52016-1, ASHRAE Handbook—Fundamentals, Büyükalaca vd. (2001)
 *  - Yalıtım Sınıfı: TS 825 & BEP-TR Enerji Kimlik Belgesi
 *  - Asansör Enerjisi: ISO 25745-2 (E_d = E_rd + E_sd)
 *  - EV Şarj: IEC 61851-1 (7.4 kW AC Mode 3) & IEA Global EV Outlook
 */

export const BUILDING_PROFILE_TYPES = ['COMMERCIAL', 'RESIDENTIAL', 'OFFICE', 'HEALTHCARE', 'EDUCATION'] as const;
export type BuildingProfileType = (typeof BUILDING_PROFILE_TYPES)[number];

export const HVAC_SYSTEM_TYPES = ['AC_COOLING_GAS_HEATING', 'ELECTRIC_HEAT_PUMP', 'NATURAL_VENTILATION'] as const;
export type HvacSystemType = (typeof HVAC_SYSTEM_TYPES)[number];

export const INSULATION_LEVELS = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type InsulationLevel = (typeof INSULATION_LEVELS)[number];

export interface BuildingConfig {
  type: BuildingProfileType;
  areaSqm: number;
  hasElevator: boolean;
  elevatorCount: number;
  hvacSystem: HvacSystemType;
  insulationLevel: InsulationLevel;
  evChargerCount: number;
  hasCriticalInfra: boolean;
}

export type BuildingConfigInput = Partial<BuildingConfig>;

export interface BuildingProfileDefinition {
  id: BuildingProfileType;
  label: string;
  description: string;
  standard: string;
  defaultAreaSqm: number;
  euiKwhPerSqmYear: number;
  euiRangeLabel: string;
  baseCriticalShare: number;
  /** Haftalık ortalama = (5 * weekday + saturday + sunday) / 7 = 1.0 */
  dayTypeFactors: { weekday: number; saturday: number; sunday: number };
  /** 24 saatlik ham ağırlıklar (hesaplama sırasında toplamı 1.0 olacak şekilde normalize edilir). */
  hourlyWeights: {
    weekday: readonly number[];
    weekend: readonly number[];
  };
  /** 24 saatlik EV şarj dağılım ağırlıkları (konut: akşam, ofis: gündüz, ticari/sağlık: karma). */
  evHourlyWeights: readonly number[];
}

export const COMFORT_BAND_C = {
  heatingBaseC: 18,
  coolingBaseC: 22,
} as const;

export const DEFAULT_BUILDING_CONFIG: BuildingConfig = {
  type: 'COMMERCIAL',
  areaSqm: 10000,
  hasElevator: true,
  elevatorCount: 2,
  hvacSystem: 'AC_COOLING_GAS_HEATING',
  insulationLevel: 'MEDIUM',
  evChargerCount: 0,
  hasCriticalInfra: false,
};

/**
 * HVAC elektrik yoğunluğu katsayıları [kWh_el / (m² · °C · saat)].
 * Termal iletim kaybı ~0.0024–0.0026 kWh_th/(m²·°C·h), COP_cool ≈ 3.0, COP_heat ≈ 3.2 baz alınmıştır.
 */
export const HVAC_SYSTEM_SPECS: Record<
  HvacSystemType,
  {
    id: HvacSystemType;
    label: string;
    description: string;
    coolKwhPerSqmDegHour: number;
    heatKwhPerSqmDegHour: number;
  }
> = {
  AC_COOLING_GAS_HEATING: {
    id: 'AC_COOLING_GAS_HEATING',
    label: 'Yazın Klima, Kışın Doğalgaz (TR Varsayılanı)',
    description: '22°C üstünde elektrikli soğutma; 18°C altında doğalgaz kazanı + düşük fan-coil/pompa elektriği.',
    coolKwhPerSqmDegHour: 0.00085,
    heatKwhPerSqmDegHour: 0.00012,
  },
  ELECTRIC_HEAT_PUMP: {
    id: 'ELECTRIC_HEAT_PUMP',
    label: 'Elektrikli Isı Pompası / VRF',
    description: 'Hem soğutma hem ısıtma elektrikle (COP ≈ 3.2) karşılanır; soğuk kış günlerinde elektrik talebi artar.',
    coolKwhPerSqmDegHour: 0.00085,
    heatKwhPerSqmDegHour: 0.00075,
  },
  NATURAL_VENTILATION: {
    id: 'NATURAL_VENTILATION',
    label: 'Klima Yok / Doğal Havalandırma',
    description: 'Aktif elektrikli soğutma yoktur; sıcaklık kaynaklı HVAC elektrik yükü minimum düzeydedir.',
    coolKwhPerSqmDegHour: 0.0,
    heatKwhPerSqmDegHour: 0.00005,
  },
};

/** TS 825 / BEP-TR EKB sınıfına bağlı HVAC çarpanları. */
export const INSULATION_SPECS: Record<
  InsulationLevel,
  { id: InsulationLevel; label: string; description: string; factor: number }
> = {
  HIGH: {
    id: 'HIGH',
    label: 'İyi Yalıtım (BEP-TR A / B)',
    description: 'Yüksek ısı yalıtımı sayesinde dış sıcaklığa bağlı HVAC yükü %25 azalır.',
    factor: 0.75,
  },
  MEDIUM: {
    id: 'MEDIUM',
    label: 'Standart Yalıtım (BEP-TR C)',
    description: 'Standart bina kabuğu performansı (referans katsayı ×1.00).',
    factor: 1.0,
  },
  LOW: {
    id: 'LOW',
    label: 'Eski / Yalıtımsız Bina (BEP-TR D / E)',
    description: 'Isı kayıp ve kazançları yüksek olduğundan HVAC elektrik yükü %35 artar.',
    factor: 1.35,
  },
};

/** ISO 25745-2 asansör enerji parametreleri (orta yoğunluklu asansör, adet başına). */
export const ELEVATOR_SPEC = {
  standbyKwPerUnit: 0.15, // 3.6 kWh/gün bekleme
  runningKwhPerDayPerUnit: 14.4, // ~18 kWh/gün toplam/asansör
  maxCriticalBonus: 0.08,
  baseCriticalBonus: 0.03,
  perUnitCriticalBonus: 0.01,
} as const;

/** IEC 61851-1 Mode 3 AC (7.4 kW) şarj istasyonu parametreleri (adet başına günlük ortalama). */
export const EV_CHARGER_SPEC = {
  ratedPowerKw: 7.4,
  avgDailyKwhPerCharger: 29.6, // ~4 saatlik ortalama günlük şarj eşdeğeri
} as const;

/** 7/24 Kritik altyapı (sunucu odası, soğuk hava deposu, tıbbi/acil sistemler). */
export const CRITICAL_INFRA_SPEC = {
  kwPerSqm: 0.001, // 10.000 m² için 10 kW sabit (240 kWh/gün)
  minKw: 2.0,
  criticalShareBonus: 0.12,
} as const;

// 24 saatlik EV profilleri
const EV_RESIDENTIAL_WEIGHTS = [
  0.04, 0.02, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01,
  0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.02,
  0.03, 0.06, 0.12, 0.16, 0.16, 0.13, 0.08, 0.05,
] as const;

const EV_WORKPLACE_WEIGHTS = [
  0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.01,
  0.05, 0.13, 0.16, 0.15, 0.13, 0.12, 0.10, 0.08,
  0.05, 0.02, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00,
] as const;

const EV_COMMERCIAL_WEIGHTS = [
  0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.01,
  0.02, 0.05, 0.08, 0.09, 0.10, 0.10, 0.09, 0.09,
  0.08, 0.08, 0.07, 0.06, 0.05, 0.03, 0.00, 0.00,
] as const;

export const BUILDING_PROFILES: Record<BuildingProfileType, BuildingProfileDefinition> = {
  COMMERCIAL: {
    id: 'COMMERCIAL',
    label: 'Genel Ticari / Karma Bina',
    description: '09:00–22:00 uzun çalışma saatleri; aydınlatma, ekipman ve soğutma yoğun ortalama ticari tesis.',
    standard: 'CIBSE TM46 Retail / BDEW G0-G4',
    defaultAreaSqm: 10000,
    euiKwhPerSqmYear: 135,
    euiRangeLabel: '110–165 kWh/m²·yıl',
    baseCriticalShare: 0.2,
    dayTypeFactors: { weekday: 1.04, saturday: 1.0, sunday: 0.8 },
    hourlyWeights: {
      weekday: [
        0.30, 0.28, 0.27, 0.27, 0.28, 0.32, 0.42, 0.62,
        0.85, 1.08, 1.24, 1.32, 1.35, 1.34, 1.32, 1.30,
        1.28, 1.26, 1.20, 1.10, 0.95, 0.76, 0.50, 0.36,
      ],
      weekend: [
        0.28, 0.27, 0.26, 0.26, 0.26, 0.28, 0.34, 0.46,
        0.65, 0.88, 1.08, 1.22, 1.30, 1.32, 1.30, 1.28,
        1.25, 1.20, 1.12, 1.00, 0.86, 0.68, 0.46, 0.34,
      ],
    },
    evHourlyWeights: EV_COMMERCIAL_WEIGHTS,
  },
  RESIDENTIAL: {
    id: 'RESIDENTIAL',
    label: 'Konut / Apartman & Site',
    description: 'Sabah (07–09) ve akşam (18–23) belirgin çift pik; hafta sonu gündüz daha yüksek kullanım.',
    standard: 'CIBSE TM46 Accomm. / BDEW H0 / EPDK',
    defaultAreaSqm: 5000,
    euiKwhPerSqmYear: 55,
    euiRangeLabel: '40–65 kWh/m²·yıl',
    baseCriticalShare: 0.1,
    dayTypeFactors: { weekday: 0.96, saturday: 1.1, sunday: 1.1 },
    hourlyWeights: {
      weekday: [
        0.48, 0.40, 0.36, 0.35, 0.36, 0.44, 0.68, 1.02,
        1.08, 0.82, 0.72, 0.70, 0.74, 0.72, 0.70, 0.74,
        0.88, 1.14, 1.48, 1.66, 1.68, 1.56, 1.28, 0.84,
      ],
      weekend: [
        0.54, 0.44, 0.38, 0.36, 0.36, 0.40, 0.52, 0.74,
        0.98, 1.14, 1.18, 1.16, 1.12, 1.08, 1.04, 1.04,
        1.10, 1.24, 1.44, 1.56, 1.58, 1.48, 1.22, 0.86,
      ],
    },
    evHourlyWeights: EV_RESIDENTIAL_WEIGHTS,
  },
  OFFICE: {
    id: 'OFFICE',
    label: 'Ofis / İş Merkezi',
    description: 'Hafta içi 08:00–18:00 keskin mesai piki (bilgisayar, aydınlatma, HVAC); gece ve hafta sonu düşük baz yük.',
    standard: 'CIBSE TM46 Office / BDEW G1',
    defaultAreaSqm: 8000,
    euiKwhPerSqmYear: 95,
    euiRangeLabel: '85–120 kWh/m²·yıl',
    baseCriticalShare: 0.2,
    dayTypeFactors: { weekday: 1.18, saturday: 0.6, sunday: 0.5 },
    hourlyWeights: {
      weekday: [
        0.26, 0.25, 0.25, 0.25, 0.26, 0.30, 0.44, 0.78,
        1.28, 1.52, 1.58, 1.60, 1.48, 1.54, 1.58, 1.54,
        1.42, 1.16, 0.78, 0.50, 0.38, 0.32, 0.28, 0.26,
      ],
      weekend: [
        0.35, 0.34, 0.34, 0.34, 0.34, 0.35, 0.38, 0.44,
        0.56, 0.68, 0.76, 0.78, 0.76, 0.74, 0.72, 0.68,
        0.60, 0.50, 0.42, 0.38, 0.36, 0.36, 0.35, 0.35,
      ],
    },
    evHourlyWeights: EV_WORKPLACE_WEIGHTS,
  },
  HEALTHCARE: {
    id: 'HEALTHCARE',
    label: 'Sağlık / Hastane',
    description: '7/24 yüksek baz yük (tıbbi cihaz ve kesintisiz iklimlendirme) ve %60+ kritik yük önceliği.',
    standard: 'CIBSE TM46 Hospital / BEP-TR / ASHRAE',
    defaultAreaSqm: 10000,
    euiKwhPerSqmYear: 220,
    euiRangeLabel: '180–280 kWh/m²·yıl',
    baseCriticalShare: 0.6,
    dayTypeFactors: { weekday: 1.02, saturday: 0.96, sunday: 0.94 },
    hourlyWeights: {
      weekday: [
        0.74, 0.72, 0.70, 0.70, 0.72, 0.76, 0.86, 1.00,
        1.14, 1.22, 1.26, 1.28, 1.26, 1.26, 1.24, 1.20,
        1.14, 1.06, 0.98, 0.92, 0.88, 0.84, 0.80, 0.76,
      ],
      weekend: [
        0.76, 0.74, 0.72, 0.72, 0.74, 0.76, 0.82, 0.92,
        1.02, 1.10, 1.14, 1.16, 1.16, 1.14, 1.12, 1.10,
        1.06, 1.02, 0.96, 0.92, 0.88, 0.84, 0.80, 0.78,
      ],
    },
    evHourlyWeights: EV_COMMERCIAL_WEIGHTS,
  },
  EDUCATION: {
    id: 'EDUCATION',
    label: 'Eğitim / Kamu Binası',
    description: 'Hafta içi 08:00–19:00 yoğun çalışma/ders saatleri; akşam ve hafta sonu belirgin düşüş.',
    standard: 'CIBSE TM46 Campus / BEP-TR Eğitim',
    defaultAreaSqm: 8000,
    euiKwhPerSqmYear: 80,
    euiRangeLabel: '60–100 kWh/m²·yıl',
    baseCriticalShare: 0.25,
    dayTypeFactors: { weekday: 1.16, saturday: 0.65, sunday: 0.55 },
    hourlyWeights: {
      weekday: [
        0.28, 0.26, 0.26, 0.26, 0.26, 0.30, 0.42, 0.72,
        1.18, 1.46, 1.54, 1.56, 1.46, 1.50, 1.52, 1.46,
        1.32, 1.10, 0.84, 0.62, 0.46, 0.36, 0.32, 0.28,
      ],
      weekend: [
        0.34, 0.33, 0.33, 0.33, 0.33, 0.34, 0.38, 0.46,
        0.60, 0.74, 0.82, 0.86, 0.84, 0.82, 0.78, 0.72,
        0.64, 0.54, 0.46, 0.40, 0.38, 0.36, 0.35, 0.34,
      ],
    },
    evHourlyWeights: EV_WORKPLACE_WEIGHTS,
  },
};

/** Verilen kapalı alana (m²) göre dengeli çatı güneş (kWp) ve batarya (kWh) önerisi. */
export function recommendSystemScale(areaSqm: number): { solarKwp: number; batteryCapacityKwh: number } {
  const solarKwp = Math.min(2500, Math.max(10, Math.round((areaSqm * 0.05) / 5) * 5));
  const batteryCapacityKwh = Math.min(10000, Math.max(40, Math.round((areaSqm * 0.2) / 10) * 10));
  return { solarKwp, batteryCapacityKwh };
}

/** Eksik alanları seçilen bina tipinin varsayılanlarıyla tamamlar. */
export function normalizeBuildingConfig(input?: BuildingConfigInput): BuildingConfig {
  const type: BuildingProfileType = input?.type ?? DEFAULT_BUILDING_CONFIG.type;
  const profile = BUILDING_PROFILES[type];
  const hasElevator = input?.hasElevator ?? DEFAULT_BUILDING_CONFIG.hasElevator;
  const rawElevatorCount = input?.elevatorCount ?? (hasElevator ? DEFAULT_BUILDING_CONFIG.elevatorCount : 0);
  const elevatorCount = hasElevator ? Math.max(0, Math.round(rawElevatorCount)) : 0;

  return {
    type,
    areaSqm: input?.areaSqm ?? profile.defaultAreaSqm,
    hasElevator: elevatorCount > 0,
    elevatorCount,
    hvacSystem: input?.hvacSystem ?? DEFAULT_BUILDING_CONFIG.hvacSystem,
    insulationLevel: input?.insulationLevel ?? DEFAULT_BUILDING_CONFIG.insulationLevel,
    evChargerCount: Math.max(0, Math.round(input?.evChargerCount ?? DEFAULT_BUILDING_CONFIG.evChargerCount)),
    hasCriticalInfra: input?.hasCriticalInfra ?? DEFAULT_BUILDING_CONFIG.hasCriticalInfra,
  };
}

/**
 * GET /api/live/building-presets yanıtı:
 * Hem "Binanı Tanımla" panelini hem "Nasıl Hesaplıyoruz?" şeffaflık sayfasını tek kaynaktan besler.
 */
export function buildBuildingPresetsResponse() {
  return {
    defaultConfig: DEFAULT_BUILDING_CONFIG,
    buildingTypes: BUILDING_PROFILE_TYPES.map((id) => {
      const p = BUILDING_PROFILES[id];
      return {
        id: p.id,
        label: p.label,
        description: p.description,
        standard: p.standard,
        defaultAreaSqm: p.defaultAreaSqm,
        euiKwhPerSqmYear: p.euiKwhPerSqmYear,
        euiRangeLabel: p.euiRangeLabel,
        baseCriticalShare: p.baseCriticalShare,
        recommendedScale: recommendSystemScale(p.defaultAreaSqm),
      };
    }),
    hvacSystems: HVAC_SYSTEM_TYPES.map((id) => {
      const h = HVAC_SYSTEM_SPECS[id];
      return { id: h.id, label: h.label, description: h.description };
    }),
    insulationLevels: INSULATION_LEVELS.map((id) => {
      const i = INSULATION_SPECS[id];
      return { id: i.id, label: i.label, description: i.description, factor: i.factor };
    }),
    methodology: {
      title: 'Nasıl Hesaplıyoruz?',
      subtitle: 'Gerçek zamanlı şebeke ve hava verileri ile uluslararası bina enerji standartlarının birleşimi',
      privacyNote:
        'Binaların anlık elektrik sayaç verileri kişisel veri gizliliği (KVKK) ve tesis güvenliği nedeniyle dışarıya açık değildir. GridGuardian, sayaç bağlı olmayan binalarda dahi gerçeğe en yakın 24 saatlik enerji planını çıkarabilmek için uluslararası enerji standartlarını o günkü gerçek Türkiye hava ve şebeke verileriyle birleştirir. Akıllı sayaç (IoT/BMS) entegrasyonu olan binalar ise canlı tüketimlerini doğrudan sisteme aktarabilir.',
      comfortBandC: COMFORT_BAND_C,
      steps: [
        {
          step: 1,
          tag: 'Canlı Veriler',
          title: 'Gerçek Zamanlı Şebeke ve Hava',
          summary:
            'Elektrik fiyatı (PTF), karbon yoğunluğu, kesintiler ve ulusal yük tahmini EPİAŞ üzerinden; seçtiğiniz şehrin sıcaklığı, bulutluluğu ve güneş ışınımı Open-Meteo üzerinden canlı alınır.',
        },
        {
          step: 2,
          tag: 'Bina Profili',
          title: 'Tip ve Metrekare Tabanı',
          summary:
            'Seçtiğiniz bina tipinin yıllık metrekare elektrik yoğunluğu ve hafta içi/sonu 24 saatlik kullanım ritmi CIBSE TM46, BEP-TR ve BDEW standart tablolarından hesaplanır.',
        },
        {
          step: 3,
          tag: 'Hava & Donanım',
          title: 'Sıcaklık ve Fiziksel Etmenler',
          summary:
            'Şehrinizdeki saatlik sıcaklığa göre klima/ısıtma yükü (ISO 52016-1), yalıtım sınıfı (TS 825), asansör (ISO 25745-2), EV şarjı (IEC 61851) ve kritik altyapı saatlik olarak eklenir.',
        },
        {
          step: 4,
          tag: 'Optimizasyon',
          title: 'Strateji ve Batarya Planlaması',
          summary:
            'Çatı güneş üretimi (IEC 61724-1) ve batarya güç/verimlilik kayıpları dikkate alınarak Basic, Smart ve Custom stratejilerin 24 saatlik maliyet, CO₂ ve kesintisizlik sonuçları karşılaştırılır.',
        },
      ],
      standards: [
        {
          topic: 'Bina Elektrik Yoğunluğu (EUI)',
          summary: '1 m² alanın bir yılda tükettiği ortalama elektrik miktarı (bina tipine göre).',
          reference: 'CIBSE TM46:2008 • BEP-TR • ASHRAE 90.1 / 100',
        },
        {
          topic: '24 Saatlik Kullanım Ritmi',
          summary: 'Hafta içi ve hafta sonu konut, ofis, ticari, sağlık ve eğitim binalarının saatlik dağılımı.',
          reference: 'BDEW Standart Yük Profilleri (H0, G0, G1, G4) • EPDK',
        },
        {
          topic: 'Sıcaklığa Bağlı Klima & Isıtma',
          summary: '22°C üstünde soğutma, 18°C altında ısıtma ihtiyacının şehir sıcaklığına göre hesaplanması.',
          reference: 'EN ISO 52016-1 • ASHRAE Fundamentals • Büyükalaca vd. (2001)',
        },
        {
          topic: 'Yalıtım Sınıfı (A/B, C, D/E)',
          summary: 'İyi yalıtımlı binada HVAC yükünün %25 azalması, eski/yalıtımsız binada %35 artması.',
          reference: 'TS 825 • BEP-TR Enerji Kimlik Belgesi',
        },
        {
          topic: 'Asansör Enerjisi',
          summary: 'Asansörün hareket + bekleme (standby) elektrik tüketimi ve kesintide acil güç önceliği.',
          reference: 'ISO 25745-2 (Ed = Erd + Esd)',
        },
        {
          topic: 'EV Şarj Yükü',
          summary: '7.4 kW AC şarj noktalarının konutta akşam, iş yerinde gündüz oluşturduğu ek talep.',
          reference: 'IEC 61851-1 (Mode 3 AC) • IEA Global EV Outlook',
        },
        {
          topic: 'Çatı Güneş Üretimi',
          summary: 'Güneş ışınımının (GHI) panel kurulu gücü ve performans oranı (%80) ile kWh hesabına dönüşümü.',
          reference: 'IEC 61724-1 • Open-Meteo',
        },
        {
          topic: 'Fiyat, Karbon, Kesinti & Makro Yük',
          summary: 'Türkiye geneli güncel saatlik piyasa takas fiyatı, üretim karışımı, kesintiler ve yük tahmini.',
          reference: 'EPİAŞ Şeffaflık Platformu API',
        },
      ],
    },
  };
}
