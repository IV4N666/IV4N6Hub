"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Mic,
  Send,
  Sparkles,
  Bot,
  Volume2,
  CheckCircle2,
  AlertCircle,
  ArrowUpRight,
  Plus,
  Loader2,
  Trash2,
  X,
  Paperclip,
  FileText,
  HelpCircle,
  RotateCcw,
  Settings,
} from "lucide-react";
import { formatCurrency, getCategoryMeta, CATEGORY_DEFINITIONS } from "@/lib/category-meta";
import { ReconciliationCard, ReconciliationReportData } from "@/components/ai/ReconciliationCard";

type MessageStatus =
  | "SAVED"
  | "UPDATED"
  | "TODO_SAVED"
  | "NOTE_SAVED"
  | "CLARIFICATION"
  | "NO_AMOUNT"
  | "CANCELLED"
  | "RECONCILIATION_REPORT"
  | "DATA_QUERY_REPORT"
  | "MULTI"
  | "ERROR";

interface BatchResultItem {
  id: string;
  intent: string;
  message: string;
  transactionId?: string;
  todoId?: string;
  noteId?: string;
  cancelled?: boolean;
  parsed?: {
    amount: number;
    category: string;
    description: string;
    currency: string;
    type: string;
    accountName?: string | null;
    toAccountName?: string | null;
    todoTitle?: string;
    todoDueDate?: string | null;
    noteTitle?: string;
    noteContent?: string;
  };
}

interface ChatMessage {
  id: string;
  sender: "user" | "bot";
  type: "text" | "voice" | "file";
  fileInfo?: { name: string; size: string };
  text: string;
  transcript?: string;
  transactionId?: string;
  todoId?: string;
  noteId?: string;
  parsedData?: {
    amount: number;
    category: string;
    description: string;
    currency: string;
    type: string;
    tags?: string;
    accountName?: string | null;
    toAccountName?: string | null;
    todoTitle?: string;
    todoDueDate?: string | null;
    todoPriority?: string;
    noteTitle?: string;
    noteContent?: string;
  };
  batchResults?: BatchResultItem[];
  reconciliationData?: ReconciliationReportData;
  status?: MessageStatus;
  timestamp: string;
}

const QUICK_PROMPTS = [
  { label: "一句话多笔处理", text: "早餐吃面12块现金，刚才用Maybank打油50，顺便提醒我明天交电费" },
  { label: "本月支出统计", text: "我这个月总共花了多少钱？各分类明细是什么？" },
  { label: "查账户余额", text: "目前我各个账户的余额还有多少？" },
  { label: "账户互转", text: "从 Maybank 转 200 到 Touch 'n Go" },
  { label: "记备忘", text: "记一下：门禁密码是8842" },
  { label: "撤销上一笔", text: "撤销刚刚那笔支出" },
];

