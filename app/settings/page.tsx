"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Settings,
  Coins,
  Key,
  Shield,
  Save,
  CheckCircle,
  LogOut,
  Sparkles,
  AlertCircle,
  Eye,
  EyeOff,
  RefreshCw,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProvider";
import { SUPPORTED_CURRENCIES } from "@/lib/constants";
import { PasskeyAndRulesSection } from "@/components/settings/PasskeyAndRulesSection";

export default function SettingsPage() {
  const router = useRouter();
  const { currency: globalCurrency, setCurrency: setGlobalCurrency } = useApp();

  const [currency, setCurrency] = useState(globalCurrency);
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [maskedGeminiKey, setMaskedGeminiKey] = useState("");
  const [hasGeminiKey, setHasGeminiKey] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newAdminPassword, setNewAdminPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isTestingKey, setIsTestingKey] = useState(false);
  const [testKeyResult, setTestKeyResult] = useState<{ success: boolean; message: string } | null>(null);
  const [aiCreditUsage, setAiCreditUsage] = useState<{
    month: string;
    monthlyCreditLimitUsd: number;
    estimatedSpendUsd: number;
    remainingCreditUsd: number;
    totalCalls: number;
    lastModelUsed: string;
  } | null>(null);

  useEffect(() => {
    setCurrency(globalCurrency);
  }, [globalCurrency]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/config", { signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && data.config) {
          if (data.config.defaultCurrency) setCurrency(data.config.defaultCurrency);
          if (data.config.maskedGeminiKey) setMaskedGeminiKey(data.config.maskedGeminiKey);
          if (data.config.hasGeminiKey) setHasGeminiKey(data.config.hasGeminiKey);
          if (data.config.aiCreditUsage) setAiCreditUsage(data.config.aiCreditUsage);
        }
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  const handleTestKey = async () => {
    setIsTestingKey(true);
    setTestKeyResult(null);
    try {
      const res = await fetch("/api/ai/test-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: geminiApiKey.trim() || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setTestKeyResult({
          success: true,
          message:
            (data.message || "Connected!") +
            (geminiApiKey.trim() ? " (Remember to click Save All Settings below)" : ""),
        });
      } else {
        setTestKeyResult({ success: false, message: data?.error || "Connection failed." });
      }
    } catch (err: any) {
      setTestKeyResult({ success: false, message: err.message || "Failed to test key." });
    } finally {
      setIsTestingKey(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");

    if (newAdminPassword) {
      if (!currentPassword.trim()) {
        setErrorMessage("Please enter your current passcode to set a new passcode.");
        return;
      }
      if (newAdminPassword.trim().length < 8) {
        setErrorMessage("New passcode must be at least 8 characters.");
        return;
      }
      if (newAdminPassword !== confirmPassword) {
        setErrorMessage("New passcodes do not match.");
        return;
      }
    }

    setIsSaving(true);
    try {
      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultCurrency: currency,
          geminiApiKey: geminiApiKey.trim(),
          ...(newAdminPassword
            ? {
                currentPassword: currentPassword.trim(),
                newAdminPassword: newAdminPassword.trim(),
              }
            : {}),
        }),
      });
      const data = await res.json().catch(() => null);

      if (res.ok && data?.success) {
        if (currency !== globalCurrency) {
          await setGlobalCurrency(currency);
        }
        setSavedSuccess(true);
        if (data.config?.maskedGeminiKey) {
          setMaskedGeminiKey(data.config.maskedGeminiKey);
          setHasGeminiKey(true);
          setGeminiApiKey("");
        }
        setCurrentPassword("");
        setNewAdminPassword("");
        setConfirmPassword("");
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => setSavedSuccess(false), 3000);
      } else {
        setErrorMessage(data?.error || "Failed to save settings.");
      }
    } catch {
      setErrorMessage("Network error while saving settings.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/login");
    router.refresh();
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl mx-auto">
      <div className="border-b border-slate-800 pb-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-800 text-slate-300 border border-slate-700">
            <Settings className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              System & Security Vault
            </h2>
            <p className="text-xs text-slate-400">
              Manage master passcode, Gemini API key, and accounting currency.
            </p>
          </div>
        </div>

        <button
          onClick={handleLogout}
          type="button"
          className="flex items-center gap-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 px-3.5 py-2 text-xs font-semibold transition-colors shrink-0"
        >
          <LogOut className="h-4 w-4" />
          <span>Lock / Log Out</span>
        </button>
      </div>

      {errorMessage && (
        <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* 1. Master Passcode */}
        <div className="glass-card rounded-2xl p-5 sm:p-6 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-400" />
              <span>Master Access Passcode</span>
            </h3>
            <span className="text-[11px] text-emerald-400 font-semibold bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
              PBKDF2 Protected
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="cur-passcode" className="block text-xs font-semibold text-slate-300 mb-1.5">
                Current Passcode
              </label>
              <input
                id="cur-passcode"
                type={showPassword ? "text" : "password"}
                placeholder="Required to change passcode"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3.5 py-2.5 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500 font-mono"
              />
            </div>

            <div>
              <label htmlFor="new-passcode" className="block text-xs font-semibold text-slate-300 mb-1.5">
                New Passcode (min 8 chars)
              </label>
              <div className="relative">
                <input
                  id="new-passcode"
                  type={showPassword ? "text" : "password"}
                  placeholder="Leave empty to keep current"
                  value={newAdminPassword}
                  onChange={(e) => setNewAdminPassword(e.target.value)}
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700 pl-3.5 pr-10 py-2.5 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500 font-mono"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide passcodes" : "Show passcodes"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300"
                >
                  {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="confirm-passcode" className="block text-xs font-semibold text-slate-300 mb-1.5">
                Confirm New Passcode
              </label>
              <input
                id="confirm-passcode"
                type={showPassword ? "text" : "password"}
                placeholder="Repeat new passcode"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3.5 py-2.5 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500 font-mono"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-400">
            Setting a passcode here stores a salted PBKDF2-SHA256 hash in your database and supersedes any legacy environment passcode.
          </p>
        </div>

        {/* 2. Default Currency */}
        <div className="glass-card rounded-2xl p-5 sm:p-6 border border-slate-800 space-y-3">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
            <Coins className="h-4 w-4 text-yellow-400" />
            <span>Default Accounting Currency</span>
          </h3>
          <div>
            <label htmlFor="default-currency" className="block text-xs font-semibold text-slate-300 mb-1.5">
              Primary Currency
            </label>
            <select
              id="default-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3.5 py-2.5 text-xs text-white outline-none focus:border-blue-500 cursor-pointer"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 3. Gemini AI */}
        <div className="glass-card rounded-2xl p-5 sm:p-6 border border-slate-800 space-y-4">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
            <Key className="h-4 w-4 text-purple-400" />
            <span>Gemini AI Configuration</span>
          </h3>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="gemini-key" className="text-xs font-semibold text-slate-300">
                Google Gemini API Key
              </label>
              {hasGeminiKey && (
                <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                  Key Active ({maskedGeminiKey})
                </span>
              )}
            </div>
            <input
              id="gemini-key"
              type="password"
              placeholder={hasGeminiKey ? "Enter new key to replace existing..." : "AIzaSy..."}
              value={geminiApiKey}
              onChange={(e) => setGeminiApiKey(e.target.value)}
              className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3.5 py-2.5 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-purple-500 font-mono"
            />
            <div className="flex items-center justify-between gap-2 mt-2">
              <p className="text-[11px] text-slate-400">
                Powers multi-item voice logging, receipt OCR, statement reconciliation, and NL queries.
              </p>
              <button
                type="button"
                onClick={handleTestKey}
                disabled={isTestingKey || (!hasGeminiKey && !geminiApiKey.trim())}
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200 border border-slate-700 disabled:opacity-40 flex items-center gap-1.5"
              >
                {isTestingKey ? (
                  <>
                    <RefreshCw className="h-3 w-3 animate-spin text-purple-400" />
                    <span>Testing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3 w-3 text-purple-400" />
                    <span>Test AI</span>
                  </>
                )}
              </button>
            </div>
            {testKeyResult && (
              <div
                className={`text-xs px-3 py-2 rounded-lg border mt-2 ${
                  testKeyResult.success
                    ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                    : "text-rose-400 bg-rose-500/10 border-rose-500/20"
                }`}
              >
                {testKeyResult.message}
              </div>
            )}

            <div className="mt-4 rounded-xl bg-[#090d16] border border-purple-500/30 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-purple-400" />
                  <span className="text-xs font-bold text-white">
                    Google AI Pro · 每月 $10.00 赠金估算 ({aiCreditUsage?.month || "本月"})
                  </span>
                </div>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-semibold text-purple-300 hover:text-purple-200 underline"
                >
                  管理 AI Studio Key ↗
                </a>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-slate-900 p-2 border border-slate-800">
                  <div className="text-[10px] text-slate-400">本月累计估算</div>
                  <div className="text-sm font-bold text-emerald-400 tabular-nums">
                    ${(aiCreditUsage?.estimatedSpendUsd ?? 0).toFixed(4)}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900 p-2 border border-slate-800">
                  <div className="text-[10px] text-slate-400">月度赠金上限</div>
                  <div className="text-sm font-bold text-purple-300 tabular-nums">
                    ${(aiCreditUsage?.remainingCreditUsd ?? 10.0).toFixed(2)} / $10
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900 p-2 border border-slate-800">
                  <div className="text-[10px] text-slate-400">活跃模型</div>
                  <div className="text-xs font-semibold text-slate-200 truncate">
                    {aiCreditUsage?.totalCalls ?? 0} 次 ({aiCreditUsage?.lastModelUsed || "gemini-2.5-flash"})
                  </div>
                </div>
              </div>
              <p className="text-[10px] text-slate-500">
                提示：用量已持久化存入数据库（按月统计，不随冷启动归零），估算费用仅供参考，精确账单以 Google Cloud Billing 为准。
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          {savedSuccess ? (
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
              <CheckCircle className="h-4 w-4" />
              <span>Settings saved!</span>
            </div>
          ) : (
            <div />
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-6 py-2.5 text-xs font-bold text-white transition-colors active:scale-95 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            <span>{isSaving ? "Saving..." : "Save All Settings"}</span>
          </button>
        </div>
      </form>

      {/* Phase 3: FaceID/Fingerprint Passkeys & Merchant Auto-Classification Rules */}
      <PasskeyAndRulesSection />
    </div>
  );
}
