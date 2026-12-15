/** EPİAŞ kesinti kayıtlarını bina konumuna süzer ve simülasyonun GRID_OUTAGE koşuluna çevirir. */
import { OutageRecord } from './epias.client';
import { addDays, hourInstant, trDateString, trHour } from './time';

const norm = (s: string): string => s.trim().toLocaleUpperCase('tr-TR');

/** İl eşleşmeli; ilçe tanımlıysa kayıtın ilçesi de eşleşmeli (ilçe bilgisi olmayan kayıt il geneli sayılır). */
export function matchesLocation(rec: Pick<OutageRecord, 'province' | 'district'>, province: string, district: string): boolean {
  if (province.trim() === '' || norm(rec.province) !== norm(province)) return false;
  if (district.trim() === '' || rec.district === null || rec.district.trim() === '') return true;
  return norm(rec.district).includes(norm(district)) || norm(district).includes(norm(rec.district));
}

export interface OutageWindow {
  startHour: number;
  endHour: number;
}

export interface OutageCoverageInfo {
  status: 'active' | 'no_outages_reported' | 'no_province' | 'unavailable';
  totalNationalOutages: number;
  matchedOutages: number;
  note: string;
}

/** Seçilen lokasyon için EPİAŞ kesinti verisi kapsam ve durum özetini üretir. */
export function summarizeOutageCoverage(
  province: string,
  totalNationalOutages: number,
  matchedOutages: number
): OutageCoverageInfo {
  if (province.trim() === '') {
    return {
      status: 'no_province',
      totalNationalOutages,
      matchedOutages: 0,
      note: 'Özel koordinat için il bilgisi belirtilmediğinden EPİAŞ kesinti süzgeci uygulanmadı; manuel kesinti senaryosu kullanabilirsiniz.',
    };
  }
  if (matchedOutages > 0) {
    return {
      status: 'active',
      totalNationalOutages,
      matchedOutages,
      note: `EPİAŞ tarafından bu konum için ${matchedOutages} kesinti kaydı bildirildi.`,
    };
  }
  if (totalNationalOutages === 0) {
    return {
      status: 'unavailable',
      totalNationalOutages: 0,
      matchedOutages: 0,
      note: 'Bu gün için EPİAŞ kesinti verisi henüz senkronize edilmedi veya kayıt bulunmuyor.',
    };
  }
  return {
    status: 'no_outages_reported',
    totalNationalOutages,
    matchedOutages: 0,
    note: 'Bu konum için EPİAŞ tarafından bildirilmiş kesinti bulunmuyor (bazı dağıtım şirketleri EPİAŞ üzerinden kesinti yayınlamayabilir).',
  };
}

/** Kesintinin o Türkiye gününe düşen saat aralığı; güne değmiyorsa null. */
export function toHourWindow(start: Date, end: Date, date: string): OutageWindow | null {
  const dayStart = hourInstant(date, 0);
  const dayEnd = hourInstant(addDays(date, 1), 0);
  if (end <= dayStart || start >= dayEnd || end <= start) return null;
  const s = start < dayStart ? 0 : trHour(start);
  const lastInstant = new Date(Math.min(end.getTime(), dayEnd.getTime()) - 1);
  const e = trDateString(lastInstant) === date ? trHour(lastInstant) : 23;
  return { startHour: s, endHour: Math.max(s, e) };
}
