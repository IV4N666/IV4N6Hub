"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  FileUp,
  HelpCircle,
  Plus,
  RefreshCw,
} from "lucide-react";
import { formatCurrency } from "@/lib/category-meta";

export interface ReconciliationReportData {
  statement: {
    bankName?: string;
    accountNumber?: string;
    statementPeriod?: { start?: string; end?: string };
    currency: string;
    totalDebit: number;
    totalCredit: number;
  };
  summary: {
    totalStatementTransactions: number;
    matchedCount: number;
    discrepancyCount: number;
    missingCount: number;
    ambiguousCount: number;
  };
  matched: Array<{
    statementTx: any;
    dbTx: {
      id: string;
      date: string;
      amount: number;
      description: string;
      category: string;
      subCategory?: string | null;
      accountName?: string | null;
    };
  }>;
  discrepancies: Array<{
    statementTx: any;
    dbTx: {
      id: string;
      date: string;
      amount: number;
      description: string;
      category: string;
      subCategory?: string | null;
      accountName?: string | null;
    };
    difference: number;
    resolved?: boolean;
  }>;
  missing: Array<any & { imported?: boolean }>;
  ambiguous: Array<any & { resolved?: boolean }>;
}

interface ReconciliationCardProps {
  msgId: string;
  currency: string;
  data: ReconciliationReportData;
  isBatchImporting: boolean;
  importingSingleKey: string | null;
  syncingKey: string | null;
  onApplyDiscrepancy: (msgId: string, discIndex: number, disc: any) => void;
  onBatchImportMissing: (msgId: string, items: any[]) => void;
  onImportSingleMissing: (msgId: string, item: any, itemIndex: number) => void;
  onClarifyAmbiguous: (msgId: string, itemIndex: number, item: any) => void;
}

const safeNum = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

