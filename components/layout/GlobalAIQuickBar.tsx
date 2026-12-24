"use client";

import React, { useState, useEffect, useRef } from "react";
import { Send, X, Command, Camera, Loader2 } from "lucide-react";
import { emitAppRefresh } from "@/lib/constants";

interface GlobalAIQuickBarProps {
  currency: string;
}

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // Safe headroom under Vercel 4.5MB JSON limit

export const GlobalAIQuickBar: React.FC<GlobalAIQuickBarProps> = ({ currency }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [resultMsg, setResultMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      } else if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
      }
    };
    const handleOpenEvent = () => setIsOpen(true);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("iv4n6-open-ai-bar", handleOpenEvent);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("iv4n6-open-ai-bar", handleOpenEvent);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(t);
    }
    setResultMsg(null);
  }, [isOpen]);

  const handleExecuteText = async (e?: React.FormEvent, customText?: string) => {
    if (e) e.preventDefault();
    const textToRun = (customText ?? input).trim();
    if (!textToRun || loading) return;

    setLoading(true);
    setResultMsg(null);
    try {
      const res = await fetch("/api/ai/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: textToRun,
          defaultCurrency: currency,
          autoSave: true,
          source: "AI_CHAT",
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setResultMsg({
          text: data?.error || `Request failed (HTTP ${res.status})`,
          isError: true,
        });
        return;
      }

      setResultMsg({ text: data.message || data.parsed?.replyMessage || "Done!" });
      setInput("");
      if (data.intent !== "DATA_QUERY" && data.intent !== "CLARIFICATION") {
        emitAppRefresh();
      }
    } catch (err: any) {
      setResultMsg({ text: `Network error: ${err.message}`, isError: true });
    } finally {
      setLoading(false);
    }
  };

  const handleFileOrPaste = async (file: File) => {
    if (file.size > MAX_UPLOAD_BYTES) {
      setResultMsg({ text: "File exceeds 3 MB limit. Please compress or crop first.", isError: true });
      return;
    }

    setLoading(true);
    setResultMsg({ text: `Analyzing ${file.name || "pasted image"}...` });
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const raw = String(reader.result || "");
          resolve(raw.includes(",") ? raw.split(",")[1].trim() : raw.trim());
        };
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });

      const res = await fetch("/api/ai/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ANALYZE",
          fileBase64: base64Data,
          mimeType: file.type || "image/jpeg",
          fileName: file.name || "pasted-image.png",
          currency,
        }),
      });
      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.success) {
        setResultMsg({ text: data?.error || `Scan failed (HTTP ${res.status})`, isError: true });
        return;
      }

      if (data.docType === "RECEIPT_SINGLE") {
        setResultMsg({ text: data.message || "Receipt logged!" });
        emitAppRefresh();
      } else if (data.docType === "TODO_OR_NOTE") {
        setResultMsg({ text: data.message || "Extracted tasks/notes!" });
        emitAppRefresh();
      } else if (data.statement) {
        const s = data.summary;
        setResultMsg({
          text: `Statement parsed (${s.totalStatementTransactions} rows): ${s.matchedCount} matched, ${s.missingCount} missing. Open AI Chat to review & import.`,
        });
      } else {
        setResultMsg({ text: "Could not detect transactions or notes in this file.", isError: true });
      }
    } catch (err: any) {
      setResultMsg({ text: `Analysis failed: ${err.message}`, isError: true });
    } finally {
      setLoading(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          handleFileOrPaste(file);
          return;
        }
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI Quick Command"
      onPaste={handlePaste}
      onClick={(e) => e.target === e.currentTarget && setIsOpen(false)}
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 p-4 bg-black/75 backdrop-blur-sm animate-fadeIn"
    >
      <div className="w-full max-w-xl rounded-2xl border border-blue-500/35 bg-[#111827] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-[#090d16] border-b border-slate-800">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-400">
            <Command className="h-4 w-4" />
            <span>AI Quick Command (记账 · 转账 · 查账 · 粘贴小票)</span>
          </div>
          <button
            type="button"
            aria-label="Close AI quick command"
            onClick={() => setIsOpen(false)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleExecuteText} className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) handleFileOrPaste(f);
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={loading}
              aria-label="Upload receipt or statement"
              title="Upload receipt or statement"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-blue-400 border border-slate-700 transition-colors cursor-pointer"
            >
              <Camera className="h-4 w-4" />
            </button>

            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading}
              placeholder="e.g. 打油50现金 / Maybank转200到TNG / 本月花了多少..."
              className="flex-1 rounded-xl bg-[#090d16] border border-slate-700 px-3.5 py-2.5 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-blue-500"
            />

            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="flex h-11 px-4 items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-40 transition-colors shrink-0"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span>Run</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {[
              "我这个月总共花了多少钱？",
              "目前各个账户余额多少？",
              "吃午餐 15.50 现金",
              "打油 50 Maybank",
              "提醒我明天交电费",
            ].map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={loading}
                onClick={() => handleExecuteText(undefined, chip)}
                className="rounded-lg bg-slate-800/90 hover:bg-blue-950/60 border border-slate-700 hover:border-blue-500/40 px-2.5 py-1 text-[11px] text-slate-300 hover:text-blue-300 transition-colors cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>

          {resultMsg && (
            <div
              className={`mt-2 rounded-xl border p-3 text-xs whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto ${
                resultMsg.isError
                  ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                  : "bg-[#090d16] border-slate-800 text-slate-100"
              }`}
            >
              {resultMsg.text}
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
