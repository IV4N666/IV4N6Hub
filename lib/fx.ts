import { roundMoney } from "@/lib/date-utils";
import { DEFAULT_CURRENCY } from "@/lib/constants";

export interface FxRateTable {
  base: "MYR";
  rates: Record<string, number>; // units of currency per 1 MYR
  source: "live" | "fallback";
  updatedAt: string;
}

// Conservative MYR baseline rates (units per 1 MYR) used if live FX endpoint is unavailable
const FALLBACK_MYR_RATES: Record<string, number> = {
  MYR: 1,
  USD: 0.225,
  SGD: 0.302,
  EUR: 0.214,
  GBP: 0.179,
  AUD: 0.358,
  CAD: 0.322,
  CNY: 1.64,
  JPY: 35.2,
};

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
let cachedTable: { fetchedAt: number; table: FxRateTable } | null = null;

export function getFallbackFxRates(): FxRateTable {
  return {
    base: "MYR",
    rates: { ...FALLBACK_MYR_RATES },
    source: "fallback",
    updatedAt: new Date().toISOString(),
  };
}

export async function getFxRates(): Promise<FxRateTable> {
  if (cachedTable && Date.now() - cachedTable.fetchedAt < CACHE_TTL_MS) {
    return cachedTable.table;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/MYR", {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`FX HTTP ${res.status}`);
    const data = await res.json();
    if (data?.result === "success" && data?.rates && typeof data.rates === "object") {
      const merged: Record<string, number> = { ...FALLBACK_MYR_RATES };
      for (const code of Object.keys(FALLBACK_MYR_RATES)) {
        const val = Number(data.rates[code]);
        if (Number.isFinite(val) && val > 0) merged[code] = val;
      }
      merged.MYR = 1;
      const table: FxRateTable = {
        base: "MYR",
        rates: merged,
        source: "live",
        updatedAt: new Date().toISOString(),
      };
      cachedTable = { fetchedAt: Date.now(), table };
      return table;
    }
  } catch {
    // Graceful silent fallback so financial pages never stall on third-party FX
  } finally {
    clearTimeout(timeout);
  }

  const fallback = getFallbackFxRates();
  // Short retry cache (30 min) on failure so we don't re-hit unreachable API on every request
  cachedTable = { fetchedAt: Date.now() - (CACHE_TTL_MS - 30 * 60 * 1000), table: fallback };
  return fallback;
}

/**
 * Pure currency conversion using an MYR-anchored rate map.
 * Short-circuits identically when `from === to` so same-currency math has zero FX rounding drift.
 */
export function convertCurrency(
  amount: number,
  fromCurrency: string | null | undefined,
  toCurrency: string | null | undefined,
  rates: Record<string, number> = FALLBACK_MYR_RATES
): number {
  const safeAmt = Number.isFinite(amount) ? amount : 0;
  const from = (fromCurrency || DEFAULT_CURRENCY).toUpperCase();
  const to = (toCurrency || DEFAULT_CURRENCY).toUpperCase();
  if (from === to || safeAmt === 0) return roundMoney(safeAmt);

  const fromRate = rates[from];
  const toRate = rates[to];
  if (!fromRate || !toRate || fromRate <= 0 || toRate <= 0) {
    return roundMoney(safeAmt);
  }
  const inMyr = safeAmt / fromRate;
  return roundMoney(inMyr * toRate);
}

export function detectMultiCurrency(
  currencies: Array<string | null | undefined>,
  baseCurrency: string
): boolean {
  const base = (baseCurrency || DEFAULT_CURRENCY).toUpperCase();
  return currencies.some((c) => Boolean(c) && String(c).toUpperCase() !== base);
}
