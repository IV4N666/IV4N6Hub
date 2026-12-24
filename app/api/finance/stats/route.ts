import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  computeMonthlyStats,
  computeYearlyStats,
  computeSafeToSpend,
  computeNetWorthHistory,
} from "@/lib/finance-utils";
import {
  computeAccountSummary,
  executeDueRecurringBills,
  serializeBudget,
  toMoneyNumber,
} from "@/lib/ledger";
import {
  getMytCurrentMonth,
  getMytCurrentYear,
  getMytMonthRange,
  getMytYearRange,
  roundMoney,
} from "@/lib/date-utils";
import { convertCurrency, detectMultiCurrency, getFxRates } from "@/lib/fx";
import { requireAuth, handleApiError } from "@/lib/api-utils";
import { DEFAULT_CURRENCY } from "@/lib/constants";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const monthParam = searchParams.get("month");
    const month =
      monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)
        ? monthParam
        : getMytCurrentMonth();
    const parsedYear = parseInt(searchParams.get("year") || "", 10);
    const year =
      Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
        ? parsedYear
        : getMytCurrentYear();

    // Fetch ONLY non-sensitive display config (NEVER expose geminiApiKey or adminPasswordHash!)
    const [config, fxTable] = await Promise.all([
      db.appConfig.findUnique({
        where: { id: "default" },
        select: { defaultCurrency: true, theme: true },
      }),
      getFxRates(),
    ]);
    const defaultCurrency = config?.defaultCurrency || DEFAULT_CURRENCY;

    // Optimistic-locked auto-execution of due recurring bills (race-safe across concurrent tabs)
    await executeDueRecurringBills(defaultCurrency).catch((err) => {
      console.warn("Recurring bill auto-execution warning:", err);
    });

    const curMonth = getMytCurrentMonth();
    const reqYear = Number(month.slice(0, 4));
    const curYear = getMytCurrentYear();
    // Ensure we also cover the trailing 12 months for accurate Net Worth History
    const minYear = Math.min(year, reqYear, curYear - 1);
    const maxYear = Math.max(year, reqYear, curYear);
    const { start: yearStart } = getMytYearRange(minYear);
    const { end: yearEnd } = getMytYearRange(maxYear);
    const reqMonthRange = getMytMonthRange(month);

    const [rawTransactions, budgets, activeAccounts, upcomingBills] = await Promise.all([
      db.transaction.findMany({
        where: { date: { gte: yearStart, lte: yearEnd } },
        select: {
          id: true,
          amount: true,
          type: true,
          category: true,
          currency: true,
          date: true,
        },
        orderBy: { date: "desc" },
      }),
      db.categoryBudget.findMany({ orderBy: { category: "asc" } }),
      db.account.findMany({
        where: { isArchived: false },
        select: { balance: true, type: true, currency: true },
      }),
      db.recurringBill.findMany({
        where: {
          isActive: true,
          type: "EXPENSE",
          nextDueDate: {
            gte: month === curMonth ? new Date() : reqMonthRange.start,
            lte: reqMonthRange.end,
          },
        },
        select: { amount: true, currency: true },
      }),
    ]);

    const isMultiCurrency =
      detectMultiCurrency(
        rawTransactions.map((t) => t.currency),
        defaultCurrency
      ) ||
      detectMultiCurrency(
        activeAccounts.map((a) => a.currency),
        defaultCurrency
      );

    // Convert non-base-currency transactions into defaultCurrency for accurate aggregated stats
    const transactions = rawTransactions.map((t) => ({
      ...t,
      amount: convertCurrency(toMoneyNumber(t.amount), t.currency, defaultCurrency, fxTable.rates),
      date: t.date.toISOString(),
      source: "WEB_MANUAL",
    }));

    const serializedBudgets = budgets.map(serializeBudget);
    const monthly = computeMonthlyStats(transactions as any, month);
    const yearly = computeYearlyStats(transactions as any, year);

    const upcomingBillsTotal = roundMoney(
      upcomingBills.reduce(
        (sum, b) =>
          sum + convertCurrency(toMoneyNumber(b.amount), b.currency, defaultCurrency, fxTable.rates),
        0
      )
    );

    const safeToSpend = computeSafeToSpend({
      monthlyExpense: monthly.totalExpense,
      monthlyIncome: monthly.totalIncome,
      budgets: serializedBudgets,
      upcomingBillsTotal,
      yearMonth: month,
    });

    const accountSummary = computeAccountSummary(
      activeAccounts.map((a) => ({
        type: a.type,
        balance: convertCurrency(toMoneyNumber(a.balance), a.currency, defaultCurrency, fxTable.rates),
      }))
    );

    const netWorthHistory = computeNetWorthHistory(
      accountSummary.netWorth,
      transactions,
      12,
      curMonth
    );

    return NextResponse.json({
      success: true,
      monthly,
      yearly,
      budgets: serializedBudgets,
      safeToSpend,
      netWorthHistory,
      fxInfo: {
        baseCurrency: defaultCurrency,
        isMultiCurrency,
        source: fxTable.source,
        updatedAt: fxTable.updatedAt,
      },
      config: {
        defaultCurrency,
        theme: config?.theme || "dark",
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch financial stats");
  }
}
