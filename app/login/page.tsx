"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, KeyRound, Eye, EyeOff, ArrowRight, Fingerprint } from "lucide-react";
import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";

function sanitizeRedirectPath(raw: string | null): string {
  if (!raw) return "/finance";
  // Strictly allow single-leading-slash relative paths (blocks https://, //evil.com, /\evil.com)
  return /^\/(?!\/|\\)/.test(raw) ? raw : "/finance";
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const from = sanitizeRedirectPath(searchParams.get("from"));

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [passkeyAvailable, setPasskeyAvailable] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!browserSupportsWebAuthn()) return;
    const ctrl = new AbortController();
    fetch("/api/auth/passkey/authenticate", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && d.available) setPasskeyAvailable(true);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  const handlePasskeyLogin = async () => {
    setPasskeyLoading(true);
    setError("");
    try {
      const optRes = await fetch("/api/auth/passkey/authenticate");
      const optData = await optRes.json().catch(() => null);
      if (!optRes.ok || !optData?.available || !optData?.options) {
        setError("No passkey available on this vault.");
        setPasskeyLoading(false);
        return;
      }
      const assertion = await startAuthentication({ optionsJSON: optData.options });
      const verifyRes = await fetch("/api/auth/passkey/authenticate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response: assertion }),
      });
      const verifyData = await verifyRes.json().catch(() => null);
      if (verifyRes.ok && verifyData?.success) {
        router.push(from);
        router.refresh();
        return;
      }
      setError(verifyData?.error || "FaceID / Passkey verification failed.");
      setPasskeyLoading(false);
    } catch (err: any) {
      if (err?.name !== "NotAllowedError") {
        setError(err?.message || "Passkey authentication cancelled or failed.");
      }
      setPasskeyLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError("Please enter your master passcode.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: password.trim() }),
      });

      const data = await res.json().catch(() => null);

      if (res.ok && data?.success) {
        router.push(from);
        router.refresh();
        return; // Keep loading state until navigation completes
      }

      setError(data?.error || "Invalid passcode. Please try again.");
      setLoading(false);
    } catch {
      setError("Failed to connect to authentication server.");
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {passkeyAvailable && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={handlePasskeyLogin}
            disabled={passkeyLoading || loading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-3 text-sm font-semibold text-white transition-colors active:scale-[0.98] disabled:opacity-50 shadow-lg shadow-emerald-950/40"
          >
            <Fingerprint className="h-4 w-4" />
            <span>{passkeyLoading ? "Verifying FaceID / Passkey..." : "Unlock with FaceID / Passkey"}</span>
          </button>
          <div className="relative flex items-center justify-center">
            <div className="w-full border-t border-slate-800" />
            <span className="bg-[#111827] px-3 text-[10px] uppercase tracking-wider text-slate-500">
              or passcode
            </span>
            <div className="w-full border-t border-slate-800" />
          </div>
        </div>
      )}

      <form onSubmit={handleLogin} className="space-y-5">
      <div>
        <label htmlFor="passcode" className="block text-xs font-semibold text-slate-300 mb-2">
          Master Passcode
        </label>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          </div>
          <input
            id="passcode"
            name="passcode"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            autoFocus
            required
            placeholder="Enter passcode"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl bg-[#090d16] border border-slate-700 pl-10 pr-11 py-3 text-base sm:text-sm text-white placeholder-slate-500 transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30"
          />
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            aria-label={showPassword ? "Hide passcode" : "Show passcode"}
            aria-pressed={showPassword}
            className="absolute inset-y-0 right-0 px-3.5 flex items-center text-slate-400 hover:text-slate-200 transition-colors"
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={loading || passkeyLoading}
        className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 active:scale-[0.98] disabled:opacity-50"
      >
        <span>{loading ? "Unlocking..." : "Unlock Vault"}</span>
        <ArrowRight className="h-4 w-4" />
      </button>
    </form>
    </div>
  );
}

export default function LoginPage() {
  const isDev = process.env.NODE_ENV !== "production";

  return (
    <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#111827] p-7 sm:p-8 shadow-2xl mx-4">
      <div className="flex flex-col items-center text-center mb-7">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400 border border-blue-500/30">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold tracking-tight text-white">IV4N6Hub</h1>
        <p className="text-xs text-slate-400 mt-1.5 max-w-xs leading-relaxed">
          Enter your master passcode to access your personal finance ledger.
        </p>
      </div>

      <Suspense fallback={<div className="text-center py-6 text-xs text-slate-400">Loading vault...</div>}>
        <LoginForm />
      </Suspense>

      {isDev && (
        <div className="mt-6 pt-5 border-t border-slate-800 text-center">
          <p className="text-xs text-slate-400">
            Local development fallback:{" "}
            <code className="text-blue-400 bg-slate-800 px-1.5 py-0.5 rounded font-mono">
              admin888
            </code>
          </p>
        </div>
      )}
    </div>
  );
}
