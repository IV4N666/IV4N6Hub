"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  CheckSquare,
  StickyNote,
  Plus,
  CheckCircle2,
  Circle,
  Trash2,
  Edit2,
  Pin,
  Search,
  Calendar,
  X,
  AlertCircle,
} from "lucide-react";
import { APP_REFRESH_EVENT, emitAppRefresh } from "@/lib/constants";

interface TodoItem {
  id: string;
  title: string;
  description?: string | null;
  status: "PENDING" | "COMPLETED";
  priority: "HIGH" | "MEDIUM" | "LOW";
  dueDate?: string | null;
  createdAt: string;
}

interface NoteItem {
  id: string;
  title: string;
  content: string;
  category: string;
  isPinned: boolean;
  color: string;
  createdAt: string;
}

const NOTE_CATEGORIES = ["General", "Personal", "Work", "Idea"];

export default function TasksAndNotesPage() {
  const [tab, setTab] = useState<"TASKS" | "NOTES">("TASKS");
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "COMPLETED">("ALL");
  const [search, setSearch] = useState("");

  // Task Modal (Create or Edit)
  const [taskModal, setTaskModal] = useState<{
    open: boolean;
    id: string | null;
    title: string;
    description: string;
    priority: "HIGH" | "MEDIUM" | "LOW";
    dueDate: string;
    saving: boolean;
  }>({ open: false, id: null, title: "", description: "", priority: "MEDIUM", dueDate: "", saving: false });

  // Note Modal (Create or Edit)
  const [noteModal, setNoteModal] = useState<{
    open: boolean;
    id: string | null;
    title: string;
    content: string;
    category: string;
    isPinned: boolean;
    saving: boolean;
  }>({ open: false, id: null, title: "", content: "", category: "General", isPinned: false, saving: false });

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [tRes, nRes] = await Promise.all([fetch("/api/todos"), fetch("/api/notes")]);
      if (!tRes.ok || !nRes.ok) throw new Error("Failed to load data");
      const [tData, nData] = await Promise.all([tRes.json(), nRes.json()]);
      if (tData.success) setTodos(tData.todos || []);
      if (nData.success) setNotes(nData.notes || []);
    } catch {
      setError("Failed to load tasks & notes. Please try refreshing.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const onRefresh = () => loadAll();
    window.addEventListener(APP_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onRefresh);
  }, [loadAll]);

  // --- Task Handlers ---
  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskModal.title.trim() || taskModal.saving) return;
    setTaskModal((s) => ({ ...s, saving: true }));
    setError(null);
    try {
      const isEdit = Boolean(taskModal.id);
      const res = await fetch("/api/todos", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEdit ? { id: taskModal.id } : {}),
          title: taskModal.title.trim(),
          description: taskModal.description.trim() || null,
          priority: taskModal.priority,
          dueDate: taskModal.dueDate || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Save failed");
      setTaskModal({ open: false, id: null, title: "", description: "", priority: "MEDIUM", dueDate: "", saving: false });
      await loadAll();
      emitAppRefresh();
    } catch (err: any) {
      setError(err.message || "Failed to save task");
      setTaskModal((s) => ({ ...s, saving: false }));
    }
  };

  const handleToggleTask = async (todo: TodoItem) => {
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
      setError("Failed to update task status");
      loadAll();
    }
  };

  const handleDeleteTask = async (id: string) => {
    setTodos((prev) => prev.filter((t) => t.id !== id));
    try {
      const res = await fetch(`/api/todos?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      emitAppRefresh();
    } catch {
      setError("Failed to delete task");
      loadAll();
    }
  };

  // --- Note Handlers ---
  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteModal.title.trim() || !noteModal.content.trim() || noteModal.saving) return;
    setNoteModal((s) => ({ ...s, saving: true }));
    setError(null);
    try {
      const isEdit = Boolean(noteModal.id);
      const res = await fetch("/api/notes", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEdit ? { id: noteModal.id } : {}),
          title: noteModal.title.trim(),
          content: noteModal.content.trim(),
          category: noteModal.category,
          isPinned: noteModal.isPinned,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Save failed");
      setNoteModal({ open: false, id: null, title: "", content: "", category: "General", isPinned: false, saving: false });
      await loadAll();
      emitAppRefresh();
    } catch (err: any) {
      setError(err.message || "Failed to save note");
      setNoteModal((s) => ({ ...s, saving: false }));
    }
  };

  const handleTogglePin = async (note: NoteItem) => {
    const nextPinned = !note.isPinned;
    setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, isPinned: nextPinned } : n)));
    try {
      const res = await fetch("/api/notes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: note.id, isPinned: nextPinned }),
      });
      if (!res.ok) throw new Error();
      loadAll();
    } catch {
      setError("Failed to update note");
      loadAll();
    }
  };

  const handleDeleteNote = async (id: string) => {
    setNotes((prev) => prev.filter((n) => n.id !== id));
    try {
      const res = await fetch(`/api/notes?id=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      emitAppRefresh();
    } catch {
      setError("Failed to delete note");
      loadAll();
    }
  };

  const q = search.trim().toLowerCase();
  const filteredTodos = todos.filter((t) => {
    if (statusFilter !== "ALL" && t.status !== statusFilter) return false;
    if (q && !t.title.toLowerCase().includes(q) && !(t.description || "").toLowerCase().includes(q)) return false;
    return true;
  });
  const filteredNotes = notes.filter((n) => {
    if (!q) return true;
    return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q) || n.category.toLowerCase().includes(q);
  });

  const pendingCount = todos.filter((t) => t.status === "PENDING").length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-5 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400 border border-blue-500/30">
            <StickyNote className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-white">Tasks & Notes</h2>
            <p className="text-xs text-slate-400">
              {pendingCount} pending tasks · {notes.length} notes · synced with AI Chat
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-xl bg-slate-900 border border-slate-800 p-1 text-xs">
            <button
              type="button"
              onClick={() => setTab("TASKS")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                tab === "TASKS" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>Tasks ({pendingCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("NOTES")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                tab === "NOTES" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <StickyNote className="h-3.5 w-3.5" />
              <span>Notes ({notes.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              tab === "TASKS"
                ? setTaskModal({ open: true, id: null, title: "", description: "", priority: "MEDIUM", dueDate: "", saving: false })
                : setNoteModal({ open: true, id: null, title: "", content: "", category: "General", isPinned: false, saving: false })
            }
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>{tab === "TASKS" ? "New Task" : "New Note"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} className="text-rose-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Search + Status Filter */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tab === "TASKS" ? "Search tasks..." : "Search notes..."}
            className="w-full rounded-xl bg-[#111827] border border-slate-800 pl-9 pr-8 py-2 text-base sm:text-xs text-white placeholder-slate-500 focus:border-blue-500 outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {tab === "TASKS" && (
          <div className="flex rounded-xl bg-[#111827] border border-slate-800 p-1 text-xs shrink-0">
            {(["ALL", "PENDING", "COMPLETED"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                  statusFilter === s ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                {s === "ALL" ? "All" : s === "PENDING" ? "Pending" : "Done"}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Content */}
      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500">Loading...</div>
      ) : tab === "TASKS" ? (
        <div className="space-y-2">
          {filteredTodos.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-xs text-slate-400">
              No tasks found. Add one above or tell AI Chat &ldquo;提醒我明天交电费&rdquo;.
            </div>
          ) : (
            filteredTodos.map((todo) => {
              const done = todo.status === "COMPLETED";
              const priorityBadge =
                todo.priority === "HIGH"
                  ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                  : todo.priority === "LOW"
                  ? "bg-slate-800 text-slate-400 border-slate-700"
                  : "bg-amber-500/15 text-amber-300 border-amber-500/30";
              return (
                <div
                  key={todo.id}
                  className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 transition-colors ${
                    done
                      ? "border-slate-800/60 bg-[#0b101d] opacity-65"
                      : "border-slate-800 bg-[#111827] hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => handleToggleTask(todo)}
                      aria-label={done ? "Mark task pending" : "Mark task completed"}
                      className="mt-0.5 text-slate-400 hover:text-emerald-400 shrink-0"
                    >
                      {done ? <CheckCircle2 className="h-5 w-5 text-emerald-400" /> : <Circle className="h-5 w-5" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-sm font-medium ${done ? "line-through text-slate-500" : "text-white"}`}>
                          {todo.title}
                        </span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border ${priorityBadge}`}>
                          {todo.priority}
                        </span>
                      </div>
                      {todo.description && (
                        <p className="mt-1 text-xs text-slate-400 whitespace-pre-wrap">{todo.description}</p>
                      )}
                      {todo.dueDate && (
                        <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-cyan-300">
                          <Calendar className="h-3 w-3" />
                          <span>Due {todo.dueDate.slice(0, 10)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label="Edit task"
                      onClick={() =>
                        setTaskModal({
                          open: true,
                          id: todo.id,
                          title: todo.title,
                          description: todo.description || "",
                          priority: todo.priority,
                          dueDate: todo.dueDate ? todo.dueDate.slice(0, 10) : "",
                          saving: false,
                        })
                      }
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete task"
                      onClick={() => handleDeleteTask(todo.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredNotes.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-800 p-10 text-center text-xs text-slate-400">
              No notes yet. Click &ldquo;New Note&rdquo; or tell AI Chat &ldquo;记一下：...&rdquo;.
            </div>
          ) : (
            filteredNotes.map((note) => (
              <div
                key={note.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#111827] p-4 hover:border-slate-700 transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white break-words">{note.title}</h3>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        aria-label={note.isPinned ? "Unpin note" : "Pin note"}
                        onClick={() => handleTogglePin(note)}
                        className={`rounded-lg p-1.5 ${
                          note.isPinned ? "text-amber-400" : "text-slate-500 hover:text-slate-200"
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Edit note"
                        onClick={() =>
                          setNoteModal({
                            open: true,
                            id: note.id,
                            title: note.title,
                            content: note.content,
                            category: note.category || "General",
                            isPinned: note.isPinned,
                            saving: false,
                          })
                        }
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete note"
                        onClick={() => handleDeleteNote(note.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-slate-300 whitespace-pre-wrap break-words leading-relaxed">
                    {note.content}
                  </p>
                </div>
                <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-500">
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">{note.category}</span>
                  <span>{note.createdAt.slice(0, 10)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Task Modal */}
      {taskModal.open && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setTaskModal((s) => ({ ...s, open: false }))}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">{taskModal.id ? "Edit Task" : "New Task"}</h3>
              <button type="button" onClick={() => setTaskModal((s) => ({ ...s, open: false }))} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveTask} className="space-y-3 text-xs">
              <div>
                <label htmlFor="task-title" className="block text-slate-300 mb-1">Title</label>
                <input
                  id="task-title"
                  type="text"
                  required
                  autoFocus
                  value={taskModal.title}
                  onChange={(e) => setTaskModal((s) => ({ ...s, title: e.target.value }))}
                  placeholder="e.g. Pay TNB electricity bill"
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white"
                />
              </div>
              <div>
                <label htmlFor="task-desc" className="block text-slate-300 mb-1">Notes (optional)</label>
                <textarea
                  id="task-desc"
                  rows={3}
                  value={taskModal.description}
                  onChange={(e) => setTaskModal((s) => ({ ...s, description: e.target.value }))}
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="task-priority" className="block text-slate-300 mb-1">Priority</label>
                  <select
                    id="task-priority"
                    value={taskModal.priority}
                    onChange={(e) => setTaskModal((s) => ({ ...s, priority: e.target.value as any }))}
                    className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-xs text-white"
                  >
                    <option value="HIGH">High</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LOW">Low</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="task-due" className="block text-slate-300 mb-1">Due Date</label>
                  <input
                    id="task-due"
                    type="date"
                    value={taskModal.dueDate}
                    onChange={(e) => setTaskModal((s) => ({ ...s, dueDate: e.target.value }))}
                    className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={taskModal.saving}
                className="w-full rounded-xl bg-blue-600 hover:bg-blue-500 py-2.5 font-semibold text-white disabled:opacity-50"
              >
                {taskModal.saving ? "Saving..." : "Save Task"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Note Modal */}
      {noteModal.open && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setNoteModal((s) => ({ ...s, open: false }))}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">{noteModal.id ? "Edit Note" : "New Note"}</h3>
              <button type="button" onClick={() => setNoteModal((s) => ({ ...s, open: false }))} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveNote} className="space-y-3 text-xs">
              <div>
                <label htmlFor="note-title" className="block text-slate-300 mb-1">Title</label>
                <input
                  id="note-title"
                  type="text"
                  required
                  autoFocus
                  value={noteModal.title}
                  onChange={(e) => setNoteModal((s) => ({ ...s, title: e.target.value }))}
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white"
                />
              </div>
              <div>
                <label htmlFor="note-content" className="block text-slate-300 mb-1">Content</label>
                <textarea
                  id="note-content"
                  rows={5}
                  required
                  value={noteModal.content}
                  onChange={(e) => setNoteModal((s) => ({ ...s, content: e.target.value }))}
                  className="w-full rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-base sm:text-xs text-white"
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <select
                  aria-label="Note category"
                  value={noteModal.category}
                  onChange={(e) => setNoteModal((s) => ({ ...s, category: e.target.value }))}
                  className="rounded-xl bg-[#090d16] border border-slate-700 px-3 py-2 text-xs text-white"
                >
                  {NOTE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={noteModal.isPinned}
                    onChange={(e) => setNoteModal((s) => ({ ...s, isPinned: e.target.checked }))}
                  />
                  <span>Pin to top</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={noteModal.saving}
                className="w-full rounded-xl bg-blue-600 hover:bg-blue-500 py-2.5 font-semibold text-white disabled:opacity-50"
              >
                {noteModal.saving ? "Saving..." : "Save Note"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
