import { Transaction, MonthlyStats, YearlyStats } from "./types";
import { getCategoryMeta } from "./category-meta";
import {
  getMytCurrentMonth,
  getMytCurrentYear,
  getMytDateParts,
  getMytMonthRange,
  getMytTodayString,
  roundMoney,
} from "./date-utils";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function computeMonthlyStats(
  transactions: Transaction[],
  yearMonth: string // "YYYY-MM"
): MonthlyStats {
  const range = getMytMonthRange(yearMonth);
  const { year, month, daysInMonth } = range;

  const dailyMap = new Map<number, { expense: number; income: number }>();
  for (let d = 1; d <= daysInMonth; d++) {
    dailyMap.set(d, { expense: 0, income: 0 });
  }

  let totalExpense = 0;
  let totalIncome = 0;
  let transactionCount = 0;
  const categoryTotals: Record<string, { total: number; count: number }> = {};

  for (const t of transactions) {
    const parts = getMytDateParts(t.date);
    if (parts.year !== year || parts.month !== month) continue;
    if (t.type === "TRANSFER") continue; // Exclude inter-account transfers from spend/income

    const amt = Number.isFinite(t.amount) ? t.amount : 0;
    transactionCount += 1;

    const bucket = dailyMap.get(parts.day);
    if (t.type === "EXPENSE") {
      totalExpense += amt;
      if (bucket) bucket.expense += amt;
      if (!categoryTotals[t.category]) {
        categoryTotals[t.category] = { total: 0, count: 0 };
      }
      categoryTotals[t.category].total += amt;
      categoryTotals[t.category].count += 1;
    } else if (t.type === "INCOME") {
      totalIncome += amt;
      if (bucket) bucket.income += amt;
    }
  }

  const roundedExpense = roundMoney(totalExpense);
  const roundedIncome = roundMoney(totalIncome);
  const netSavings = roundMoney(roundedIncome - roundedExpense);
  const savingsRate =
    roundedIncome > 0
      ? roundMoney((netSavings / roundedIncome) * 100)
      : roundedExpense > 0
      ? -100
      : 0;

  // For the current in-progress month, average over elapsed days instead of full daysInMonth
  const todayParts = getMytDateParts(getMytTodayString());
  const elapsedDays =
    range.yearMonth === getMytCurrentMonth()
      ? Math.max(1, todayParts.day)
      : daysInMonth;

  const categoryBreakdown = Object.entries(categoryTotals)
    .map(([category, data]) => {
      const meta = getCategoryMeta(category);
      return {
        category,
        total: roundMoney(data.total),
        percentage: roundedExpense > 0 ? roundMoney((data.total / roundedExpense) * 100) : 0,
        color: meta.color,
        count: data.count,
      };
    })
    .sort((a, b) => b.total - a.total);

  const mm = String(month).padStart(2, "0");
  const dailySpending = Array.from(dailyMap.entries()).map(([day, data]) => ({
    day,
    date: `${year}-${mm}-${String(day).padStart(2, "0")}`,
    expense: roundMoney(data.expense),
    income: roundMoney(data.income),
  }));

  return {
    month: range.yearMonth,
    monthName: `${MONTH_NAMES[month - 1]} ${year}`,
    totalExpense: roundedExpense,
    totalIncome: roundedIncome,
    netSavings,
    savingsRate,
    dailyAverageSpend: roundMoney(roundedExpense / elapsedDays),
    transactionCount,
    categoryBreakdown,
    dailySpending,
  };
}

