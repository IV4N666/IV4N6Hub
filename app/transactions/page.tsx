"use client";

import React, { useState, useEffect, useRef, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  Search,
  Download,
  Upload,
  Trash2,
  Edit2,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowRightLeft,
  X,
  Check,
  FileSpreadsheet,
  FileCode,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { Transaction, Account } from "@/lib/types";
import { formatCurrency, getCategoryMeta, CATEGORY_DEFINITIONS } from "@/lib/category-meta";
import { SourceBadge } from "@/components/finance/SharedBadges";
import { useApp } from "@/components/providers/AppProvider";
import {
  APP_REFRESH_EVENT,
  emitAppRefresh,
  LHDN_TAX_CATEGORIES,
  getTaxCategoryMeta,
} from "@/lib/constants";
import { format } from "date-fns";

const PAGE_SIZE = 50;

function TransactionsLedgerInner() {
  const searchParams = useSearchParams();
  const { currency } = useApp();

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [searchQuery, setSearchQuery] = useState(searchParams.get("q") || "");
  const [debouncedQuery, setDebouncedQuery] = useState((searchParams.get("q") || "").trim());
  const [monthFilter, setMonthFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState(searchParams.get("category") || "ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [accountFilter, setAccountFilter] = useState(searchParams.get("accountId") || "ALL");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [taxOnly, setTaxOnly] = useState(false);
  const [showLhdnPanel, setShowLhdnPanel] = useState(false);
  const [lhdnYear, setLhdnYear] = useState(new Date().getFullYear());
  const [lhdnTxs, setLhdnTxs] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Edit State
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editType, setEditType] = useState<"EXPENSE" | "INCOME" | "TRANSFER">("EXPENSE");
  const [editCategory, setEditCategory] = useState("");
  const [editSubCategory, setEditSubCategory] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editTaxCategory, setEditTaxCategory] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editAccountId, setEditAccountId] = useState("");
  const [editToAccountId, setEditToAccountId] = useState("");
  const [editSaveAsRule, setEditSaveAsRule] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Backup Modal
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const paramAcc = searchParams.get("accountId");
    if (paramAcc) setAccountFilter(paramAcc);
    const paramCat = searchParams.get("category");
    if (paramCat) setCategoryFilter(paramCat);
    const paramQ = searchParams.get("q");
    if (paramQ !== null) {
      setSearchQuery(paramQ);
      setDebouncedQuery(paramQ.trim());
    }
  }, [searchParams]);

  useEffect(() => {
    return () => {
      if (importTimerRef.current) clearTimeout(importTimerRef.current);
    };
  }, []);

  const buildQueryParams = useCallback(
    (offset = 0) => {
      const params = new URLSearchParams();
      if (categoryFilter !== "ALL") params.set("category", categoryFilter);
      if (typeFilter !== "ALL") params.set("type", typeFilter);
      if (accountFilter !== "ALL") params.set("accountId", accountFilter);
      if (sourceFilter !== "ALL") params.set("source", sourceFilter);
      if (monthFilter) params.set("month", monthFilter);
      if (taxOnly) params.set("taxOnly", "true");
      if (debouncedQuery) params.set("q", debouncedQuery);
      params.set("limit", String(PAGE_SIZE));
      params.set("offset", String(offset));
      return params.toString();
    },
    [categoryFilter, typeFilter, accountFilter, sourceFilter, monthFilter, taxOnly, debouncedQuery]
  );

  const fetchTransactions = useCallback(
    async (append = false, signal?: AbortSignal) => {
      try {
        if (append) setLoadingMore(true);
        else setLoading(true);
        setError(null);

        const offset = append ? transactions.length : 0;
        const [txRes, accRes] = await Promise.all([
          fetch(`/api/finance/transactions?${buildQueryParams(offset)}`, { signal }),
          append ? Promise.resolve(null) : fetch("/api/finance/accounts", { signal }),
        ]);

        const txData = await txRes.json();
        if (!txRes.ok || !txData.success) throw new Error(txData.error || "Failed to load transactions");

        setTransactions((prev) =>
          append ? [...prev, ...(txData.transactions || [])] : txData.transactions || []
        );
        setTotalCount(txData.total ?? txData.count ?? 0);
        setHasMore(Boolean(txData.hasMore));

        if (accRes) {
          const accData = await accRes.json();
          if (accRes.ok && accData.success) setAccounts(accData.accounts || []);
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        setError(err.message || "Failed to load transactions");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [buildQueryParams, transactions.length]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    fetchTransactions(false, ctrl.signal);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryFilter, typeFilter, accountFilter, sourceFilter, monthFilter, taxOnly, debouncedQuery]);

  useEffect(() => {
    if (!showLhdnPanel) return;
    const ctrl = new AbortController();
    fetch("/api/finance/transactions?taxOnly=true&limit=500", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && Array.isArray(d.transactions)) setLhdnTxs(d.transactions);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [showLhdnPanel, transactions]);

  useEffect(() => {
    const onRefresh = () => fetchTransactions(false);
    window.addEventListener(APP_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildQueryParams]);

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/finance/transactions?id=${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Failed to delete");
      setTransactions((prev) => prev.filter((t) => t.id !== id));
      setTotalCount((c) => Math.max(0, c - 1));
      setConfirmDeleteId(null);
      emitAppRefresh();
    } catch (err: any) {
      setError(err.message || "Failed to delete transaction");
    }
  };

  const handleStartEdit = (tx: Transaction) => {
    setError(null);
    setEditingTx(tx);
    setEditAmount(String(tx.amount));
    setEditType(tx.type);
    setEditCategory(tx.category);
    setEditSubCategory(tx.subCategory || "");
    setEditTags(tx.tags || "");
    setEditTaxCategory(tx.taxCategory || "");
    setEditDesc(tx.description || "");
    setEditDate(format(new Date(tx.date), "yyyy-MM-dd"));
    setEditAccountId(tx.accountId || "");
    setEditToAccountId(tx.toAccountId || "");
    setEditSaveAsRule(false);
  };

  const handleSaveEdit = async () => {
    if (!editingTx || isSavingEdit) return;
    const numAmt = Number(editAmount);
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setError("Amount must be a positive number.");
      return;
    }
    if (editType === "TRANSFER" && (!editAccountId || !editToAccountId || editAccountId === editToAccountId)) {
      setError("Transfers require two distinct accounts.");
      return;
    }

    setIsSavingEdit(true);
    setError(null);
    try {
      const res = await fetch("/api/finance/transactions", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingTx.id,
          amount: numAmt,
          type: editType,
          category: editType === "TRANSFER" ? "Transfer" : editCategory,
          subCategory: editType === "TRANSFER" ? null : editSubCategory || null,
          tags: editTags.trim() || null,
          taxCategory: editType === "EXPENSE" ? editTaxCategory || null : null,
          description: editDesc.trim(),
          accountId: editAccountId || null,
          toAccountId: editType === "TRANSFER" ? editToAccountId || null : null,
          date: editDate || undefined, // Plain YYYY-MM-DD anchored safely on server in MYT
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Failed to update transaction");

      // Optional 1-tap auto-learning: remember this merchant keyword -> category / account / LHDN tag
      if (editSaveAsRule && editType !== "TRANSFER" && editDesc.trim().length >= 2) {
        await fetch("/api/finance/rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            keyword: editDesc.trim(),
            category: editCategory,
            accountId: editAccountId || null,
            taxCategory: editType === "EXPENSE" ? editTaxCategory || null : null,
          }),
        }).catch(() => {});
      }

      setEditingTx(null);
      setEditSaveAsRule(false);
      await fetchTransactions(false);
      emitAppRefresh();
    } catch (err: any) {
      setError(err.message || "Update failed");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleExportFullJSON = async () => {
    try {
      const res = await fetch("/api/finance/backup?format=json");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `IV4N6Hub_Backup_${format(new Date(), "yyyy-MM-dd")}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(`Export JSON failed: ${err.message}`);
    }
  };

  const handleExportLhdnCSV = async () => {
    try {
      const res = await fetch(`/api/finance/backup?format=lhdn-csv&year=${lhdnYear}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `IV4N6Hub_LHDN_Relief_YA${lhdnYear}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(`Export LHDN CSV failed: ${err.message}`);
    }
  };

  const handleExportCSV = async () => {
    try {
      const res = await fetch("/api/finance/backup?format=csv");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `IV4N6Hub_Transactions_${format(new Date(), "yyyy-MM-dd")}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(`Export CSV failed: ${err.message}`);
    }
  };

  const handleImportJSON = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      setImportStatus("Restoring full backup package...");
      const text = await file.text();
      const jsonData = JSON.parse(text);

      const res = await fetch("/api/finance/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "RESTORE_JSON",
          data: { data: jsonData.data || jsonData },
        }),
      });
      const result = await res.json();
      if (res.ok && result.success) {
        setImportStatus(result.message || "Restored successfully!");
        await fetchTransactions(false);
        emitAppRefresh();
        if (importTimerRef.current) clearTimeout(importTimerRef.current);
        importTimerRef.current = setTimeout(() => {
          setIsBackupModalOpen(false);
          setImportStatus(null);
        }, 2500);
      } else {
        setImportStatus(`Error: ${result.error || "Restore failed"}`);
      }
    } catch (err: any) {
      setImportStatus(`Failed to parse backup file: ${err.message}`);
    }
  };

  const filteredExpense = transactions
    .filter((t) => t.type === "EXPENSE")
    .reduce((sum, t) => sum + t.amount, 0);
  const filteredIncome = transactions
    .filter((t) => t.type === "INCOME")
    .reduce((sum, t) => sum + t.amount, 0);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-5 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
            Transactions Ledger
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Showing {transactions.length} of {totalCount} records · Expense{" "}
            <span className="text-rose-300 font-mono">{formatCurrency(filteredExpense, currency)}</span> · Income{" "}
            <span className="text-emerald-400 font-mono">{formatCurrency(filteredIncome, currency)}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowLhdnPanel((v) => !v)}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
              showLhdnPanel
                ? "bg-emerald-600/20 border-emerald-500/40 text-emerald-300"
                : "bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200"
            }`}
          >
            <span>LHDN Tax</span>
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setIsBackupModalOpen(true)}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Backup / Restore</span>
          </button>
        </div>
      </div>

      {/* Collapsible Malaysia LHDN Annual Tax Relief Tracker */}
      {showLhdnPanel && (
        <div className="rounded-2xl border border-emerald-500/30 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">
                Malaysia LHDN Tax Relief Summary (YA {lhdnYear})
              </h3>
              <p className="text-[11px] text-slate-400">
                Tag eligible receipts with an LHDN Relief category to track statutory annual limits and export e-Filing CSV.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                value={lhdnYear}
                onChange={(e) => setLhdnYear(Number(e.target.value))}
                className="rounded-lg bg-[#090d16] border border-slate-700 px-2.5 py-1.5 text-xs text-white"
              >
                {[0, 1, 2].map((offset) => {
                  const y = new Date().getFullYear() - offset;
                  return (
                    <option key={y} value={y}>
                      YA {y}
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                onClick={() => setTaxOnly((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                  taxOnly
                    ? "bg-emerald-600 border-emerald-500 text-white"
                    : "bg-slate-900 border-slate-700 text-slate-300"
                }`}
              >
                {taxOnly ? "Showing Tax Only" : "Filter Tax Items"}
              </button>
              <button
                type="button"
                onClick={handleExportLhdnCSV}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export LHDN CSV</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {LHDN_TAX_CATEGORIES.map((cat) => {
              const yearTotal = lhdnTxs
                .filter(
                  (t) =>
                    t.taxCategory === cat.code &&
                    new Date(t.date).getFullYear() === lhdnYear
                )
                .reduce((s, t) => s + t.amount, 0);
              const pct =
                cat.annualLimitMyr && cat.annualLimitMyr > 0
                  ? Math.min(100, (yearTotal / cat.annualLimitMyr) * 100)
                  : 0;
              return (
                <div
                  key={cat.code}
                  className="rounded-xl bg-[#090d16] border border-slate-800 p-3 space-y-1.5"
                >
                  <div className="text-[11px] font-semibold text-slate-200 truncate" title={cat.label}>
                    {cat.label}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                    <span className="font-bold text-emerald-400">
                      {formatCurrency(yearTotal, "MYR")}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {cat.annualLimitMyr ? `/ RM ${cat.annualLimitMyr.toLocaleString()}` : "Uncapped"}
                    </span>
                  </div>
                  {cat.annualLimitMyr && (
                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${pct >= 100 ? "bg-amber-400" : "bg-emerald-500"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} className="text-rose-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search merchant, tag, note..."
            className="w-full rounded-xl border border-slate-800 bg-[#111827] pl-9 pr-8 py-2 text-base sm:text-xs text-white placeholder-slate-500 focus:border-blue-500 outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <input
          type="month"
          aria-label="Filter by month"
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="rounded-xl border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-white focus:border-blue-500 outline-none"
        />

        <select
          aria-label="Filter by account"
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className="rounded-xl border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-white focus:border-blue-500 outline-none"
        >
          <option value="ALL">All Accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>

        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-slate-800 bg-[#111827] px-3 py-2 text-xs text-white focus:border-blue-500 outline-none"
        >
          <option value="ALL">All Categories</option>
          {Object.keys(CATEGORY_DEFINITIONS).map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
          <option value="Transfer">Transfer</option>
        </select>

        <div className="flex gap-2">
          <select
            aria-label="Filter by type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="flex-1 rounded-xl border border-slate-800 bg-[#111827] px-2.5 py-2 text-xs text-white focus:border-blue-500 outline-none"
          >
            <option value="ALL">All Types</option>
            <option value="EXPENSE">Expense</option>
            <option value="INCOME">Income</option>
            <option value="TRANSFER">Transfer</option>
          </select>
          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="flex-1 rounded-xl border border-slate-800 bg-[#111827] px-2.5 py-2 text-xs text-white focus:border-blue-500 outline-none"
          >
            <option value="ALL">All Sources</option>
            <option value="AI_VOICE">AI Voice</option>
            <option value="AI_CHAT">AI Chat</option>
            <option value="RECEIPT_OCR">OCR</option>
            <option value="AI_STATEMENT">Statement</option>
            <option value="RECURRING">Auto-Bill</option>
            <option value="WEB_MANUAL">Manual</option>
          </select>
        </div>
      </div>

      {/* Transactions List */}
      <div className="rounded-2xl border border-slate-800 bg-[#111827] overflow-hidden">
        {loading ? (
          <div className="flex h-48 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">
            No transactions match the selected filters.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {transactions.map((tx) => {
              const isEditing = editingTx?.id === tx.id;
              const meta = getCategoryMeta(tx.category);
              const isIncome = tx.type === "INCOME";
              const isTransfer = tx.type === "TRANSFER";

              if (isEditing) {
                return (
                  <div key={tx.id} className="p-4 bg-[#090d16] space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                      <input
                        type="date"
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                      />
                      <select
                        value={editType}
                        onChange={(e) => setEditType(e.target.value as any)}
                        className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                      >
                        <option value="EXPENSE">Expense</option>
                        <option value="INCOME">Income</option>
                        <option value="TRANSFER">Transfer</option>
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={editAmount}
                        onChange={(e) => setEditAmount(e.target.value)}
                        className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white font-mono font-bold"
                      />
                      <input
                        type="text"
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        placeholder="Description"
                        className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white sm:col-span-2"
                      />
                      <input
                        type="text"
                        value={editTags}
                        onChange={(e) => setEditTags(e.target.value)}
                        placeholder="#tags"
                        className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {editType !== "TRANSFER" && (
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                        >
                          {Object.keys(CATEGORY_DEFINITIONS).map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      )}
                      <select
                        value={editAccountId}
                        onChange={(e) => setEditAccountId(e.target.value)}
                        className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                      >
                        <option value="">{editType === "TRANSFER" ? "From Account..." : "No Account"}</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>{a.name}</option>
                        ))}
                      </select>
                      {editType === "EXPENSE" && (
                        <select
                          value={editTaxCategory}
                          onChange={(e) => setEditTaxCategory(e.target.value)}
                          className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                        >
                          <option value="">No LHDN Tax Tag</option>
                          {LHDN_TAX_CATEGORIES.map((tc) => (
                            <option key={tc.code} value={tc.code}>
                              LHDN: {tc.code}
                            </option>
                          ))}
                        </select>
                      )}
                      {editType === "TRANSFER" && (
                        <select
                          value={editToAccountId}
                          onChange={(e) => setEditToAccountId(e.target.value)}
                          className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                        >
                          <option value="">To Account...</option>
                          {accounts.map((a) => (
                            <option key={a.id} value={a.id}>{a.name}</option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                      {editType !== "TRANSFER" && editDesc.trim().length >= 2 ? (
                        <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={editSaveAsRule}
                            onChange={(e) => setEditSaveAsRule(e.target.checked)}
                            className="rounded border-slate-600 bg-slate-900 text-blue-500"
                          />
                          <span>
                            Remember rule for{" "}
                            <strong className="text-blue-300">&ldquo;{editDesc.trim().slice(0, 24)}&rdquo;</strong>
                          </span>
                        </label>
                      ) : (
                        <div />
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingTx(null)}
                          className="rounded-lg bg-slate-800 px-3 py-1.5 text-slate-300 hover:text-white"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isSavingEdit}
                          onClick={handleSaveEdit}
                          className="flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-500 px-3.5 py-1.5 font-semibold text-white disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>{isSavingEdit ? "Saving..." : "Save"}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={tx.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-800/30 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        isTransfer
                          ? "bg-indigo-500/10 text-indigo-400 border-indigo-500/20"
                          : isIncome
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                          : "bg-rose-500/10 text-rose-400 border-rose-500/20"
                      }`}
                    >
                      {isTransfer ? (
                        <ArrowRightLeft className="h-4 w-4" />
                      ) : isIncome ? (
                        <ArrowDownLeft className="h-4 w-4" />
                      ) : (
                        <ArrowUpRight className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-sm font-semibold text-white truncate">
                          {tx.description || tx.category}
                        </span>
                        <SourceBadge source={tx.source} compact />
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 flex-wrap text-[11px] text-slate-400">
                        <span>{format(new Date(tx.date), "yyyy-MM-dd")}</span>
                        <span>·</span>
                        {isTransfer ? (
                          <span className="text-indigo-300">
                            {tx.account?.name || "?"} → {tx.toAccount?.name || "?"}
                          </span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1">
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} />
                              {tx.category}
                            </span>
                            {tx.account?.name && <span>· {tx.account.name}</span>}
                          </>
                        )}
                        {tx.tags && <span className="text-cyan-400">{tx.tags}</span>}
                        {tx.taxCategory && (
                          <span
                            title={getTaxCategoryMeta(tx.taxCategory)?.label || tx.taxCategory}
                            className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300"
                          >
                            LHDN: {tx.taxCategory}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className={`text-xs sm:text-sm font-mono font-bold tabular-nums ${
                        isTransfer ? "text-indigo-300" : isIncome ? "text-emerald-400" : "text-white"
                      }`}
                    >
                      {isTransfer ? "↔ " : isIncome ? "+" : "-"}
                      {formatCurrency(tx.amount, tx.currency || currency)}
                    </span>

                    <button
                      type="button"
                      aria-label="Edit transaction"
                      onClick={() => handleStartEdit(tx)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>

                    {confirmDeleteId === tx.id ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(tx.id)}
                        className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white"
                      >
                        Delete?
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label="Delete transaction"
                        onClick={() => setConfirmDeleteId(tx.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {hasMore && (
          <div className="border-t border-slate-800 p-3 text-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => fetchTransactions(true)}
              className="rounded-xl bg-slate-800 hover:bg-slate-700 px-5 py-2 text-xs font-semibold text-slate-200 disabled:opacity-50"
            >
              {loadingMore ? "Loading..." : `Load More (${totalCount - transactions.length} remaining)`}
            </button>
          </div>
        )}
      </div>

      {/* Backup / Restore Modal */}
      {isBackupModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setIsBackupModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 animate-fadeIn"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">Backup & Restore Data</h3>
              <button type="button" onClick={() => setIsBackupModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Full JSON snapshot includes all accounts, transactions, budgets, recurring bills, tasks, and notes.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleExportFullJSON}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 py-2.5 text-xs font-semibold text-white"
              >
                <FileCode className="h-4 w-4" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportCSV}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 py-2.5 text-xs font-semibold text-slate-200"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
                <span>Export CSV</span>
              </button>
            </div>
            <div className="border-t border-slate-800 pt-3 space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportJSON}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-700 hover:border-blue-500 py-3 text-xs font-semibold text-slate-300 hover:text-white"
              >
                <Upload className="h-4 w-4" />
                <span>Import & Restore JSON Backup</span>
              </button>
              {importStatus && <p className="text-xs text-center text-blue-300">{importStatus}</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TransactionsLedger() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500">Loading ledger...</div>}>
      <TransactionsLedgerInner />
    </Suspense>
  );
}
