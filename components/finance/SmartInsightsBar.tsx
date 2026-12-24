"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, TrendingDown, Info, ArrowUpRight } from "lucide-react";
import type { SmartInsightItem } from "@/lib/finance-utils";

export const SmartInsightsBar: React.FC<{ insights: SmartInsightItem[] }> = ({ insights }) => {
  if (!insights || insights.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {insights.map((item) => {
        const cls =
          item.tone === "warning"
            ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
            : item.tone === "positive"
            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
            : "bg-blue-500/10 border-blue-500/30 text-blue-200";
        const Icon =
          item.tone === "warning"
            ? AlertTriangle
            : item.tone === "positive"
            ? TrendingDown
            : Info;

        const inner = (
          <>
            <Icon className="h-3.5 w-3.5 shrink-0 opacity-90" />
            <span>{item.text}</span>
            {item.href && <ArrowUpRight className="h-3 w-3 shrink-0 opacity-75" />}
          </>
        );

        return item.href ? (
          <Link
            key={item.id}
            href={item.href}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 ${cls}`}
          >
            {inner}
          </Link>
        ) : (
          <div
            key={item.id}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${cls}`}
          >
            {inner}
          </div>
        );
      })}
    </div>
  );
};