export function computeYearlyStats(
  transactions: Transaction[],
  year: number
): YearlyStats {
  const safeYear =
    Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : getMytCurrentYear();

  const monthlyTotals = Array.from({ length: 12 }, () => ({ expense: 0, income: 0 }));
  const categoryTotals: Record<string, number> = {};
  let totalExpense = 0;
  let totalIncome = 0;

  // Single O(n) pass across all transactions in MYT timezone
  for (const t of transactions) {
    if (t.type === "TRANSFER") continue;
    const parts = getMytDateParts(t.date);
    if (parts.year !== safeYear) continue;

    const amt = Number.isFinite(t.amount) ? t.amount : 0;
    const mIdx = parts.month - 1;
    if (t.type === "EXPENSE") {
      totalExpense += amt;
      monthlyTotals[mIdx].expense += amt;
      categoryTotals[t.category] = (categoryTotals[t.category] || 0) + amt;
    } else if (t.type === "INCOME") {
      totalIncome += amt;
      monthlyTotals[mIdx].income += amt;
    }
  }

  const roundedExpense = roundMoney(totalExpense);
  const roundedIncome = roundMoney(totalIncome);
  const netSavings = roundMoney(roundedIncome - roundedExpense);
  const savingsRate =
    roundedIncome > 0
      ? roundMoney((netSavings / roundedIncome) * 100)
      : roundedExpense > 0
      ? -100
      : 0;

  const monthlyBreakdown = monthlyTotals.map((m, idx) => {
    const exp = roundMoney(m.expense);
    const inc = roundMoney(m.income);
    return {
      monthIndex: idx,
      monthName: MONTH_NAMES[idx],
      shortName: MONTH_SHORT[idx],
      expense: exp,
      income: inc,
      net: roundMoney(inc - exp),
    };
  });

  const todayParts = getMytDateParts(getMytTodayString());
  const elapsedMonths = safeYear === getMytCurrentYear() ? Math.max(1, todayParts.month) : 12;

  const topExpenseCategories = Object.entries(categoryTotals)
    .map(([category, total]) => ({
      category,
      total: roundMoney(total),
      percentage: roundedExpense > 0 ? roundMoney((total / roundedExpense) * 100) : 0,
      color: getCategoryMeta(category).color,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    year: safeYear,
    totalExpense: roundedExpense,
    totalIncome: roundedIncome,
    netSavings,
    savingsRate,
    monthlyAverageExpense: roundMoney(roundedExpense / elapsedMonths),
    monthlyAverageIncome: roundMoney(roundedIncome / elapsedMonths),
    monthlyBreakdown,
    topExpenseCategories,
  };
}

export interface SafeToSpendStats {
  month: string;
  basis: "BUDGET" | "INCOME" | "NONE";
  referenceCap: number;
  spent: number;
  upcomingBills: number;
  remainingTotal: number;
  remainingDays: number;
  safePerDay: number;
  isOverspent: boolean;
}

export function computeSafeToSpend(params: {
  monthlyExpense: number;
  monthlyIncome: number;
  budgets: Array<{ monthlyLimit: number }>;
  upcomingBillsTotal: number;
  yearMonth: string;
}): SafeToSpendStats {
  const range = getMytMonthRange(params.yearMonth);
  const currentMonth = getMytCurrentMonth();
  const todayParts = getMytDateParts(getMytTodayString());

  let remainingDays = range.daysInMonth;
  if (range.yearMonth === currentMonth) {
    remainingDays = Math.max(1, range.daysInMonth - todayParts.day + 1);
  } else if (range.yearMonth < currentMonth) {
    remainingDays = 0;
  }

  const totalBudget = roundMoney(
    params.budgets.reduce(
      (sum, b) => sum + (Number.isFinite(b.monthlyLimit) && b.monthlyLimit > 0 ? b.monthlyLimit : 0),
      0
    )
  );
  const basis: SafeToSpendStats["basis"] =
    totalBudget > 0 ? "BUDGET" : params.monthlyIncome > 0 ? "INCOME" : "NONE";
  const referenceCap =
    basis === "BUDGET" ? totalBudget : basis === "INCOME" ? roundMoney(params.monthlyIncome) : 0;

  const spent = roundMoney(params.monthlyExpense);
  const upcomingBills = roundMoney(Math.max(0, params.upcomingBillsTotal));
  const remainingTotal = basis === "NONE" ? 0 : roundMoney(referenceCap - spent - upcomingBills);
  const safePerDay =
    basis !== "NONE" && remainingDays > 0 && remainingTotal > 0
      ? roundMoney(remainingTotal / remainingDays)
      : 0;

  return {
    month: range.yearMonth,
    basis,
    referenceCap,
    spent,
    upcomingBills,
    remainingTotal,
    remainingDays,
    safePerDay,
    isOverspent: basis !== "NONE" && remainingTotal < 0,
  };
}

export interface NetWorthPoint {
  month: string; // "YYYY-MM"
  label: string; // e.g. "Dec" or "Jan 26"
  netWorth: number;
  netCashflow: number;
}

/**
 * Reconstructs month-end Net Worth history over the last `monthsCount` MYT months
 * by walking backwards from today's exact live account Net Worth using transaction deltas.
 */
export function computeNetWorthHistory(
  currentNetWorth: number,
  transactions: Array<{ amount: number; type: string; date: string | Date }>,
  monthsCount = 12,
  anchorMonth = getMytCurrentMonth()
): NetWorthPoint[] {
  const [anchorY, anchorM] = anchorMonth.split("-").map(Number);
  const months: Array<{ ym: string; year: number; month: number }> = [];
  for (let i = monthsCount - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(anchorY, anchorM - 1 - i, 15));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    months.push({ ym: `${y}-${String(m).padStart(2, "0")}`, year: y, month: m });
  }

  const cashflowByMonth = new Map<string, number>();
  for (const t of transactions) {
    if (t.type === "TRANSFER") continue;
    const parts = getMytDateParts(t.date);
    const ym = `${parts.year}-${String(parts.month).padStart(2, "0")}`;
    const amt = Number.isFinite(t.amount) ? t.amount : 0;
    const delta = t.type === "INCOME" ? amt : t.type === "EXPENSE" ? -amt : 0;
    cashflowByMonth.set(ym, (cashflowByMonth.get(ym) || 0) + delta);
  }

  const points: NetWorthPoint[] = new Array(months.length);
  let runningNetWorth = roundMoney(currentNetWorth);

  for (let i = months.length - 1; i >= 0; i--) {
    const { ym, year, month } = months[i];
    const flow = roundMoney(cashflowByMonth.get(ym) || 0);
    const shortLabel =
      month === 1 || i === 0
        ? `${MONTH_SHORT[month - 1]} ${String(year).slice(-2)}`
        : MONTH_SHORT[month - 1];
    points[i] = {
      month: ym,
      label: shortLabel,
      netWorth: roundMoney(runningNetWorth),
      netCashflow: flow,
    };
    runningNetWorth = roundMoney(runningNetWorth - flow);
  }

  return points;
}

export interface SmartInsightItem {
  id: string;
  tone: "warning" | "positive" | "info";
  text: string;
  href?: string;
}

export function getPreviousYearMonth(yearMonth: string): string {
  const { year, month } = getMytMonthRange(yearMonth);
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  return `${prevYear}-${String(prevMonth).padStart(2, "0")}`;
}

/**
 * Deterministic, zero-API-cost financial pulse insights comparing current month
 * against previous month, category budgets, and open IOUs.
 */
export function computeSmartInsights(params: {
  current: MonthlyStats;
  previous: MonthlyStats;
  budgets: Array<{ category: string; monthlyLimit: number }>;
  openIousOwedToMe?: number;
  openIousCount?: number;
  currencySymbol?: string;
}): SmartInsightItem[] {
  const { current, previous, budgets, openIousOwedToMe = 0, openIousCount = 0, currencySymbol = "RM" } = params;
  const insights: SmartInsightItem[] = [];

  // 1. Over-budget / near-limit warnings (>= 85%)
  const spentByCat = new Map(current.categoryBreakdown.map((c) => [c.category, c.total]));
  const overLimit: string[] = [];
  const nearLimit: string[] = [];
  for (const b of budgets) {
    if (!Number.isFinite(b.monthlyLimit) || b.monthlyLimit <= 0) continue;
    const spent = spentByCat.get(b.category) || 0;
    const ratio = spent / b.monthlyLimit;
    if (ratio >= 1) overLimit.push(b.category);
    else if (ratio >= 0.85) nearLimit.push(b.category);
  }
  if (overLimit.length > 0) {
    insights.push({
      id: "budget-over",
      tone: "warning",
      text: `Budget exceeded in ${overLimit.slice(0, 2).join(", ")}${overLimit.length > 2 ? ` (+${overLimit.length - 2})` : ""}`,
    });
  } else if (nearLimit.length > 0) {
    insights.push({
      id: "budget-near",
      tone: "warning",
      text: `Approaching budget limit (85%+) in ${nearLimit.slice(0, 2).join(", ")}`,
    });
  }

  // 2. Top surging category vs previous month (>= +25% and >= 50 currency units)
  const prevByCat = new Map(previous.categoryBreakdown.map((c) => [c.category, c.total]));
  let topSpike: { category: string; pct: number; diff: number } | null = null;
  for (const c of current.categoryBreakdown) {
    const prevAmt = prevByCat.get(c.category) || 0;
    if (prevAmt < 20) continue;
    const diff = roundMoney(c.total - prevAmt);
    const pct = Math.round((diff / prevAmt) * 100);
    if (pct >= 25 && diff >= 50 && (!topSpike || diff > topSpike.diff)) {
      topSpike = { category: c.category, pct, diff };
    }
  }
  if (topSpike) {
    insights.push({
      id: "cat-spike",
      tone: "warning",
      text: `${topSpike.category} is +${topSpike.pct}% (+${currencySymbol}${topSpike.diff.toFixed(0)}) vs ${previous.month}`,
      href: `/transactions?category=${encodeURIComponent(topSpike.category)}`,
    });
  } else if (previous.totalExpense > 100 && current.totalExpense > 0 && current.totalExpense < previous.totalExpense * 0.85) {
    const savedPct = Math.round(((previous.totalExpense - current.totalExpense) / previous.totalExpense) * 100);
    insights.push({
      id: "spend-down",
      tone: "positive",
      text: `Total spend is ${savedPct}% lower than ${previous.month}`,
    });
  }

  // 3. Open IOU receivable nudge
  if (openIousCount > 0 && openIousOwedToMe > 0) {
    insights.push({
      id: "iou-open",
      tone: "info",
      text: `${openIousCount} open IOU${openIousCount > 1 ? "s" : ""} · ${currencySymbol}${openIousOwedToMe.toFixed(2)} owed to you`,
      href: "/accounts",
    });
  }

  return insights.slice(0, 3);
}