const nowLabel = () =>
  new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const AiChat: React.FC<{ currency: string }> = ({ currency }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState("Thinking...");

  const [pendingClarification, setPendingClarification] = useState<{
    msgId: string;
    itemIndex: number;
    item: any;
  } | null>(null);
  const [batchImportingId, setBatchImportingId] = useState<string | null>(null);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Manual fallback modal
  const [manualModal, setManualModal] = useState<{ open: boolean; desc: string; amount: string; category: string; saving: boolean }>({
    open: false,
    desc: "",
    amount: "",
    category: "Food & Dining",
    saving: false,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelledRecordingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);

  useEffect(() => {
    messagesRef.current = messages;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isProcessing]);

  // Clean up mic stream & timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const notifyRefresh = () => window.dispatchEvent(new CustomEvent("iv4n6hub:refresh"));

  const appendBot = (msg: Omit<ChatMessage, "id" | "sender" | "type" | "timestamp">) => {
    setMessages((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random()}`, sender: "bot", type: "text", timestamp: nowLabel(), ...msg },
    ]);
  };

  const handleAuthExpired = (errText?: string): boolean => {
    if (!errText?.includes("Master passcode required") && !errText?.includes("Unauthorized")) return false;
    appendBot({ text: "登录状态已过期，请重新输入主密码后再使用。", status: "ERROR" });
    setTimeout(() => {
      window.location.href = `/login?from=${encodeURIComponent(window.location.pathname)}`;
    }, 800);
    return true;
  };

  const handleParseResponse = (data: any) => {
    setIsProcessing(false);
    if (handleAuthExpired(data?.error)) return;

    // Multi-item batch response (voice or text with multiple transactions/tasks/notes/queries)
    if (data?.success && data?.intent === "MULTI" && Array.isArray(data?.results)) {
      const batchResults: BatchResultItem[] = data.results.map((r: any, idx: number) => ({
        id: `${Date.now()}-${idx}`,
        intent: r.intent || r.parsed?.intent || "EXPENSE",
        message: r.message || "",
        transactionId: r.transaction?.id,
        todoId: r.todo?.id,
        noteId: r.note?.id,
        parsed: r.parsed,
      }));
      appendBot({
        text: data.message || `已一次处理 ${batchResults.length} 项`,
        transcript: data.transcript || data.parsed?.transcript,
        batchResults,
        status: "MULTI",
      });
      notifyRefresh();
      return;
    }

    if (!data?.success || !data?.parsed) {
      appendBot({
        text: data?.message || "刚才识别遇到一点问题，请补充金额或说明具体内容，我马上帮你记录。",
        status: "CLARIFICATION",
      });
      return;
    }

    const p = data.parsed;
    const intent = data.intent || p.intent;

    if (intent === "CANCEL") {
      appendBot({ text: data.message || "已撤销相关记录。", transcript: p.transcript, status: "CANCELLED" });
      notifyRefresh();
    } else if (intent === "DATA_QUERY") {
      appendBot({ text: data.message || p.replyMessage || "已查询相关数据。", transcript: p.transcript, status: "DATA_QUERY_REPORT" });
    } else if (intent === "UPDATE_TRANSACTION" || data.isUpdate) {
      appendBot({
        text: data.message || `已更新：${p.description}`,
        transcript: p.transcript,
        transactionId: data.transaction?.id,
        parsedData: {
          amount: p.amount,
          category: p.category,
          description: p.description,
          currency: p.currency || currency,
          type: p.type || "EXPENSE",
          tags: p.tags,
          accountName: p.accountName,
        },
        status: "UPDATED",
      });
      notifyRefresh();
    } else if (intent === "TODO") {
      appendBot({
        text: data.message || `已添加待办：“${p.todoTitle || "新任务"}”`,
        todoId: data.todo?.id,
        transcript: p.transcript,
        parsedData: {
          amount: 0,
          category: "Tasks",
          description: p.todoTitle || "待办事项",
          currency,
          type: "TODO",
          todoTitle: p.todoTitle,
          todoDueDate: p.todoDueDate,
          todoPriority: p.todoPriority,
        },
        status: "TODO_SAVED",
      });
      notifyRefresh();
    } else if (intent === "NOTE") {
      appendBot({
        text: data.message || `已保存便签：“${p.noteTitle || "灵感便签"}”`,
        noteId: data.note?.id,
        transcript: p.transcript,
        parsedData: {
          amount: 0,
          category: "Notes",
          description: p.noteTitle || "便签",
          currency,
          type: "NOTE",
          noteTitle: p.noteTitle,
          noteContent: p.noteContent,
        },
        status: "NOTE_SAVED",
      });
      notifyRefresh();
    } else if (intent === "CLARIFICATION" || p.isMissingDetails) {
      appendBot({
        text: data.message || "请问具体金额和支付账户是什么？",
        transcript: p.transcript,
        status: "CLARIFICATION",
      });
    } else if (p.amount > 0) {
      appendBot({
        text: data.message || `已记录 ${formatCurrency(p.amount, p.currency || currency)}`,
        transcript: p.transcript,
        transactionId: data.transaction?.id,
        parsedData: {
          amount: p.amount,
          category: p.category,
          description: p.description,
          currency: p.currency || currency,
          type: p.type,
          tags: p.tags,
          accountName: p.accountName,
        },
        status: "SAVED",
      });
      notifyRefresh();
    } else {
      appendBot({
        text: data.message || "未能检测到具体金额，可以手动补录。",
        transcript: p.transcript,
        parsedData: p,
        status: "NO_AMOUNT",
      });
    }
  };

  // --- Voice Recording ---
  const startRecording = async () => {
    try {
      cancelledRecordingRef.current = false;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (cancelledRecordingRef.current) {
          audioChunksRef.current = [];
          return;
        }
        const detectedMime =
          recorder.mimeType || audioChunksRef.current[0]?.type || "audio/webm";
        const blob = new Blob(audioChunksRef.current, { type: detectedMime });
        audioChunksRef.current = [];
        if (blob.size >= 500) await uploadVoice(blob);
      };

      recorder.start();
      setIsRecording(true);
      setRecordingSec(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => setRecordingSec((s) => s + 1), 1000);
    } catch {
      alert("无法访问麦克风，请检查浏览器权限，或直接使用文字输入。");
    }
  };

  const stopRecording = (cancel: boolean) => {
    if (!mediaRecorderRef.current || !isRecording) return;
    cancelledRecordingRef.current = cancel;
    mediaRecorderRef.current.stop();
    setIsRecording(false);
    if (timerRef.current) clearInterval(timerRef.current);
    if (cancel) setRecordingSec(0);
  };

  const uploadVoice = async (blob: Blob) => {
    const dur = Math.max(1, recordingSec);
    setMessages((prev) => [
      ...prev,
      { id: String(Date.now()), sender: "user", type: "voice", text: `语音消息 (${dur}s)`, timestamp: nowLabel() },
    ]);
    setIsProcessing(true);
    setProcessingLabel("正在转写并解析语音...");

    const history = messagesRef.current.slice(-6).map((m) => ({
      role: m.sender === "user" ? ("user" as const) : ("assistant" as const),
      text: m.transcript ? `${m.text} (${m.transcript})` : m.text,
    }));

    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result || "").split(",")[1] || "");
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const res = await fetch("/api/ai/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64: base64Data,
          mimeType: blob.type,
          defaultCurrency: currency,
          autoSave: true,
          source: "AI_VOICE",
          conversationHistory: history,
        }),
      });
      handleParseResponse(await res.json());
    } catch {
      setIsProcessing(false);
      appendBot({ text: "语音上传超时，请重试或直接打字告诉我。", status: "CLARIFICATION" });
    }
  };

  // --- File / Image / Statement Upload ---
  const processFile = async (file: File) => {
    const sizeStr =
      file.size > 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(file.size / 1024))} KB`;

    setMessages((prev) => [
      ...prev,
      {
        id: String(Date.now()),
        sender: "user",
        type: "file",
        fileInfo: { name: file.name, size: sizeStr },
        text: file.name,
        timestamp: nowLabel(),
      },
    ]);
    setIsProcessing(true);
    setProcessingLabel("正在识别小票 / 对账单...");

    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const raw = String(reader.result || "");
          resolve(raw.includes(",") ? raw.split(",")[1].trim() : raw.trim());
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const lower = file.name.toLowerCase();
      const mimeType = lower.endsWith(".pdf")
        ? "application/pdf"
        : lower.endsWith(".png")
        ? "image/png"
        : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
        ? "image/jpeg"
        : file.type || "application/pdf";

      const res = await fetch("/api/ai/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ANALYZE",
          fileBase64: base64Data,
          mimeType,
          fileName: file.name,
          currency,
        }),
      });
      const data = await res.json();
      setIsProcessing(false);

      if (res.status === 401 || handleAuthExpired(data?.error)) return;

      if (data.success && data.docType === "RECEIPT_SINGLE" && data.receipt) {
        const r = data.receipt;
        appendBot({
          text: data.message || `已识别小票：${r.merchant}`,
          transactionId: data.transaction?.id,
          parsedData: {
            amount: r.totalAmount,
            category: r.category,
            description: r.merchant,
            currency: r.currency || currency,
            type: "EXPENSE",
          },
          status: "SAVED",
        });
        notifyRefresh();
      } else if (data.success && data.docType === "TODO_OR_NOTE") {
        appendBot({
          text: data.message || "已从文件中提取待办/便签",
          noteId: data.note?.id,
          todoId: data.todos?.[0]?.id,
          parsedData: {
            amount: 0,
            category: data.todos?.length ? "Tasks" : "Notes",
            description: data.note?.title || data.todos?.[0]?.title || "文件识别",
            currency,
            type: data.todos?.length ? "TODO" : "NOTE",
            todoTitle: data.todos?.[0]?.title,
            noteTitle: data.note?.title,
            noteContent: data.note?.content,
          },
          status: data.todos?.length ? "TODO_SAVED" : "NOTE_SAVED",
        });
        notifyRefresh();
      } else if (data.success && data.statement) {
        appendBot({
          text: `账单核对完成，共比对 ${data.summary.totalStatementTransactions} 笔记录。`,
          reconciliationData: data,
          status: "RECONCILIATION_REPORT",
        });
      } else {
        appendBot({
          text: data.error || data.message || "未能识别出交易明细，请上传更清晰的小票或对账单。",
          status: "ERROR",
        });
      }
    } catch (err: any) {
      setIsProcessing(false);
      appendBot({ text: `文件解析失败：${err.message || "网络异常"}`, status: "ERROR" });
    }
  };

  // --- Send Text ---
  const sendText = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isProcessing) return;
    setInput("");

    setMessages((prev) => [
      ...prev,
      { id: String(Date.now()), sender: "user", type: "text", text, timestamp: nowLabel() },
    ]);

    // Clarification reply for an ambiguous statement row
    if (pendingClarification) {
      const target = pendingClarification;
      setPendingClarification(null);
      setIsProcessing(true);
      setProcessingLabel("正在保存交易说明...");
      try {
        const res = await fetch("/api/ai/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "RESOLVE_CLARIFICATION",
            item: target.item,
            userExplanation: text,
          }),
        });
        const data = await res.json();
        setIsProcessing(false);
        if (data.success) {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== target.msgId || !m.reconciliationData) return m;
              const ambiguous = [...m.reconciliationData.ambiguous];
              if (ambiguous[target.itemIndex]) ambiguous[target.itemIndex] = { ...ambiguous[target.itemIndex], resolved: true };
              return { ...m, reconciliationData: { ...m.reconciliationData, ambiguous } };
            })
          );
          appendBot({
            text: data.message || `已入账：${data.transaction?.description}`,
            status: "SAVED",
          });
          notifyRefresh();
        } else {
          appendBot({ text: `保存失败：${data.error || "未知错误"}`, status: "ERROR" });
        }
      } catch (err: any) {
        setIsProcessing(false);
        appendBot({ text: `保存失败：${err.message}`, status: "ERROR" });
      }
      return;
    }

    setIsProcessing(true);
    setProcessingLabel("Gemini AI 思考中...");

    const history = messagesRef.current.slice(-6).map((m) => ({
      role: m.sender === "user" ? ("user" as const) : ("assistant" as const),
      text: m.text,
    }));

    try {
      const res = await fetch("/api/ai/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          defaultCurrency: currency,
          autoSave: true,
          source: "AI_CHAT",
          conversationHistory: history,
        }),
      });
      handleParseResponse(await res.json());
    } catch {
      setIsProcessing(false);
      appendBot({ text: "网络连接稍有延迟，请重试。", status: "CLARIFICATION" });
    }
  };

  // --- Reconciliation Actions ---
  const handleBatchImport = useCallback(async (msgId: string, items: any[]) => {
    if (!items.length || batchImportingId) return;
    setBatchImportingId(msgId);
    try {
      const res = await fetch("/api/ai/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "BATCH_IMPORT", items }),
      });
      const data = await res.json();
      if (data.success) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId && m.reconciliationData
              ? {
                  ...m,
                  reconciliationData: {
                    ...m.reconciliationData,
                    missing: m.reconciliationData.missing.map((it) => ({ ...it, imported: true })),
                    summary: { ...m.reconciliationData.summary, missingCount: 0 },
                  },
                }
              : m
          )
        );
        appendBot({ text: `已批量补记 ${items.length} 笔账单交易。`, status: "SAVED" });
        notifyRefresh();
      } else {
        alert(data.error || "批量导入失败");
      }
    } finally {
      setBatchImportingId(null);
    }
  }, [batchImportingId]);

  const handleImportSingle = useCallback(async (msgId: string, item: any, itemIndex: number) => {
    const res = await fetch("/api/ai/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "BATCH_IMPORT", items: [item] }),
    });
    const data = await res.json();
    if (data.success) {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== msgId || !m.reconciliationData) return m;
          const missing = [...m.reconciliationData.missing];
          if (missing[itemIndex]) missing[itemIndex] = { ...missing[itemIndex], imported: true };
          return { ...m, reconciliationData: { ...m.reconciliationData, missing } };
        })
      );
      notifyRefresh();
    }
  }, []);

  const handleApplyDiscrepancy = useCallback(async (msgId: string, discIndex: number, disc: any) => {
    const key = `${msgId}-${discIndex}`;
    if (syncingKey) return;
    setSyncingKey(key);
    try {
      const res = await fetch("/api/ai/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "APPLY_DISCREPANCY",
          transactionId: disc.dbTx.id,
          newAmount: disc.statementTx.amount,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msgId || !m.reconciliationData) return m;
            const discrepancies = [...m.reconciliationData.discrepancies];
            if (discrepancies[discIndex]) discrepancies[discIndex] = { ...discrepancies[discIndex], resolved: true };
            return { ...m, reconciliationData: { ...m.reconciliationData, discrepancies } };
          })
        );
        notifyRefresh();
      } else {
        alert(data.error || "更新金额失败");
      }
    } finally {
      setSyncingKey(null);
    }
  }, [syncingKey]);

  // --- Undo individual item inside a MULTI batch ---
  const handleUndoBatchItem = async (
    msgId: string,
    item: BatchResultItem
  ) => {
    const targetId = item.transactionId || item.todoId || item.noteId;
    if (!targetId || cancellingId) return;
    const key = `${msgId}:${item.id}`;
    setCancellingId(key);
    try {
      const endpoint = item.transactionId
        ? `/api/finance/transactions?id=${targetId}`
        : item.todoId
        ? `/api/todos?id=${targetId}`
        : `/api/notes?id=${targetId}`;
      const res = await fetch(endpoint, { method: "DELETE" });
      if (res.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId && m.batchResults
              ? {
                  ...m,
                  batchResults: m.batchResults.map((b) =>
                    b.id === item.id ? { ...b, cancelled: true } : b
                  ),
                }
              : m
          )
        );
        notifyRefresh();
      }
    } finally {
      setCancellingId(null);
    }
  };

  // --- Undo / Delete saved item ---
  const handleUndoItem = async (msgId: string, kind: "TRANSACTION" | "TODO" | "NOTE", targetId?: string) => {
    if (!targetId || cancellingId) return;
    setCancellingId(msgId);
    try {
      const endpoint =
        kind === "TRANSACTION"
          ? `/api/finance/transactions?id=${targetId}`
          : kind === "TODO"
          ? `/api/todos?id=${targetId}`
          : `/api/notes?id=${targetId}`;
      const res = await fetch(endpoint, { method: "DELETE" });
      if (res.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId
              ? {
                  ...m,
                  status: "CANCELLED",
                  text:
                    kind === "TRANSACTION"
                      ? "已撤销该笔交易并退回余额"
                      : kind === "TODO"
                      ? "已删除该待办任务"
                      : "已删除该便签",
                }
              : m
          )
        );
        notifyRefresh();
      }
    } finally {
      setCancellingId(null);
    }
  };

  // --- Manual amount fallback ---
  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(manualModal.amount);
    if (!manualModal.amount || Number.isNaN(num) || num <= 0) return;

    setManualModal((s) => ({ ...s, saving: true }));
    try {
      const desc = manualModal.desc.trim() || manualModal.category;
      const res = await fetch("/api/finance/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: num,
          type: "EXPENSE",
          category: manualModal.category,
          description: desc,
          source: "AI_CHAT",
          currency,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setManualModal({ open: false, desc: "", amount: "", category: "Food & Dining", saving: false });
        appendBot({
          text: `已手动补录 ${formatCurrency(num, currency)}`,
          transactionId: data.transaction?.id,
          parsedData: { amount: num, category: manualModal.category, description: desc, currency, type: "EXPENSE" },
          status: "SAVED",
        });
        notifyRefresh();
      } else {
        setManualModal((s) => ({ ...s, saving: false }));
      }
    } catch {
      setManualModal((s) => ({ ...s, saving: false }));
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith("image/") || items[i].type === "application/pdf") {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          processFile(file);
          return;
        }
      }
    }
  };

  const formatTimer = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

  return (
    <div className="mx-auto flex h-[calc(100dvh-8.5rem)] md:h-[calc(100dvh-5rem)] max-w-4xl flex-col px-3 sm:px-6 py-3 sm:py-4">
      {/* Slim Header Bar */}
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400 border border-blue-500/30">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white truncate">AI Assistant</h2>
            <p className="text-[11px] text-slate-400 truncate">
              记账 · 查账 · 语音 · 小票与对账单识别 · 待办便签
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                setPendingClarification(null);
              }}
              title="清空对话"
              className="flex items-center gap-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">新对话</span>
            </button>
          )}
          <Link
            href="/settings"
            title="Gemini API Key 设置"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors"
          >
            <Settings className="h-4 w-4" />
          </Link>
        </div>
      </div>

      {/* Conversation Stream */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto py-4 space-y-4 min-h-0">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center px-2">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600/15 border border-blue-500/30 text-blue-400">
              <Bot className="h-7 w-7" />
            </div>
            <h3 className="text-lg font-bold text-white">有什么可以帮你？</h3>
            <p className="mt-1 max-w-md text-xs text-slate-400 leading-relaxed">
              支持一句话语音/文字同时记多笔账、转账、查账、加待办和记便签，也可上传或 Ctrl+V 粘贴小票与银行账单。
            </p>

            <div className="mt-6 grid w-full max-w-lg grid-cols-2 sm:grid-cols-3 gap-2">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => sendText(q.text)}
                  className="rounded-xl border border-slate-800 bg-[#111827] hover:border-blue-500/50 hover:bg-slate-800/80 px-3 py-2.5 text-left transition-colors"
                >
                  <div className="text-xs font-semibold text-slate-200">{q.label}</div>
                  <div className="mt-0.5 text-[10px] text-slate-500 truncate">{q.text}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.sender === "user";
            const meta = msg.parsedData ? getCategoryMeta(msg.parsedData.category) : null;
            const isTxCard =
              !isUser &&
              (msg.status === "SAVED" || msg.status === "UPDATED") &&
              msg.parsedData &&
              msg.parsedData.amount > 0;

            return (
              <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[92%] sm:max-w-[82%] min-w-0 rounded-2xl px-3.5 py-3 text-xs sm:text-[13px] break-words [overflow-wrap:anywhere] ${
                    isUser
                      ? "bg-blue-600 text-white rounded-br-sm"
                      : "bg-[#111827] border border-slate-800 text-slate-100 rounded-bl-sm"
                  }`}
                >
                  {/* User Bubble */}
                  {isUser && (
                    <div className="space-y-1">
                      {msg.type === "voice" && (
                        <div className="flex items-center gap-1.5 font-medium">
                          <Volume2 className="h-3.5 w-3.5 shrink-0" />
                          <span>{msg.text}</span>
                        </div>
                      )}
                      {msg.type === "file" && (
                        <div className="flex items-center gap-2 rounded-xl bg-blue-700/60 px-2.5 py-2">
                          <FileText className="h-4 w-4 shrink-0" />
                          <div className="min-w-0">
                            <p className="font-semibold truncate text-xs">{msg.fileInfo?.name}</p>
                            <p className="text-[10px] text-blue-100/80">{msg.fileInfo?.size}</p>
                          </div>
                        </div>
                      )}
                      {msg.type === "text" && <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>}
                    </div>
                  )}

                  {/* Bot: Saved or Updated Transaction Card */}
                  {isTxCard && msg.parsedData && (
                    <div className="space-y-2.5">
                      <div
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-semibold border ${
                          msg.status === "UPDATED"
                            ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                            : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{msg.status === "UPDATED" ? "已更新账本记录" : "已记入账本"}</span>
                      </div>

                      <div className="rounded-xl bg-[#090d16] p-3 border border-slate-800 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-400">金额</span>
                          <span className="text-base font-bold text-emerald-400 tabular-nums">
                            {formatCurrency(msg.parsedData.amount, msg.parsedData.currency || currency)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-400">分类</span>
                          <span className="flex items-center gap-1.5 font-medium text-slate-200">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta?.color || "#3b82f6" }} />
                            {msg.parsedData.category}
                          </span>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                          <span className="text-slate-400 shrink-0">说明</span>
                          <span className="font-medium text-white text-right">{msg.parsedData.description}</span>
                        </div>
                        {msg.parsedData.tags && (
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                            <span className="text-slate-400">标签</span>
                            <span className="text-cyan-300 font-medium">{msg.parsedData.tags}</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                          <span className="text-slate-400">账户</span>
                          <span className={msg.parsedData.accountName ? "text-blue-300 font-medium" : "text-slate-500"}>
                            {msg.parsedData.accountName || "未指定"}
                          </span>
                        </div>
                      </div>

                      {msg.transcript && (
                        <p className="text-[11px] text-slate-400 italic">语音识别：“{msg.transcript}”</p>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                        <Link href="/transactions" className="text-[11px] font-semibold text-blue-400 hover:underline flex items-center gap-1">
                          <span>查看明细</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                        {msg.transactionId && (
                          <button
                            type="button"
                            onClick={() => handleUndoItem(msg.id, "TRANSACTION", msg.transactionId)}
                            disabled={cancellingId === msg.id}
                            className="flex items-center gap-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 px-2 py-0.5 text-[10px] font-semibold text-rose-300"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                            <span>{cancellingId === msg.id ? "撤销中..." : "撤销"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Bot: Todo or Note Saved */}
                  {!isUser && (msg.status === "TODO_SAVED" || msg.status === "NOTE_SAVED") && (
                    <div className="space-y-2">
                      <div className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-300 border border-indigo-500/30">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{msg.status === "TODO_SAVED" ? "已添加待办" : "已保存便签"}</span>
                      </div>
                      <div className="rounded-xl bg-[#090d16] p-3 border border-slate-800 space-y-1 text-xs">
                        <div className="font-semibold text-white">
                          {msg.parsedData?.todoTitle || msg.parsedData?.noteTitle || msg.text}
                        </div>
                        {msg.parsedData?.todoDueDate && (
                          <div className="text-[11px] text-cyan-300">截止：{msg.parsedData.todoDueDate}</div>
                        )}
                        {msg.parsedData?.noteContent && (
                          <p className="text-[11px] text-slate-300 whitespace-pre-wrap">{msg.parsedData.noteContent}</p>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                        <Link href="/notes" className="text-[11px] font-semibold text-indigo-400 hover:underline flex items-center gap-1">
                          <span>前往任务与便签</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                        {(msg.todoId || msg.noteId) && (
                          <button
                            type="button"
                            onClick={() =>
                              handleUndoItem(
                                msg.id,
                                msg.status === "TODO_SAVED" ? "TODO" : "NOTE",
                                msg.status === "TODO_SAVED" ? msg.todoId : msg.noteId
                              )
                            }
                            disabled={cancellingId === msg.id}
                            className="flex items-center gap-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 px-2 py-0.5 text-[10px] font-semibold text-rose-300"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                            <span>删除</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Bot: Clarification or Missing Amount */}
                  {!isUser && (msg.status === "CLARIFICATION" || msg.status === "NO_AMOUNT") && (
                    <div className="space-y-2">
                      <div className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 border border-amber-500/30">
                        <AlertCircle className="h-3.5 w-3.5" />
                        <span>{msg.status === "NO_AMOUNT" ? "未检测到金额" : "需要补充信息"}</span>
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed text-slate-200">{msg.text}</p>
                      {msg.transcript && (
                        <p className="text-[11px] text-slate-400 italic">识别内容：“{msg.transcript}”</p>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setManualModal({
                            open: true,
                            desc: msg.transcript || "",
                            amount: "",
                            category: "Food & Dining",
                            saving: false,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 px-2.5 py-1 text-[11px] font-semibold text-amber-200"
                      >
                        <Plus className="h-3 w-3" />
                        <span>手动补录金额</span>
                      </button>
                    </div>
                  )}

                  {/* Bot: Cancelled */}
                  {!isUser && msg.status === "CANCELLED" && (
                    <div className="flex items-center gap-2 text-rose-300/90">
                      <X className="h-3.5 w-3.5 shrink-0" />
                      <span className="line-through">{msg.text}</span>
                    </div>
                  )}

                  {/* Bot: Reconciliation Report */}
                  {!isUser && msg.status === "RECONCILIATION_REPORT" && msg.reconciliationData && (
                    <ReconciliationCard
                      msgId={msg.id}
                      data={msg.reconciliationData}
                      isBatchImporting={batchImportingId === msg.id}
                      syncingKey={syncingKey}
                      onApplyDiscrepancy={handleApplyDiscrepancy}
                      onBatchImportMissing={handleBatchImport}
                      onImportSingleMissing={handleImportSingle}
                      onClarifyAmbiguous={(mId, idx, item) => {
                        setPendingClarification({ msgId: mId, itemIndex: idx, item });
                        setInput("这是 ");
                        inputRef.current?.focus();
                      }}
                    />
                  )}

                  {/* Bot: Multi-Item Batch Card */}
                  {!isUser && msg.status === "MULTI" && msg.batchResults && (
                    <div className="space-y-2.5 min-w-0">
                      <div className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>已一次处理 {msg.batchResults.length} 项</span>
                      </div>

                      {msg.transcript && (
                        <p className="text-[11px] text-slate-400 italic">语音识别：“{msg.transcript}”</p>
                      )}

                      <div className="space-y-2">
                        {msg.batchResults.map((item) => {
                          const isTx = Boolean(item.transactionId) || (item.parsed?.amount ?? 0) > 0;
                          const isTodo = item.intent === "TODO";
                          const isNote = item.intent === "NOTE";
                          const isQuery = item.intent === "DATA_QUERY";
                          const isClarify = item.intent === "CLARIFICATION";
                          const isCancel = item.intent === "CANCEL";
                          const undoKey = `${msg.id}:${item.id}`;
                          const canUndo = Boolean(item.transactionId || item.todoId || item.noteId) && !item.cancelled;

                          const badge = isTodo
                            ? { text: "待办", cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" }
                            : isNote
                            ? { text: "便签", cls: "bg-sky-500/15 text-sky-300 border-sky-500/30" }
                            : isQuery
                            ? { text: "查询", cls: "bg-blue-500/15 text-blue-300 border-blue-500/30" }
                            : isClarify
                            ? { text: "待补充", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" }
                            : isCancel
                            ? { text: "已撤销", cls: "bg-rose-500/15 text-rose-300 border-rose-500/30" }
                            : item.parsed?.type === "INCOME"
                            ? { text: "收入", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" }
                            : item.parsed?.type === "TRANSFER"
                            ? { text: "转账", cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30" }
                            : { text: "支出", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };

                          return (
                            <div
                              key={item.id}
                              className={`rounded-xl bg-[#090d16] p-2.5 border border-slate-800 space-y-1.5 text-xs ${
                                item.cancelled ? "opacity-50" : ""
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border shrink-0 ${badge.cls}`}>
                                    {badge.text}
                                  </span>
                                  <span className={`font-medium text-white truncate ${item.cancelled ? "line-through" : ""}`}>
                                    {isTodo
                                      ? item.parsed?.todoTitle || item.message
                                      : isNote
                                      ? item.parsed?.noteTitle || item.message
                                      : isTx
                                      ? item.parsed?.description || item.message
                                      : item.parsed?.description || item.message}
                                  </span>
                                </div>
                                {isTx && item.parsed && item.parsed.amount > 0 && (
                                  <span className={`font-bold tabular-nums shrink-0 ${item.cancelled ? "line-through text-slate-500" : "text-emerald-400"}`}>
                                    {formatCurrency(item.parsed.amount, item.parsed.currency || currency)}
                                  </span>
                                )}
                              </div>

                              {isTx && item.parsed && (
                                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                                  <span className="truncate">
                                    {item.parsed.category}
                                    {item.parsed.type === "TRANSFER" && (item.parsed.accountName || item.parsed.toAccountName)
                                      ? ` · ${item.parsed.accountName || "?"} → ${item.parsed.toAccountName || "?"}`
                                      : item.parsed.accountName
                                      ? ` · ${item.parsed.accountName}`
                                      : ""}
                                  </span>
                                  {canUndo && (
                                    <button
                                      type="button"
                                      onClick={() => handleUndoBatchItem(msg.id, item)}
                                      disabled={cancellingId === undoKey}
                                      className="flex items-center gap-0.5 text-[10px] text-rose-400 hover:text-rose-300 shrink-0"
                                    >
                                      <Trash2 className="h-2.5 w-2.5" />
                                      <span>{cancellingId === undoKey ? "撤销中" : "撤销"}</span>
                                    </button>
                                  )}
                                  {item.cancelled && <span className="text-[10px] text-rose-400 shrink-0">已撤销</span>}
                                </div>
                              )}

                              {(isTodo || isNote) && (
                                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                                  <span className="truncate">
                                    {isTodo
                                      ? item.parsed?.todoDueDate
                                        ? `截止 ${item.parsed.todoDueDate}`
                                        : "已加入待办清单"
                                      : item.parsed?.noteContent || "已存入灵感便签"}
                                  </span>
                                  {canUndo && (
                                    <button
                                      type="button"
                                      onClick={() => handleUndoBatchItem(msg.id, item)}
                                      disabled={cancellingId === undoKey}
                                      className="flex items-center gap-0.5 text-[10px] text-rose-400 hover:text-rose-300 shrink-0"
                                    >
                                      <Trash2 className="h-2.5 w-2.5" />
                                      <span>删除</span>
                                    </button>
                                  )}
                                  {item.cancelled && <span className="text-[10px] text-rose-400 shrink-0">已删除</span>}
                                </div>
                              )}

                              {isQuery && (
                                <p className="text-[11px] text-slate-300 whitespace-pre-wrap leading-relaxed pt-1 border-t border-slate-800/80">
                                  {item.message.replace(/\*\*([^*]+)\*\*/g, "$1")}
                                </p>
                              )}

                              {isClarify && (
                                <div className="flex items-center justify-between gap-2 pt-0.5">
                                  <span className="text-[11px] text-amber-200/90">{item.message}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setManualModal({
                                        open: true,
                                        desc: item.parsed?.description || "",
                                        amount: "",
                                        category: item.parsed?.category || "Food & Dining",
                                        saving: false,
                                      })
                                    }
                                    className="rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-amber-200 shrink-0"
                                  >
                                    + 补录
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-3 pt-1 border-t border-slate-800/80">
                        <Link href="/transactions" className="text-[11px] font-semibold text-blue-400 hover:underline flex items-center gap-1">
                          <span>查看账本</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                        {msg.batchResults.some((r) => r.intent === "TODO" || r.intent === "NOTE") && (
                          <Link href="/notes" className="text-[11px] font-semibold text-indigo-400 hover:underline flex items-center gap-1">
                            <span>查看任务与便签</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Bot: Plain text / Data Query / Error / Simple Saved */}
                  {!isUser &&
                    !isTxCard &&
                    msg.status !== "MULTI" &&
                    msg.status !== "TODO_SAVED" &&
                    msg.status !== "NOTE_SAVED" &&
                    msg.status !== "CLARIFICATION" &&
                    msg.status !== "NO_AMOUNT" &&
                    msg.status !== "CANCELLED" &&
                    msg.status !== "RECONCILIATION_REPORT" && (
                      <p
                        className={`whitespace-pre-wrap leading-relaxed ${
                          msg.status === "ERROR" ? "text-rose-300" : "text-slate-100"
                        }`}
                      >
                        {msg.text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/^###\s+/gm, "• ")}
                      </p>
                    )}

                  <div
                    className={`mt-1.5 text-[10px] ${
                      isUser ? "text-blue-100/70 text-right" : "text-slate-500 text-right"
                    }`}
                  >
                    {msg.timestamp}
                  </div>
                </div>
              </div>
            );
          })
        )}

        {isProcessing && (
          <div className="flex justify-start">
            <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm bg-[#111827] border border-slate-800 px-3.5 py-2.5 text-xs text-slate-300">
              <Loader2 className="h-3.5 w-3.5 text-blue-400 animate-spin" />
              <span>{processingLabel}</span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Composer */}
      <div className="shrink-0 pt-2 space-y-2">
        {pendingClarification && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-purple-950/60 border border-purple-500/40 px-3 py-2 text-xs text-purple-200">
            <div className="flex items-center gap-1.5 min-w-0">
              <HelpCircle className="h-3.5 w-3.5 text-purple-400 shrink-0" />
              <span className="truncate">
                说明交易：{pendingClarification.item.description || pendingClarification.item.rawNarration} (RM{" "}
                {pendingClarification.item.amount.toFixed(2)})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPendingClarification(null)}
              className="rounded px-2 py-0.5 text-[11px] font-semibold text-purple-300 hover:bg-purple-900/60 shrink-0"
            >
              取消
            </button>
          </div>
        )}

        <input
          type="file"
          ref={fileInputRef}
          accept="application/pdf,image/png,image/jpeg,image/webp,text/csv,text/plain,.csv,.txt,.json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) processFile(f);
          }}
          className="hidden"
        />

        {isRecording ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-[#111827] px-3.5 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
              </span>
              <span className="text-xs font-semibold text-rose-300">录音中</span>
              <span className="font-mono text-xs text-rose-200 tabular-nums">{formatTimer(recordingSec)}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => stopRecording(true)}
                className="flex items-center gap-1 rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300"
              >
                <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                <span>取消</span>
              </button>
              <button
                type="button"
                onClick={() => stopRecording(false)}
                className="flex items-center gap-1 rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Send className="h-3.5 w-3.5" />
                <span>发送</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 rounded-2xl border border-slate-700/80 bg-[#111827] p-1.5 focus-within:border-blue-500/70 transition-colors">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessing}
              aria-label="上传小票或对账单"
              title="上传小票图片 / PDF / CSV 账单"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40 transition-colors"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => e.key === "Enter" && sendText()}
              disabled={isProcessing}
              placeholder={
                pendingClarification
                  ? "输入这笔转账的用途（如：晚餐分账 / 还朋友钱）..."
                  : "输入记账、查账、待办，或粘贴/上传小票账单..."
              }
              className="flex-1 bg-transparent px-2 py-2 text-base sm:text-sm text-white placeholder-slate-500 outline-none min-w-0"
            />

            {input.trim() ? (
              <button
                type="button"
                onClick={() => sendText()}
                disabled={isProcessing}
                aria-label="发送消息"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-500 text-white active:scale-95 transition-all disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={startRecording}
                disabled={isProcessing}
                aria-label="语音输入"
                title="点击开始语音记账"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-500 text-white active:scale-95 transition-all disabled:opacity-40"
              >
                <Mic className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Manual Amount Modal */}
      {manualModal.open && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.target === e.currentTarget && setManualModal((s) => ({ ...s, open: false }))}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-[#111827] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">手动补录金额</h3>
              <button
                type="button"
                onClick={() => setManualModal((s) => ({ ...s, open: false }))}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleManualSave} className="space-y-3 text-xs">
              <div>
                <label className="text-slate-400 block mb-1">说明</label>
                <input
                  type="text"
                  value={manualModal.desc}
                  onChange={(e) => setManualModal((s) => ({ ...s, desc: e.target.value }))}
                  className="w-full rounded-xl border border-slate-700 bg-[#090d16] px-3 py-2 text-base sm:text-xs text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">金额 ({currency})</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  autoFocus
                  placeholder="0.00"
                  value={manualModal.amount}
                  onChange={(e) => setManualModal((s) => ({ ...s, amount: e.target.value }))}
                  className="w-full rounded-xl border border-slate-700 bg-[#090d16] px-3 py-2 text-base sm:text-sm font-bold text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">分类</label>
                <select
                  value={manualModal.category}
                  onChange={(e) => setManualModal((s) => ({ ...s, category: e.target.value }))}
                  className="w-full rounded-xl border border-slate-700 bg-[#090d16] px-3 py-2 text-xs text-white"
                >
                  {Object.keys(CATEGORY_DEFINITIONS).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                disabled={manualModal.saving}
                className="w-full rounded-xl bg-blue-600 hover:bg-blue-500 py-2.5 font-semibold text-white disabled:opacity-50"
              >
                {manualModal.saving ? "保存中..." : "保存到账本"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
