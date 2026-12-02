"use client";

import React, { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, KeyRound, Eye, EyeOff, ArrowRight } from "lucide-react";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const from = searchParams.get("from") || "/finance";

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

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

      const data = await res.json();

      if (res.ok && data.success) {
        router.push(from);
        router.refresh();
      } else {
        setError(data.error || "Invalid passcode. Please try again.");
      }
    } catch (err) {
      setError("Failed to connect to authentication server.");
    } finally {
      setLoading(false);
    }
  };

  return (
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
            {showPassword ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Error message */}
      {error && (
        <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Submit Button */}
      <button
        type="submit"
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 active:scale-[0.98] disabled:opacity-50"
      >
        <span>{loading ? "Verifying..." : "Unlock Vault"}</span>
        <ArrowRight className="h-4 w-4" />
      </button>
    </form>
  );
}

export default function LoginPage() {
  const isDev = process.env.NODE_ENV !== "production";

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-[#090d16] px-4 font-sans">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#111827] p-7 sm:p-8 shadow-2xl">
        {/* Header */}
        <div className="flex flex-col items-center text-center mb-7">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400 border border-blue-500/30">
            <Lock className="h-6 w-6" />
          </div>

          <h1 className="text-xl font-bold tracking-tight text-white">
            IV4N6Hub
          </h1>

          <p className="text-xs text-slate-400 mt-1.5 max-w-xs leading-relaxed">
            Enter your master passcode to access your personal finance ledger.
          </p>
        </div>

        {/* Form with Suspense Boundary */}
        <Suspense fallback={<div className="text-center py-6 text-xs text-slate-400">Loading vault...</div>}>
          <LoginForm />
        </Suspense>

        {/* Dev-only local passcode hint */}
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
    </div>
  );
}
