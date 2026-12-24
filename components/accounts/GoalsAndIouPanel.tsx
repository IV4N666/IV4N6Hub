"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Target,
  Users,
  Plus,
  Trash2,
  CheckCircle2,
  ArrowDownLeft,
  ArrowUpRight,
  Loader2,
} from "lucide-react";
import { Account } from "@/lib/types";
import { formatCurrency } from "@/lib/category-meta";
import { emitAppRefresh } from "@/lib/constants";

interface SavingsGoalItem {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  currency: string;
  deadline: string | null;
  color: string;
  isCompleted: boolean;
}

interface IouItem {
  id: string;
  personName: string;
  direction: "OWED_TO_ME" | "I_OWE";
  amount: number;
  paidAmount: number;
  currency: string;
  description: string | null;
  status: "OPEN" | "SETTLED";
  dueDate: string | null;
}

interface Props {
  mode: "goals" | "iou";
  currency: string;
  accounts: Account[];
}

export const GoalsAndIouPanel: React.FC<Props> = ({ mode, currency, accounts }) => {
  const [goals, setGoals] = useState<SavingsGoalItem[]>([]);
  const [ious, setIous] = useState<IouItem[]>([]);
  const [iouSummary, setIouSummary] = useState({ totalOwedToMe: 0, totalIOwe: 0, netIou: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Goal create form
  const [goalName, setGoalName] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalCurrent, setGoalCurrent] = useState("");
  const [goalDeadline, setGoalDeadline] = useState("");
  const [savingGoal, setSavingGoal] = useState(false);
  const [topUpInputs, setTopUpInputs] = useState<Record<string, string>>({});

  // IOU create form
  const [personName, setPersonName] = useState("");
  const [direction, setDirection] = useState<"OWED_TO_ME" | "I_OWE">("OWED_TO_ME");
  const [iouAmount, setIouAmount] = useState("");
  const [iouDesc, setIouDesc] = useState("");
  const [savingIou, setSavingIou] = useState(false);
  const [settleAccountId, setSettleAccountId] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (mode === "goals") {
        const res = await fetch("/api/finance/goals");
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) setGoals(data.goals || []);
        else setError(data?.error || "Failed to load goals.");
      } else {
        const res = await fetch("/api/finance/iou");
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          setIous(data.records || []);
          if (data.summary) setIouSummary(data.summary);
        } else {
          setError(data?.error || "Failed to load IOU records.");
        }
      }
    } catch {
      setError("Network error while loading data.");
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalName.trim() || Number(goalTarget) <= 0) return;
    setSavingGoal(true);
    setError(null);
    try {
      const res = await fetch("/api/finance/goals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: goalName.trim(),
          targetAmount: Number(goalTarget),
          currentAmount: goalCurrent ? Number(goalCurrent) : 0,
          currency,
          deadline: goalDeadline || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Failed to create goal");
      setGoalName("");
      setGoalTarget("");
      setGoalCurrent("");
      setGoalDeadline("");
      await loadData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingGoal(false);
    }
  };

  const handleContributeGoal = async (id: string, delta: number) => {
    if (!Number.isFinite(delta) || delta === 0 || busyId) return;
    setBusyId(id);
    try {
      const res = await fetch("/api/finance/goals", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action: "CONTRIBUTE", delta }),
      });
      if (res.ok) {
        setTopUpInputs((s) => ({ ...s, [id]: "" }));
        await loadData();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteGoal = async (id: string) => {
    const res = await fetch(`/api/finance/goals?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) setGoals((prev) => prev.filter((g) => g.id !== id));
  };

  const handleCreateIou = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!personName.trim() || Number(iouAmount) <= 0) return;
    setSavingIou(true);
    setError(null);
    try {
      const res = await fetch("/api/finance/iou", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personName: personName.trim(),
          direction,
          amount: Number(iouAmount),
          currency,
          description: iouDesc.trim() || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || "Failed to save IOU");
      setPersonName("");
      setIouAmount("");
      setIouDesc("");
      await loadData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingIou(false);
    }
  };

  const handleSettleIou = async (rec: IouItem) => {
    if (busyId) return;
    setBusyId(rec.id);
    try {
      const res = await fetch("/api/finance/iou", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: rec.id,
          action: "SETTLE",
          recordToLedger: Boolean(settleAccountId),
          accountId: settleAccountId || null,
        }),
      });
      if (res.ok) {
        await loadData();
        if (settleAccountId) emitAppRefresh();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteIou = async (id: string) => {
    const res = await fetch(`/api/finance/iou?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) await loadData();
  };

  if (mode === "goals") {
    return (
      <div className="space-y-5">
        {/* New Goal Form */}
        <form
          onSubmit={handleCreateGoal}
          className="glass-card rounded-2xl p-4 sm:p-5 border border-slate-800 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Target className="h-4 w-4" />
            <span>New Savings Goal (存钱罐 / Tabung)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
            <input
              type="text"
              required
              placeholder="Goal name (e.g. Emergency Fund / Japan Trip)"
              value={goalName}
              onChange={(e) => setGoalName(e.target.value)}
              className="sm:col-span-4 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500"
            />
            <input
              type="number"
              step="0.01"
              required
              placeholder={`Target (${currency})`}
              value={goalTarget}
              onChange={(e) => setGoalTarget(e.target.value)}
              className="sm:col-span-3 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500"
            />
            <input
              type="number"
              step="0.01"
              placeholder="Saved so far (0)"
              value={goalCurrent}
              onChange={(e) => setGoalCurrent(e.target.value)}
              className="sm:col-span-2 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500"
            />
            <input
              type="date"
              value={goalDeadline}
              onChange={(e) => setGoalDeadline(e.target.value)}
              className="sm:col-span-2 rounded-xl bg-[#090d16] border border-slate-700 px-2.5 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={savingGoal}
              className="sm:col-span-1 inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3 py-2 font-semibold text-white disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
          {error && <p className="text-xs text-rose-400">{error}</p>}
        </form>

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">Loading savings goals...</div>
        ) : goals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
            No savings goals yet. Create a goal above to track your progress toward milestones.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {goals.map((g) => {
              const pct = g.targetAmount > 0 ? Math.min(100, (g.currentAmount / g.targetAmount) * 100) : 0;
              const remaining = Math.max(0, g.targetAmount - g.currentAmount);
              const customVal = topUpInputs[g.id] || "";
              return (
                <div
                  key={g.id}
                  className="glass-card rounded-2xl p-5 border border-slate-800 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-bold text-white truncate">{g.name}</h4>
                        {g.isCompleted && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Done
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {g.deadline ? `Target date: ${g.deadline.slice(0, 10)}` : "Open timeline"} ·{" "}
                        {remaining > 0 ? `${formatCurrency(remaining, g.currency)} to go` : "Goal achieved!"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteGoal(g.id)}
                      aria-label={`Delete ${g.name}`}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs tabular-nums">
                      <span className="font-bold text-emerald-400">
                        {formatCurrency(g.currentAmount, g.currency)}
                      </span>
                      <span className="text-slate-400">
                        {pct.toFixed(0)}% of {formatCurrency(g.targetAmount, g.currency)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-1 text-[11px]">
                    <button
                      type="button"
                      disabled={busyId === g.id}
                      onClick={() => handleContributeGoal(g.id, 100)}
                      className="rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/30 px-2.5 py-1.5 font-semibold text-emerald-300 disabled:opacity-40"
                    >
                      +100
                    </button>
                    <button
                      type="button"
                      disabled={busyId === g.id}
                      onClick={() => handleContributeGoal(g.id, 500)}
                      className="rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/30 px-2.5 py-1.5 font-semibold text-emerald-300 disabled:opacity-40"
                    >
                      +500
                    </button>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Custom +/-"
                      value={customVal}
                      onChange={(e) => setTopUpInputs((s) => ({ ...s, [g.id]: e.target.value }))}
                      className="flex-1 min-w-0 rounded-lg bg-[#090d16] border border-slate-700 px-2 py-1.5 text-white"
                    />
                    <button
                      type="button"
                      disabled={busyId === g.id || !customVal || Number(customVal) === 0}
                      onClick={() => handleContributeGoal(g.id, Number(customVal))}
                      className="rounded-lg bg-blue-600 hover:bg-blue-500 px-2.5 py-1.5 font-semibold text-white disabled:opacity-40"
                    >
                      Update
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // IOU & Split Bills view
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="glass-card rounded-2xl p-4 border border-slate-800">
          <p className="text-[11px] text-slate-400">Owed to Me (应收/垫付)</p>
          <p className="mt-1 text-xl font-bold text-emerald-400 tabular-nums">
            +{formatCurrency(iouSummary.totalOwedToMe, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4 border border-slate-800">
          <p className="text-[11px] text-slate-400">I Owe (应付/借入)</p>
          <p className="mt-1 text-xl font-bold text-rose-400 tabular-nums">
            -{formatCurrency(iouSummary.totalIOwe, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4 border border-slate-800">
          <p className="text-[11px] text-slate-400">Net IOU Position</p>
          <p
            className={`mt-1 text-xl font-bold tabular-nums ${
              iouSummary.netIou >= 0 ? "text-blue-400" : "text-amber-400"
            }`}
          >
            {iouSummary.netIou >= 0 ? "+" : ""}
            {formatCurrency(iouSummary.netIou, currency)}
          </p>
        </div>
      </div>

      {/* Add IOU Form */}
      <form
        onSubmit={handleCreateIou}
        className="glass-card rounded-2xl p-4 sm:p-5 border border-slate-800 space-y-3"
      >
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-300">
          <Users className="h-4 w-4" />
          <span>Track Split Bill / IOU (AA 垫付 & 借还)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
          <select
            value={direction}
            onChange={(e) => setDirection(e.target.value as "OWED_TO_ME" | "I_OWE")}
            className="sm:col-span-3 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-xs text-white"
          >
            <option value="OWED_TO_ME">They owe me (应收/垫付)</option>
            <option value="I_OWE">I owe them (应付/借入)</option>
          </select>
          <input
            type="text"
            required
            placeholder="Person name (e.g. Alex)"
            value={personName}
            onChange={(e) => setPersonName(e.target.value)}
            className="sm:col-span-3 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500"
          />
          <input
            type="number"
            step="0.01"
            required
            placeholder={`Amount (${currency})`}
            value={iouAmount}
            onChange={(e) => setIouAmount(e.target.value)}
            className="sm:col-span-2 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500"
          />
          <input
            type="text"
            placeholder="Note (e.g. Friday dinner split)"
            value={iouDesc}
            onChange={(e) => setIouDesc(e.target.value)}
            className="sm:col-span-3 rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500"
          />
          <button
            type="submit"
            disabled={savingIou}
            className="sm:col-span-1 inline-flex items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-500 px-3 py-2 font-semibold text-white disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        {accounts.length > 0 && (
          <div className="flex items-center gap-2 pt-1 text-[11px] text-slate-400 flex-wrap">
            <span>Optional — when clicking Settle, also record repayment to account:</span>
            <select
              value={settleAccountId}
              onChange={(e) => setSettleAccountId(e.target.value)}
              className="rounded-lg bg-[#090d16] border border-slate-700 px-2.5 py-1 text-xs text-white"
            >
              <option value="">Do not log to ledger</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
          </div>
        )}
        {error && <p className="text-xs text-rose-400">{error}</p>}
      </form>

      {loading ? (
        <div className="py-10 text-center text-xs text-slate-500">Loading IOU records...</div>
      ) : ious.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
          No open split bills or IOUs. Record shared dinners or loans above to keep personal spending stats clean.
        </div>
      ) : (
        <div className="space-y-2.5">
          {ious.map((rec) => {
            const remaining = Math.max(0, rec.amount - rec.paidAmount);
            const isOwedToMe = rec.direction === "OWED_TO_ME";
            return (
              <div
                key={rec.id}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#111827] px-4 py-3.5 ${
                  rec.status === "SETTLED" ? "opacity-55" : ""
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                      isOwedToMe
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                        : "bg-rose-500/10 border-rose-500/30 text-rose-400"
                    }`}
                  >
                    {isOwedToMe ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-white">{rec.personName}</span>
                      <span className="text-[10px] rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                        {isOwedToMe ? "Owes Me" : "I Owe"}
                      </span>
                      {rec.status === "SETTLED" && (
                        <span className="text-[10px] rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                          Settled
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {rec.description || "Shared expense / loan"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span
                    className={`text-sm font-bold tabular-nums ${
                      isOwedToMe ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {isOwedToMe ? "+" : "-"}
                    {formatCurrency(rec.status === "SETTLED" ? rec.amount : remaining, rec.currency)}
                  </span>
                  {rec.status === "OPEN" && (
                    <button
                      type="button"
                      disabled={busyId === rec.id}
                      onClick={() => handleSettleIou(rec)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 px-3 py-1.5 text-xs font-semibold text-emerald-300 disabled:opacity-40"
                    >
                      {busyId === rec.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3" />
                      )}
                      <span>Settle</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteIou(rec.id)}
                    aria-label={`Delete IOU for ${rec.personName}`}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
