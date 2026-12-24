// Canonical Asia/Kuala_Lumpur (UTC+8, no DST) date utilities.
// Prevents server-UTC vs user-MYT off-by-one-day / off-by-one-month bugs on Vercel.

export const APP_TIMEZONE = "Asia/Kuala_Lumpur";
const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

export function getMytTodayString(now = new Date()): string {
  return toMytDateString(now);
}

export function getMytCurrentMonth(now = new Date()): string {
  return toMytDateString(now).slice(0, 7);
}

export function getMytCurrentYear(now = new Date()): number {
  return Number(toMytDateString(now).slice(0, 4));
}

export function toMytDateString(input: Date | string): string {
  const d = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) {
    return toMytDateString(new Date());
  }
  const shifted = new Date(d.getTime() + MYT_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getMytDateParts(input: Date | string): {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  yearMonth: string;
  dateStr: string;
} {
  const dateStr = toMytDateString(input);
  return {
    year: Number(dateStr.slice(0, 4)),
    month: Number(dateStr.slice(5, 7)),
    day: Number(dateStr.slice(8, 10)),
    yearMonth: dateStr.slice(0, 7),
    dateStr,
  };
}

export function getMytMonthRange(yearMonth: string): {
  start: Date;
  end: Date;
  year: number;
  month: number;
  daysInMonth: number;
  yearMonth: string;
} {
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)
    ? yearMonth
    : getMytCurrentMonth();
  const [year, month] = valid.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  const dd = String(daysInMonth).padStart(2, "0");
  return {
    year,
    month,
    daysInMonth,
    yearMonth: valid,
    start: new Date(`${year}-${mm}-01T00:00:00.000+08:00`),
    end: new Date(`${year}-${mm}-${dd}T23:59:59.999+08:00`),
  };
}

export function getMytYearRange(year: number): {
  start: Date;
  end: Date;
  year: number;
} {
  const safeYear =
    Number.isInteger(year) && year >= 2000 && year <= 2100
      ? year
      : getMytCurrentYear();
  return {
    year: safeYear,
    start: new Date(`${safeYear}-01-01T00:00:00.000+08:00`),
    end: new Date(`${safeYear}-12-31T23:59:59.999+08:00`),
  };
}

/**
 * Parses a user-supplied date safely.
 * Plain "YYYY-MM-DD" strings anchor to noon MYT (+08:00) so timezone conversion never shifts the day.
 */
export function parseUserDate(val: unknown, fallback?: Date): Date | null {
  if (val === undefined || val === null || val === "") {
    return fallback ?? null;
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T12:00:00.000+08:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function roundMoney(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}
