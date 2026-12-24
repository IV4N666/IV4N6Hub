"use client";

import React, { useState, useEffect } from "react";
import { Fingerprint, Plus, Trash2, Tag, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { CATEGORY_DEFINITIONS } from "@/lib/category-meta";
import { LHDN_TAX_CATEGORIES } from "@/lib/constants";

interface PasskeyItem {
  id: string;
  deviceName: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface MerchantRuleItem {
  id: string;
  keyword: string;
  category: string;
  accountId: string | null;
  taxCategory: string | null;
}

interface AccountOption {
  id: string;
  name: string;
}

export const PasskeyAndRulesSection: React.FC = () => {
  const [webAuthnSupported, setWebAuthnSupported] = useState(false);
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [deviceName, setDeviceName] = useState("");
  const [registering, setRegistering] = useState(false);
  const [passkeyMsg, setPasskeyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [rules, setRules] = useState<MerchantRuleItem[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [keyword, setKeyword] = useState("");
  const [category, setCategory] = useState("Food & Dining");
  const [accountId, setAccountId] = useState("");
  const [taxCategory, setTaxCategory] = useState("");
  const [savingRule, setSavingRule] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);

  useEffect(() => {
    setWebAuthnSupported(browserSupportsWebAuthn());
    const ctrl = new AbortController();

    Promise.all([
      fetch("/api/auth/passkey/register?list=true", { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/finance/rules", { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/finance/accounts", { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([pkData, rulesData, accData]) => {
        if (pkData?.success && Array.isArray(pkData.passkeys)) setPasskeys(pkData.passkeys);
        if (rulesData?.success && Array.isArray(rulesData.rules)) setRules(rulesData.rules);
        if (accData?.success && Array.isArray(accData.accounts)) setAccounts(accData.accounts);
      })
      .catch(() => {});

    return () => ctrl.abort();
  }, []);

  const handleRegisterPasskey = async () => {
    setRegistering(true);
    setPasskeyMsg(null);
    try {
      const optRes = await fetch("/api/auth/passkey/register");
      const optData = await optRes.json().catch(() => null);
      if (!optRes.ok || !optData?.success || !optData?.options) {
        setPasskeyMsg({ ok: false, text: optData?.error || "Failed to initialize passkey." });
        return;
      }

      const attestation = await startRegistration({ optionsJSON: optData.options });
      const verifyRes = await fetch("/api/auth/passkey/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          response: attestation,
          deviceName: deviceName.trim() || (navigator.userAgent.includes("iPhone") ? "iPhone FaceID" : navigator.userAgent.includes("Android") ? "Android Biometric" : "This Device"),
        }),
      });
      const verifyData = await verifyRes.json().catch(() => null);
      if (verifyRes.ok && verifyData?.success) {
        setPasskeys((prev) => [verifyData.passkey, ...prev.filter((p) => p.id !== verifyData.passkey.id)]);
        setDeviceName("");
        setPasskeyMsg({ ok: true, text: "Passkey registered! You can now unlock with FaceID / Fingerprint." });
      } else {
        setPasskeyMsg({ ok: false, text: verifyData?.error || "Registration failed." });
      }
    } catch (err: any) {
      if (err?.name !== "NotAllowedError") {
        setPasskeyMsg({ ok: false, text: err?.message || "Passkey registration cancelled." });
      }
    } finally {
      setRegistering(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    const res = await fetch(`/api/auth/passkey/register?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (keyword.trim().length < 2) {
      setRuleError("Enter at least 2 characters for the merchant keyword (e.g. '99 speedmart').");
      return;
    }
    setSavingRule(true);
    setRuleError(null);
    try {
      const res = await fetch("/api/finance/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keyword: keyword.trim(),
          category,
          accountId: accountId || null,
          taxCategory: taxCategory || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setRuleError(data?.error || "Failed to save rule.");
        return;
      }
      setRules((prev) => [data.rule, ...prev.filter((r) => r.id !== data.rule.id)]);
      setKeyword("");
      setTaxCategory("");
    } catch {
      setRuleError("Network error while saving rule.");
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (id: string) => {
    const res = await fetch(`/api/finance/rules?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setRules((prev) => prev.filter((r) => r.id !== id));
    }
  };

  return (
    <div className="space-y-6">
      {/* FaceID / Fingerprint Passkeys */}
      <div className="glass-card rounded-2xl p-5 sm:p-6 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
            <Fingerprint className="h-4 w-4 text-emerald-400" />
            <span>FaceID / Fingerprint Passkeys (WebAuthn)</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            {passkeys.length} device{passkeys.length === 1 ? "" : "s"} registered
          </span>
        </div>

        <p className="text-xs text-slate-400">
          Register your phone or laptop biometrics so you can unlock the IV4N6Hub PWA with one tap instead of typing your passcode.
        </p>

        {webAuthnSupported ? (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              placeholder="Device label (e.g. iPhone 16 Pro / MacBook)"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              className="flex-1 rounded-xl bg-[#090d16] border border-slate-700 px-3.5 py-2 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={handleRegisterPasskey}
              disabled={registering}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50 shrink-0"
            >
              {registering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Fingerprint className="h-3.5 w-3.5" />}
              <span>{registering ? "Waiting for biometric..." : "Register This Device"}</span>
            </button>
          </div>
        ) : (
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">
            Passkeys require HTTPS (e.g. https://iv4n6hub.vercel.app) or localhost in a WebAuthn-capable browser.
          </p>
        )}

        {passkeyMsg && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
              passkeyMsg.ok
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-rose-500/10 border-rose-500/30 text-rose-300"
            }`}
          >
            {passkeyMsg.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
            <span>{passkeyMsg.text}</span>
          </div>
        )}

        {passkeys.length > 0 && (
          <div className="space-y-2 pt-1">
            {passkeys.map((pk) => (
              <div
                key={pk.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-[#090d16] border border-slate-800 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-white truncate">{pk.deviceName}</p>
                  <p className="text-[11px] text-slate-500">
                    Added {pk.createdAt.slice(0, 10)}
                    {pk.lastUsedAt ? ` · Last used ${pk.lastUsedAt.slice(0, 10)}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeletePasskey(pk.id)}
                  aria-label={`Remove ${pk.deviceName}`}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Merchant Auto-Classification Rules */}
      <div className="glass-card rounded-2xl p-5 sm:p-6 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
            <Tag className="h-4 w-4 text-blue-400" />
            <span>Merchant Auto-Classification Rules</span>
          </h3>
          <span className="text-[11px] text-slate-400">{rules.length} active</span>
        </div>

        <p className="text-xs text-slate-400">
          When AI voice, receipt scans, or bank statement imports match a keyword, your custom category, default account, and LHDN tax relief tag are applied automatically.
        </p>

        <form onSubmit={handleAddRule} className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
          <input
            type="text"
            placeholder="Keyword (e.g. 99 speedmart, grab, tnb)"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            className="sm:col-span-4 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-blue-500"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="sm:col-span-3 rounded-xl bg-[#090d16] border border-slate-700 px-2.5 py-2 text-xs text-white outline-none focus:border-blue-500"
          >
            {Object.keys(CATEGORY_DEFINITIONS).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="sm:col-span-2 rounded-xl bg-[#090d16] border border-slate-700 px-2.5 py-2 text-xs text-white outline-none focus:border-blue-500"
          >
            <option value="">Any Account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
          <select
            value={taxCategory}
            onChange={(e) => setTaxCategory(e.target.value)}
            className="sm:col-span-2 rounded-xl bg-[#090d16] border border-slate-700 px-2.5 py-2 text-xs text-white outline-none focus:border-blue-500"
          >
            <option value="">No LHDN Tag</option>
            {LHDN_TAX_CATEGORIES.map((t) => (
              <option key={t.code} value={t.code}>{t.code}</option>
            ))}
          </select>
          <button
            type="submit"
            disabled={savingRule}
            className="sm:col-span-1 inline-flex items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-500 px-3 py-2 font-semibold text-white disabled:opacity-50"
            title="Add Rule"
          >
            <Plus className="h-4 w-4" />
          </button>
        </form>

        {ruleError && <p className="text-xs text-rose-400">{ruleError}</p>}

        {rules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
            No custom merchant rules yet. Example: <code className="text-slate-300">99 speedmart</code> → Shopping & Groceries.
          </div>
        ) : (
          <div className="space-y-2">
            {rules.map((r) => {
              const accName = r.accountId ? accounts.find((a) => a.id === r.accountId)?.name : null;
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-[#090d16] border border-slate-800 px-3.5 py-2 text-xs"
                >
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="rounded bg-blue-500/15 border border-blue-500/30 px-2 py-0.5 font-mono text-[11px] text-blue-300">
                      {r.keyword}
                    </span>
                    <span className="text-slate-500">→</span>
                    <span className="font-medium text-white">{r.category}</span>
                    {accName && <span className="text-[11px] text-slate-400">· {accName}</span>}
                    {r.taxCategory && (
                      <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        LHDN: {r.taxCategory}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteRule(r.id)}
                    aria-label={`Delete rule ${r.keyword}`}
                    className="rounded-lg p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
