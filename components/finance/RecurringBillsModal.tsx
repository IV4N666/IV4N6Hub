"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Plus,
  CheckCircle2,
  Trash2,
  AlertCircle,
  Repeat,
  Zap,
  Loader2,
  Pause,
  Play,
} from "lucide-react";
import { RecurringBill, Account, RecurringFrequency } from "@/lib/types";
import { formatCurrency, CATEGORY_DEFINITIONS } from "@/lib/category-meta";
import { format } from "date-fns";

interface RecurringBillsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currency: string;
  accounts: Account[];
  onSuccess?: () => void;
}

export const RecurringBillsModal: React.FC<RecurringBillsModalProps> = ({
  isOpen,
  onClose,
  currency,
  accounts,
  onSuccess,
}) => {
  const [bills, setBills] = useState<RecurringBill[]>([]);
  const [monthlyCommit, setMonthlyCommit] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const msgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [type, setType] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [category, setCategory] = useState("Bills & Utilities");
  const [frequency, setFrequency] = useState<RecurringFrequency>("MONTHLY");
  const [nextDueDate, setNextDueDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [accountId, setAccountId] = useState("");
  const [autoExecute, setAutoExecute] = useState(false);

  const flashSuccess = (msg: string) => {
    setSuccessMsg(msg);
    if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
    msgTimerRef.current = setTimeout(() => setSuccessMsg(null), 3000);
  };

  useEffect(() => {
    return () => {
      if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
    };
  }, []);

  const fetchBills = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/finance/recurring");
      const data = await res.json();
      if (res.ok && data.success) {
        setBills(data.bills || data.recurring || []);
        setMonthlyCommit(data.summary?.monthlyExpenseCommit || 0);
      }
    } catch {
      setError("Failed to load recurring bills.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setSuccessMsg(null);
      setShowAddForm(false);
      setConfirmDeleteId(null);
      return;
    }
    fetchBills();
    if (accounts.length > 0 && !accountId) setAccountId(accounts[0].id);
  }, [isOpen, accounts]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleAddBill = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Number(amount);
    if (!name.trim() || !Number.isFinite(numAmt) || numAmt <= 0) {
      setError("Please enter a bill name and positive amount.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/finance/recurring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          amount: numAmt,
          currency: accounts.find((a) => a.id === accountId)?.currency || currency,
          type,
          category: type === "INCOME" ? "Salary & Income" : category,
          frequency,
          nextDueDate,
          autoExecute,
          accountId: accountId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to create bill");

      setName("");
      setAmount("");
      setAutoExecute(false);
      setShowAddForm(false);
      flashSuccess("Recurring bill created!");
      await fetchBills();
      onSuccess?.();
    } catch (err: any) {
      setError(err.message || "Failed to save bill");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExecuteNow = async (billId: string) => {
    if (executingId) return;
    setExecutingId(billId);
    setError(null);
    try {
      const res = await fetch("/api/finance/recurring", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: billId, action: "EXECUTE_NOW" }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Execution failed");
      flashSuccess(data.message || "Payment recorded!");
      await fetchBills();
      onSuccess?.();
    } catch (err: any) {
      setError(err.message || "Execution failed");
    } finally {
      setExecutingId(null);
    }
  };

  const handleToggleActive = async (bill: RecurringBill) => {
    try {
      const res = await fetch("/api/finance/recurring", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: bill.id, isActive: !bill.isActive }),
      });
      if (!res.ok) throw new Error();
      await fetchBills();
      onSuccess?.();
    } catch {
      setError("Failed to toggle bill status.");
    }
  };

  const handleDelete = async (billId: string) => {
    try {
      const res = await fetch(`/api/finance/recurring?id=${billId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete bill");
      setConfirmDeleteId(null);
      await fetchBills();
      onSuccess?.();
    } catch (err: any) {
      setError(err.message || "Failed to delete bill");
    }
  };

  const expenseCategories = Object.keys(CATEGORY_DEFINITIONS).filter((c) => c !== "Salary & Income");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="recurring-bills-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#111827] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 p-5 shrink-0">
          <div className="flex items-center gap-3">
            <Repeat className="h-5 w-5 text-purple-400 shrink-0" aria-hidden="true" />
            <div>
              <h3 id="recurring-bills-title" className="text-base font-bold text-white">
                Recurring Bills & Subscriptions
              </h3>
              <p className="text-xs text-slate-400">
                Est. monthly fixed expense:{" "}
                <strong className="text-slate-200">{formatCurrency(monthlyCommit, currency)}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close recurring bills modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {successMsg && (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showAddForm ? "Cancel" : "Add Recurring Bill"}</span>
            </button>
          </div>

          {showAddForm && (
            <form onSubmit={handleAddBill} className="rounded-xl border border-slate-800 bg-[#090d16] p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Netflix, Rent, Salary"
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Amount ({currency})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Type</label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as "EXPENSE" | "INCOME")}
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="EXPENSE">Expense (Bill / Subscription)</option>
                    <option value="INCOME">Income (Salary / Dividend)</option>
                  </select>
                </div>
                {type === "EXPENSE" && (
                  <div>
                    <label className="block text-slate-400 mb-1">Category</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    >
                      {expenseCategories.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-slate-400 mb-1">Frequency</label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="DAILY">Daily</option>
                    <option value="YEARLY">Yearly</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Next Due Date</label>
                  <input
                    type="date"
                    value={nextDueDate}
                    onChange={(e) => setNextDueDate(e.target.value)}
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Account</label>
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Unassigned</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoExecute}
                      onChange={(e) => setAutoExecute(e.target.checked)}
                    />
                    <span>Auto-log when due</span>
                  </label>
                </div>
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full rounded-xl bg-blue-600 hover:bg-blue-500 py-2.5 font-semibold text-white disabled:opacity-50"
              >
                {isSubmitting ? "Saving..." : "Save Recurring Bill"}
              </button>
            </form>
          )}

          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading recurring bills...</div>
          ) : bills.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
              No recurring bills configured yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {bills.map((bill) => (
                <div
                  key={bill.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#090d16] p-3.5 ${
                    !bill.isActive ? "opacity-60" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-white">{bill.name}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {bill.category}
                      </span>
                      <span className="rounded bg-purple-500/15 border border-purple-500/30 px-1.5 py-0.5 text-[10px] text-purple-300">
                        {bill.frequency}
                      </span>
                      {bill.autoExecute && bill.isActive && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          Auto
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                      <span className={bill.type === "INCOME" ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>
                        {bill.type === "INCOME" ? "+" : "-"}
                        {formatCurrency(bill.amount, bill.currency || bill.account?.currency || currency)}
                      </span>
                      <span>Next: {String(bill.nextDueDate).slice(0, 10)}</span>
                      {bill.account?.name && <span>· {bill.account.name}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleExecuteNow(bill.id)}
                      disabled={Boolean(executingId)}
                      className="flex items-center gap-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 disabled:opacity-40"
                    >
                      {executingId === bill.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Zap className="h-3 w-3" />
                      )}
                      <span>Log Now</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleActive(bill)}
                      aria-label={bill.isActive ? "Pause bill" : "Resume bill"}
                      title={bill.isActive ? "Pause" : "Resume"}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      {bill.isActive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    </button>

                    {confirmDeleteId === bill.id ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(bill.id)}
                        className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(bill.id)}
                        aria-label={`Delete ${bill.name}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
