import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  computeMonthlyStats,
  computeYearlyStats,
  computeSafeToSpend,
  computeNetWorthHistory,
  computeSmartInsights,
  getPreviousYearMonth,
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
import { DEFAULT_CURRENCY, getCurrencySymbol } from "@/lib/constants";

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

    const next30dCutoff = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const [rawTransactions, budgets, activeAccounts, upcomingBills, bills30d, openIous] = await Promise.all([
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
      db.recurringBill.findMany({
        where: {
          isActive: true,
          nextDueDate: { lte: next30dCutoff },
        },
        include: {
          account: { select: { id: true, name: true, balance: true, currency: true, isArchived: true } },
        },
        orderBy: { nextDueDate: "asc" },
      }),
      db.iouRecord.findMany({
        where: { status: "OPEN", direction: "OWED_TO_ME" },
        select: { amount: true, paidAmount: true, currency: true },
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
    const prevMonth = computeMonthlyStats(transactions as any, getPreviousYearMonth(month));
    const yearly = computeYearlyStats(transactions as any, year);

    const openIousOwedToMe = roundMoney(
      openIous.reduce((sum, i) => {
        const rem = Math.max(0, toMoneyNumber(i.amount) - toMoneyNumber(i.paidAmount));
        return sum + convertCurrency(rem, i.currency, defaultCurrency, fxTable.rates);
      }, 0)
    );
    const insights = computeSmartInsights({
      current: monthly,
      previous: prevMonth,
      budgets: serializedBudgets,
      openIousOwedToMe,
      openIousCount: openIous.length,
      currencySymbol: getCurrencySymbol(defaultCurrency),
    });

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

    // Build 30-day cashflow forecast with per-account cumulative coverage check
    const cumulativeByAccount = new Map<string, number>();
    const nowMs = Date.now();
    let upcomingBills30dTotal = 0;
    const upcomingBills30d = bills30d
      .filter((b) => !b.account?.isArchived)
      .map((b) => {
        const amt = toMoneyNumber(b.amount);
        const billCurrency = b.currency || b.account?.currency || defaultCurrency;
        const convertedAmt = convertCurrency(amt, billCurrency, defaultCurrency, fxTable.rates);
        if (b.type === "EXPENSE") upcomingBills30dTotal += convertedAmt;

        let insufficientBalance = false;
        let shortfall = 0;
        const accBal = b.account ? toMoneyNumber(b.account.balance) : null;
        if (b.type === "EXPENSE" && b.account && accBal !== null) {
          const prevDue = cumulativeByAccount.get(b.account.id) || 0;
          const nextCum = roundMoney(prevDue + amt);
          cumulativeByAccount.set(b.account.id, nextCum);
          if (accBal < nextCum) {
            insufficientBalance = true;
            shortfall = roundMoney(nextCum - accBal);
          }
        }

        const daysUntilDue = Math.ceil((b.nextDueDate.getTime() - nowMs) / (1000 * 60 * 60 * 24));
        return {
          id: b.id,
          name: b.name,
          amount: amt,
          currency: billCurrency,
          type: b.type as "EXPENSE" | "INCOME",
          category: b.category,
          nextDueDate: b.nextDueDate.toISOString(),
          daysUntilDue,
          autoExecute: b.autoExecute,
          accountId: b.accountId,
          accountName: b.account?.name || null,
          accountBalance: accBal,
          insufficientBalance,
          shortfall,
        };
      });

    return NextResponse.json({
      success: true,
      monthly,
      yearly,
      budgets: serializedBudgets,
      safeToSpend,
      netWorthHistory,
      insights,
      upcomingBills30d,
      upcomingBills30dTotal: roundMoney(upcomingBills30dTotal),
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