export const ReconciliationCard: React.FC<ReconciliationCardProps> = ({
  msgId,
  currency,
  data,
  isBatchImporting,
  importingSingleKey,
  syncingKey,
  onApplyDiscrepancy,
  onBatchImportMissing,
  onImportSingleMissing,
  onClarifyAmbiguous,
}) => {
  const [matchedOpen, setMatchedOpen] = useState(false);

  const stmtCurrency = data.statement.currency || currency;
  const pendingDiscrepancies = data.discrepancies.filter((d) => !d.resolved);
  const pendingMissing = data.missing.filter((m) => !m.imported);
  const pendingAmbiguous = data.ambiguous.filter((a) => !a.resolved);

  return (
    <div className="space-y-3 min-w-0 w-full">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400 shrink-0">
            <FileText className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h4 className="font-semibold text-white text-xs truncate">
              {data.statement.bankName || "银行流水对账报告"}
            </h4>
            {data.statement.statementPeriod?.start && (
              <p className="text-[10px] text-slate-400">
                {data.statement.statementPeriod.start} ~ {data.statement.statementPeriod.end}
              </p>
            )}
          </div>
        </div>
        <span className="rounded-full bg-blue-500/10 border border-blue-500/30 px-2 py-0.5 text-[10px] font-semibold text-blue-300 shrink-0">
          AI 对账
        </span>
      </div>

      {/* 4 Live Stat Counters */}
      <div className="grid grid-cols-4 gap-1.5 text-center">
        {[
          { label: "已匹配", count: data.matched.length, cls: "bg-emerald-500/10 border-emerald-500/20 text-emerald-400" },
          { label: "差异", count: pendingDiscrepancies.length, cls: "bg-amber-500/10 border-amber-500/20 text-amber-400" },
          { label: "漏记", count: pendingMissing.length, cls: "bg-blue-500/10 border-blue-500/20 text-blue-400" },
          { label: "待确认", count: pendingAmbiguous.length, cls: "bg-purple-500/10 border-purple-500/20 text-purple-400" },
        ].map((stat) => (
          <div key={stat.label} className={`rounded-xl border p-1.5 ${stat.cls}`}>
            <div className="font-bold text-sm tabular-nums">{stat.count}</div>
            <div className="text-[10px] opacity-80">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* 1. Discrepancies */}
      {data.discrepancies.length > 0 && (
        <div className="space-y-2 rounded-xl bg-amber-950/20 border border-amber-500/30 p-2.5">
          <div className="flex items-center gap-1.5 text-amber-300 font-semibold text-[11px]">
            <AlertCircle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span>金额差异 ({pendingDiscrepancies.length} 待处理)</span>
          </div>
          {data.discrepancies.map((disc, idx) => {
            const key = `${msgId}-${idx}`;
            const stmtAmt = safeNum(disc.statementTx?.amount);
            const dbAmt = safeNum(disc.dbTx?.amount);
            return (
              <div key={idx} className="rounded-lg bg-slate-950/80 p-2 border border-amber-500/20 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-white truncate">{disc.statementTx?.description}</span>
                  <span className="text-[10px] text-slate-400 shrink-0">{disc.statementTx?.date}</span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">
                    原记 <span className="line-through">{formatCurrency(dbAmt, stmtCurrency)}</span>
                  </span>
                  <span className="font-semibold text-amber-300">
                    实际 {formatCurrency(stmtAmt, stmtCurrency)}
                  </span>
                </div>
                <div className="flex justify-end">
                  {disc.resolved ? (
                    <span className="text-[10px] font-semibold text-emerald-400 flex items-center gap-1">
                      <Check className="h-3 w-3" /> 已同步
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onApplyDiscrepancy(msgId, idx, disc)}
                      disabled={syncingKey === key}
                      className="flex items-center gap-1 rounded-md bg-amber-500 hover:bg-amber-400 px-2.5 py-1 text-[10px] font-semibold text-slate-950 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${syncingKey === key ? "animate-spin" : ""}`} />
                      <span>{syncingKey === key ? "同步中..." : `校正为 ${formatCurrency(stmtAmt, stmtCurrency)}`}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 2. Missing */}
      {data.missing.length > 0 && (
        <div className="space-y-2 rounded-xl bg-blue-950/20 border border-blue-500/30 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-blue-300 font-semibold text-[11px]">
              <Plus className="h-3.5 w-3.5 text-blue-400 shrink-0" />
              <span>未记账流水 ({pendingMissing.length} 笔待补记)</span>
            </div>
            {pendingMissing.length > 0 && (
              <button
                type="button"
                onClick={() => onBatchImportMissing(msgId, pendingMissing)}
                disabled={isBatchImporting}
                className="flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-500 px-2.5 py-1 text-[10px] font-semibold text-white disabled:opacity-50 shrink-0"
              >
                <FileUp className="h-3 w-3" />
                <span>{isBatchImporting ? "导入中..." : "全部补记"}</span>
              </button>
            )}
          </div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {data.missing.map((item, idx) => {
              const singleKey = `${msgId}-${idx}`;
              const isBusy = importingSingleKey === singleKey || isBatchImporting;
              const amt = safeNum(item.amount);
              return (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/80 p-2 border border-blue-500/20 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-white truncate">{item.description}</span>
                      <span className="rounded bg-slate-800 px-1.5 text-[9px] text-slate-300 shrink-0">
                        {item.category}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                      <span>{item.date}</span>
                      <span className={item.type === "INCOME" ? "text-emerald-400 font-semibold" : "text-rose-300 font-semibold"}>
                        {item.type === "INCOME" ? "+" : "-"}
                        {formatCurrency(amt, item.currency || stmtCurrency)}
                      </span>
                    </div>
                  </div>
                  {item.imported ? (
                    <span className="text-[10px] font-semibold text-emerald-400 flex items-center gap-0.5 shrink-0">
                      <Check className="h-3 w-3" /> 已入账
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onImportSingleMissing(msgId, item, idx)}
                      className="rounded bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/40 px-2 py-0.5 text-[10px] font-semibold text-blue-200 disabled:opacity-40 shrink-0"
                    >
                      {importingSingleKey === singleKey ? "..." : "+ 补记"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Ambiguous */}
      {data.ambiguous.length > 0 && (
        <div className="space-y-2 rounded-xl bg-purple-950/20 border border-purple-500/30 p-2.5">
          <div className="flex items-center gap-1.5 text-purple-300 font-semibold text-[11px]">
            <HelpCircle className="h-3.5 w-3.5 text-purple-400 shrink-0" />
            <span>待确认转账 ({pendingAmbiguous.length} 笔待说明)</span>
          </div>
          {data.ambiguous.map((amb, idx) => (
            <div key={idx} className="rounded-lg bg-slate-950/80 p-2 border border-purple-500/20 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-white truncate">{amb.rawNarration || amb.description}</span>
                <span className="font-semibold text-purple-300 shrink-0">
                  {formatCurrency(safeNum(amb.amount), amb.currency || stmtCurrency)}
                </span>
              </div>
              <p className="text-[10px] text-purple-200/80">
                {amb.ambiguityReason || "个人转账 / DuitNow，请说明用途"}
              </p>
              <div className="flex justify-end pt-0.5">
                {amb.resolved ? (
                  <span className="text-[10px] font-semibold text-emerald-400 flex items-center gap-1">
                    <Check className="h-3 w-3" /> 已入账
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onClarifyAmbiguous(msgId, idx, amb)}
                    className="rounded bg-purple-600 hover:bg-purple-500 px-2.5 py-1 text-[10px] font-semibold text-white"
                  >
                    补充说明
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 4. Matched */}
      {data.matched.length > 0 && (
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 overflow-hidden">
          <button
            type="button"
            onClick={() => setMatchedOpen((v) => !v)}
            className="w-full flex items-center justify-between p-2.5 text-xs text-slate-300 hover:bg-slate-800/50"
          >
            <span className="flex items-center gap-1.5 font-medium text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>已核对一致 ({data.matched.length} 笔)</span>
            </span>
            {matchedOpen ? <ChevronUp className="h-3.5 w-3.5 text-slate-400" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-400" />}
          </button>
          {matchedOpen && (
            <div className="p-2 space-y-1 max-h-40 overflow-y-auto border-t border-slate-800 text-[11px]">
              {data.matched.map((m, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-slate-300 py-0.5 border-b border-slate-800/40 last:border-0">
                  <div className="truncate">
                    <span className="text-slate-500 mr-1.5">{m.statementTx?.date}</span>
                    <span>{m.statementTx?.description}</span>
                  </div>
                  <span className="font-semibold text-emerald-400 shrink-0 tabular-nums">
                    {formatCurrency(safeNum(m.statementTx?.amount), m.statementTx?.currency || stmtCurrency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="pt-1 border-t border-slate-800 flex items-center justify-between">
        <Link href="/transactions" className="text-[11px] font-semibold text-blue-400 hover:underline flex items-center gap-1">
          <span>查看全部账单</span>
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
};
