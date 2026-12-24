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
  Pencil,
  Check,
} from "lucide-react";
import { formatCurrency, getCategoryMeta, CATEGORY_DEFINITIONS } from "@/lib/category-meta";
import { emitAppRefresh, LHDN_TAX_CATEGORIES } from "@/lib/constants";
import { ReconciliationCard, ReconciliationReportData } from "@/components/ai/ReconciliationCard";

const CHAT_STORAGE_KEY = "iv4n6hub_ai_chat_v1";
const MAX_STORED_MESSAGES = 40;
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MB raw (~4 MB base64, safely under Vercel 4.5 MB body limit)

const makeId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const safeReadJson = async (res: Response): Promise<any> => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

const readBlobAsBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const raw = String(reader.result || "");
      resolve(raw.includes(",") ? raw.split(",")[1].trim() : raw.trim());
    };
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(blob);
  });

const detectMimeType = (file: File): string => {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".json")) return "application/json";
  return file.type || "application/octet-stream";
};

// Auto-compress large mobile receipt photos so they never hit the 4.5 MB request limit
const compressImageIfNeeded = async (
  file: File,
  mimeType: string
): Promise<{ base64: string; mimeType: string }> => {
  if (!mimeType.startsWith("image/") || file.size <= 1.5 * 1024 * 1024) {
    return { base64: await readBlobAsBase64(file), mimeType };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = objectUrl;
    });
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return { base64: await readBlobAsBase64(file), mimeType };
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
    return { base64, mimeType: "image/jpeg" };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
};

type MessageStatus =
  | "SAVED"
  | "UPDATED"
  | "TODO_SAVED"
  | "NOTE_SAVED"
  | "IOU_SAVED"
  | "GOAL_SAVED"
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
  iouId?: string;
  cancelled?: boolean;
  parsed?: {
    amount: number;
    category: string;
    description: string;
    currency: string;
    type: string;
    taxCategory?: string | null;
    accountId?: string | null;
    toAccountId?: string | null;
    accountName?: string | null;
    toAccountName?: string | null;
    todoTitle?: string;
    todoDueDate?: string | null;
    noteTitle?: string;
    noteContent?: string;
    iouPerson?: string | null;
    iouDirection?: string;
    goalName?: string | null;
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
  iouId?: string;
  parsedData?: {
    amount: number;
    category: string;
    description: string;
    currency: string;
    type: string;
    tags?: string;
    taxCategory?: string | null;
    accountId?: string | null;
    toAccountId?: string | null;
    accountName?: string | null;
    toAccountName?: string | null;
    todoTitle?: string;
    todoDueDate?: string | null;
    todoPriority?: string;
    noteTitle?: string;
    noteContent?: string;
    iouPerson?: string | null;
    iouDirection?: string;
    goalName?: string | null;
  };
  batchResults?: BatchResultItem[];
  reconciliationData?: ReconciliationReportData;
  status?: MessageStatus;
  timestamp: string;
}

const QUICK_PROMPTS = [
  { label: "一句话多笔处理", text: "早餐吃面12块现金，刚才用Maybank打油50，顺便提醒我明天交电费" },
  { label: "AA垫付 / 借还", text: "刚才帮Alex垫付了聚餐120" },
  { label: "报税消费打标", text: "买了一本专业书85块用TNG，算LHDN Lifestyle" },
  { label: "本月支出统计", text: "我这个月总共花了多少钱？各分类明细是什么？" },
  { label: "账户互转", text: "从 Maybank 转 200 到 Touch 'n Go" },
  { label: "撤销上一笔", text: "撤销刚刚那笔支出" },
];

