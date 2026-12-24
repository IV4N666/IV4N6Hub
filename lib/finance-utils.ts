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
