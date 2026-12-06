/** Türkiye'de kalıcı UTC+3 (yaz saati yok). Canlı moddaki "gün" ve "saat" Türkiye saatidir. */
const TR_OFFSET_MS = 3 * 3600 * 1000;

export const trDateString = (now: Date = new Date()): string =>
  new Date(now.getTime() + TR_OFFSET_MS).toISOString().slice(0, 10);

export const trHour = (now: Date = new Date()): number => new Date(now.getTime() + TR_OFFSET_MS).getUTCHours();

export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Verilen Türkiye gününün saatinin gerçek zaman anı. */
export const hourInstant = (date: string, hour: number): Date =>
  new Date(`${date}T${String(hour).padStart(2, '0')}:00:00+03:00`);

/** Bir zaman anının Türkiye günü ve saati. */
export const toTrDayHour = (instant: Date): { date: string; hour: number } => ({
  date: trDateString(instant),
  hour: trHour(instant),
});

export const isValidDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());

/** 0 = Pazar ... 6 = Cumartesi */
export const weekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

export const isWeekend = (date: string): boolean => [0, 6].includes(weekday(date));

export const dayOfYear = (date: string): number => {
  const d = new Date(`${date}T00:00:00Z`);
  return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000);
};
