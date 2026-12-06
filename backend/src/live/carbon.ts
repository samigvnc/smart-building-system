/**
 * Şebekenin saatlik karbon yoğunluğu: kaynak bazlı üretim x salım faktörü.
 *
 * Faktörler YAKLAŞIK, yakıt yanma kaynaklı (doğrudan) değerlerdir (kg CO2 / kWh elektrik) ve
 * proje varsayımıdır; resmî bir envanter değildir. Değiştirmek için yalnızca bu tablo güncellenir.
 * Yenilenebilir kaynaklar işletmede 0 kabul edilir (yaşam döngüsü salımı dahil değil).
 */
export const EMISSION_FACTORS_KG_PER_KWH: Record<string, number> = {
  lignite: 1.1,
  asphaltiteCoal: 1.0,
  blackCoal: 0.95,
  importCoal: 0.95,
  naturalGas: 0.42,
  lng: 0.42,
  fueloil: 0.78,
  naphta: 0.75,
  geothermal: 0.1,
  biomass: 0,
  wasteheat: 0,
  river: 0,
  dammedHydro: 0,
  sun: 0,
  wind: 0,
};

/** Net ithalat (importExport > 0) için komşu şebekelerin yaklaşık ortalaması. İhracat salım sayılmaz. */
export const IMPORT_FACTOR_KG_PER_KWH = 0.45;

const RENEWABLE_KEYS = ['sun', 'wind', 'river', 'dammedHydro', 'geothermal', 'biomass'];

/** Üretim karışımı yanıtında kaynak olmayan alanlar. */
const NON_SOURCE_KEYS = new Set(['date', 'hour', 'time', 'total', 'importExport']);

export type GenerationMix = Record<string, number>;

export interface CarbonResult {
  /** kg CO2 / kWh */
  kgPerKwh: number;
  renewableSharePercent: number;
  /** Faktör tablosunda olmayan, salımı 0 sayılan alanlar (hata ayıklama için). */
  unknownSources: string[];
}

/** API yanıtından yalnızca sayısal kaynak alanlarını ayıklar. */
export function pickMix(raw: Record<string, unknown>): GenerationMix {
  const mix: GenerationMix = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'date' || key === 'hour' || key === 'time') continue;
    if (typeof value === 'number' && Number.isFinite(value)) mix[key] = value;
  }
  return mix;
}

export function computeCarbon(mix: GenerationMix): CarbonResult | null {
  let total = 0;
  let emissions = 0;
  let renewable = 0;
  const unknown: string[] = [];

  for (const [key, value] of Object.entries(mix)) {
    if (NON_SOURCE_KEYS.has(key) || value <= 0) continue;
    total += value;
    const factor = EMISSION_FACTORS_KG_PER_KWH[key];
    if (factor === undefined) unknown.push(key);
    emissions += value * (factor ?? 0);
    if (RENEWABLE_KEYS.includes(key)) renewable += value;
  }

  const imports = mix['importExport'] ?? 0;
  if (imports > 0) {
    total += imports;
    emissions += imports * IMPORT_FACTOR_KG_PER_KWH;
  }

  if (total <= 0) return null;
  return {
    kgPerKwh: emissions / total,
    renewableSharePercent: (renewable / total) * 100,
    unknownSources: unknown,
  };
}
