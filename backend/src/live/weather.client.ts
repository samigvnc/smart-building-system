/**
 * Open-Meteo saatlik hava tahmini (anahtarsız). Türkiye saatiyle istenir.
 * shortwave_radiation = yatay düzleme gelen toplam (GHI, W/m²): bina çatısının üretimi bundan hesaplanır.
 */
import { AppError } from '../middlewares/error.middleware';
import { hourInstant } from './time';

export interface WeatherRow {
  time: Date;
  cloudCoverPercent: number | null;
  ghiWm2: number;
  temperatureC: number | null;
}

export interface WeatherConfig {
  baseUrl: string;
  lat: number;
  lon: number;
}

export class WeatherClient {
  constructor(private readonly config: WeatherConfig, private readonly fetchFn: typeof fetch = fetch) {}

  public async fetchDay(date: string, coords?: { lat: number; lon: number }): Promise<WeatherRow[]> {
    const lat = coords?.lat ?? this.config.lat;
    const lon = coords?.lon ?? this.config.lon;
    const url = new URL(this.config.baseUrl);
    url.searchParams.set('latitude', String(lat));
    url.searchParams.set('longitude', String(lon));
    url.searchParams.set('hourly', 'cloud_cover,shortwave_radiation,temperature_2m');
    url.searchParams.set('timezone', 'Europe/Istanbul');
    url.searchParams.set('start_date', date);
    url.searchParams.set('end_date', date);

    const res = await this.fetchFn(url.toString(), { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new AppError(`Hava durumu servisi yanıt vermedi (HTTP ${res.status}).`, 502);
    const data: any = await res.json();
    const h = data?.hourly;
    if (!h || !Array.isArray(h.time) || !Array.isArray(h.shortwave_radiation)) {
      throw new AppError('Hava durumu yanıtı beklenen biçimde değil.', 502);
    }

    const rows: WeatherRow[] = [];
    h.time.forEach((t: string, i: number) => {
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):/.exec(t);
      const ghi = h.shortwave_radiation[i];
      if (!m || m[1] !== date || typeof ghi !== 'number') return;
      const cloud = h.cloud_cover?.[i];
      const temp = h.temperature_2m?.[i];
      rows.push({
        time: hourInstant(m[1], Number(m[2])),
        cloudCoverPercent: typeof cloud === 'number' ? cloud : null,
        ghiWm2: Math.max(0, ghi),
        temperatureC: typeof temp === 'number' ? temp : null,
      });
    });
    return rows;
  }
}
