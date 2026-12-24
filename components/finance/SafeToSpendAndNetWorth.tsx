"use client";

import React from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { ShieldCheck, AlertTriangle, TrendingUp, TrendingDown, Globe } from "lucide-react";
import { formatCurrency } from "@/lib/category-meta";
import { getCurrencySymbol } from "@/lib/constants";
import type { SafeToSpendStats, NetWorthPoint } from "@/lib/finance-utils";

interface Props {
  safeToSpend: SafeToSpendStats | null;
  netWorthHistory: NetWorthPoint[];
  fxInfo?: {
    baseCurrency: string;
    isMultiCurrency: boolean;
    source: "live" | "fallback";
  } | null;
  currency: string;
}

const NetWorthTooltip = ({ active, payload, label, currency }: any) => {
  if (!active || !payload?.length) return null;
  const pt: NetWorthPoint = payload[0].payload;
  return (
    <div className="rounded-xl border border-slate-700 bg-[#0d1322] px-3 py-2 text-xs shadow-xl">
      <p className="font-semibold text-white">{pt.month}</p>
      <p className="mt-1 text-emerald-400 font-bold tabular-nums">
        Net Worth: {formatCurrency(pt.netWorth, currency)}
      </p>
      <p
        className={`mt-0.5 text-[11px] tabular-nums ${
          pt.netCashflow >= 0 ? "text-blue-300" : "text-rose-300"
        }`}
      >
        Month Cashflow: {pt.netCashflow >= 0 ? "+" : ""}
        {formatCurrency(pt.netCashflow, currency)}
      </p>
    </div>
  );
};

export const SafeToSpendAndNetWorth: React.FC<Props> = ({
  safeToSpend,
  netWorthHistory,
  fxInfo,
  currency,
}) => {
  const sym = getCurrencySymbol(currency);
  const firstPt = netWorthHistory[0];
  const lastPt = netWorthHistory[netWorthHistory.length - 1];
  const yearlyNetDelta =
    firstPt && lastPt ? Number((lastPt.netWorth - firstPt.netWorth).toFixed(2)) : 0;

  const usedPct =
    safeToSpend && safeToSpend.referenceCap > 0
      ? Math.min(
          100,
          Math.max(
            0,
            ((safeToSpend.spent + safeToSpend.upcomingBills) / safeToSpend.referenceCap) * 100
          )
        )
      : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Safe-to-Spend Card */}
      <div className="lg:col-span-5 glass-card rounded-2xl p-5 border border-slate-800 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {safeToSpend?.isOverspent ? (
                <AlertTriangle className="h-4 w-4 text-rose-400" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              )}
              <h3 className="text-sm font-bold text-white">Safe-to-Spend</h3>
            </div>
            {safeToSpend && (
              <span className="rounded-full bg-slate-900 border border-slate-700 px-2.5 py-0.5 text-[10px] font-medium text-slate-300">
                {safeToSpend.remainingDays > 0
                  ? `${safeToSpend.remainingDays} days left`
                  : "Closed month"}
              </span>
            )}
          </div>

          {!safeToSpend || safeToSpend.basis === "NONE" ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-[#090d16] p-4 text-xs text-slate-400">
              Set monthly category budgets below (or record income) to unlock your daily safe-to-spend allowance.
            </div>
          ) : (
            <>
              <div>
                <p className="text-[11px] text-slate-400">
                  {safeToSpend.isOverspent
                    ? "Over monthly limit (including upcoming bills)"
                    : safeToSpend.remainingDays > 0
                    ? "Daily safe allowance for rest of month"
                    : "Final monthly surplus"}
                </p>
                <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                  <span
                    className={`text-2xl sm:text-3xl font-bold tabular-nums ${
                      safeToSpend.isOverspent ? "text-rose-400" : "text-emerald-400"
                    }`}
                  >
                    {safeToSpend.remainingDays > 0 && !safeToSpend.isOverspent
                      ? formatCurrency(safeToSpend.safePerDay, currency)
                      : formatCurrency(safeToSpend.remainingTotal, currency)}
                  </span>
                  {safeToSpend.remainingDays > 0 && !safeToSpend.isOverspent && (
                    <span className="text-xs text-slate-400">/ day</span>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      safeToSpend.isOverspent
                        ? "bg-rose-500"
                        : usedPct >= 80
                        ? "bg-amber-400"
                        : "bg-emerald-500"
                    }`}
                    style={{ width: `${usedPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
                  <span>
                    Remaining:{" "}
                    <strong className={safeToSpend.isOverspent ? "text-rose-300" : "text-slate-200"}>
                      {formatCurrency(safeToSpend.remainingTotal, currency)}
                    </strong>
                  </span>
                  <span>
                    {safeToSpend.basis === "BUDGET" ? "Budget Cap" : "Income Cap"}:{" "}
                    {formatCurrency(safeToSpend.referenceCap, currency)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2">
                  <span className="text-slate-400 block">Spent so far</span>
                  <span className="font-semibold text-white tabular-nums">
                    {formatCurrency(safeToSpend.spent, currency)}
                  </span>
                </div>
                <div className="rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2">
                  <span className="text-slate-400 block">Upcoming bills</span>
                  <span className="font-semibold text-amber-300 tabular-nums">
                    {formatCurrency(safeToSpend.upcomingBills, currency)}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>

        {fxInfo?.isMultiCurrency && (
          <div className="flex items-center gap-1.5 rounded-lg bg-blue-500/10 border border-blue-500/20 px-2.5 py-1.5 text-[10px] text-blue-300">
            <Globe className="h-3 w-3 shrink-0" />
            <span>
              Multi-currency auto-converted to {fxInfo.baseCurrency} (
              {fxInfo.source === "live" ? "live FX" : "baseline FX"})
            </span>
          </div>
        )}
      </div>

      {/* 12-Month Net Worth History Card */}
      <div className="lg:col-span-7 glass-card rounded-2xl p-5 border border-slate-800 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-bold text-white">12-Month Net Worth Trend</h3>
            <p className="text-[11px] text-slate-400">
              Reconstructed from live account balances & cashflow history
            </p>
          </div>
          {netWorthHistory.length > 1 && (
            <div
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums border ${
                yearlyNetDelta >= 0
                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                  : "bg-rose-500/10 text-rose-300 border-rose-500/30"
              }`}
            >
              {yearlyNetDelta >= 0 ? (
                <TrendingUp className="h-3.5 w-3.5" />
              ) : (
                <TrendingDown className="h-3.5 w-3.5" />
              )}
              <span>
                {yearlyNetDelta >= 0 ? "+" : ""}
                {formatCurrency(yearlyNetDelta, currency)}
              </span>
            </div>
          )}
        </div>

        <div className="h-48 w-full">
          {netWorthHistory.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-500">
              Add accounts and transactions to view your net worth trajectory.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={netWorthHistory} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="netWorthGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "#94a3b8", fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "#94a3b8", fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                  tickFormatter={(v) =>
                    `${sym}${Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : v}`
                  }
                />
                <Tooltip content={<NetWorthTooltip currency={currency} />} />
                <Area
                  type="monotone"
                  dataKey="netWorth"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#netWorthGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
};
