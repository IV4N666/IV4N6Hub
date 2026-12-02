"use client";

import React from "react";
import Link from "next/link";
import {
  Wallet,
  Landmark,
  Smartphone,
  CreditCard,
  TrendingUp,
  Vault,
  ChevronRight,
} from "lucide-react";
import { Account, AccountType } from "@/lib/types";
import { formatCurrency, ACCOUNT_TYPE_META } from "@/lib/category-meta";

interface AccountBalanceGridProps {
  accounts: Account[];
  summary: {
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
  };
  currency: string;
}

const getAccountIcon = (type: AccountType) => {
  switch (type) {
    case "CASH":
      return Wallet;
    case "BANK":
      return Landmark;
    case "E_WALLET":
      return Smartphone;
    case "CREDIT_CARD":
      return CreditCard;
    case "INVESTMENT":
      return TrendingUp;
    default:
      return Vault;
  }
};

export const AccountBalanceGrid: React.FC<AccountBalanceGridProps> = ({
  accounts,
  summary,
  currency,
}) => {
  return (
    <div className="space-y-4">
      {/* Net Worth & Assets Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400 truncate">Net worth</span>
            <Vault className="h-4 w-4 text-blue-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-2 min-w-0">
            <span
              className={`block text-xl sm:text-2xl font-bold tracking-tight font-mono tabular-nums truncate ${
                summary.netWorth >= 0 ? "text-white" : "text-rose-400"
              }`}
            >
              {formatCurrency(summary.netWorth, currency)}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400 truncate">
            Assets minus active credit balances
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400 truncate">Total assets</span>
            <span className="text-xs text-slate-400 tabular-nums shrink-0">
              {accounts.filter((a) => a.type !== "CREDIT_CARD").length} accounts
            </span>
          </div>
          <div className="mt-2 min-w-0">
            <span className="block text-xl sm:text-2xl font-bold tracking-tight text-emerald-400 font-mono tabular-nums truncate">
              {formatCurrency(summary.totalAssets, currency)}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400 truncate">
            Cash, bank accounts, and e-wallets
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400 truncate">Credit & liabilities</span>
            <span className="text-xs text-slate-400 tabular-nums shrink-0">
              {accounts.filter((a) => a.type === "CREDIT_CARD").length}{" "}
              {accounts.filter((a) => a.type === "CREDIT_CARD").length === 1 ? "card" : "cards"}
            </span>
          </div>
          <div className="mt-2 min-w-0">
            <span className="block text-xl sm:text-2xl font-bold tracking-tight text-rose-400 font-mono tabular-nums truncate">
              {formatCurrency(summary.totalLiabilities, currency)}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400 truncate">
            Credit cards and outstanding balances
          </p>
        </div>
      </div>

      {/* Accounts Header */}
      <div className="flex items-center justify-between pt-1">
        <h3 className="text-sm font-semibold text-white">
          Account Balances
        </h3>

        <Link
          href="/accounts"
          className="flex items-center gap-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-300 transition-colors hover:text-white"
        >
          <span>Manage all</span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
        </Link>
      </div>

      {/* Account Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {accounts.map((acc) => {
          const Icon = getAccountIcon(acc.type);
          const meta = ACCOUNT_TYPE_META[acc.type] || ACCOUNT_TYPE_META.BANK;
          const isNegative = acc.balance < 0;

          return (
            <div
              key={acc.id}
              className="group relative overflow-hidden rounded-xl border border-slate-800 bg-[#111827] p-4 transition-colors hover:border-slate-700"
            >
              <div className="flex items-center justify-between">
                <Icon
                  className="h-4 w-4"
                  style={{ color: acc.color || meta.defaultColor }}
                  aria-hidden="true"
                />
                <span className="text-[11px] font-medium text-slate-400">
                  {meta.label}
                </span>
              </div>

              <div className="mt-2.5">
                <h4 className="text-xs font-medium text-slate-300 truncate">
                  {acc.name}
                </h4>
                <p
                  className={`mt-1 text-lg font-bold tracking-tight font-mono tabular-nums ${
                    isNegative ? "text-rose-400" : "text-white"
                  }`}
                >
                  {formatCurrency(acc.balance, acc.currency || currency)}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
