"use client";

import React, { useState, useEffect, useCallback, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  PlusCircle,
  ArrowRightLeft,
  Repeat,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import {
  MonthlyStats,
  YearlyStats,
  CategoryBudget,
  Transaction,
  Account,
  TransactionType,
} from "@/lib/types";
import { MetricCards } from "@/components/finance/MetricCards";
import { ExpenseCharts } from "@/components/finance/ExpenseCharts";
import { CategoryBudgetList } from "@/components/finance/CategoryBudgetList";
import { RecentTransactions } from "@/components/finance/RecentTransactions";
import { DashboardTasksAndNotes } from "@/components/finance/DashboardTasksAndNotes";
import { AccountBalanceGrid } from "@/components/finance/AccountBalanceGrid";
import { RecurringBillsModal } from "@/components/finance/RecurringBillsModal";
import { SafeToSpendAndNetWorth } from "@/components/finance/SafeToSpendAndNetWorth";
import {
  UpcomingBillsStrip,
  UpcomingBillForecastItem,
} from "@/components/finance/UpcomingBillsStrip";
import { SmartInsightsBar } from "@/components/finance/SmartInsightsBar";
import type { SafeToSpendStats, NetWorthPoint, SmartInsightItem } from "@/lib/finance-utils";
import { useApp } from "@/components/providers/AppProvider";
import { APP_REFRESH_EVENT } from "@/lib/constants";
import { format, subMonths, addMonths, isValid, parse } from "date-fns";

function DashboardSkeleton() {
  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto" aria-busy="true" aria-label="Loading financial dashboard">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {[1, 2, 3].map((n) => (
          <div key={n} className="h-28 rounded-2xl border border-slate-800 bg-[#111827] animate-pulse" />
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="h-28 rounded-2xl border border-slate-800 bg-[#111827] animate-pulse" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="h-80 lg:col-span-5 rounded-2xl border border-slate-800 bg-[#111827] animate-pulse" />
        <div className="h-80 lg:col-span-7 rounded-2xl border border-slate-800 bg-[#111827] animate-pulse" />
      </div>
    </div>
  );
}

function FinanceDashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialView: "monthly" | "yearly" =
    searchParams.get("view") === "yearly" ? "yearly" : "monthly";
  const paramMonth = searchParams.get("month");
  const parsedParamDate = paramMonth
    ? parse(paramMonth, "yyyy-MM", new Date())
    : null;
  const initialDate =
    parsedParamDate && isValid(parsedParamDate) ? parsedParamDate : new Date();

  const { currency, openAddTransaction } = useApp();
  const [viewMode, setViewMode] = useState<"monthly" | "yearly">(initialView);
  const [currentDate, setCurrentDate] = useState<Date>(initialDate);
  const [monthlyStats, setMonthlyStats] = useState<MonthlyStats | null>(null);
  const [yearlyStats, setYearlyStats] = useState<YearlyStats | null>(null);
  const [budgets, setBudgets] = useState<CategoryBudget[]>([]);
  const [safeToSpend, setSafeToSpend] = useState<SafeToSpendStats | null>(null);
  const [netWorthHistory, setNetWorthHistory] = useState<NetWorthPoint[]>([]);
  const [upcomingBills30d, setUpcomingBills30d] = useState<UpcomingBillForecastItem[]>([]);
  const [upcomingBills30dTotal, setUpcomingBills30dTotal] = useState(0);
  const [insights, setInsights] = useState<SmartInsightItem[]>([]);
  const [fxInfo, setFxInfo] = useState<{
    baseCurrency: string;
    isMultiCurrency: boolean;
    source: "live" | "fallback";
  } | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountSummary, setAccountSummary] = useState({
    totalAssets: 0,
    totalLiabilities: 0,
    netWorth: 0,
  });
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [isRecurringModalOpen, setIsRecurringModalOpen] = useState(false);
  const [aiAdvice, setAiAdvice] = useState<string | null>(null);
  const [aiAdviceLoading, setAiAdviceLoading] = useState(false);

  // Sync URL Back/Forward changes
  useEffect(() => {
    const v = searchParams.get("view") === "yearly" ? "yearly" : "monthly";
    setViewMode(v);
    const m = searchParams.get("month");
    if (m) {
      const parsed = parse(m, "yyyy-MM", new Date());
      if (isValid(parsed)) setCurrentDate(parsed);
    }
  }, [searchParams]);

  const handleGenerateAiAdvice = async () => {
    setAiAdviceLoading(true);
    try {
      const res = await fetch("/api/ai/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "请帮我查询并诊断本月的财务收支情况、分类支出占比和账户余额，并给出3条简短实用的理财省钱建议",
          defaultCurrency: currency,
          autoSave: false,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setAiAdvice(`生成诊断失败：${data?.error || `HTTP ${res.status}`}`);
        return;
      }
      setAiAdvice(data.message || data.parsed?.replyMessage || "已完成财务分析。");
    } catch (e: any) {
      setAiAdvice(`生成诊断失败: ${e.message}`);
    } finally {
      setAiAdviceLoading(false);
    }
  };

  const currentYearMonth = format(currentDate, "yyyy-MM");
  const currentYear = currentDate.getFullYear();

  const syncUrlParams = useCallback(
    (nextView: "monthly" | "yearly", nextDate: Date) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("view", nextView);
      params.set("month", format(nextDate, "yyyy-MM"));
      router.replace(`/finance?${params.toString()}`, { scroll: false });
    },
    [router, searchParams]
  );

  const fetchData = useCallback(async (signal?: AbortSignal) => {
    try {
      setLoading(true);
      setFetchError(null);
      const [statsRes, txRes, accRes] = await Promise.all([
        fetch(`/api/finance/stats?month=${currentYearMonth}&year=${currentYear}`, { signal }),
        fetch(`/api/finance/transactions?limit=10`, { signal }),
        fetch(`/api/finance/accounts`, { signal }),
      ]);

      const [statsData, txData, accData] = await Promise.all([
        statsRes.json().catch(() => ({ success: false, error: `HTTP ${statsRes.status}` })),
        txRes.json().catch(() => ({ success: false, error: `HTTP ${txRes.status}` })),
        accRes.json().catch(() => ({ success: false, error: `HTTP ${accRes.status}` })),
      ]);

      const errors: string[] = [];

      if (statsRes.ok && statsData.success) {
        setMonthlyStats(statsData.monthly);
        setYearlyStats(statsData.yearly);
        setBudgets(statsData.budgets || []);
        setSafeToSpend(statsData.safeToSpend || null);
        setNetWorthHistory(statsData.netWorthHistory || []);
        setUpcomingBills30d(statsData.upcomingBills30d || []);
        setUpcomingBills30dTotal(statsData.upcomingBills30dTotal || 0);
        setInsights(statsData.insights || []);
        setFxInfo(statsData.fxInfo || null);
      } else {
        errors.push(statsData.error || "Failed to load financial statistics.");
      }

      if (txRes.ok && txData.success) {
        setTransactions(txData.transactions || []);
      } else {
        errors.push(txData.error || "Failed to load recent transactions.");
      }

      if (accRes.ok && accData.success) {
        setAccounts(accData.accounts || []);
        if (accData.summary) setAccountSummary(accData.summary);
      } else {
        errors.push(accData.error || "Failed to load account balances.");
      }

      if (errors.length > 0) setFetchError(errors[0]);
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error("Failed to load dashboard data:", err);
      setFetchError(err?.message || "Unable to reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [currentYearMonth, currentYear]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchData(ctrl.signal);
    return () => ctrl.abort();
  }, [fetchData]);

  useEffect(() => {
    const onGlobalRefresh = () => fetchData();
    window.addEventListener(APP_REFRESH_EVENT, onGlobalRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onGlobalRefresh);
  }, [fetchData]);

  const handleViewChange = (nextView: "monthly" | "yearly") => {
    setViewMode(nextView);
    syncUrlParams(nextView, currentDate);
  };

  const handleDateChange = (nextDate: Date) => {
    setCurrentDate(nextDate);
    syncUrlParams(viewMode, nextDate);
  };

  const handlePrevMonth = () => handleDateChange(subMonths(currentDate, 1));
  const handleNextMonth = () => handleDateChange(addMonths(currentDate, 1));
  const handlePrevYear = () =>
    handleDateChange(new Date(currentDate.getFullYear() - 1, currentDate.getMonth(), 1));
  const handleNextYear = () =>
    handleDateChange(new Date(currentDate.getFullYear() + 1, currentDate.getMonth(), 1));

  const handleOpenModal = (type: TransactionType = "EXPENSE") => {
    openAddTransaction(type);
  };
  const isCurrentPeriod = currentYearMonth === format(new Date(), "yyyy-MM");

  if (loading && !monthlyStats && !fetchError) {
    return <DashboardSkeleton />;
  }

  const hasLoadedData = Boolean(monthlyStats && yearlyStats);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Inline Error Banner (never silently show RM 0.00 or empty state on failure) */}
      {fetchError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold text-rose-100">Could not load financial data</p>
              <p className="mt-0.5 text-rose-300/90 break-words">{fetchError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => fetchData()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* AI Monthly Financial Diagnosis Expandable Card */}
      {aiAdvice && (
        <div className="rounded-2xl border border-amber-500/40 bg-[#111827] p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-300">
              AI Monthly Financial Diagnosis
            </span>
            <button
              type="button"
              onClick={() => setAiAdvice(null)}
              aria-label="Dismiss AI diagnosis"
              className="text-xs text-slate-400 hover:text-white px-2 py-0.5 rounded bg-slate-800"
            >
              Close
            </button>
          </div>
          <div className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed pt-1">
            {aiAdvice.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/^###\s+/gm, "")}
          </div>
        </div>
      )}

      {/* Control Bar: Period & Primary Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Financial Overview
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            {viewMode === "monthly"
              ? `${format(currentDate, "MMMM yyyy")} spending, income, and budgets`
              : `${currentYear} annual cashflow and category totals`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* Monthly / Yearly Switcher */}
          <div className="flex rounded-xl bg-[#111827] border border-slate-800 p-1 text-xs">
            <button
              type="button"
              onClick={() => handleViewChange("monthly")}
              aria-pressed={viewMode === "monthly"}
              className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                viewMode === "monthly"
                  ? "bg-blue-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => handleViewChange("yearly")}
              aria-pressed={viewMode === "yearly"}
              className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                viewMode === "yearly"
                  ? "bg-blue-600 text-white"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Yearly
            </button>
          </div>

          {/* Date Selector */}
          <div className="flex items-center rounded-xl bg-[#111827] border border-slate-800 px-1.5 py-1 text-xs text-slate-200">
            <button
              type="button"
              onClick={viewMode === "monthly" ? handlePrevMonth : handlePrevYear}
              aria-label={viewMode === "monthly" ? "Previous month" : "Previous year"}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <span className="px-2.5 font-semibold min-w-[112px] text-center tabular-nums">
              {viewMode === "monthly"
                ? format(currentDate, "MMMM yyyy")
                : `${currentYear}`}
            </span>

            <button
              type="button"
              onClick={viewMode === "monthly" ? handleNextMonth : handleNextYear}
              aria-label={viewMode === "monthly" ? "Next month" : "Next year"}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            {!isCurrentPeriod && (
              <button
                type="button"
                onClick={() => handleDateChange(new Date())}
                className="ml-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] font-semibold text-blue-300"
              >
                Today
              </button>
            )}
          </div>

          {/* AI Diagnosis, Subscriptions & Transfer */}
          <button
            type="button"
            onClick={handleGenerateAiAdvice}
            disabled={aiAdviceLoading}
            className="flex items-center gap-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 border border-slate-800 px-3 py-2 text-xs font-semibold text-amber-300 transition-colors active:scale-95 disabled:opacity-50"
          >
            <span>{aiAdviceLoading ? "Analyzing..." : "AI Insights"}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsRecurringModalOpen(true)}
            className="flex items-center gap-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 border border-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors active:scale-95"
          >
            <Repeat className="h-3.5 w-3.5 text-slate-400" />
            <span>Bills</span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenModal("TRANSFER")}
            className="flex items-center gap-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 border border-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors active:scale-95"
            title="Transfer between accounts"
          >
            <ArrowRightLeft className="h-3.5 w-3.5 text-slate-400" />
            <span>Transfer</span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenModal("EXPENSE")}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors active:scale-95 md:hidden"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            <span>Record</span>
          </button>
        </div>
      </div>

      {/* Only render financial totals & lists when data succeeded or already loaded */}
      {(hasLoadedData || !fetchError) && (
        <>
          {/* Zero-Cost Proactive Smart Financial Pulse */}
          <SmartInsightsBar insights={insights} />

          {/* Multi-Account Balances & Net Worth */}
          <AccountBalanceGrid
            accounts={accounts}
            summary={accountSummary}
            currency={currency}
          />

          {/* Metric Cards (Monthly & Yearly calculations) */}
          {monthlyStats && yearlyStats && (
            <MetricCards
              monthly={monthlyStats}
              yearly={yearlyStats}
              currency={currency}
              viewMode={viewMode}
            />
          )}

          {/* Safe-to-Spend Daily Allowance & 12-Month Net Worth Curve */}
          <SafeToSpendAndNetWorth
            safeToSpend={safeToSpend}
            netWorthHistory={netWorthHistory}
            fxInfo={fxInfo}
            currency={currency}
          />

          {/* Upcoming 30-Day Recurring Bills & Cashflow Shortfall Alerts */}
          <UpcomingBillsStrip
            bills={upcomingBills30d}
            totalDue30d={upcomingBills30dTotal}
            currency={currency}
            onManageBills={() => setIsRecurringModalOpen(true)}
          />

          {/* Interactive Charts */}
          {monthlyStats && yearlyStats && (
            <ExpenseCharts
              monthly={monthlyStats}
              yearly={yearlyStats}
              currency={currency}
              viewMode={viewMode}
            />
          )}

          {/* Category Budgets vs Spending */}
          {monthlyStats && budgets.length > 0 && (
            <CategoryBudgetList
              budgets={budgets}
              monthly={monthlyStats}
              currency={currency}
              onBudgetUpdated={() => fetchData()}
            />
          )}

          {/* Smart Tasks & Notes Widget */}
          <DashboardTasksAndNotes />

          {/* Recent Transactions list */}
          <RecentTransactions
            transactions={transactions}
            currency={currency}
            onOpenAddModal={() => handleOpenModal("EXPENSE")}
          />
        </>
      )}

      <RecurringBillsModal
        isOpen={isRecurringModalOpen}
        onClose={() => setIsRecurringModalOpen(false)}
        currency={currency}
        accounts={accounts}
        onSuccess={() => fetchData()}
      />
    </div>
  );
}

export default function FinanceDashboard() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <FinanceDashboardContent />
    </Suspense>
  );
}
