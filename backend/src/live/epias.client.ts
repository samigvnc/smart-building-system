/**
 * EPİAŞ Şeffaflık Platformu istemcisi.
 * Doküman: https://seffaflik.epias.com.tr/electricity-service/technical/en/index.html
 *  - TGT:  POST {AUTH_URL}/cas/v1/tickets (form: username, password) -> 201, gövde "TGT-..." (~2 saat geçerli)
 *  - PTF:  POST /electricity-service/v1/markets/dam/data/mcp            -> items[{date, hour, price (TL/MWh), ...}]
 *  - Üretim: POST /electricity-service/v1/generation/data/realtime-generation -> items[{date, hour, <kaynak>: MWh}]
 * İstek gövdesi: { startDate, endDate } (örn. 2026-12-09T00:00:00+03:00).
 * Yanıt biçimi canlı hesapla `npm run live:probe` ile doğrulanmalıdır.
 */
import { AppError } from '../middlewares/error.middleware';
import { GenerationMix, pickMix } from './carbon';
import { hourInstant } from './time';

export interface EpiasConfig {
  username: string;
  password: string;
  authUrl: string;
  apiBase: string;
}

export interface PriceRow {
  time: Date;
  ptfTlPerMwh: number;
}

export interface GenerationRow {
  time: Date;
  mix: GenerationMix;
}

export interface LoadForecastRow {
  time: Date;
  loadMwh: number;
}

const TGT_TTL_MS = 100 * 60 * 1000; // TGT 2 saat geçerli; süresi dolmadan yenile

export type OutageKind = 'planned' | 'unplanned';

export interface OutageRecord {
  kind: OutageKind;
  epiasId: number;
  province: string;
  district: string | null;
  start: Date;
  end: Date;
  reason: string | null;
  affectedSubscribers: number | null;
}

/** Yanıt kaydındaki gün ve saati bulur: date="2026-12-09T03:00:00+03:00", hour="03:00" (biri yeterli). */
export function recordInstant(record: Record<string, unknown>): Date | null {
  const date = typeof record['date'] === 'string' ? (record['date'] as string) : '';
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}))?/.exec(date);
  if (!m) return null;
  const hourText = typeof record['hour'] === 'string' ? (record['hour'] as string) : undefined;
  const hour = hourText !== undefined ? Number.parseInt(hourText, 10) : m[2] !== undefined ? Number(m[2]) : NaN;
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return hourInstant(m[1]!, hour);
}

export class EpiasClient {
  private tgt: { value: string; obtainedAt: number } | null = null;

  constructor(
    private readonly config: EpiasConfig,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now
  ) {}

  public isConfigured(): boolean {
    return this.config.username.length > 0 && this.config.password.length > 0;
  }

