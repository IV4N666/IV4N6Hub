"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  X,
  Plus,
  Camera,
  UploadCloud,
  CheckCircle2,
  Receipt,
  Loader2,
} from "lucide-react";
import { CATEGORY_DEFINITIONS, getCategoryMeta, formatCurrency } from "@/lib/category-meta";
import { LHDN_TAX_CATEGORIES } from "@/lib/constants";
import { Account, TransactionType } from "@/lib/types";
import { format } from "date-fns";

interface AddTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  currency: string;
  initialType?: TransactionType;
}

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  currency,
  initialType = "EXPENSE",
}) => {
  const [entryMode, setEntryMode] = useState<"MANUAL" | "OCR">("MANUAL");
  const [amount, setAmount] = useState("");
  const [type, setType] = useState<TransactionType>(initialType);
  const [category, setCategory] = useState("Food & Dining");
  const [subCategory, setSubCategory] = useState("Lunch");
  const [tags, setTags] = useState("");
  const [taxCategory, setTaxCategory] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [accountId, setAccountId] = useState<string>("");
  const [toAccountId, setToAccountId] = useState<string>("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // OCR state
  const [ocrLoading, setOcrLoading] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [scannedItems, setScannedItems] = useState<Array<{ name: string; price: number }>>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reset stale modal state whenever opening/closing and load active accounts
  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setEntryMode("MANUAL");
      setPreviewImage(null);
      setScannedItems([]);
      setOcrLoading(false);
      setTaxCategory("");
      return;
    }

    setType(initialType);
    setDate(format(new Date(), "yyyy-MM-dd"));
    setError(null);

    const ctrl = new AbortController();
    fetch("/api/finance/accounts", { signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && Array.isArray(data.accounts)) {
          const list: Account[] = data.accounts;
          setAccounts(list);
          setAccountId((prev) =>
            prev && list.some((a) => a.id === prev) ? prev : list[0]?.id || ""
          );
          setToAccountId((prev) => {
            if (prev && list.some((a) => a.id === prev)) return prev;
            return list[1]?.id || "";
          });
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [isOpen, initialType]);

  // When switching to TRANSFER, ensure both source & destination accounts are explicitly populated
  useEffect(() => {
    if (type !== "TRANSFER" || accounts.length === 0) return;
    if (!accountId) setAccountId(accounts[0].id);
    if (!toAccountId || toAccountId === accountId) {
      const alt = accounts.find((a) => a.id !== (accountId || accounts[0].id));
      setToAccountId(alt?.id || "");
    }
  }, [type, accounts, accountId, toAccountId]);

  // Update default subcategory when category or type changes
  useEffect(() => {
    const activeCat = type === "INCOME" ? "Salary & Income" : category;
    const meta = getCategoryMeta(activeCat);
    if (meta.subCategories && meta.subCategories.length > 0) {
      setSubCategory(meta.subCategories[0]);
    } else {
      setSubCategory("General");
    }
  }, [category, type]);

  // Close modal on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const processImageFile = (file: File) => {
    if (file.size > 3 * 1024 * 1024) {
      setError("Receipt image is larger than 3 MB. Please crop or use a smaller photo.");
      return;
    }

    setError(null);
    setOcrLoading(true);
    setEntryMode("OCR");

    const reader = new FileReader();
    reader.onerror = () => {
      setOcrLoading(false);
      setError("Failed to read receipt image file.");
    };
    reader.onload = async () => {
      const raw = String(reader.result || "");
      const base64Data = raw.includes(",") ? raw.split(",")[1] : raw;
      setPreviewImage(raw);

      try {
        const res = await fetch("/api/ai/ocr-receipt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64: base64Data,
            mimeType: file.type || "image/jpeg",
          }),
        });

        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && data.receipt) {
          setAmount(String(data.receipt.totalAmount || ""));
          setDescription(data.receipt.merchant || "Scanned Receipt");
          if (data.receipt.category && CATEGORY_DEFINITIONS[data.receipt.category]) {
            setCategory(data.receipt.category);
          }
          if (data.receipt.date && /^\d{4}-\d{2}-\d{2}$/.test(data.receipt.date)) {
            setDate(data.receipt.date);
          }
          if (Array.isArray(data.receipt.items)) setScannedItems(data.receipt.items);
          setType("EXPENSE");
          setEntryMode("MANUAL");
        } else {
          setError(data?.error || "Could not extract receipt data.");
        }
      } catch (err: any) {
        setError(err.message || "Failed to scan receipt image.");
      } finally {
        setOcrLoading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    processImageFile(file);
  };

  const handleModalPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          processImageFile(file);
          return;
        }
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || isNaN(Number(amount)) || Number(amount) <= 0) {
      setError("Please enter a valid amount");
      return;
    }

    if (type === "TRANSFER") {
      if (accounts.length < 2) {
        setError("You need at least 2 active accounts to create a transfer.");
        return;
      }
      if (!accountId || !toAccountId) {
        setError("Please select both source and destination accounts.");
        return;
      }
      if (accountId === toAccountId) {
        setError("Source and destination accounts must be different for transfer.");
        return;
      }
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/finance/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(amount),
          type,
          category:
            type === "TRANSFER"
              ? "Transfer"
              : type === "INCOME"
              ? "Salary & Income"
              : category,
          subCategory: type === "TRANSFER" ? null : subCategory,
          tags: tags.trim() || null,
          description:
            description.trim() ||
            (type === "TRANSFER"
              ? "Internal Account Transfer"
              : type === "INCOME"
              ? "Income"
              : category),
          source: previewImage ? "RECEIPT_OCR" : "WEB_MANUAL",
          currency,
          taxCategory: type === "EXPENSE" && taxCategory ? taxCategory : null,
          accountId: accountId || null,
          toAccountId: type === "TRANSFER" ? toAccountId || null : null,
          date,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to create transaction");
      }

      // Reset
      setAmount("");
      setDescription("");
      setTags("");
      setTaxCategory("");
      setPreviewImage(null);
      setScannedItems([]);
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Failed to save transaction");
    } finally {
      setIsSubmitting(false);
    }
  };

  const categories = Object.keys(CATEGORY_DEFINITIONS).filter(
    (c) => c !== "Salary & Income"
  );
  const currentCategoryMeta = getCategoryMeta(category);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-tx-modal-title"
      onPaste={handleModalPaste}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#111827] p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400 border border-blue-500/30">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 id="add-tx-modal-title" className="text-base font-bold text-white">
                Record Transaction
              </h2>
              <p className="text-xs text-slate-400">Manual entry or receipt OCR scan</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close transaction modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Switcher Tabs (Manual vs OCR) */}
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-950 p-1 mt-4 border border-slate-800">
          <button
            type="button"
            onClick={() => setEntryMode("MANUAL")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              entryMode === "MANUAL"
                ? "bg-blue-600 text-white"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Manual Form</span>
          </button>
          <button
            type="button"
            onClick={() => setEntryMode("OCR")}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              entryMode === "OCR"
                ? "bg-blue-600 text-white"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Scan Receipt (OCR)</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* OCR Scan Upload Box */}
        {entryMode === "OCR" ? (
          <div className="mt-5 space-y-4 text-center">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={handleImageUpload}
              aria-label="Upload receipt image"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={ocrLoading}
              className="group w-full cursor-pointer rounded-2xl border-2 border-dashed border-slate-700 bg-slate-900/80 p-8 transition-colors hover:border-blue-500 hover:bg-slate-900 disabled:opacity-60"
            >
              <div className="flex flex-col items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400 border border-blue-500/30">
                  {ocrLoading ? (
                    <Loader2 className="h-6 w-6 animate-spin" />
                  ) : (
                    <UploadCloud className="h-6 w-6" />
                  )}
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">
                    {ocrLoading ? "Analyzing receipt..." : "Upload, capture, or Ctrl+V paste receipt photo"}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Supports JPG and PNG receipts, bills, and invoices
                  </p>
                </div>
              </div>
            </button>

            {previewImage && (
              <div className="relative mx-auto max-h-48 overflow-hidden rounded-xl border border-slate-800">
                <img
                  src={previewImage}
                  alt="Receipt preview"
                  className="w-full object-contain"
                />
              </div>
            )}
          </div>
        ) : (
          /* Manual Transaction Form */
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {/* 3 Type Pills: Expense / Income / Transfer */}
            <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-950 p-1 border border-slate-800">
              <button
                type="button"
                onClick={() => setType("EXPENSE")}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  type === "EXPENSE"
                    ? "bg-rose-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Expense
              </button>
              <button
                type="button"
                onClick={() => setType("INCOME")}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  type === "INCOME"
                    ? "bg-emerald-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Income
              </button>
              <button
                type="button"
                onClick={() => setType("TRANSFER")}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  type === "TRANSFER"
                    ? "bg-blue-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Transfer
              </button>
            </div>

            {/* Amount Input */}
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                Amount ({currency})
              </label>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500 font-bold">
                  {currency}
                </div>
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800/80 pl-14 pr-4 py-2.5 text-base font-bold text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Transfer Account Selection (From -> To) */}
            {type === "TRANSFER" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-indigo-950/20 border border-indigo-500/30">
                <div>
                  <label className="text-[11px] font-bold text-indigo-300">
                    From Account (转出账户)
                  </label>
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({formatCurrency(acc.balance, currency)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-indigo-300">
                    To Account (转入账户)
                  </label>
                  <select
                    value={toAccountId}
                    onChange={(e) => setToAccountId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({formatCurrency(acc.balance, currency)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              /* Account Selector for Expense/Income */
              accounts.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    {type === "INCOME" ? "Deposit To Account" : "Payment Account (支付账户)"}
                  </label>
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                  >
                    <option value="">-- Select Wallet/Card (Optional) --</option>
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.type} - {formatCurrency(acc.balance, currency)})
                      </option>
                    ))}
                  </select>
                </div>
              )
            )}

            {/* Category & SubCategory (Hidden for Transfer) */}
            {type === "EXPENSE" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Category (一级主分类)
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                  >
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    SubCategory (二级子分类)
                  </label>
                  <select
                    value={subCategory}
                    onChange={(e) => setSubCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                  >
                    {(currentCategoryMeta.subCategories || ["General"]).map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Description & Tags */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Description / Merchant
                </label>
                <input
                  type="text"
                  placeholder={type === "TRANSFER" ? "e.g. Top up TNG" : "e.g. Starbucks, Shell Petrol"}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Tags (标签, e.g. #Trip,#Work)
                </label>
                <input
                  type="text"
                  placeholder="#Vacation, #Reimburse"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Date & Optional LHDN Tax Relief */}
            <div className={`grid gap-3 ${type === "EXPENSE" ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Transaction Date
                </label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                />
              </div>

              {type === "EXPENSE" && (
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    LHDN Tax Relief (Optional)
                  </label>
                  <select
                    value={taxCategory}
                    onChange={(e) => setTaxCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">None</option>
                    {LHDN_TAX_CATEGORIES.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                        {t.annualLimitMyr ? ` (RM ${t.annualLimitMyr.toLocaleString()})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Scanned Items list if available */}
            {scannedItems.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <p className="text-xs font-semibold text-slate-300 mb-2">
                  Detected Items ({scannedItems.length})
                </p>
                <div className="max-h-28 overflow-y-auto space-y-1">
                  {scannedItems.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between text-xs text-slate-300"
                    >
                      <span>{item.name}</span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {formatCurrency(item.price, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 active:scale-[0.98] disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Saving Transaction...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Save Transaction</span>
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
