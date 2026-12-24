"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Vault,
  Plus,
  ArrowRightLeft,
  Edit2,
  CheckCircle2,
  AlertCircle,
  Archive,
  RotateCcw,
  Loader2,
  X,
} from "lucide-react";
import { Account, AccountType, Transaction } from "@/lib/types";
import { formatCurrency, ACCOUNT_TYPE_META } from "@/lib/category-meta";
import { renderAccountIcon } from "@/components/finance/SharedBadges";
import { GoalsAndIouPanel } from "@/components/accounts/GoalsAndIouPanel";
import { useApp } from "@/components/providers/AppProvider";
import { APP_REFRESH_EVENT, emitAppRefresh, SUPPORTED_CURRENCIES } from "@/lib/constants";
import { format } from "date-fns";

const ACCOUNT_COLORS = ["#3b82f6", "#10b981", "#06b6d4", "#8b5cf6", "#ec4899", "#f59e0b", "#64748b"];

export default function AccountsPage() {
  const { currency, openAddTransaction } = useApp();
  const [activeTab, setActiveTab] = useState<"accounts" | "goals" | "iou">("accounts");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [summary, setSummary] = useState({ totalAssets: 0, totalLiabilities: 0, netWorth: 0 });
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [accountTransactions, setAccountTransactions] = useState<Transaction[]>([]);
  const [txLoading, setTxLoading] = useState(false);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("BANK");
  const [accCurrency, setAccCurrency] = useState(currency);
  const [balance, setBalance] = useState("");
  const [color, setColor] = useState("#3b82f6");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const msgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const fetchAccounts = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setLoading(true);
        setError(null);
        const res = await fetch(
          `/api/finance/accounts${showArchived ? "?includeArchived=true" : ""}`,
          { signal }
        );
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Failed to load accounts");
        setAccounts(data.accounts || []);
        if (data.summary) setSummary(data.summary);
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        setError(err.message || "Failed to load accounts");
      } finally {
        setLoading(false);
      }
    },
    [showArchived]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    fetchAccounts(ctrl.signal);
    return () => ctrl.abort();
  }, [fetchAccounts]);

  useEffect(() => {
    const onRefresh = () => fetchAccounts();
    window.addEventListener(APP_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onRefresh);
  }, [fetchAccounts]);

  useEffect(() => {
    if (!selectedAccountId) {
      setAccountTransactions([]);
      return;
    }
    const ctrl = new AbortController();
    setTxLoading(true);
    fetch(`/api/finance/transactions?accountId=${selectedAccountId}&limit=30`, { signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success) setAccountTransactions(data.transactions || []);
      })
      .catch(() => {})
      .finally(() => setTxLoading(false));
    return () => ctrl.abort();
  }, [selectedAccountId, accounts]);

  const openCreateModal = () => {
    setEditingAccount(null);
    setName("");
    setType("BANK");
    setAccCurrency(currency);
    setBalance("0.00");
    setColor("#3b82f6");
    setError(null);
    setIsEditModalOpen(true);
  };

  const openEditModal = (acc: Account) => {
    setEditingAccount(acc);
    setName(acc.name);
    setType(acc.type);
    setAccCurrency(acc.currency || currency);
    setBalance(String(acc.balance));
    setColor(acc.color || "#3b82f6");
    setError(null);
    setIsEditModalOpen(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Account name is required");
      return;
    }
    const numBal = Number(balance === "" ? 0 : balance);
    if (!Number.isFinite(numBal)) {
      setError("Balance must be a valid number");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/finance/accounts", {
        method: editingAccount ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editingAccount ? { id: editingAccount.id } : {}),
          name: name.trim(),
          type,
          currency: accCurrency,
          balance: numBal,
          color,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to save account");

      setIsEditModalOpen(false);
      flashSuccess(editingAccount ? "Account updated!" : "Account created!");
      await fetchAccounts();
      emitAppRefresh();
    } catch (err: any) {
      setError(err.message || "Failed to save account");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleArchiveAccount = async (id: string) => {
    try {
      const res = await fetch(`/api/finance/accounts?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to archive account");
      setConfirmArchiveId(null);
      if (selectedAccountId === id) setSelectedAccountId(null);
      flashSuccess("Account archived.");
      await fetchAccounts();
      emitAppRefresh();
    } catch (err: any) {
      setError(err.message || "Failed to archive account");
    }
  };

  const handleRestoreAccount = async (id: string) => {
    try {
      const res = await fetch("/api/finance/accounts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, isArchived: false }),
      });
      if (!res.ok) throw new Error("Failed to restore account");
      flashSuccess("Account restored!");
      await fetchAccounts();
      emitAppRefresh();
    } catch (err: any) {
      setError(err.message || "Failed to restore account");
    }
  };

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) || null;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/15 text-blue-400 border border-blue-500/30">
            <Vault className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              Accounts & Net Worth
            </h2>
            <p className="text-xs text-slate-400">
              Banks, e-wallets, cash, credit cards (use negative balance for card debt) & investments
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
              showArchived
                ? "bg-slate-800 border-blue-500/40 text-blue-300"
                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
            }`}
          >
            {showArchived ? "Hide Archived" : "Show Archived"}
          </button>

          <button
            type="button"
            onClick={() => openAddTransaction("TRANSFER")}
            className="flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors"
          >
            <ArrowRightLeft className="h-3.5 w-3.5 text-indigo-400" />
            <span>Transfer</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-xs font-semibold text-white transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>Add Account</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Sub-Tabs: Accounts / Savings Goals / IOU & Split Bills */}
      <div className="flex items-center gap-1.5 rounded-xl bg-[#111827] border border-slate-800 p-1 w-fit text-xs">
        <button
          type="button"
          onClick={() => setActiveTab("accounts")}
          className={`rounded-lg px-3.5 py-1.5 font-semibold transition-colors ${
            activeTab === "accounts" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          Accounts
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("goals")}
          className={`rounded-lg px-3.5 py-1.5 font-semibold transition-colors ${
            activeTab === "goals" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          Savings Goals
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("iou")}
          className={`rounded-lg px-3.5 py-1.5 font-semibold transition-colors ${
            activeTab === "iou" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
          }`}
        >
          IOU & Split Bills
        </button>
      </div>

      {activeTab !== "accounts" ? (
        <GoalsAndIouPanel
          mode={activeTab}
          currency={currency}
          accounts={accounts.filter((a) => !a.isArchived)}
        />
      ) : (
        <>
          {/* Net Worth Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-blue-500/30 bg-[#111827] p-5">
          <span className="text-xs font-semibold uppercase tracking-wider text-blue-300">Net Worth</span>
          <div className={`mt-2 text-2xl font-bold font-mono tabular-nums ${summary.netWorth >= 0 ? "text-white" : "text-rose-400"}`}>
            {formatCurrency(summary.netWorth, currency)}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Active assets minus liabilities</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">Total Assets</span>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-400">
            {formatCurrency(summary.totalAssets, currency)}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Positive account balances</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">Liabilities</span>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-rose-400">
            {formatCurrency(summary.totalLiabilities, currency)}
          </div>
          <p className="mt-1 text-[11px] text-slate-400">Negative credit card & debt balances</p>
        </div>
      </div>

      {/* Accounts Grid + Activity Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className={selectedAccount ? "lg:col-span-7" : "lg:col-span-12"}>
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-36 rounded-2xl border border-slate-800 bg-[#111827] animate-pulse" />
              ))}
            </div>
          ) : accounts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center space-y-3">
              <p className="text-sm text-slate-300 font-medium">No accounts yet</p>
              <p className="text-xs text-slate-500">Create your Maybank, Touch &apos;n Go, Cash Wallet, or Credit Card account to start tracking.</p>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                <span>Add First Account</span>
              </button>
            </div>
          ) : (
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${selectedAccount ? "" : "lg:grid-cols-3"} gap-4`}>
              {accounts.map((acc) => {
                const meta = ACCOUNT_TYPE_META[acc.type] || ACCOUNT_TYPE_META.BANK;
                const isSelected = selectedAccountId === acc.id;
                return (
                  <div
                    key={acc.id}
                    onClick={() => setSelectedAccountId(isSelected ? null : acc.id)}
                    className={`cursor-pointer rounded-2xl border p-4 transition-colors ${
                      acc.isArchived ? "opacity-60 border-dashed border-slate-700 bg-[#0b101d]" : "bg-[#111827]"
                    } ${isSelected ? "border-blue-500" : "border-slate-800 hover:border-slate-700"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 border border-slate-800"
                          style={{ color: acc.color || meta.defaultColor }}
                        >
                          {renderAccountIcon(acc.type, "h-4 w-4")}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-white truncate">{acc.name}</h3>
                          <p className="text-[11px] text-slate-400">
                            {meta.label} {acc.isArchived ? "· Archived" : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          aria-label={`Edit ${acc.name}`}
                          onClick={() => openEditModal(acc)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        {acc.isArchived ? (
                          <button
                            type="button"
                            aria-label={`Restore ${acc.name}`}
                            onClick={() => handleRestoreAccount(acc.id)}
                            className="rounded-lg p-1.5 text-emerald-400 hover:bg-emerald-500/15"
                            title="Restore account"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        ) : confirmArchiveId === acc.id ? (
                          <button
                            type="button"
                            onClick={() => handleArchiveAccount(acc.id)}
                            className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white"
                          >
                            Archive?
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Archive ${acc.name}`}
                            onClick={() => setConfirmArchiveId(acc.id)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                            title="Archive account"
                          >
                            <Archive className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 flex items-baseline justify-between">
                      <span
                        className={`text-xl font-bold font-mono tabular-nums ${
                          acc.balance < 0 ? "text-rose-400" : "text-white"
                        }`}
                      >
                        {formatCurrency(acc.balance, acc.currency || currency)}
                      </span>
                      <span className="text-[10px] text-slate-500">Click for activity</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Account Activity Panel */}
        {selectedAccount && (
          <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4 h-fit">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white">{selectedAccount.name} Activity</h3>
                <p className="text-[11px] text-slate-400">Latest 30 transactions</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAccountId(null)}
                aria-label="Close activity panel"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {txLoading ? (
              <div className="py-10 flex justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
              </div>
            ) : accountTransactions.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">No activity recorded for this account.</p>
            ) : (
              <div className="divide-y divide-slate-800/70 max-h-[460px] overflow-y-auto pr-1">
                {accountTransactions.map((tx) => {
                  const isIncomingTransfer = tx.type === "TRANSFER" && tx.toAccountId === selectedAccount.id;
                  const isOutgoingTransfer = tx.type === "TRANSFER" && tx.accountId === selectedAccount.id;
                  const isPositive = tx.type === "INCOME" || isIncomingTransfer;
                  const transferHint = isIncomingTransfer
                    ? `From ${tx.account?.name || "Account"}`
                    : isOutgoingTransfer
                    ? `To ${tx.toAccount?.name || "Account"}`
                    : tx.category;

                  return (
                    <div key={tx.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-white truncate">{tx.description || tx.category}</p>
                        <p className="text-[10px] text-slate-400">
                          {transferHint} · {format(new Date(tx.date), "MMM d, yyyy")}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-semibold tabular-nums shrink-0 ${
                          isPositive ? "text-emerald-400" : "text-rose-300"
                        }`}
                      >
                        {isPositive ? "+" : "-"}
                        {formatCurrency(tx.amount, tx.currency || selectedAccount.currency || currency)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
        </>
      )}

      {/* Create / Edit Account Modal */}
      {isEditModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setIsEditModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">
                {editingAccount ? "Edit Account" : "New Account"}
              </h3>
              <button type="button" onClick={() => setIsEditModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAccount} className="space-y-3 text-xs">
              <div>
                <label htmlFor="acc-name" className="block text-slate-300 mb-1">Account Name</label>
                <input
                  id="acc-name"
                  type="text"
                  required
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Maybank, Touch 'n Go, Cash Wallet"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="acc-type" className="block text-slate-300 mb-1">Type</label>
                  <select
                    id="acc-type"
                    value={type}
                    onChange={(e) => setType(e.target.value as AccountType)}
                    className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    {Object.entries(ACCOUNT_TYPE_META).map(([k, v]) => (
                      <option key={k} value={k}>{v.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="acc-curr" className="block text-slate-300 mb-1">Currency</label>
                  <select
                    id="acc-curr"
                    value={accCurrency}
                    onChange={(e) => setAccCurrency(e.target.value)}
                    className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>{c.code}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="acc-bal" className="block text-slate-300 mb-1">
                  Current Balance ({accCurrency}){type === "CREDIT_CARD" ? " — enter negative for owed balance" : ""}
                </label>
                <input
                  id="acc-bal"
                  type="number"
                  step="0.01"
                  value={balance}
                  onChange={(e) => setBalance(e.target.value)}
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-sm font-mono font-bold text-white"
                />
              </div>
              <div>
                <span className="block text-slate-300 mb-1.5">Color</span>
                <div className="flex items-center gap-2">
                  {ACCOUNT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`h-6 w-6 rounded-full border-2 ${color === c ? "border-white scale-110" : "border-transparent"}`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full rounded-xl bg-blue-600 hover:bg-blue-500 py-2.5 font-semibold text-white disabled:opacity-50"
              >
                {isSubmitting ? "Saving..." : editingAccount ? "Save Changes" : "Create Account"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
