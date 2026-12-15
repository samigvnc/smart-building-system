/**
 * Canlı mod lokasyon kataloğu ve çözümleyici.
 * Kullanıcı ön tanımlı Türkiye şehirlerinden birini seçebilir veya özel enlem/boylam girebilir.
 */
import { ENV } from '../config/env';
import { AppError } from '../middlewares/error.middleware';

export interface LiveLocation {
  id: string;
  name: string;
  province: string;
  district: string;
  lat: number;
  lon: number;
  region: string;
  isCustom?: boolean;
}

export interface CustomLocationInput {
  name?: string;
  lat: number;
  lon: number;
  province?: string;
  district?: string;
}

export interface LocationSelector {
  locationId?: string;
  location?: CustomLocationInput;
}

export const DEFAULT_LOCATION_ID = 'manisa-alasehir';

export const PRESET_LOCATIONS: readonly LiveLocation[] = [
  {
    id: 'manisa-alasehir',
    name: 'Manisa / Alaşehir',
    province: 'MANİSA',
    district: 'ALAŞEHİR',
    lat: 38.35,
    lon: 28.52,
    region: 'Ege',
  },
  {
    id: 'istanbul',
    name: 'İstanbul',
    province: 'İSTANBUL',
    district: '',
    lat: 41.01,
    lon: 28.97,
    region: 'Marmara',
  },
  {
    id: 'ankara',
    name: 'Ankara',
    province: 'ANKARA',
    district: '',
    lat: 39.93,
    lon: 32.86,
    region: 'İç Anadolu',
  },
  {
    id: 'izmir',
    name: 'İzmir',
    province: 'İZMİR',
    district: '',
    lat: 38.42,
    lon: 27.14,
    region: 'Ege',
  },
  {
    id: 'antalya',
    name: 'Antalya',
    province: 'ANTALYA',
    district: '',
    lat: 36.89,
    lon: 30.71,
    region: 'Akdeniz',
  },
  {
    id: 'konya',
    name: 'Konya',
    province: 'KONYA',
    district: '',
    lat: 37.87,
    lon: 32.48,
    region: 'İç Anadolu',
  },
  {
    id: 'trabzon',
    name: 'Trabzon',
    province: 'TRABZON',
    district: '',
    lat: 41.0,
    lon: 39.72,
    region: 'Karadeniz',
  },
  {
    id: 'erzurum',
    name: 'Erzurum',
    province: 'ERZURUM',
    district: '',
    lat: 39.9,
    lon: 41.27,
    region: 'Doğu Anadolu',
  },
  {
    id: 'gaziantep',
    name: 'Gaziantep',
    province: 'GAZİANTEP',
    district: '',
    lat: 37.07,
    lon: 37.38,
    region: 'Güneydoğu Anadolu',
  },
  {
    id: 'bursa',
    name: 'Bursa',
    province: 'BURSA',
    district: '',
    lat: 40.18,
    lon: 29.06,
    region: 'Marmara',
  },
];

/** Varsayılan lokasyon: .env özelleştirmesi varsa onu yansıtır, aksi halde Manisa/Alaşehir. */
export function getDefaultLocation(): LiveLocation {
  return {
    id: DEFAULT_LOCATION_ID,
    name: ENV.LIVE.LOCATION_NAME,
    province: ENV.LIVE.OUTAGE_PROVINCE,
    district: ENV.LIVE.OUTAGE_DISTRICT,
    lat: ENV.LIVE.LAT,
    lon: ENV.LIVE.LON,
    region: 'Ege',
  };
}

/** Özel koordinatlar için deterministik ve DB anahtarına uygun (<= 80 karakter) kimlik üretir. */
export function customLocationId(lat: number, lon: number): string {
  return `custom:${lat.toFixed(3)},${lon.toFixed(3)}`;
}

/** Tüm ön tanımlı lokasyonları (varsayılan .env bilgisi güncel olacak şekilde) döner. */
export function getPresetLocations(): LiveLocation[] {
  const def = getDefaultLocation();
  return PRESET_LOCATIONS.map((loc) => (loc.id === DEFAULT_LOCATION_ID ? def : { ...loc }));
}

export function findPresetLocation(locationId: string): LiveLocation | undefined {
  const normalized = locationId.trim().toLowerCase();
  return getPresetLocations().find((loc) => loc.id === normalized);
}

/**
 * İstekten gelen locationId veya özel koordinat bilgisini tek bir LiveLocation nesnesine dönüştürür.
 * Hiçbiri verilmezse varsayılan lokasyon döner (geriye dönük uyumluluk).
 */
export function resolveLocation(selector?: LocationSelector): LiveLocation {
  if (selector?.location) {
    const { lat, lon } = selector.location;
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new AppError('Geçersiz koordinat: enlem [-90, 90], boylam [-180, 180] aralığında olmalıdır.', 400);
    }
    const province = (selector.location.province ?? '').trim();
    const district = (selector.location.district ?? '').trim();
    const name =
      selector.location.name?.trim() ||
      (province ? (district ? `${province} / ${district}` : province) : `Özel Konum (${lat.toFixed(2)}, ${lon.toFixed(2)})`);
    return {
      id: customLocationId(lat, lon),
      name,
      province,
      district,
      lat: Number(lat.toFixed(4)),
      lon: Number(lon.toFixed(4)),
      region: 'Özel',
      isCustom: true,
    };
  }

  if (selector?.locationId && selector.locationId.trim() !== '') {
    const found = findPresetLocation(selector.locationId);
    if (!found) {
      throw new AppError(`Bilinmeyen lokasyon kimliği: '${selector.locationId}'. GET /api/live/locations ile geçerli listeyi alabilirsiniz.`, 400);
    }
    return found;
  }

  return getDefaultLocation();
}

export function listLocationsResponse() {
  const locations = getPresetLocations();
  return {
    defaultLocationId: DEFAULT_LOCATION_ID,
    supportsCustomCoordinates: true,
    locations,
  };
}
