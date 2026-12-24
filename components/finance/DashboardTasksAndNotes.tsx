"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  CheckSquare,
  StickyNote,
  Plus,
  CheckCircle2,
  Circle,
  ChevronRight,
  Pin,
  BookOpen,
} from "lucide-react";
import { APP_REFRESH_EVENT, emitAppRefresh } from "@/lib/constants";

interface TodoItem {
  id: string;
  title: string;
  status: "PENDING" | "COMPLETED";
  priority: "HIGH" | "MEDIUM" | "LOW";
  dueDate?: string | null;
}

interface NoteItem {
  id: string;
  title: string;
  content: string;
  category: string;
  isPinned: boolean;
  color?: string | null;
  createdAt: string;
}

export const DashboardTasksAndNotes: React.FC = () => {
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [newQuickTask, setNewQuickTask] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [viewTab, setViewTab] = useState<"TODOS" | "NOTES">("TODOS");

  const loadData = useCallback(async () => {
    try {
      setLoadError(false);
      const [todosRes, notesRes] = await Promise.all([
        fetch("/api/todos?status=PENDING"),
        fetch("/api/notes"),
      ]);
      if (!todosRes.ok || !notesRes.ok) throw new Error();
      const [todosData, notesData] = await Promise.all([todosRes.json(), notesRes.json()]);
      if (todosData.success) setTodos(todosData.todos || []);
      if (notesData.success) setNotes(notesData.notes || []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const onRefresh = () => loadData();
    window.addEventListener(APP_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onRefresh);
  }, [loadData]);

  const handleToggleTodo = async (todo: TodoItem) => {
    const nextStatus = todo.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    setTodos((prev) => prev.map((t) => (t.id === todo.id ? { ...t, status: nextStatus } : t)));
    try {
      const res = await fetch("/api/todos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: todo.id, status: nextStatus }),
      });
      if (!res.ok) throw new Error();
      emitAppRefresh();
    } catch {
      loadData();
    }
  };

  const handleAddQuickTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuickTask.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/todos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: newQuickTask.trim(), priority: "MEDIUM" }),
      });
      const data = await res.json();
      if (res.ok && data.success && data.todo) {
        setTodos((prev) => [data.todo, ...prev]);
        setNewQuickTask("");
        emitAppRefresh();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const pendingTodos = todos.filter((t) => t.status === "PENDING");
  const displayNotes = [
    ...notes.filter((n) => n.isPinned),
    ...notes.filter((n) => !n.isPinned),
  ].slice(0, 4);

  return (
    <div className="glass-card rounded-2xl border border-slate-800 p-4 sm:p-5 space-y-4 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
            <BookOpen className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">Tasks & Notes</h3>
            <p className="text-[11px] text-slate-400">
              {pendingTodos.length} pending · {notes.length} notes
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2">
          <div className="flex rounded-xl bg-slate-900 border border-slate-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewTab("TODOS")}
              className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                viewTab === "TODOS" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <CheckSquare className="h-3 w-3" />
              <span>Tasks ({pendingTodos.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab("NOTES")}
              className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                viewTab === "NOTES" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <StickyNote className="h-3 w-3" />
              <span>Notes ({notes.length})</span>
            </button>
          </div>

          <Link
            href="/notes"
            className="flex items-center gap-1 rounded-xl bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 border border-slate-700 transition-colors shrink-0"
          >
            <span>Open</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {viewTab === "TODOS" && (
        <form onSubmit={handleAddQuickTask} className="flex items-center gap-2">
          <input
            type="text"
            value={newQuickTask}
            onChange={(e) => setNewQuickTask(e.target.value)}
            placeholder="Quick add task..."
            className="flex-1 min-w-0 rounded-xl bg-[#090d16] border border-slate-800 px-3 py-2 text-base sm:text-xs text-white placeholder-slate-500 outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={!newQuickTask.trim() || isSubmitting}
            className="flex items-center gap-1 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-3 py-2 text-xs font-semibold text-white shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Add</span>
          </button>
        </form>
      )}

      {loading ? (
        <div className="py-6 text-center text-xs text-slate-500">Loading...</div>
      ) : loadError ? (
        <div className="py-5 text-center text-xs text-rose-300">Failed to load tasks & notes.</div>
      ) : viewTab === "TODOS" ? (
        <div className="space-y-2">
          {pendingTodos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center">
              <CheckCircle2 className="h-6 w-6 text-emerald-400/70 mx-auto mb-1" />
              <p className="text-xs font-medium text-slate-300">All tasks completed</p>
            </div>
          ) : (
            pendingTodos.slice(0, 5).map((todo) => (
              <div
                key={todo.id}
                className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-800 bg-[#090d16] p-2.5 sm:p-3"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => handleToggleTodo(todo)}
                    aria-label="Mark completed"
                    className="text-slate-400 hover:text-emerald-400 shrink-0"
                  >
                    <Circle className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-white truncate">{todo.title}</p>
                    <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-500">
                      <span>{todo.priority}</span>
                      {todo.dueDate && <span className="text-cyan-400">Due {todo.dueDate.slice(0, 10)}</span>}
                    </div>
                  </div>
                </div>
                <Link href="/notes" className="p-1 text-slate-500 hover:text-slate-200">
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {displayNotes.length === 0 ? (
            <div className="col-span-full rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-400">
              No notes yet
            </div>
          ) : (
            displayNotes.map((note) => (
              <div key={note.id} className="rounded-xl border border-slate-800 bg-[#090d16] p-3">
                <div className="flex items-center justify-between gap-1">
                  <h4 className="text-xs font-semibold text-white truncate">{note.title}</h4>
                  {note.isPinned && <Pin className="h-3 w-3 text-amber-400 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-400 line-clamp-2 mt-1">{note.content}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
