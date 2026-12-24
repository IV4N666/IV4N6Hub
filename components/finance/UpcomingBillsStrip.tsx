"use client";

import React, { useState } from "react";
import { CalendarClock, AlertTriangle, Zap, Loader2 } from "lucide-react";
import { formatCurrency } from "@/lib/category-meta";
import { emitAppRefresh } from "@/lib/constants";

export interface UpcomingBillForecastItem {
  id: string;
  name: string;
  amount: number;
  currency: string;
  type: "EXPENSE" | "INCOME";
  category: string;
  nextDueDate: string;
  daysUntilDue: number;
  autoExecute: boolean;
  accountId: string | null;
  accountName: string | null;
  accountBalance: number | null;
  insufficientBalance: boolean;
  shortfall: number;
}

interface Props {
  bills: UpcomingBillForecastItem[];
  totalDue30d: number;
  currency: string;
  onManageBills: () => void;
}

export const UpcomingBillsStrip: React.FC<Props> = ({
  bills,
  totalDue30d,
  currency,
  onManageBills,
}) => {
  const [payingId, setPayingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!bills || bills.length === 0) return null;

  const hasShortfall = bills.some((b) => b.insufficientBalance);

  const handlePayNow = async (billId: string) => {
    if (payingId) return;
    setPayingId(billId);
    setError(null);
    try {
      const res = await fetch("/api/finance/recurring", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: billId, action: "EXECUTE_NOW" }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || "Failed to execute bill");
        return;
      }
      emitAppRefresh();
    } catch {
      setError("Network error while logging bill.");
    } finally {
      setPayingId(null);
    }
  };

  return (
    <div
      className={`glass-card rounded-2xl p-4 sm:p-5 border space-y-3 ${
        hasShortfall ? "border-amber-500/40" : "border-slate-800"
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock className={`h-4 w-4 ${hasShortfall ? "text-amber-400" : "text-blue-400"}`} />
          <h3 className="text-sm font-bold text-white">Upcoming 30-Day Cashflow Forecast</h3>
          <span className="rounded-full bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] font-semibold text-slate-300 tabular-nums">
            {bills.length} due · {formatCurrency(totalDue30d, currency)}
          </span>
        </div>
        <button
          type="button"
          onClick={onManageBills}
          className="text-xs font-semibold text-blue-400 hover:text-blue-300 self-start sm:self-auto"
        >
          Manage Bills →
        </button>
      </div>

      {hasShortfall && (
        <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            Cashflow warning: One or more linked accounts have a lower balance than total bills due within 30 days. Top up before auto-debit!
          </span>
        </div>
      )}

      {error && <p className="text-xs text-rose-400">{error}</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {bills.slice(0, 6).map((b) => {
          const dueLabel =
            b.daysUntilDue < 0
              ? `${Math.abs(b.daysUntilDue)}d overdue`
              : b.daysUntilDue === 0
              ? "Due today"
              : `In ${b.daysUntilDue}d`;
          return (
            <div
              key={b.id}
              className={`rounded-xl border p-3 bg-[#090d16] flex items-center justify-between gap-2.5 text-xs ${
                b.insufficientBalance ? "border-amber-500/40" : "border-slate-800"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-white truncate">{b.name}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium shrink-0 ${
                      b.daysUntilDue <= 2
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {dueLabel}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                  <span className={b.type === "INCOME" ? "text-emerald-400 font-semibold" : "text-rose-300 font-semibold"}>
                    {b.type === "INCOME" ? "+" : "-"}
                    {formatCurrency(b.amount, b.currency)}
                  </span>
                  {b.accountName && <span className="truncate">· {b.accountName}</span>}
                </div>
                {b.insufficientBalance && (
                  <p className="mt-1 text-[10px] text-amber-300">
                    Short by {formatCurrency(b.shortfall, b.currency)} on {b.accountName}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => handlePayNow(b.id)}
                disabled={Boolean(payingId)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-emerald-600/25 border border-slate-700 hover:border-emerald-500/40 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:text-emerald-300 shrink-0 disabled:opacity-40"
              >
                {payingId === b.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Zap className="h-3 w-3" />
                )}
                <span>Pay</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
