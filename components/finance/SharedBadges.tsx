"use client";

import React from "react";
import {
  Mic,
  MessageSquare,
  Camera,
  Sparkles,
  Repeat,
  Globe,
  Banknote,
  Landmark,
  Smartphone,
  CreditCard,
  TrendingUp,
  Wallet,
} from "lucide-react";

export const SourceBadge: React.FC<{ source: string; compact?: boolean }> = ({
  source,
  compact = false,
}) => {
  const px = compact ? "px-1.5" : "px-2";
  switch (source) {
    case "AI_VOICE":
    case "WHATSAPP_VOICE":
      return (
        <span className={`inline-flex items-center gap-1 rounded-md bg-purple-500/15 ${px} py-0.5 text-[10px] font-semibold text-purple-300 border border-purple-500/30`}>
          <Mic className="h-3 w-3 text-purple-400" />
          <span>AI Voice</span>
        </span>
      );
    case "AI_CHAT":
    case "WHATSAPP_TEXT":
      return (
        <span className={`inline-flex items-center gap-1 rounded-md bg-emerald-500/15 ${px} py-0.5 text-[10px] font-semibold text-emerald-300 border border-emerald-500/30`}>
          <MessageSquare className="h-3 w-3 text-emerald-400" />
          <span>AI Chat</span>
        </span>
      );
    case "RECEIPT_OCR":
      return (
        <span className={`inline-flex items-center gap-1 rounded-md bg-amber-500/15 ${px} py-0.5 text-[10px] font-semibold text-amber-300 border border-amber-500/30`}>
          <Camera className="h-3 w-3 text-amber-400" />
          <span>OCR</span>
        </span>
      );
    case "AI_STATEMENT":
    case "BANK_STATEMENT":
      return (
        <span className={`inline-flex items-center gap-1 rounded-md bg-cyan-500/15 ${px} py-0.5 text-[10px] font-semibold text-cyan-300 border border-cyan-500/30`}>
          <Sparkles className="h-3 w-3 text-cyan-400" />
          <span>Statement</span>
        </span>
      );
    case "RECURRING":
      return (
        <span className={`inline-flex items-center gap-1 rounded-md bg-indigo-500/15 ${px} py-0.5 text-[10px] font-semibold text-indigo-300 border border-indigo-500/30`}>
          <Repeat className="h-3 w-3 text-indigo-400" />
          <span>Auto-Bill</span>
        </span>
      );
    default:
      return (
        <span className={`inline-flex items-center gap-1 rounded-md bg-blue-500/15 ${px} py-0.5 text-[10px] font-semibold text-blue-300 border border-blue-500/30`}>
          <Globe className="h-3 w-3 text-blue-400" />
          <span>Manual</span>
        </span>
      );
  }
};

export function renderAccountIcon(type: string, className = "h-4 w-4") {
  switch (type) {
    case "CASH":
      return <Banknote className={className} />;
    case "BANK":
      return <Landmark className={className} />;
    case "E_WALLET":
      return <Smartphone className={className} />;
    case "CREDIT_CARD":
      return <CreditCard className={className} />;
    case "INVESTMENT":
      return <TrendingUp className={className} />;
    default:
      return <Wallet className={className} />;
  }
}
