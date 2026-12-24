"use client";

import React from "react";
import {
  TrendingDown,
  TrendingUp,
  Wallet,
  PiggyBank,
  Calendar,
  Flame,
} from "lucide-react";
import { MonthlyStats, YearlyStats } from "@/lib/types";
import { formatCurrency } from "@/lib/category-meta";

interface MetricCardsProps {
  monthly: MonthlyStats;
  yearly: YearlyStats;
  currency: string;
  viewMode: "monthly" | "yearly";
}

export const MetricCards: React.FC<MetricCardsProps> = ({
  monthly,
  yearly,
  currency,
  viewMode,
}) => {
  const isMonthly = viewMode === "monthly";

  const totalExpense = isMonthly ? monthly.totalExpense : yearly.totalExpense;
  const totalIncome = isMonthly ? monthly.totalIncome : yearly.totalIncome;
  const netSavings = isMonthly ? monthly.netSavings : yearly.netSavings;
  const savingsRate = isMonthly ? monthly.savingsRate : yearly.savingsRate;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {/* Total Spending */}
      <div className="glass-card glass-card-hover rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">
            {isMonthly ? "Monthly spending" : "Yearly spending"}
          </span>
          <TrendingDown className="h-4 w-4 text-rose-400" aria-hidden="true" />
        </div>
        <div className="mt-2.5">
          <div className="text-2xl font-bold tracking-tight text-white font-mono tabular-nums">
            {formatCurrency(totalExpense, currency)}
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-400 font-mono tabular-nums">
            {isMonthly ? (
              <>
                <Flame className="h-3.5 w-3.5 text-orange-400 shrink-0" aria-hidden="true" />
                <span>
                  Avg {formatCurrency(monthly.dailyAverageSpend, currency)}/day
                </span>
              </>
            ) : (
              <>
                <Calendar className="h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
                <span>
                  Avg {formatCurrency(yearly.monthlyAverageExpense, currency)}/mo
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Total Income */}
      <div className="glass-card glass-card-hover rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">
            {isMonthly ? "Monthly income" : "Yearly income"}
          </span>
          <TrendingUp className="h-4 w-4 text-emerald-400" aria-hidden="true" />
        </div>
        <div className="mt-2.5">
          <div className="text-2xl font-bold tracking-tight text-white font-mono tabular-nums">
            {formatCurrency(totalIncome, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-400">
            {isMonthly ? monthly.monthName : `Year ${yearly.year}`}
          </div>
        </div>
      </div>

      {/* Net Balance / Savings */}
      <div className="glass-card glass-card-hover rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">
            Net savings
          </span>
          <Wallet
            className={`h-4 w-4 ${netSavings >= 0 ? "text-blue-400" : "text-rose-400"}`}
            aria-hidden="true"
          />
        </div>
        <div className="mt-2.5">
          <div
            className={`text-2xl font-bold tracking-tight font-mono tabular-nums ${
              netSavings >= 0 ? "text-blue-400" : "text-rose-400"
            }`}
          >
            {formatCurrency(netSavings, currency)}
          </div>
          <div className="mt-1.5 text-xs text-slate-400">
            {netSavings >= 0 ? "Surplus saved" : "Expenses exceed income"}
          </div>
        </div>
      </div>

      {/* Savings Rate */}
      <div className="glass-card glass-card-hover rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">
            Savings rate
          </span>
          <PiggyBank className="h-4 w-4 text-blue-400" aria-hidden="true" />
        </div>
        <div className="mt-2.5">
          <div
            className={`text-2xl font-bold tracking-tight font-mono tabular-nums ${
              savingsRate < 0 ? "text-rose-400" : "text-white"
            }`}
          >
            {savingsRate}%
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-400">
            <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-500 transition-[width] duration-300"
                style={{ width: `${Math.min(Math.max(savingsRate, 0), 100)}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