const nowLabel = () =>
  new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const AiChat: React.FC<{ currency: string }> = ({ currency }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hydrated, setHydrated] = useState(false);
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
  const [importingSingleKey, setImportingSingleKey] = useState<string | null>(null);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string; type: string; currency: string }>>([]);
  const [editingTx, setEditingTx] = useState<{
    key: string; // msgId or `${msgId}:${batchItemId}`
    msgId: string;
    batchItemId?: string;
    transactionId: string;
    type: string;
    amount: string;
    category: string;
    description: string;
    taxCategory: string;
    accountId: string;
    toAccountId: string;
    saveAsRule: boolean;
    saving: boolean;
    error: string;
  } | null>(null);

  // Manual fallback modal
  const [manualModal, setManualModal] = useState<{
    open: boolean;
    desc: string;
    amount: string;
    category: string;
    saving: boolean;
    error: string;
  }>({
    open: false,
    desc: "",
    amount: "",
    category: "Food & Dining",
    saving: false,
    error: "",
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelledRecordingRef = useRef(false);
  const recordingSecRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);

  // Restore session messages on mount so switching tabs does not wipe active chat
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setMessages(parsed.slice(-MAX_STORED_MESSAGES));
        }
      }
    } catch {
      // Ignore storage errors (private mode / quota)
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
    if (hydrated) {
      try {
        if (messages.length === 0) {
          sessionStorage.removeItem(CHAT_STORAGE_KEY);
        } else {
          sessionStorage.setItem(
            CHAT_STORAGE_KEY,
            JSON.stringify(messages.slice(-MAX_STORED_MESSAGES))
          );
        }
      } catch {
        // Ignore quota errors
      }
    }
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isProcessing, hydrated]);

  // Clean up mic stream & timer on unmount; load accounts for inline card editing
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/finance/accounts", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success && Array.isArray(d.accounts)) {
          setAccounts(d.accounts);
        }
      })
      .catch(() => {});

    return () => {
      ctrl.abort();
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Support PWA shortcut `/ai-chat?mic=1` to immediately launch voice recording
  const micAutoStartedRef = useRef(false);
  useEffect(() => {
    if (micAutoStartedRef.current) return;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("mic") === "1") {
      micAutoStartedRef.current = true;
      params.delete("mic");
      const cleanUrl = params.toString() ? `${window.location.pathname}?${params}` : window.location.pathname;
      window.history.replaceState({}, "", cleanUrl);
      void startRecording();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const notifyRefresh = () => emitAppRefresh();

  const appendBot = useCallback(
    (msg: Omit<ChatMessage, "id" | "sender" | "type" | "timestamp">) => {
      setMessages((prev) => [
        ...prev,
        { id: makeId(), sender: "bot", type: "text", timestamp: nowLabel(), ...msg },
      ]);
    },
    []
  );

  const handleAuthExpired = useCallback(
    (errText?: string, status?: number): boolean => {
      if (
        status !== 401 &&
        !errText?.includes("Master passcode required") &&
        !errText?.includes("Unauthorized")
      ) {
        return false;
      }
      appendBot({ text: "登录状态已过期，请重新输入主密码后再使用。", status: "ERROR" });
      setTimeout(() => {
        window.location.href = `/login?from=${encodeURIComponent(window.location.pathname)}`;
      }, 800);
      return true;
    },
    [appendBot]
  );

  const handleParseResponse = (data: any, status?: number) => {
    setIsProcessing(false);
    if (handleAuthExpired(data?.error, status)) return;
    if (status === 413) {
      appendBot({ text: "上传内容体积过大，请缩短录音或压缩图片后重试。", status: "ERROR" });
      return;
    }
    if (!data) {
      appendBot({ text: "服务器返回异常，请稍后重试。", status: "ERROR" });
      return;
    }

    // Multi-item batch response (voice or text with multiple transactions/tasks/notes/queries)
    if (data?.success && data?.intent === "MULTI" && Array.isArray(data?.results)) {
      const batchResults: BatchResultItem[] = data.results.map((r: any, idx: number) => ({
        id: `${makeId()}-${idx}`,
        intent: r.intent || r.parsed?.intent || "EXPENSE",
        message: r.message || "",
        transactionId: r.transaction?.id,
        todoId: r.todo?.id,
        noteId: r.note?.id,
        iouId: r.iou?.id,
        parsed: r.parsed
          ? {
              ...r.parsed,
              taxCategory: r.transaction?.taxCategory ?? r.parsed.taxCategory ?? null,
              accountId: r.transaction?.accountId ?? r.parsed.accountId ?? null,
              toAccountId: r.transaction?.toAccountId ?? r.parsed.toAccountId ?? null,
            }
          : r.parsed,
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
        text: data?.error || data?.message || "刚才识别遇到一点问题，请补充金额或说明具体内容，我马上帮你记录。",
        status: status && status >= 500 ? "ERROR" : "CLARIFICATION",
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
          taxCategory: data.transaction?.taxCategory ?? p.taxCategory ?? null,
          accountId: data.transaction?.accountId ?? p.accountId ?? null,
          toAccountId: data.transaction?.toAccountId ?? p.toAccountId ?? null,
          accountName: p.accountName,
          toAccountName: p.toAccountName,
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
    } else if (intent === "IOU") {
      appendBot({
        text: data.message || `已记录借还：${p.iouPerson || p.description}`,
        iouId: data.iou?.id,
        transcript: p.transcript,
        parsedData: {
          amount: p.amount,
          category: "IOU",
          description: p.description,
          currency: p.currency || currency,
          type: "IOU",
          iouPerson: p.iouPerson,
          iouDirection: p.iouDirection,
        },
        status: "IOU_SAVED",
      });
      notifyRefresh();
    } else if (intent === "GOAL_CONTRIBUTE") {
      appendBot({
        text: data.message || `已更新存钱罐：${p.goalName || p.description}`,
        transcript: p.transcript,
        parsedData: {
          amount: p.amount,
          category: "Savings Goal",
          description: p.description,
          currency: p.currency || currency,
          type: "GOAL",
          goalName: p.goalName,
        },
        status: "GOAL_SAVED",
      });
      notifyRefresh();
    } else if (intent === "CLARIFICATION" || p.isMissingDetails) {
      appendBot({
        text: data.message || "请问具体金额和支付账户是什么？",
        transcript: p.transcript,
        parsedData: p,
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
          taxCategory: data.transaction?.taxCategory ?? p.taxCategory ?? null,
          accountId: data.transaction?.accountId ?? p.accountId ?? null,
          toAccountId: data.transaction?.toAccountId ?? p.toAccountId ?? null,
          accountName: p.accountName,
          toAccountName: p.toAccountName,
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
      recordingSecRef.current = 0;
      setRecordingSec(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        recordingSecRef.current += 1;
        setRecordingSec(recordingSecRef.current);
      }, 1000);
    } catch {
      appendBot({
        text: "无法访问麦克风，请检查浏览器权限，或直接使用文字输入。",
        status: "ERROR",
      });
    }
  };

  const stopRecording = (cancel: boolean) => {
    if (!mediaRecorderRef.current || !isRecording) return;
    cancelledRecordingRef.current = cancel;
    mediaRecorderRef.current.stop();
    setIsRecording(false);
    if (timerRef.current) clearInterval(timerRef.current);
    if (cancel) {
      recordingSecRef.current = 0;
      setRecordingSec(0);
    }
  };

  const uploadVoice = async (blob: Blob) => {
    const dur = Math.max(1, recordingSecRef.current);
    recordingSecRef.current = 0;
    setRecordingSec(0);

    if (blob.size > MAX_UPLOAD_BYTES) {
      appendBot({
        text: `语音文件过大 (${(blob.size / (1024 * 1024)).toFixed(1)} MB)，请控制在 3 MB 以内再发送。`,
        status: "ERROR",
      });
      return;
    }

    setMessages((prev) => [
      ...prev,
      { id: makeId(), sender: "user", type: "voice", text: `语音消息 (${dur}s)`, timestamp: nowLabel() },
    ]);
    setIsProcessing(true);
    setProcessingLabel("正在转写并解析语音...");

    const history = messagesRef.current.slice(-6).map((m) => ({
      role: m.sender === "user" ? ("user" as const) : ("assistant" as const),
      text: m.transcript ? `${m.text} (${m.transcript})` : m.text,
    }));

    try {
      const base64Data = await readBlobAsBase64(blob);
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
      handleParseResponse(await safeReadJson(res), res.status);
    } catch {
      setIsProcessing(false);
      appendBot({ text: "语音上传超时，请重试或直接打字告诉我。", status: "ERROR" });
    }
  };

  // --- File / Image / Statement Upload ---
  const processFile = async (file: File) => {
    const mimeType = detectMimeType(file);
    if (!mimeType.startsWith("image/") && file.size > MAX_UPLOAD_BYTES) {
      appendBot({
        text: `文件“${file.name}”体积超过 3 MB 限制，请压缩或拆分对账单后再上传。`,
        status: "ERROR",
      });
      return;
    }

    const sizeStr =
      file.size > 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(file.size / 1024))} KB`;

    setMessages((prev) => [
      ...prev,
      {
        id: makeId(),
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
      const prepared = await compressImageIfNeeded(file, mimeType);
      if (prepared.base64.length * 0.75 > MAX_UPLOAD_BYTES) {
        setIsProcessing(false);
        appendBot({
          text: `图片“${file.name}”压缩后仍超过 3 MB，请裁剪或降低分辨率后重试。`,
          status: "ERROR",
        });
        return;
      }

      const res = await fetch("/api/ai/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ANALYZE",
          fileBase64: prepared.base64,
          mimeType: prepared.mimeType,
          fileName: file.name,
          currency,
        }),
      });
      const data = await safeReadJson(res);
      setIsProcessing(false);

      if (handleAuthExpired(data?.error, res.status)) return;
      if (res.status === 413) {
        appendBot({ text: "文件体积超出服务端限制，请压缩后再上传。", status: "ERROR" });
        return;
      }
      if (!data) {
        appendBot({ text: `服务器返回异常 (HTTP ${res.status})，请重试。`, status: "ERROR" });
        return;
      }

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
      appendBot({ text: `文件解析失败：${err?.message || "网络异常"}`, status: "ERROR" });
    }
  };

  // --- Send Text ---
  const sendText = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isProcessing) return;
    setInput("");

    setMessages((prev) => [
      ...prev,
      { id: makeId(), sender: "user", type: "text", text, timestamp: nowLabel() },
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
        const data = await safeReadJson(res);
        setIsProcessing(false);
        if (handleAuthExpired(data?.error, res.status)) return;
        if (res.ok && data?.success) {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== target.msgId || !m.reconciliationData) return m;
              const ambiguous = [...m.reconciliationData.ambiguous];
              if (ambiguous[target.itemIndex]) {
                ambiguous[target.itemIndex] = { ...ambiguous[target.itemIndex], resolved: true };
              }
              return { ...m, reconciliationData: { ...m.reconciliationData, ambiguous } };
            })
          );
          const tx = data.transaction;
          appendBot({
            text: data.message || `已入账：${tx?.description || text}`,
            transactionId: tx?.id,
            parsedData: tx
              ? {
                  amount: Number(tx.amount) || Number(target.item.amount) || 0,
                  category: tx.category || "Others",
                  description: tx.description || text,
                  currency: tx.currency || target.item.currency || currency,
                  type: tx.type || "EXPENSE",
                }
              : undefined,
            status: "SAVED",
          });
          notifyRefresh();
        } else {
          // Restore clarification state so the user can retry without losing context
          setPendingClarification(target);
          appendBot({ text: `保存失败：${data?.error || "未知错误"}，请重试。`, status: "ERROR" });
        }
      } catch (err: any) {
        setIsProcessing(false);
        setPendingClarification(target);
        appendBot({ text: `保存失败：${err?.message || "网络异常"}，请重试。`, status: "ERROR" });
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
      handleParseResponse(await safeReadJson(res), res.status);
    } catch {
      setIsProcessing(false);
      appendBot({ text: "网络连接稍有延迟，请重试。", status: "ERROR" });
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
      const data = await safeReadJson(res);
      if (handleAuthExpired(data?.error, res.status)) return;
      if (res.ok && data?.success) {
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
        appendBot({
          text: data.message || `已批量补记 ${data.importedCount ?? items.length} 笔账单交易。`,
          status: "SAVED",
        });
        notifyRefresh();
      } else {
        appendBot({ text: data?.error || "批量导入失败，请重试。", status: "ERROR" });
      }
    } catch {
      appendBot({ text: "网络异常，批量导入失败。", status: "ERROR" });
    } finally {
      setBatchImportingId(null);
    }
  }, [batchImportingId, appendBot, handleAuthExpired]);

  const handleImportSingle = useCallback(async (msgId: string, item: any, itemIndex: number) => {
    const key = `${msgId}-${itemIndex}`;
    if (importingSingleKey) return;
    setImportingSingleKey(key);
    try {
      const res = await fetch("/api/ai/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "BATCH_IMPORT", items: [item] }),
      });
      const data = await safeReadJson(res);
      if (handleAuthExpired(data?.error, res.status)) return;
      if (res.ok && data?.success) {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msgId || !m.reconciliationData) return m;
            const missing = [...m.reconciliationData.missing];
            if (missing[itemIndex]) missing[itemIndex] = { ...missing[itemIndex], imported: true };
            return { ...m, reconciliationData: { ...m.reconciliationData, missing } };
          })
        );
        notifyRefresh();
      } else {
        appendBot({ text: data?.error || "补记失败，请重试。", status: "ERROR" });
      }
    } catch {
      appendBot({ text: "网络异常，补记失败。", status: "ERROR" });
    } finally {
      setImportingSingleKey(null);
    }
  }, [importingSingleKey, appendBot, handleAuthExpired]);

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
      const data = await safeReadJson(res);
      if (handleAuthExpired(data?.error, res.status)) return;
      if (res.ok && data?.success) {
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
        appendBot({ text: data?.error || "更新金额失败，请重试。", status: "ERROR" });
      }
    } catch {
      appendBot({ text: "网络异常，更新金额失败。", status: "ERROR" });
    } finally {
      setSyncingKey(null);
    }
  }, [syncingKey, appendBot, handleAuthExpired]);

  // --- Inline edit for any saved transaction card (single or MULTI batch item) ---
  const openInlineEdit = (params: {
    key: string;
    msgId: string;
    batchItemId?: string;
    transactionId: string;
    type?: string;
    amount: number;
    category: string;
    description: string;
    taxCategory?: string | null;
    accountId?: string | null;
    toAccountId?: string | null;
    accountName?: string | null;
    toAccountName?: string | null;
  }) => {
    const resolvedAccountId =
      params.accountId ||
      (params.accountName ? accounts.find((a) => a.name === params.accountName)?.id : "") ||
      "";
    const resolvedToAccountId =
      params.toAccountId ||
      (params.toAccountName ? accounts.find((a) => a.name === params.toAccountName)?.id : "") ||
      "";
    setEditingTx({
      key: params.key,
      msgId: params.msgId,
      batchItemId: params.batchItemId,
      transactionId: params.transactionId,
      type: params.type || "EXPENSE",
      amount: String(params.amount),
      category: params.category || "Other",
      description: params.description || "",
      taxCategory: params.taxCategory || "",
      accountId: resolvedAccountId,
      toAccountId: resolvedToAccountId,
      saveAsRule: false,
      saving: false,
      error: "",
    });
  };

  const handleSaveInlineEdit = async () => {
    if (!editingTx || editingTx.saving) return;
    const numAmt = Number(editingTx.amount);
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setEditingTx((s) => (s ? { ...s, error: "请输入大于 0 的有效金额" } : null));
      return;
    }
    if (
      editingTx.type === "TRANSFER" &&
      (!editingTx.accountId || !editingTx.toAccountId || editingTx.accountId === editingTx.toAccountId)
    ) {
      setEditingTx((s) => (s ? { ...s, error: "转账必须选择两个不同的账户" } : null));
      return;
    }

    setEditingTx((s) => (s ? { ...s, saving: true, error: "" } : null));
    try {
      const res = await fetch("/api/finance/transactions", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingTx.transactionId,
          amount: numAmt,
          type: editingTx.type,
          category: editingTx.type === "TRANSFER" ? "Transfer" : editingTx.category,
          description: editingTx.description.trim() || editingTx.category,
          taxCategory: editingTx.type === "EXPENSE" ? editingTx.taxCategory || null : null,
          accountId: editingTx.accountId || null,
          toAccountId: editingTx.type === "TRANSFER" ? editingTx.toAccountId || null : null,
        }),
      });
      const data = await safeReadJson(res);
      if (handleAuthExpired(data?.error, res.status)) return;
      if (!res.ok || !data?.success) {
        setEditingTx((s) => (s ? { ...s, saving: false, error: data?.error || "保存失败，请重试" } : null));
        return;
      }

      const accName = accounts.find((a) => a.id === editingTx.accountId)?.name || null;
      const toAccName =
        editingTx.type === "TRANSFER"
          ? accounts.find((a) => a.id === editingTx.toAccountId)?.name || null
          : null;
      const finalCategory = editingTx.type === "TRANSFER" ? "Transfer" : editingTx.category;
      const finalDesc = editingTx.description.trim() || finalCategory;
      const finalTax = editingTx.type === "EXPENSE" ? editingTx.taxCategory || null : null;

      if (editingTx.saveAsRule && editingTx.type !== "TRANSFER" && finalDesc.length >= 2) {
        await fetch("/api/finance/rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            keyword: finalDesc,
            category: finalCategory,
            accountId: editingTx.accountId || null,
            taxCategory: finalTax,
          }),
        }).catch(() => {});
      }

      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== editingTx.msgId) return m;
          if (editingTx.batchItemId && m.batchResults) {
            return {
              ...m,
              batchResults: m.batchResults.map((b) =>
                b.id === editingTx.batchItemId && b.parsed
                  ? {
                      ...b,
                      parsed: {
                        ...b.parsed,
                        amount: numAmt,
                        category: finalCategory,
                        description: finalDesc,
                        taxCategory: finalTax,
                        accountId: editingTx.accountId || null,
                        toAccountId: editingTx.type === "TRANSFER" ? editingTx.toAccountId || null : null,
                        accountName: accName,
                        toAccountName: toAccName,
                      },
                    }
                  : b
              ),
            };
          }
          if (m.parsedData) {
            return {
              ...m,
              status: "UPDATED",
              parsedData: {
                ...m.parsedData,
                amount: numAmt,
                category: finalCategory,
                description: finalDesc,
                taxCategory: finalTax,
                accountId: editingTx.accountId || null,
                toAccountId: editingTx.type === "TRANSFER" ? editingTx.toAccountId || null : null,
                accountName: accName,
                toAccountName: toAccName,
              },
            };
          }
          return m;
        })
      );

      setEditingTx(null);
      notifyRefresh();
    } catch {
      setEditingTx((s) => (s ? { ...s, saving: false, error: "网络异常，请重试" } : null));
    }
  };

  // --- Undo individual item inside a MULTI batch ---
  const handleUndoBatchItem = async (
    msgId: string,
    item: BatchResultItem
  ) => {
    const targetId = item.transactionId || item.todoId || item.noteId || item.iouId;
    if (!targetId || cancellingId) return;
    const key = `${msgId}:${item.id}`;
    setCancellingId(key);
    try {
      const endpoint = item.transactionId
        ? `/api/finance/transactions?id=${targetId}`
        : item.todoId
        ? `/api/todos?id=${targetId}`
        : item.iouId
        ? `/api/finance/iou?id=${targetId}`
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
      } else {
        const errData = await safeReadJson(res);
        if (!handleAuthExpired(errData?.error, res.status)) {
          appendBot({ text: errData?.error || "撤销失败，该记录可能已被删除。", status: "ERROR" });
        }
      }
    } catch {
      appendBot({ text: "网络异常，撤销失败。", status: "ERROR" });
    } finally {
      setCancellingId(null);
    }
  };

  // --- Undo / Delete saved item ---
  const handleUndoItem = async (
    msgId: string,
    kind: "TRANSACTION" | "TODO" | "NOTE" | "IOU",
    targetId?: string
  ) => {
    if (!targetId || cancellingId) return;
    setCancellingId(msgId);
    try {
      const endpoint =
        kind === "TRANSACTION"
          ? `/api/finance/transactions?id=${targetId}`
          : kind === "TODO"
          ? `/api/todos?id=${targetId}`
          : kind === "IOU"
          ? `/api/finance/iou?id=${targetId}`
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
                      : kind === "IOU"
                      ? "已删除该条借还记录"
                      : "已删除该便签",
                }
              : m
          )
        );
        notifyRefresh();
      } else {
        const errData = await safeReadJson(res);
        if (!handleAuthExpired(errData?.error, res.status)) {
          appendBot({ text: errData?.error || "撤销失败，该记录可能已被删除。", status: "ERROR" });
        }
      }
    } catch {
      appendBot({ text: "网络异常，撤销失败。", status: "ERROR" });
    } finally {
      setCancellingId(null);
    }
  };

  // --- Manual amount fallback ---
  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(manualModal.amount);
    if (!manualModal.amount || !Number.isFinite(num) || num <= 0) {
      setManualModal((s) => ({ ...s, error: "请输入大于 0 的有效金额" }));
      return;
    }

    setManualModal((s) => ({ ...s, saving: true, error: "" }));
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
      const data = await safeReadJson(res);
      if (res.ok) {
        setManualModal({ open: false, desc: "", amount: "", category: "Food & Dining", saving: false, error: "" });
        appendBot({
          text: `已手动补录 ${formatCurrency(num, currency)}`,
          transactionId: data?.transaction?.id,
          parsedData: { amount: num, category: manualModal.category, description: desc, currency, type: "EXPENSE" },
          status: "SAVED",
        });
        notifyRefresh();
      } else {
        setManualModal((s) => ({ ...s, saving: false, error: data?.error || "保存失败，请重试" }));
      }
    } catch {
      setManualModal((s) => ({ ...s, saving: false, error: "网络异常，保存失败" }));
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
                try {
                  sessionStorage.removeItem(CHAT_STORAGE_KEY);
                } catch {}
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
                          <span className="text-slate-400">
                            {msg.parsedData.type === "INCOME"
                              ? "收入金额"
                              : msg.parsedData.type === "TRANSFER"
                              ? "转账金额"
                              : "支出金额"}
                          </span>
                          <span
                            className={`text-base font-bold tabular-nums ${
                              msg.parsedData.type === "INCOME"
                                ? "text-emerald-400"
                                : msg.parsedData.type === "TRANSFER"
                                ? "text-cyan-400"
                                : "text-white"
                            }`}
                          >
                            {msg.parsedData.type === "INCOME" ? "+" : msg.parsedData.type === "EXPENSE" ? "-" : ""}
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
                        {msg.parsedData.taxCategory && (
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                            <span className="text-slate-400">LHDN 减免</span>
                            <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                              {msg.parsedData.taxCategory}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                          <span className="text-slate-400">账户</span>
                          <span
                            className={
                              msg.parsedData.accountName || msg.parsedData.toAccountName
                                ? "text-blue-300 font-medium"
                                : "text-slate-500"
                            }
                          >
                            {msg.parsedData.type === "TRANSFER" &&
                            (msg.parsedData.accountName || msg.parsedData.toAccountName)
                              ? `${msg.parsedData.accountName || "?"} → ${msg.parsedData.toAccountName || "?"}`
                              : msg.parsedData.accountName || "未指定"}
                          </span>
                        </div>
                      </div>

                      {msg.transcript && (
                        <p className="text-[11px] text-slate-400 italic">语音识别：“{msg.transcript}”</p>
                      )}

                      {editingTx?.key === msg.id ? (
                        <div className="rounded-xl bg-[#090d16] p-3 border border-blue-500/40 space-y-2 text-xs">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">金额</label>
                              <input
                                type="number"
                                step="0.01"
                                value={editingTx.amount}
                                onChange={(e) => setEditingTx((s) => (s ? { ...s, amount: e.target.value } : null))}
                                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs font-bold text-white"
                              />
                            </div>
                            {editingTx.type !== "TRANSFER" && (
                              <div>
                                <label className="block text-[10px] text-slate-400 mb-1">分类</label>
                                <select
                                  value={editingTx.category}
                                  onChange={(e) => setEditingTx((s) => (s ? { ...s, category: e.target.value } : null))}
                                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2 py-1.5 text-xs text-white"
                                >
                                  {Object.keys(CATEGORY_DEFINITIONS).map((cat) => (
                                    <option key={cat} value={cat}>{cat}</option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">说明</label>
                            <input
                              type="text"
                              value={editingTx.description}
                              onChange={(e) => setEditingTx((s) => (s ? { ...s, description: e.target.value } : null))}
                              className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-white"
                            />
                          </div>
                          <div className={`grid gap-2 ${editingTx.type === "TRANSFER" ? "grid-cols-2" : "grid-cols-1"}`}>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">
                                {editingTx.type === "TRANSFER" ? "转出账户" : "账户"}
                              </label>
                              <select
                                value={editingTx.accountId}
                                onChange={(e) => setEditingTx((s) => (s ? { ...s, accountId: e.target.value } : null))}
                                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2 py-1.5 text-xs text-white"
                              >
                                <option value="">未指定</option>
                                {accounts.map((a) => (
                                  <option key={a.id} value={a.id}>{a.name}</option>
                                ))}
                              </select>
                            </div>
                            {editingTx.type === "TRANSFER" && (
                              <div>
                                <label className="block text-[10px] text-slate-400 mb-1">转入账户</label>
                                <select
                                  value={editingTx.toAccountId}
                                  onChange={(e) => setEditingTx((s) => (s ? { ...s, toAccountId: e.target.value } : null))}
                                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2 py-1.5 text-xs text-white"
                                >
                                  <option value="">选择目标账户</option>
                                  {accounts.map((a) => (
                                    <option key={a.id} value={a.id}>{a.name}</option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                          {editingTx.type === "EXPENSE" && (
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">LHDN 报税减免（可选）</label>
                              <select
                                value={editingTx.taxCategory}
                                onChange={(e) => setEditingTx((s) => (s ? { ...s, taxCategory: e.target.value } : null))}
                                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-2.5 py-1.5 text-xs text-white"
                              >
                                <option value="">不打标</option>
                                {LHDN_TAX_CATEGORIES.map((tc) => (
                                  <option key={tc.code} value={tc.code}>
                                    {tc.code} — {tc.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                          {editingTx.type !== "TRANSFER" && editingTx.description.trim().length >= 2 && (
                            <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none pt-0.5">
                              <input
                                type="checkbox"
                                checked={editingTx.saveAsRule}
                                onChange={(e) =>
                                  setEditingTx((s) => (s ? { ...s, saveAsRule: e.target.checked } : null))
                                }
                              />
                              <span>
                                记住此商户规则（下次自动归类「{editingTx.description.trim().slice(0, 18)}」）
                              </span>
                            </label>
                          )}
                          {editingTx.error && (
                            <p className="text-[10px] text-rose-400">{editingTx.error}</p>
                          )}
                          <div className="flex items-center justify-end gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setEditingTx(null)}
                              className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] text-slate-300"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveInlineEdit}
                              disabled={editingTx.saving}
                              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-500 px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              <span>{editingTx.saving ? "保存中..." : "保存"}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                          <Link href="/transactions" className="text-[11px] font-semibold text-blue-400 hover:underline flex items-center gap-1">
                            <span>查看明细</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                          {msg.transactionId && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  openInlineEdit({
                                    key: msg.id,
                                    msgId: msg.id,
                                    transactionId: msg.transactionId!,
                                    type: msg.parsedData?.type,
                                    amount: msg.parsedData?.amount || 0,
                                    category: msg.parsedData?.category || "Other",
                                    description: msg.parsedData?.description || "",
                                    taxCategory: msg.parsedData?.taxCategory,
                                    accountId: msg.parsedData?.accountId,
                                    toAccountId: msg.parsedData?.toAccountId,
                                    accountName: msg.parsedData?.accountName,
                                    toAccountName: msg.parsedData?.toAccountName,
                                  })
                                }
                                className="flex items-center gap-1 rounded-md bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 px-2 py-0.5 text-[10px] font-semibold text-blue-300"
                              >
                                <Pencil className="h-2.5 w-2.5" />
                                <span>微调</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUndoItem(msg.id, "TRANSACTION", msg.transactionId)}
                                disabled={cancellingId === msg.id}
                                className="flex items-center gap-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 px-2 py-0.5 text-[10px] font-semibold text-rose-300"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                                <span>{cancellingId === msg.id ? "撤销中..." : "撤销"}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Bot: IOU or Savings Goal Saved */}
                  {!isUser && (msg.status === "IOU_SAVED" || msg.status === "GOAL_SAVED") && (
                    <div className="space-y-2">
                      <div className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{msg.status === "IOU_SAVED" ? "已记录 AA / 借还" : "已更新存钱罐"}</span>
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">{msg.text}</p>
                      {msg.transcript && (
                        <p className="text-[11px] text-slate-400 italic">语音识别：“{msg.transcript}”</p>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                        <Link href="/accounts" className="text-[11px] font-semibold text-emerald-400 hover:underline flex items-center gap-1">
                          <span>前往账户 / 存钱罐 / IOU</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                        {msg.status === "IOU_SAVED" && msg.iouId && (
                          <button
                            type="button"
                            onClick={() => handleUndoItem(msg.id, "IOU", msg.iouId)}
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
                            desc: msg.transcript || msg.parsedData?.description || "",
                            amount: "",
                            category: msg.parsedData?.category || "Food & Dining",
                            saving: false,
                            error: "",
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
                      currency={currency}
                      data={msg.reconciliationData}
                      isBatchImporting={batchImportingId === msg.id}
                      importingSingleKey={importingSingleKey}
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
                          const isTodo = item.intent === "TODO";
                          const isNote = item.intent === "NOTE";
                          const isIou = item.intent === "IOU";
                          const isGoal = item.intent === "GOAL_CONTRIBUTE";
                          const isQuery = item.intent === "DATA_QUERY";
                          const isClarify = item.intent === "CLARIFICATION";
                          const isCancel = item.intent === "CANCEL";
                          const isTx =
                            !isTodo &&
                            !isNote &&
                            !isIou &&
                            !isGoal &&
                            !isQuery &&
                            !isClarify &&
                            !isCancel &&
                            (Boolean(item.transactionId) || (item.parsed?.amount ?? 0) > 0);
                          const undoKey = `${msg.id}:${item.id}`;
                          const canUndo =
                            Boolean(item.transactionId || item.todoId || item.noteId || item.iouId) && !item.cancelled;

                          const badge = isTodo
                            ? { text: "待办", cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" }
                            : isNote
                            ? { text: "便签", cls: "bg-sky-500/15 text-sky-300 border-sky-500/30" }
                            : isIou
                            ? { text: "借还", cls: "bg-purple-500/15 text-purple-300 border-purple-500/30" }
                            : isGoal
                            ? { text: "存钱罐", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" }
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
                                      : isIou || isGoal
                                      ? item.message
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
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                                    <span className="truncate">
                                      {item.parsed.category}
                                      {item.parsed.type === "TRANSFER" && (item.parsed.accountName || item.parsed.toAccountName)
                                        ? ` · ${item.parsed.accountName || "?"} → ${item.parsed.toAccountName || "?"}`
                                        : item.parsed.accountName
                                        ? ` · ${item.parsed.accountName}`
                                        : ""}
                                    </span>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {canUndo && item.transactionId && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openInlineEdit({
                                              key: undoKey,
                                              msgId: msg.id,
                                              batchItemId: item.id,
                                              transactionId: item.transactionId!,
                                              type: item.parsed?.type,
                                              amount: item.parsed?.amount || 0,
                                              category: item.parsed?.category || "Other",
                                              description: item.parsed?.description || "",
                                              taxCategory: item.parsed?.taxCategory,
                                              accountId: item.parsed?.accountId,
                                              toAccountId: item.parsed?.toAccountId,
                                              accountName: item.parsed?.accountName,
                                              toAccountName: item.parsed?.toAccountName,
                                            })
                                          }
                                          className="flex items-center gap-0.5 text-[10px] text-blue-400 hover:text-blue-300"
                                        >
                                          <Pencil className="h-2.5 w-2.5" />
                                          <span>微调</span>
                                        </button>
                                      )}
                                      {canUndo && (
                                        <button
                                          type="button"
                                          onClick={() => handleUndoBatchItem(msg.id, item)}
                                          disabled={cancellingId === undoKey}
                                          className="flex items-center gap-0.5 text-[10px] text-rose-400 hover:text-rose-300"
                                        >
                                          <Trash2 className="h-2.5 w-2.5" />
                                          <span>{cancellingId === undoKey ? "撤销中" : "撤销"}</span>
                                        </button>
                                      )}
                                      {item.cancelled && <span className="text-[10px] text-rose-400">已撤销</span>}
                                    </div>
                                  </div>

                                  {editingTx?.key === undoKey && (
                                    <div className="rounded-lg bg-[#111827] p-2.5 border border-blue-500/40 space-y-2 text-[11px]">
                                      <div className="grid grid-cols-2 gap-1.5">
                                        <input
                                          type="number"
                                          step="0.01"
                                          value={editingTx.amount}
                                          onChange={(e) => setEditingTx((s) => (s ? { ...s, amount: e.target.value } : null))}
                                          placeholder="金额"
                                          className="rounded border border-slate-700 bg-[#090d16] px-2 py-1 text-white font-bold"
                                        />
                                        {editingTx.type !== "TRANSFER" && (
                                          <select
                                            value={editingTx.category}
                                            onChange={(e) => setEditingTx((s) => (s ? { ...s, category: e.target.value } : null))}
                                            className="rounded border border-slate-700 bg-[#090d16] px-1.5 py-1 text-white"
                                          >
                                            {Object.keys(CATEGORY_DEFINITIONS).map((cat) => (
                                              <option key={cat} value={cat}>{cat}</option>
                                            ))}
                                          </select>
                                        )}
                                      </div>
                                      <div className="grid grid-cols-2 gap-1.5">
                                        <input
                                          type="text"
                                          value={editingTx.description}
                                          onChange={(e) => setEditingTx((s) => (s ? { ...s, description: e.target.value } : null))}
                                          placeholder="说明"
                                          className="rounded border border-slate-700 bg-[#090d16] px-2 py-1 text-white"
                                        />
                                        <select
                                          value={editingTx.accountId}
                                          onChange={(e) => setEditingTx((s) => (s ? { ...s, accountId: e.target.value } : null))}
                                          className="rounded border border-slate-700 bg-[#090d16] px-1.5 py-1 text-white"
                                        >
                                          <option value="">账户未指定</option>
                                          {accounts.map((a) => (
                                            <option key={a.id} value={a.id}>{a.name}</option>
                                          ))}
                                        </select>
                                      </div>
                                      {editingTx.error && <p className="text-[10px] text-rose-400">{editingTx.error}</p>}
                                      <div className="flex justify-end gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setEditingTx(null)}
                                          className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300"
                                        >
                                          取消
                                        </button>
                                        <button
                                          type="button"
                                          onClick={handleSaveInlineEdit}
                                          disabled={editingTx.saving}
                                          className="rounded bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white disabled:opacity-50"
                                        >
                                          {editingTx.saving ? "保存中" : "保存"}
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}

                              {(isIou || isGoal) && (
                                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                                  <Link href="/accounts" className="text-emerald-400 hover:underline">
                                    查看账户 / 存钱罐 / IOU ↗
                                  </Link>
                                  {canUndo && item.iouId && (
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
                                        error: "",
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
                    msg.status !== "IOU_SAVED" &&
                    msg.status !== "GOAL_SAVED" &&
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
                说明交易：{pendingClarification.item.description || pendingClarification.item.rawNarration} (
                {formatCurrency(
                  Number(pendingClarification.item.amount) || 0,
                  pendingClarification.item.currency || currency
                )}
                )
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
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  sendText();
                }
              }}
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
              {manualModal.error && (
                <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                  {manualModal.error}
                </p>
              )}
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