  private async getTgt(force = false): Promise<string> {
    if (!this.isConfigured()) throw new AppError('EPİAŞ kullanıcı bilgileri tanımlı değil (EPIAS_USERNAME / EPIAS_PASSWORD).', 503);
    if (!force && this.tgt && this.now() - this.tgt.obtainedAt < TGT_TTL_MS) return this.tgt.value;

    const res = await this.fetchFn(`${this.config.authUrl}/cas/v1/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/plain' },
      body: new URLSearchParams({ username: this.config.username, password: this.config.password }).toString(),
    });
    const text = (await res.text()).trim();
    if (res.status !== 201 || !text.startsWith('TGT')) {
      throw new AppError(`EPİAŞ girişi başarısız (HTTP ${res.status}). Kullanıcı bilgilerini ve API erişimini kontrol edin.`, 502);
    }
    this.tgt = { value: text, obtainedAt: this.now() };
    return text;
  }

  private async post(path: string, body: unknown): Promise<any> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const tgt = await this.getTgt(attempt > 0);
      const res = await this.fetchFn(`${this.config.apiBase}/electricity-service${path}`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', TGT: tgt },
        body: JSON.stringify(body),
      });
      // Geçersiz/eski TGT yönlendirme veya 401 ile döner: bir kez yenileyip tekrar dene
      if ((res.status === 401 || (res.status >= 300 && res.status < 400)) && attempt === 0) continue;
      if (!res.ok) throw new AppError(`EPİAŞ isteği başarısız: ${path} (HTTP ${res.status}).`, 502);
      return res.json();
    }
    throw new AppError('EPİAŞ kimlik doğrulaması yenilenemedi.', 502);
  }

  private dayBody(date: string) {
    const start = `${date}T00:00:00+03:00`;
    return { startDate: start, endDate: start };
  }

  /** Günün saatlik PTF değerleri (TL/MWh). Yalnızca istenen güne ait satırlar döner. */
  public async fetchPrices(date: string): Promise<PriceRow[]> {
    const data = await this.post('/v1/markets/dam/data/mcp', this.dayBody(date));
    const rows: PriceRow[] = [];
    for (const item of (data?.items ?? []) as Record<string, unknown>[]) {
      const time = recordInstant(item);
      const price = item['price'];
      if (time && typeof price === 'number' && Number.isFinite(price)) rows.push({ time, ptfTlPerMwh: price });
    }
    return rows;
  }

  /**
   * O güne ait dağıtım şirketi kesintileri (planlı: önceden duyurulur, plansız: arıza). Ülke geneli döner;
   * sunucu tarafı il süzgeci güvenilir olmadığı için (doğrulandı) il/ilçe süzme istemcide yapılır.
   */
  public async fetchOutages(kind: OutageKind, date: string): Promise<OutageRecord[]> {
    const data = await this.post(`/v1/consumption/data/${kind}-power-outage-info`, { period: `${date}T00:00:00+03:00` });
    const rows: OutageRecord[] = [];
    for (const item of (data?.items ?? []) as Record<string, unknown>[]) {
      const start = typeof item['startTime'] === 'string' ? new Date(item['startTime'] as string) : null;
      const end = typeof item['endTime'] === 'string' ? new Date(item['endTime'] as string) : null;
      if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
      if (typeof item['province'] !== 'string' || typeof item['id'] !== 'number') continue;
      rows.push({
        kind,
        epiasId: item['id'] as number,
        province: item['province'] as string,
        district: typeof item['district'] === 'string' ? (item['district'] as string) : null,
        start,
        end,
        reason: typeof item['reason'] === 'string' ? (item['reason'] as string) : null,
        affectedSubscribers: typeof item['effectedSubscribers'] === 'number' ? (item['effectedSubscribers'] as number) : null,
      });
    }
    return rows;
  }

  /** Günün saatlik kaynak bazlı gerçek zamanlı üretimi (MWh). Henüz yayınlanmamış saatler gelmez. */
  public async fetchGenerationMix(date: string): Promise<GenerationRow[]> {
    const data = await this.post('/v1/generation/data/realtime-generation', this.dayBody(date));
    const rows: GenerationRow[] = [];
    for (const item of (data?.items ?? []) as Record<string, unknown>[]) {
      const time = recordInstant(item);
      if (time) rows.push({ time, mix: pickMix(item) });
    }
    return rows;
  }

  /**
   * Günün saatlik resmi Türkiye yük tahmin planı (MWh).
   * EPİAŞ yanıtında alan adı sürüme göre `lep` (Load Estimation Plan) veya `loadEstimationPlan` olabilir.
   */
  public async fetchLoadEstimationPlan(date: string): Promise<LoadForecastRow[]> {
    const data = await this.post('/v1/consumption/data/load-estimation-plan', this.dayBody(date));
    const rows: LoadForecastRow[] = [];
    for (const item of (data?.items ?? []) as Record<string, unknown>[]) {
      const time = recordInstant(item);
      const raw = item['lep'] ?? item['loadEstimationPlan'] ?? item['consumption'];
      if (time && typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        rows.push({ time, loadMwh: raw });
      }
    }
    return rows;
  }
}
