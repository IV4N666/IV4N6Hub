import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeMonthlyStats, computeYearlyStats } from "@/lib/finance-utils";
import { executeDueRecurringBills, serializeBudget, toMoneyNumber } from "@/lib/ledger";
import { getMytCurrentMonth, getMytCurrentYear, getMytYearRange } from "@/lib/date-utils";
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
    const config = await db.appConfig.findUnique({
      where: { id: "default" },
      select: { defaultCurrency: true, theme: true },
    });
    const defaultCurrency = config?.defaultCurrency || DEFAULT_CURRENCY;

    // Optimistic-locked auto-execution of due recurring bills (race-safe across concurrent tabs)
    await executeDueRecurringBills(defaultCurrency).catch((err) => {
      console.warn("Recurring bill auto-execution warning:", err);
    });

    const reqYear = Number(month.slice(0, 4));
    const minYear = Math.min(year, reqYear);
    const maxYear = Math.max(year, reqYear);
    const { start: yearStart } = getMytYearRange(minYear);
    const { end: yearEnd } = getMytYearRange(maxYear);

    const [rawTransactions, budgets] = await Promise.all([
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
    ]);

    const transactions = rawTransactions.map((t) => ({
      ...t,
      amount: toMoneyNumber(t.amount),
      date: t.date.toISOString(),
      source: "WEB_MANUAL",
    }));

    const monthly = computeMonthlyStats(transactions as any, month);
    const yearly = computeYearlyStats(transactions as any, year);

    return NextResponse.json({
      success: true,
      monthly,
      yearly,
      budgets: budgets.map(serializeBudget),
      config: {
        defaultCurrency,
        theme: config?.theme || "dark",
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch financial stats");
  }
}
