import { GoogleGenerativeAI } from "@google/generative-ai";
import { AIParsedExpense } from "./types";
import { CATEGORY_DEFINITIONS } from "./category-meta";
import { DEFAULT_CURRENCY, VALID_TAX_CATEGORY_CODES } from "./constants";
import { getMytTodayString } from "./date-utils";

export interface OCRReceiptResult {
  merchant: string;
  totalAmount: number;
  currency: string;
  date: string;
  category: string;
  items: Array<{ name: string; price: number; quantity?: number }>;
  tax?: number;
  notes?: string;
}

const STANDARD_CATEGORIES = Object.keys(CATEGORY_DEFINITIONS);

export function getTodayDateString(): string {
  return getMytTodayString();
}

export function cleanJsonText(raw: string): string {
  let cleaned = (raw || "").trim();
  const jsonBlockMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (jsonBlockMatch && jsonBlockMatch[1]) {
    cleaned = jsonBlockMatch[1].trim();
  }
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.substring(firstBrace, lastBrace + 1).trim();
  }
  return cleaned;
}

/**
 * Robust JSON parser that handles truncated or slightly malformed JSON from LLMs.
 * If generation was cut off, it recovers all complete items in the array.
 */
export function repairAndParseJson<T = any>(raw: string): T {
  const text = (raw || "").trim();
  const cleaned = cleanJsonText(text);

  // 1. Try direct parse
  try {
    return JSON.parse(cleaned);
  } catch {}

  try {
    return JSON.parse(text);
  } catch {}

  // Helper: close any open string/object/array using an exact LIFO stack
  const closeWithStack = (src: string): string => {
    let candidate = src.trim();
    if (candidate.startsWith("```json")) candidate = candidate.substring(7).trim();
    else if (candidate.startsWith("```")) candidate = candidate.substring(3).trim();

    const firstBrace = candidate.indexOf("{");
    if (firstBrace !== -1) {
      candidate = candidate.substring(firstBrace);
    }

    let inString = false;
    let escapes = 0;
    const stack: string[] = [];

    for (let i = 0; i < candidate.length; i++) {
      const ch = candidate[i];
      if (ch === "\\" && inString) {
        escapes++;
        continue;
      }
      if (ch === '"' && escapes % 2 === 0) {
        inString = !inString;
      }
      escapes = 0;
      if (!inString) {
        if (ch === "[") stack.push("]");
        else if (ch === "{") stack.push("}");
        else if ((ch === "]" || ch === "}") && stack[stack.length - 1] === ch) {
          stack.pop();
        }
      }
    }

    if (inString) {
      if (escapes % 2 === 1) candidate = candidate.slice(0, -1);
      candidate += '"';
    }
    candidate = candidate.replace(/,\s*$/, "");
    while (stack.length > 0) {
      candidate += stack.pop();
    }
    return candidate;
  };

  // 2a. Try closing truncated JSON directly (handles mid-string/first-object cutoff)
  try {
    return JSON.parse(closeWithStack(cleaned));
  } catch {}

  // 2b. Repair truncated JSON by rolling back to the last complete `}`
  const lastBrace = text.lastIndexOf("}");
  if (lastBrace !== -1) {
    try {
      return JSON.parse(closeWithStack(text.substring(0, lastBrace + 1)));
    } catch {}
  }

  // 3. Fallback: Extract all valid transaction objects via regex
  const txMatches = text.match(/\{[^{}]*"date"[^{}]*"amount"[^{}]*\}/g);
  if (txMatches && txMatches.length > 0) {
    const transactions = [];
    for (const match of txMatches) {
      try {
        transactions.push(JSON.parse(match));
      } catch {}
    }
    if (transactions.length > 0) {
      return {
        bankName: "Statement",
        transactions,
      } as any;
    }
  }

  return JSON.parse(cleaned);
}

// Dynamic in-memory set to permanently blacklist models that return 404 / no longer available
const dynamicDeprecatedModels = new Set<string>();

// Check if a model is genuinely retired/deprecated (keep active gemini-2.5-* and gemini-3-*!)
export function isModelDeprecated(name: string): boolean {
  if (!name) return true;
  const clean = name.replace(/^models\//, "").toLowerCase();
  if (dynamicDeprecatedModels.has(clean) || dynamicDeprecatedModels.has(name.toLowerCase())) return true;
  return (
    clean.startsWith("gemini-1.0") ||
    clean.startsWith("gemini-1.5") ||
    clean === "gemini-pro" ||
    clean === "gemini-pro-vision" ||
    clean.includes("bison")
  );
}

// Verified active Google Gemini API models (fast Flash first for $10 credit & Free Tier efficiency)
export const CANDIDATE_MODELS = [
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-3-flash-preview",
  "gemini-3.1-pro-preview",
];

export interface GeminiCreditUsageStats {
  month: string; // e.g. "2026-11"
  monthlyCreditLimitUsd: number;
  estimatedSpendUsd: number;
  remainingCreditUsd: number;
  totalCalls: number;
  totalPromptTokens: number;
  totalCandidateTokens: number;
  lastModelUsed: string;
  lastCallAt: string;
}

function getCurrentMonthKey(): string {
  return getTodayDateString().slice(0, 7);
}

let inMemoryUsage: GeminiCreditUsageStats = {
  month: getCurrentMonthKey(),
  monthlyCreditLimitUsd: 10.0,
  estimatedSpendUsd: 0,
  remainingCreditUsd: 10.0,
  totalCalls: 0,
  totalPromptTokens: 0,
  totalCandidateTokens: 0,
  lastModelUsed: "gemini-2.5-flash",
  lastCallAt: new Date().toISOString(),
};

export function estimateCallCostUsd(
  modelName: string,
  promptTokens: number,
  candidateTokens: number
): number {
  const isPro = modelName.toLowerCase().includes("pro");
  const inputRatePerM = isPro ? 1.25 : 0.15;
  const outputRatePerM = isPro ? 5.0 : 0.60;
  const cost = (promptTokens / 1_000_000) * inputRatePerM + (candidateTokens / 1_000_000) * outputRatePerM;
  return Number(Math.max(cost, 0.00001).toFixed(6));
}

export function getInMemoryCreditUsage(): GeminiCreditUsageStats {
  const curMonth = getCurrentMonthKey();
  if (inMemoryUsage.month !== curMonth) {
    inMemoryUsage = {
      month: curMonth,
      monthlyCreditLimitUsd: 10.0,
      estimatedSpendUsd: 0,
      remainingCreditUsd: 10.0,
      totalCalls: 0,
      totalPromptTokens: 0,
      totalCandidateTokens: 0,
      lastModelUsed: inMemoryUsage.lastModelUsed,
      lastCallAt: new Date().toISOString(),
    };
  }
  return inMemoryUsage;
}

export async function getPersistedCreditUsage(): Promise<GeminiCreditUsageStats> {
  const fallback = getInMemoryCreditUsage();
  if (!process.env.DATABASE_URL) return fallback;
  try {
    const { db } = await import("@/lib/db");
    const row = await db.aiUsage.findUnique({ where: { month: fallback.month } });
    if (!row) return fallback;
    const spend = Number(row.estimatedCostUsd.toString());
    const safeSpend = Number.isFinite(spend) ? Number(spend.toFixed(5)) : 0;
    return {
      month: row.month,
      monthlyCreditLimitUsd: 10.0,
      estimatedSpendUsd: safeSpend,
      remainingCreditUsd: Number(Math.max(0, 10.0 - safeSpend).toFixed(4)),
      totalCalls: row.callCount,
      totalPromptTokens: row.promptTokens,
      totalCandidateTokens: row.outputTokens,
      lastModelUsed: row.lastModel || fallback.lastModelUsed,
      lastCallAt: row.updatedAt.toISOString(),
    };
  } catch {
    return fallback;
  }
}

export function recordGeminiTokenUsage(
  modelName: string,
  promptTokens = 450,
  candidateTokens = 200
): GeminiCreditUsageStats {
  const stats = getInMemoryCreditUsage();
  const cost = estimateCallCostUsd(modelName, promptTokens, candidateTokens);
  stats.totalCalls += 1;
  stats.totalPromptTokens += promptTokens;
  stats.totalCandidateTokens += candidateTokens;
  stats.estimatedSpendUsd = Number((stats.estimatedSpendUsd + cost).toFixed(5));
  stats.remainingCreditUsd = Number(Math.max(0, stats.monthlyCreditLimitUsd - stats.estimatedSpendUsd).toFixed(4));
  stats.lastModelUsed = modelName;
  stats.lastCallAt = new Date().toISOString();

  // Persist atomically to PostgreSQL AiUsage so counts survive Vercel cold starts
  if (process.env.DATABASE_URL) {
    const monthKey = stats.month;
    void import("@/lib/db")
      .then(({ db }) =>
        db.aiUsage.upsert({
          where: { month: monthKey },
          create: {
            month: monthKey,
            callCount: 1,
            promptTokens,
            outputTokens: candidateTokens,
            estimatedCostUsd: cost,
            lastModel: modelName,
          },
          update: {
            callCount: { increment: 1 },
            promptTokens: { increment: promptTokens },
            outputTokens: { increment: candidateTokens },
            estimatedCostUsd: { increment: cost },
            lastModel: modelName,
          },
        })
      )
      .catch(() => {});
  }

  return stats;
}

// In-memory cache for the resolved model per API key (1 hour TTL, max 50 keys)
const MODEL_CACHE_MAX = 50;
const modelCache = new Map<string, { model: string; timestamp: number }>();

function setCachedModel(apiKey: string, model: string) {
  if (modelCache.size >= MODEL_CACHE_MAX) {
    // Evict the oldest entry (Map preserves insertion order)
    const oldestKey = modelCache.keys().next().value;
    if (oldestKey !== undefined) modelCache.delete(oldestKey);
  }
  modelCache.set(apiKey, { model, timestamp: Date.now() });
}

/**
 * Dynamically resolves the best supported Gemini model for the given API key.
 * Queries Google's ListModels endpoint first; filters out any retired/deprecated models.
 */
export async function resolveWorkingModel(apiKey: string): Promise<string> {
  const cached = modelCache.get(apiKey);
  if (cached && !isModelDeprecated(cached.model) && Date.now() - cached.timestamp < 60 * 60 * 1000) {
    return cached.model;
  }

  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.models)) {
        // Filter models that support generateContent AND are strictly NOT deprecated/shut down
        const availableModels: string[] = data.models
          .filter((m: any) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes("generateContent")
          )
          .map((m: any) => (m.name || "").replace(/^models\//, ""))
          .filter((name: string) => !isModelDeprecated(name));

        // 1. Match against prioritized candidate models
        for (const candidate of CANDIDATE_MODELS) {
          if (availableModels.includes(candidate)) {
            setCachedModel(apiKey, candidate);
            console.log(`[Gemini] Discovered available model from API: ${candidate}`);
            return candidate;
          }
        }

        // 2. Try any available active flash model (excluding deprecated)
        const anyFlash = availableModels.find((m) => m.toLowerCase().includes("flash"));
        if (anyFlash) {
          setCachedModel(apiKey, anyFlash);
          console.log(`[Gemini] Selected available flash model: ${anyFlash}`);
          return anyFlash;
        }

        // 3. Fallback to any active non-deprecated model that supports generateContent
        if (availableModels.length > 0) {
          setCachedModel(apiKey, availableModels[0]);
          console.log(`[Gemini] Falling back to available model: ${availableModels[0]}`);
          return availableModels[0];
        }
      }
    } else {
      console.warn(`[Gemini] Model listing request returned status ${res.status}`);
    }
  } catch (err) {
    console.warn("[Gemini] Unable to fetch model list from Google API, using default fallback:", err);
  }

  return "gemini-2.5-flash";
}

/**
 * Executes a Gemini model.generateContent call with bounded failover and clean timeout cleanup.
 */
export async function generateContentWithFallback(
  genAI: GoogleGenerativeAI,
  apiKey: string,
  contents: any,
  generationConfig?: any,
  options?: { skipUsageRecord?: boolean }
) {
  const resolvedModel = await resolveWorkingModel(apiKey);

  // Cap failover to 3 models so worst-case latency never explodes past Vercel limits
  const fullQueue = [
    resolvedModel,
    ...CANDIDATE_MODELS.filter((m) => m !== resolvedModel),
  ].filter((m) => !isModelDeprecated(m));
  const trialQueue = fullQueue.slice(0, 3);

  let lastError: any = null;

  for (const modelName of trialQueue) {
    if (isModelDeprecated(modelName)) continue;

    const { timeoutMs: customTimeout, ...cleanConfig } = generationConfig || {};
    const mergedConfig = {
      ...cleanConfig,
      maxOutputTokens: cleanConfig?.maxOutputTokens || 1024,
    };
    const timeoutMs = customTimeout || 12000;

    const runWithTimeout = async (targetModel: any) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return (await Promise.race([
          targetModel.generateContent(contents),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Timeout: Gemini model '${modelName}' exceeded ${timeoutMs / 1000}s`)),
              timeoutMs
            );
            (timer as any).unref?.();
          }),
        ])) as any;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const recordResult = (res: any) => {
      setCachedModel(apiKey, modelName);
      res.model = modelName;
      if (!options?.skipUsageRecord) {
        try {
          const usageMeta = res?.response?.usageMetadata;
          recordGeminiTokenUsage(
            modelName,
            Number(usageMeta?.promptTokenCount) || 500,
            Number(usageMeta?.candidatesTokenCount) || 220
          );
        } catch {}
      }
      return res;
    };

    try {
      const model = genAI.getGenerativeModel({ model: modelName, generationConfig: mergedConfig });
      return recordResult(await runWithTimeout(model));
    } catch (err: any) {
      lastError = err;
      const errMsg = (err?.message || String(err)).toLowerCase();

      if (errMsg.includes("the document has no pages") || errMsg.includes("has no pages")) {
        throw new Error(
          "🔒 无法读取该 PDF 账单的页面内容（可能是加密/带密码保护的 PDF）。建议截屏流水图片直接发送，或在浏览器打印另存为无密码 PDF 后再上传。"
        );
      }

      // Retry without responseMimeType BEFORE ever blacklisting
      if (errMsg.includes("400") && errMsg.includes("invalid argument") && mergedConfig?.responseMimeType) {
        try {
          const { responseMimeType: _, ...noMimeConfig } = mergedConfig;
          const retryModel = genAI.getGenerativeModel({ model: modelName, generationConfig: noMimeConfig });
          return recordResult(await runWithTimeout(retryModel));
        } catch {
          // Fall through to candidate failover
        }
      }

      // Only permanently blacklist genuinely missing/unsupported models (never generic 400 user-input errors)
      if (
        errMsg.includes("404") ||
        errMsg.includes("no longer available") ||
        errMsg.includes("not found") ||
        errMsg.includes("is not supported for generatecontent")
      ) {
        dynamicDeprecatedModels.add(modelName.toLowerCase());
        modelCache.delete(apiKey);
      }

      const isRetryableError =
        errMsg.includes("timeout") ||
        errMsg.includes("404") ||
        errMsg.includes("not found") ||
        errMsg.includes("no longer available") ||
        errMsg.includes("is not supported for generatecontent") ||
        errMsg.includes("503") ||
        errMsg.includes("429");

      if (isRetryableError) {
        console.warn(`[Gemini Fallback] Model '${modelName}' failed (${errMsg}), trying next candidate...`);
        continue;
      }

      throw err;
    }
  }

  const detailedError = new Error(
    `Failed to generate content: None of the candidate Gemini models (${trialQueue.join(
      ", "
    )}) replied in time. Original error: ${lastError?.message || lastError}`
  );
  (detailedError as any).originalError = lastError;
  throw detailedError;
}

export interface SmartAccountInfo {
  id: string;
  name: string;
  type?: string;
}

function buildOmniParseRules(
  today: string,
  defaultCurrency: string,
  accounts: SmartAccountInfo[],
  conversationHistory: Array<{ role: "user" | "assistant"; text: string }>,
  isAudio: boolean
): string {
  const accountListStr =
    accounts.length > 0
      ? accounts.map((a) => `- ID: "${a.id}", Name: "${a.name}" (Type: ${a.type || "ACCOUNT"})`).join("\n")
      : "None configured";

  const historyStr =
    conversationHistory.length > 0
      ? conversationHistory
          .slice(-6)
          .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
          .join("\n")
      : "None";

  return `Current Date: ${today}
Default Currency: ${defaultCurrency}

Available User Financial Accounts:
${accountListStr}

Recent Conversation History:
${historyStr}

Available Financial Categories:
${STANDARD_CATEGORIES.join(", ")}

MULTI-ACTION EXTRACTION (CRITICAL):
- The user may mention ONE or MULTIPLE distinct actions in a single ${isAudio ? "voice message" : "message"} (e.g., 2+ expenses, an expense + a transfer + a todo reminder + a note + a question).
- Split EVERY distinct action into its own object inside the "items" array in the order spoken/written!
- Do NOT merge separate purchases or separate intents into one item.
- If the user says only ONE action, "items" has 1 element.

Classify each item's "intent" into one of:
1. "EXPENSE" / "INCOME" / "TRANSFER":
   - Money spent, received, or transferred between user accounts.
   - Extract: amount (positive number), category (or "Transfer" for TRANSFER), subCategory (if applicable), description (concise item/merchant), currency, date (YYYY-MM-DD), accountId (source account ID from Available Accounts or null), toAccountId (destination account ID for TRANSFER or null).
   - Category Mapping Rules:
     * Petrol/Fuel: "打油", "汽油", "车油", "加油", "RON95", "RON97", "Shell", "Petronas", "Caltex", "Petron", "BHPetrol" -> "Transport & Fuel", subCategory: "Petrol & Fuel (汽车汽油/打油)".
     * Supper: "宵夜", "supper", "深夜外卖", "烧烤", "撸串", "lok lok", "深夜糖水" -> "Food & Dining", subCategory: "Supper / Late-Night (宵夜)".
     * Tickets: "门票", "tickets", "电影票", "演唱会门票", "展会入场券" -> "Entertainment & Leisure", subCategory: "Tickets & Passes (门票/票券)".
     * Gambling: "赌博", "买字", "买万字", "4D", "Toto", "Magnum", "Damacai", "云顶", "Casino", "麻将", "买球" -> "Gambling & Lottery".
   - Optional Malaysia LHDN Tax Relief auto-tagging ("taxCategory" on EXPENSE ONLY, otherwise null):
     * "LIFESTYLE": books, laptop/PC/smartphone/tablet, broadband internet (Unifi/TIME/Maxis Fibre)
     * "SPORTS": gym membership, badminton/running shoes/sports equipment, court booking
     * "MEDICAL": clinic, hospital, dental, vaccination, full health checkup
     * "EDUCATION": university/degree/upskilling course fees
     * "INSURANCE_EPF": life insurance, EPF voluntary contribution
     * "MEDICAL_INSURANCE": medical/health/education insurance
     * "EV_CHARGING": EV charger/charging subscription
     * "ZAKAT_DONATION": zakat or approved charity donation
     * Only set taxCategory when clearly eligible or user mentions "报税"/"LHDN"/"tax relief"; otherwise null.
   - Convert Chinese/spoken numerals (十五块半 -> 15.5, 二十五 -> 25, 一百二 -> 120). Supports Mandarin, Cantonese, Malay, English.
   - Multi-turn context: if answering a previous clarification question in Conversation History, combine context to complete the record.
2. "CLARIFICATION":
   - Spending clearly mentioned without a price (e.g. "刚买了咖啡忘了多少钱"), OR ${isAudio ? "inaudible/noisy audio" : "ambiguous input"}.
   - Set amount: 0, isMissingDetails: true, missingFields: ["amount"], and ask politely in replyMessage.
   - If OTHER items in the same message DO have complete details, still extract those complete items normally and only mark the incomplete one as "CLARIFICATION"!
3. "TODO":
   - Reminder or task (e.g. "提醒我明天交电费", "remember to renew road tax").
   - Extract: todoTitle, todoDueDate (YYYY-MM-DD or null), todoPriority ("HIGH" | "MEDIUM" | "LOW").
4. "NOTE":
   - Memo, password, idea, or note (e.g. "记一下门禁密码8842").
   - Extract: noteTitle, noteContent, noteCategory ("Personal" | "Work" | "Idea" | "General").
5. "IOU":
   - Split bill / paid on behalf of a friend / lending or borrowing money (e.g. "帮Alex垫付晚饭120", "Alex欠我50", "借了小明300").
   - Extract: iouPerson (person's name), iouDirection ("OWED_TO_ME" if they owe user / user paid for them; "I_OWE" if user borrowed / owes them), amount, currency, description.
6. "GOAL_CONTRIBUTE":
   - Adding savings into a savings goal / Tabung (e.g. "往日本旅游存钱罐存500", "存300进备用金").
   - Extract: goalName (name of the goal), amount (positive number; negative only if withdrawing), currency, description.
7. "CANCEL":
   - Undo/delete recent transaction, todo, note, or IOU ("撤销", "取消刚刚那笔", "撤销刚刚的借还", "delete that note").
   - Extract cancelTarget: "TRANSACTION" | "TODO" | "NOTE" | "IOU" | "LAST".
8. "UPDATE_TRANSACTION":
   - User is ONLY replying to add tags, merchant name, account, or corrected amount to the transaction JUST logged in Recent Conversation History (e.g. "是麦当劳 #mcd", "用TNG付的", "改一下金额是35").
   - NEVER use UPDATE_TRANSACTION when the user is logging a fresh batch of multiple items.
9. "DATA_QUERY":
   - Question about spending stats, account balances, recent transactions, todos, or notes (e.g. "这个月花了多少", "账户余额还有多少"). Set description to the exact question asked, amount: 0.

Return ONLY valid JSON matching this schema:
{
  ${isAudio ? '"transcript": string (verbatim speech transcription in original language),\n  ' : ""}"replyMessage": string (brief friendly overall summary in user\'s language),
  "items": [
    {
      "intent": "EXPENSE" | "INCOME" | "TRANSFER" | "TODO" | "NOTE" | "IOU" | "GOAL_CONTRIBUTE" | "CLARIFICATION" | "CANCEL" | "UPDATE_TRANSACTION" | "DATA_QUERY",
      "cancelTarget": "TRANSACTION" | "TODO" | "NOTE" | "IOU" | "LAST" | null,
      "amount": number,
      "type": "EXPENSE" | "INCOME" | "TRANSFER",
      "category": string,
      "subCategory": string | null,
      "description": string,
      "currency": string,
      "date": string,
      "tags": string | null,
      "taxCategory": "LIFESTYLE" | "SPORTS" | "MEDICAL" | "EDUCATION" | "INSURANCE_EPF" | "MEDICAL_INSURANCE" | "EV_CHARGING" | "ZAKAT_DONATION" | null,
      "accountId": string | null,
      "accountName": string | null,
      "toAccountId": string | null,
      "toAccountName": string | null,
      "todoTitle": string | null,
      "todoDueDate": string | null,
      "todoPriority": "HIGH" | "MEDIUM" | "LOW" | null,
      "noteTitle": string | null,
      "noteContent": string | null,
      "noteCategory": string | null,
      "iouPerson": string | null,
      "iouDirection": "OWED_TO_ME" | "I_OWE" | null,
      "goalName": string | null,
      "isMissingDetails": boolean,
      "missingFields": string[],
      "replyMessage": string,
      "confidence": number
    }
  ]
}`;
}

function normalizeParsedItem(
  raw: any,
  accounts: SmartAccountInfo[],
  defaultCurrency: string,
  today: string,
  fallbackDesc: string,
  transcript?: string
): AIParsedExpense {
  let matchedAccountId = raw?.accountId || null;
  let matchedAccountName = raw?.accountName || null;
  if (matchedAccountId) {
    const found = accounts.find((a) => a.id === matchedAccountId);
    if (found) matchedAccountName = found.name;
    else matchedAccountId = null;
  }
  if (!matchedAccountId && matchedAccountName) {
    const byName = accounts.find(
      (a) => a.name.toLowerCase() === String(matchedAccountName).toLowerCase()
    );
    if (byName) {
      matchedAccountId = byName.id;
      matchedAccountName = byName.name;
    }
  }

  let matchedToAccountId = raw?.toAccountId || null;
  let matchedToAccountName = raw?.toAccountName || null;
  if (matchedToAccountId) {
    const foundTo = accounts.find((a) => a.id === matchedToAccountId);
    if (foundTo) matchedToAccountName = foundTo.name;
    else matchedToAccountId = null;
  }
  if (!matchedToAccountId && matchedToAccountName) {
    const byName = accounts.find(
      (a) => a.name.toLowerCase() === String(matchedToAccountName).toLowerCase()
    );
    if (byName) {
      matchedToAccountId = byName.id;
      matchedToAccountName = byName.name;
    }
  }

  const amount = Math.abs(Number(raw?.amount) || 0);
  const intent = raw?.intent || (amount > 0 ? "EXPENSE" : "CLARIFICATION");
  const type =
    intent === "INCOME" || raw?.type === "INCOME"
      ? "INCOME"
      : intent === "TRANSFER" || raw?.type === "TRANSFER"
      ? "TRANSFER"
      : "EXPENSE";

  const rawTax = typeof raw?.taxCategory === "string" ? raw.taxCategory.trim().toUpperCase() : "";
  const validTaxCategory =
    type === "EXPENSE" && VALID_TAX_CATEGORY_CODES.has(rawTax) ? rawTax : null;

  return {
    amount,
    type,
    category:
      type === "TRANSFER"
        ? "Transfer"
        : STANDARD_CATEGORIES.includes(raw?.category)
        ? raw.category
        : "Other",
    subCategory: raw?.subCategory || null,
    description: raw?.description || fallbackDesc,
    currency: raw?.currency || defaultCurrency,
    date: raw?.date || today,
    tags: raw?.tags || undefined,
    taxCategory: validTaxCategory,
    confidence: Number(raw?.confidence) || 0.92,
    transcript,
    accountId: matchedAccountId,
    accountName: matchedAccountName,
    toAccountId: matchedToAccountId,
    toAccountName: matchedToAccountName,
    intent,
    isUpdate: intent === "UPDATE_TRANSACTION",
    cancelTarget: raw?.cancelTarget || (intent === "CANCEL" ? "LAST" : undefined),
    todoTitle: raw?.todoTitle || undefined,
    todoDueDate: raw?.todoDueDate || undefined,
    todoPriority: raw?.todoPriority || undefined,
    noteTitle: raw?.noteTitle || undefined,
    noteContent: raw?.noteContent || undefined,
    noteCategory: raw?.noteCategory || undefined,
    iouPerson: typeof raw?.iouPerson === "string" && raw.iouPerson.trim() ? raw.iouPerson.trim() : null,
    iouDirection: raw?.iouDirection === "I_OWE" ? "I_OWE" : "OWED_TO_ME",
    goalName: typeof raw?.goalName === "string" && raw.goalName.trim() ? raw.goalName.trim() : null,
    isMissingDetails: Boolean(raw?.isMissingDetails),
    missingFields: Array.isArray(raw?.missingFields) ? raw.missingFields : [],
    replyMessage:
      raw?.replyMessage ||
      (intent === "TODO"
        ? `📋 已添加待办：${raw?.todoTitle || fallbackDesc}`
        : intent === "NOTE"
        ? `📝 已保存便签：${raw?.noteTitle || fallbackDesc}`
        : intent === "IOU"
        ? `🤝 已记录借还：${raw?.iouPerson || fallbackDesc}`
        : intent === "GOAL_CONTRIBUTE"
        ? `🎯 已更新存钱罐：${raw?.goalName || fallbackDesc}`
        : `✅ 已记录 ${raw?.description || fallbackDesc}`),
  };
}

export async function parseTextWithAI(
  text: string,
  userApiKey?: string,
  defaultCurrency = "MYR",
  accounts: SmartAccountInfo[] = [],
  conversationHistory: Array<{ role: "user" | "assistant"; text: string }> = []
): Promise<AIParsedExpense> {
  const apiKey = userApiKey || process.env.GEMINI_API_KEY;

  if (apiKey) {
    try {
      const genAI = new GoogleGenerativeAI(apiKey);
      const today = getTodayDateString();
      const prompt = `You are the intelligent omni-assistant for IV4N6Hub (personal finance ledger, to-do, and memo manager).
User message: "${text}"

${buildOmniParseRules(today, defaultCurrency, accounts, conversationHistory, false)}`;

      const result = await generateContentWithFallback(genAI, apiKey, prompt, {
        responseMimeType: "application/json",
        temperature: 0.1,
        maxOutputTokens: 2048,
        timeoutMs: 12000,
      });
      const parsed = repairAndParseJson<any>(result.response.text());
      const rawItems: any[] =
        Array.isArray(parsed?.items) && parsed.items.length > 0 ? parsed.items : [parsed];

      const normalized = rawItems.map((it) =>
        normalizeParsedItem(it, accounts, defaultCurrency, today, text)
      );

      if (normalized.length > 1) {
        return {
          ...normalized[0],
          replyMessage: parsed?.replyMessage || `已识别 ${normalized.length} 项内容`,
          items: normalized,
        };
      }
      return normalized[0];
    } catch (err) {
      console.warn("Gemini API call failed, falling back to heuristic parser:", err);
    }
  }

  return fallbackHeuristicParser(text, defaultCurrency, accounts);
}

export async function parseAudioWithAI(
  audioBase64: string,
  mimeType: string,
  userApiKey?: string,
  defaultCurrency = "MYR",
  accounts: SmartAccountInfo[] = [],
  conversationHistory: Array<{ role: "user" | "assistant"; text: string }> = []
): Promise<AIParsedExpense & { transcript?: string }> {
  const apiKey = userApiKey || process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return {
      amount: 0,
      type: "EXPENSE",
      category: "Other",
      description: "Audio received (Add GEMINI_API_KEY in Settings to enable voice transcription)",
      currency: defaultCurrency,
      date: getTodayDateString(),
      confidence: 0.1,
      transcript: "[Speech transcription requires Gemini API Key]",
      replyMessage: "请在设置中配置 Gemini API Key 以启用智能语音识别与分类。",
      intent: "CLARIFICATION",
    };
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const today = getTodayDateString();
    const prompt = `Listen carefully to this user's voice message. It may contain ONE or MULTIPLE expenses, transfers, incomes, tasks/reminders, notes, cancellations, or questions in a single recording.

${buildOmniParseRules(today, defaultCurrency, accounts, conversationHistory, true)}

CRITICAL AUDIO RULE:
- If the audio is faint, noisy, silent, or completely unintelligible, return transcript: "[语音不够清晰/杂音较多]" and a single item with intent: "CLARIFICATION", isMissingDetails: true, replyMessage: "抱歉，刚才的语音杂音较多或没能听清，请重新说一遍或直接打字告诉我。".`;

    const cleanMime = (mimeType || "audio/webm").split(";")[0].trim();
    const audioPart = {
      inlineData: {
        data: audioBase64,
        mimeType: cleanMime,
      },
    };

    const result = await generateContentWithFallback(genAI, apiKey, [prompt, audioPart], {
      responseMimeType: "application/json",
      temperature: 0.1,
      maxOutputTokens: 2048,
      timeoutMs: 18000,
    });
    const parsed = repairAndParseJson<any>(result.response.text());
    const transcript = String(parsed?.transcript || "").trim();
    const rawItems: any[] =
      Array.isArray(parsed?.items) && parsed.items.length > 0 ? parsed.items : [parsed];

    const normalized = rawItems.map((it) =>
      normalizeParsedItem(it, accounts, defaultCurrency, today, transcript || "Voice input", transcript)
    );

    const isUnclearSpeech =
      !transcript ||
      transcript.includes("inaudible") ||
      transcript.includes("unclear") ||
      transcript.includes("杂音");

    const hasActionable = normalized.some(
      (it) =>
        it.amount > 0 ||
        it.intent === "CANCEL" ||
        it.intent === "DATA_QUERY" ||
        Boolean(it.todoTitle) ||
        Boolean(it.noteTitle)
    );

    if (isUnclearSpeech && !hasActionable) {
      return {
        amount: 0,
        type: "EXPENSE",
        category: "Other",
        description: "Voice input (Unclear)",
        currency: defaultCurrency,
        date: today,
        confidence: 0.3,
        transcript: transcript || "[语音不够清晰/杂音较多]",
        intent: "CLARIFICATION",
        isMissingDetails: true,
        missingFields: ["amount", "description"],
        replyMessage:
          parsed?.replyMessage ||
          "抱歉，刚才的语音不够清晰或杂音较多，请补充打字或重新说一遍。",
      };
    }

    if (normalized.length > 1) {
      return {
        ...normalized[0],
        transcript,
        replyMessage: parsed?.replyMessage || `已识别语音中的 ${normalized.length} 项内容`,
        items: normalized,
      };
    }

    return normalized[0];
  } catch (err: any) {
    console.warn("Gemini Audio error or timeout, gracefully asking user for details:", err);
    return {
      amount: 0,
      type: "EXPENSE",
      category: "Other",
      description: "Voice input (Delayed/Unclear)",
      currency: defaultCurrency,
      date: getTodayDateString(),
      confidence: 0.2,
      transcript: "[语音识别超时或声音不清晰]",
      intent: "CLARIFICATION",
      isMissingDetails: true,
      missingFields: ["amount", "description"],
      replyMessage:
        "抱歉，刚才语音分析超时或声音没能听清，请补充打字或重新说一遍。",
    };
  }
}
// Vision OCR Receipt & Invoice Scanner
export async function parseReceiptImageWithAI(
  imageBase64: string,
  mimeType = "image/jpeg",
  userApiKey?: string,
  defaultCurrency = DEFAULT_CURRENCY
): Promise<OCRReceiptResult> {
  const apiKey = userApiKey || process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error("Google Gemini API Key is required for receipt optical scanning.");
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const today = getTodayDateString();
  const prompt = `You are an expert OCR financial receipt and invoice scanner.
Analyze this receipt/invoice photo carefully.
Current Reference Date: ${today}
Default Currency: ${defaultCurrency}
Standard Categories: ${STANDARD_CATEGORIES.join(", ")}

Extract and return ONLY a JSON object:
{
  "merchant": string,
  "totalAmount": number,
  "currency": string,
  "date": string (YYYY-MM-DD, default ${today}),
  "category": string (from standard categories list),
  "tax": number,
  "items": [{ "name": string, "price": number, "quantity": number }],
  "notes": string
}`;

  const cleanMime = (mimeType || "image/jpeg").split(";")[0].trim();
  const result = await generateContentWithFallback(
    genAI,
    apiKey,
    [prompt, { inlineData: { data: imageBase64, mimeType: cleanMime } }],
    {
      responseMimeType: "application/json",
      temperature: 0.1,
      maxOutputTokens: 2048,
      timeoutMs: 25000,
    }
  );
  const parsed = repairAndParseJson<any>(result.response.text());

  return {
    merchant: parsed.merchant || "Receipt Store",
    totalAmount: Math.abs(Number(parsed.totalAmount) || 0),
    currency: parsed.currency || defaultCurrency,
    date: parsed.date || today,
    category: STANDARD_CATEGORIES.includes(parsed.category) ? parsed.category : "Shopping & Groceries",
    items: Array.isArray(parsed.items) ? parsed.items : [],
    tax: Number(parsed.tax) || 0,
    notes: parsed.notes || `Scanned receipt from ${parsed.merchant || "merchant"}`,
  };
}

function fallbackHeuristicParser(
  text: string,
  defaultCurrency: string,
  accounts: SmartAccountInfo[] = []
): AIParsedExpense {
  const lower = text.toLowerCase();
  const today = getTodayDateString();

  // 0. Check Data Query / Analytics Intent
  if (
    text.includes("花了多少") ||
    text.includes("总支出") ||
    text.includes("查一下") ||
    text.includes("查询") ||
    text.includes("余额") ||
    text.includes("多少待办") ||
    text.includes("统计") ||
    text.includes("最近几笔") ||
    lower.includes("how much") ||
    lower.includes("balance") ||
    lower.includes("summary") ||
    lower.includes("show my")
  ) {
    return {
      intent: "DATA_QUERY",
      amount: 0,
      type: "EXPENSE",
      category: "Other",
      description: text,
      currency: defaultCurrency,
      date: today,
      confidence: 0.95,
      replyMessage: "正在为您查询账本与数据统计...",
    };
  }

  // 0.5 Check Cancel / Undo Intent (only when message is an actual undo command, not e.g. "取消订餐退款 30")
  if (
    /^(cancel|undo|delete last)\b/i.test(lower.trim()) ||
    /^(取消刚刚|撤销|删掉刚才|不要记|不用记)/.test(text.trim())
  ) {
    let target: "TRANSACTION" | "TODO" | "NOTE" | "LAST" = "LAST";
    if (lower.includes("todo") || lower.includes("task") || text.includes("待办") || text.includes("任务")) {
      target = "TODO";
    } else if (lower.includes("note") || text.includes("便签") || text.includes("备忘")) {
      target = "NOTE";
    } else if (lower.includes("spend") || lower.includes("expense") || text.includes("消费") || text.includes("支出") || text.includes("账单")) {
      target = "TRANSACTION";
    }
    return {
      intent: "CANCEL",
      cancelTarget: target,
      amount: 0,
      type: "EXPENSE",
      category: "Other",
      description: text,
      currency: defaultCurrency,
      date: today,
      confidence: 0.9,
      replyMessage: "正在撤销最近记录...",
    };
  }

  // 1. Check Todo Intent
  if (
    lower.includes("remind") ||
    lower.includes("todo") ||
    lower.includes("task") ||
    lower.includes("remember to") ||
    text.includes("提醒") ||
    text.includes("记得") ||
    text.includes("待办")
  ) {
    const cleanTitle = text
      .replace(/^(提醒我|记得|待办[:：]?|remind me to|remember to|todo[:：]?)\s*/i, "")
      .trim();
    return {
      intent: "TODO",
      amount: 0,
      type: "EXPENSE",
      category: "Other",
      description: text,
      currency: defaultCurrency,
      date: today,
      confidence: 0.85,
      todoTitle: cleanTitle || text,
      todoPriority: lower.includes("urgent") || text.includes("紧急") || text.includes("重要") ? "HIGH" : "MEDIUM",
      replyMessage: `📋 已记录待办任务：“${cleanTitle || text}”`,
    };
  }

  // 2. Check Note Intent
  if (
    lower.startsWith("note") ||
    text.startsWith("便签") ||
    text.startsWith("记一下") ||
    text.startsWith("备忘") ||
    lower.includes("password") ||
    text.includes("密码")
  ) {
    const cleanNote = text
      .replace(/^(note[:：]?|便签[:：]?|记一下[:：]?|备忘[:：]?)\s*/i, "")
      .trim();
    return {
      intent: "NOTE",
      amount: 0,
      type: "EXPENSE",
      category: "Other",
      description: text,
      currency: defaultCurrency,
      date: today,
      confidence: 0.85,
      noteTitle: cleanNote.substring(0, 25),
      noteContent: cleanNote || text,
      noteCategory: "General",
      replyMessage: `📝 已保存便签：“${cleanNote.substring(0, 25)}”`,
    };
  }

  // 3. Amount extraction (strip ISO dates and thousands commas first; prefer currency-prefixed or last number)
  const sanitizedForAmount = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/(\d),(\d{3})\b/g, "$1$2");
  const prefixedMatch = sanitizedForAmount.match(/(?:rm|myr|usd|sgd|eur|gbp|[$€£¥])\s*(\d+(?:\.\d{1,2})?)/i);
  const allNums = sanitizedForAmount.match(/\b(\d+(?:\.\d{1,2})?)\b/g);
  let amount = 0;
  if (prefixedMatch?.[1]) {
    amount = parseFloat(prefixedMatch[1]);
  } else if (allNums && allNums.length > 0) {
    amount = parseFloat(allNums[allNums.length - 1]);
  }

  // Check matched account
  let matchedAccountId: string | null = null;
  let matchedAccountName: string | null = null;
  for (const acc of accounts) {
    const accLower = acc.name.toLowerCase();
    if (
      lower.includes(accLower) ||
      (accLower.includes("cash") && (lower.includes("cash") || text.includes("现金"))) ||
      (accLower.includes("maybank") && lower.includes("maybank")) ||
      (accLower.includes("touch") && (lower.includes("tng") || lower.includes("touch") || text.includes("一触即通"))) ||
      (accLower.includes("card") && (lower.includes("card") || text.includes("卡") || text.includes("信用卡")))
    ) {
      matchedAccountId = acc.id;
      matchedAccountName = acc.name;
      break;
    }
  }

  // Check for spending verbs
  const isSpendingMention =
    lower.includes("eat") ||
    lower.includes("lunch") ||
    lower.includes("dinner") ||
    lower.includes("buy") ||
    lower.includes("bought") ||
    lower.includes("spent") ||
    lower.includes("paid") ||
    text.includes("吃") ||
    text.includes("买") ||
    text.includes("花了");

  // Check for hashtag or tags
  const tagMatches = text.match(/#([\w\u4e00-\u9fa5]+)/g);
  const tagStr = tagMatches ? tagMatches.join(" ") : null;

  // If user is replying with tags or account or details without spending verb or price
  if (amount === 0 && (tagStr || (matchedAccountId && !isSpendingMention) || text.includes("改") || text.startsWith("加"))) {
    return {
      intent: "UPDATE_TRANSACTION",
      amount: 0,
      type: "EXPENSE",
      category: "Other",
      description: text,
      tags: tagStr || undefined,
      currency: defaultCurrency,
      date: today,
      confidence: 0.8,
      accountId: matchedAccountId,
      accountName: matchedAccountName,
      isUpdate: true,
      replyMessage: `✅ 已为您更新记录详情：${text}`,
    };
  }

  // Missing amount check for spending intention

  if (amount === 0 && isSpendingMention) {
    return {
      intent: "CLARIFICATION",
      amount: 0,
      type: "EXPENSE",
      category: "Food & Dining",
      description: text,
      currency: defaultCurrency,
      date: today,
      confidence: 0.7,
      isMissingDetails: true,
      missingFields: ["amount"],
      replyMessage: `请问一共消费了多少钱呢？请告诉我具体金额以及付款账户（如现金或银行卡）。`,
    };
  }

  const isIncome =
    lower.includes("salary") ||
    lower.includes("income") ||
    lower.includes("received") ||
    lower.includes("earned") ||
    lower.includes("dividend") ||
    lower.includes("bonus") ||
    lower.includes("cashback") ||
    text.includes("工资") ||
    text.includes("薪水") ||
    text.includes("收入");

  let currency = defaultCurrency;
  if (/\b(rm|myr|ringgit)\b/i.test(lower) || text.includes("令吉")) currency = "MYR";
  else if (/\bsgd\b/i.test(lower) || lower.includes("s$")) currency = "SGD";
  else if (/\beur\b/i.test(lower) || lower.includes("€")) currency = "EUR";
  else if (/\bgbp\b/i.test(lower) || lower.includes("£")) currency = "GBP";
  else if (/\busd\b/i.test(lower) || lower.includes("$")) currency = "USD";

  let category = "Other";
  if (isIncome) {
    category = "Salary & Income";
  } else if (
    lower.includes("lunch") ||
    lower.includes("dinner") ||
    lower.includes("breakfast") ||
    lower.includes("food") ||
    lower.includes("coffee") ||
    lower.includes("starbucks") ||
    lower.includes("mcdonald") ||
    lower.includes("restaurant") ||
    lower.includes("eat") ||
    lower.includes("cafe") ||
    text.includes("吃") ||
    text.includes("餐") ||
    text.includes("咖啡")
  ) {
    category = "Food & Dining";
  } else if (
    lower.includes("petrol") ||
    lower.includes("gas") ||
    lower.includes("fuel") ||
    lower.includes("grab") ||
    lower.includes("uber") ||
    lower.includes("taxi") ||
    lower.includes("parking") ||
    lower.includes("toll") ||
    lower.includes("train") ||
    lower.includes("mrt") ||
    lower.includes("bus") ||
    text.includes("打油") ||
    text.includes("加油") ||
    text.includes("车费")
  ) {
    category = "Transport & Fuel";
  } else if (
    lower.includes("grocery") ||
    lower.includes("groceries") ||
    lower.includes("supermarket") ||
    lower.includes("shopping") ||
    lower.includes("clothes") ||
    lower.includes("shoes") ||
    lower.includes("amazon") ||
    lower.includes("shopee") ||
    lower.includes("lazada") ||
    text.includes("买衣服") ||
    text.includes("超市") ||
    text.includes("购物")
  ) {
    category = "Shopping & Groceries";
  } else if (
    lower.includes("bill") ||
    lower.includes("electric") ||
    lower.includes("water") ||
    lower.includes("wifi") ||
    lower.includes("internet") ||
    lower.includes("mobile") ||
    lower.includes("utility") ||
    lower.includes("subscription") ||
    lower.includes("netflix") ||
    lower.includes("spotify") ||
    text.includes("水电") ||
    text.includes("话费") ||
    text.includes("账单")
  ) {
    category = "Bills & Utilities";
  }

  let desc = text.trim();
  if (desc.length > 50) desc = desc.substring(0, 47) + "...";

  if (amount === 0 && !isIncome) {
    return {
      intent: "CLARIFICATION",
      amount: 0,
      type: "EXPENSE",
      category,
      description: desc || "Unspecified expense",
      currency,
      date: today,
      tags: tagStr || undefined,
      confidence: 0.6,
      accountId: matchedAccountId,
      accountName: matchedAccountName,
      isMissingDetails: true,
      missingFields: ["amount"],
      replyMessage:
        "请问一共消费了多少钱呢？是在哪里消费的？（例如：晚餐 35 现金，或 #mcd 37.75），请告诉我具体金额，我马上帮您记下！😊",
    };
  }

  return {
    intent: isIncome ? "INCOME" : "EXPENSE",
    amount,
    type: isIncome ? "INCOME" : "EXPENSE",
    category,
    description: desc || (isIncome ? "Income" : "Expense"),
    currency,
    date: today,
    tags: tagStr || undefined,
    confidence: 0.8,
    accountId: matchedAccountId,
    accountName: matchedAccountName,
    replyMessage:
      amount > 0
        ? `✅ 已记录 ${currency} ${amount.toFixed(2)} (${category})${
            matchedAccountName ? `，付款账户: ${matchedAccountName}` : ""
          }`
        : "请问具体消费了多少钱？请告诉我具体金额，我立即帮您记录！",
  };
}

export interface ExtractedStatementTransaction {
  date: string;
  amount: number;
  type: "EXPENSE" | "INCOME" | "TRANSFER";
  description: string;
  rawNarration: string;
  category: string;
  subCategory?: string;
  confidence: number;
  isAmbiguous?: boolean;
  ambiguityReason?: string;
}

export interface ExtractedStatement {
  bankName?: string;
  accountNumber?: string;
  statementPeriod?: { start?: string; end?: string };
  currency: string;
  totalDebit: number;
  totalCredit: number;
  transactions: ExtractedStatementTransaction[];
}

export async function parseBankStatementWithAI(
  fileBase64: string,
  mimeType = "application/pdf",
  userApiKey?: string,
  defaultCurrency = "MYR",
  accounts: SmartAccountInfo[] = []
): Promise<ExtractedStatement> {
  const apiKey = userApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Google Gemini API Key is required for statement scanning.");
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const today = getTodayDateString();
  const accountListStr = accounts.length > 0 ? accounts.map((a) => `- ${a.name} (${a.type || "Account"})`).join("\n") : "None";

  const prompt = `You are an expert financial auditor, accountant, and bank statement parser for IV4N6Hub.
Analyze the attached bank/credit card/e-wallet statement document (PDF or image).
Current Reference Date: ${today}
Default Currency: ${defaultCurrency}
User's Registered Accounts:
${accountListStr}

Standard Categories:
${STANDARD_CATEGORIES.join(", ")}

Specialized Category & SubCategory Mapping Rules:
- 汽车汽油费/打油: "打油", "汽油", "车油", "加油", "RON95", "RON97", "Shell", "Petronas", "Caltex", "Petron", "BHPetrol" -> Category: "Transport & Fuel", subCategory: "Petrol & Fuel (汽车汽油/打油)".
- 宵夜: "宵夜", "supper", "深夜外卖", "烧烤", "撸串", "lok lok", "深夜糖水" -> Category: "Food & Dining", subCategory: "Supper / Late-Night (宵夜)".
- 门票: "门票", "tickets", "电影票", "演唱会门票", "展会入场券", "主题乐园/环球影城门票" -> Category: "Entertainment & Leisure", subCategory: "Tickets & Passes (门票/票券)".
- 赌博/彩票: "赌博", "买字", "买万字", "4D", "Toto", "Magnum", "Damacai", "云顶", "Casino", "赌场", "打麻将输赢", "买球", "赌球", "跑马" -> Category: "Gambling & Lottery".

Instructions:
1. Identify the bank name, account number (masked if necessary), statement date range, and currency.
2. Extract all individual transaction rows faithfully.
   - For outflows (withdrawals, debits, payments, charges): type = "EXPENSE"
   - For inflows (deposits, credits, salary, refund): type = "INCOME"
   - For inter-account transfers: type = "TRANSFER"
3. Clean the description to be human-readable and concise (e.g. "KFC Delivery", "Shell Ron95", "Transfer to Ali"). If rawNarration is similar to description, keep it brief to save tokens.
4. Categorize each transaction into one of the Standard Categories, and provide a subCategory if applicable.
5. Identify Ambiguous Transactions:
   - If a transaction is an unlabelled DuitNow / FPX / IBG transfer to a person with unclear purpose, or marked only with an obscure code, set isAmbiguous: true, and set ambiguityReason in Chinese explaining what to ask the user (e.g. "DuitNow 转账给个人，请问是还钱、聚餐分账还是其他开销？").
   - Otherwise, set isAmbiguous: false.

Return ONLY a valid JSON object matching this schema:
{
  "bankName": string,
  "accountNumber": string,
  "statementPeriod": { "start": "YYYY-MM-DD", "end": "YYYY-MM-DD" },
  "currency": string,
  "totalDebit": number,
  "totalCredit": number,
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "amount": number (positive),
      "type": "EXPENSE" | "INCOME" | "TRANSFER",
      "description": string,
      "rawNarration": string,
      "category": string,
      "subCategory": string | null,
      "confidence": number,
      "isAmbiguous": boolean,
      "ambiguityReason": string | null
    }
  ]
}`;

  // 1. Clean and normalize Base64 data (strip data URI prefix, remove all whitespace/newlines)
  let cleanBase64 = (fileBase64 || "").trim();
  if (cleanBase64.includes(",")) {
    cleanBase64 = cleanBase64.split(",")[1].trim();
  }
  cleanBase64 = cleanBase64.replace(/\s+/g, "");

  // 2. Accurately detect and sanitize MIME type
  let cleanMime = (mimeType || "application/pdf").split(";")[0].trim().toLowerCase();
  if (cleanBase64.startsWith("JVBERi0") || cleanMime.includes("pdf")) {
    cleanMime = "application/pdf";
  } else if (cleanBase64.startsWith("/9j/") || cleanMime.includes("jpeg") || cleanMime.includes("jpg")) {
    cleanMime = "image/jpeg";
  } else if (cleanBase64.startsWith("iVBORw0KGgo") || cleanMime.includes("png")) {
    cleanMime = "image/png";
  } else if (cleanMime === "application/octet-stream" || !cleanMime) {
    cleanMime = "application/pdf";
  }

  // 2.5 Pre-check for PDF encryption/password protection (inspect BOTH head 64KB and trailer 64KB)
  if (cleanMime === "application/pdf") {
    try {
      const buffer = Buffer.from(cleanBase64, "base64");
      const headText = buffer.slice(0, 65536).toString("latin1");
      const tailText = buffer.length > 65536 ? buffer.slice(buffer.length - 65536).toString("latin1") : "";
      if (/\/Encrypt\b/.test(headText) || /\/Encrypt\b/.test(tailText)) {
        throw new Error(
          "🔒 检测到该 PDF 账单包含加密密码保护（Touch 'n Go 账单默认绑定了您的身份证号或出生年月日密码），AI 无法直接读取受密码保护的内容。\n\n💡 极速解决方案（推荐）：\n👉 直接在手机上打开该账单，截屏（Screenshot）流水记录图片，然后点击回形针 📎 发送截图给我，AI 会以极高准确率为您秒级自动对账！\n👉 或者在电脑/手机上用浏览器打开 PDF 输入密码，选择「打印 -> 另存为 PDF（无密码版）」后再上传。"
        );
      }
    } catch (e: any) {
      if (e.message && e.message.includes("密码保护")) {
        throw e;
      }
    }
  }

  // 3. Format as structured [prompt, filePart] array
  const filePart = {
    inlineData: {
      data: cleanBase64,
      mimeType: cleanMime,
    },
  };

  const result = await generateContentWithFallback(genAI, apiKey, [prompt, filePart], {
    responseMimeType: "application/json",
    temperature: 0.1,
    maxOutputTokens: 16384,
    timeoutMs: 50000, // 50s for full extraction
  });

  const responseText = result.response.text();
  try {
    const parsed = repairAndParseJson(responseText);
    const txs: ExtractedStatementTransaction[] = (Array.isArray(parsed.transactions) ? parsed.transactions : []).map(
      (t: any) => ({
        date: t.date || today,
        amount: Math.abs(Number(t.amount) || 0),
        type: t.type === "INCOME" ? "INCOME" : t.type === "TRANSFER" ? "TRANSFER" : "EXPENSE",
        description: t.description || t.rawNarration || "Transaction",
        rawNarration: t.rawNarration || t.description || "",
        category: STANDARD_CATEGORIES.includes(t.category) ? t.category : "Other",
        subCategory: t.subCategory || undefined,
        confidence: Number(t.confidence) || 0.85,
        isAmbiguous: Boolean(t.isAmbiguous),
        ambiguityReason: t.ambiguityReason || undefined,
      })
    );

    return {
      bankName: parsed.bankName || "Bank Statement",
      accountNumber: parsed.accountNumber || undefined,
      statementPeriod: parsed.statementPeriod || undefined,
      currency: parsed.currency || defaultCurrency,
      totalDebit: Number(parsed.totalDebit) || 0,
      totalCredit: Number(parsed.totalCredit) || 0,
      transactions: txs,
    };
  } catch (err: any) {
    console.error("Failed to parse statement JSON from Gemini:", responseText);
    throw new Error(`Failed to parse bank statement: ${err.message}`);
  }
}

export interface SmartDocumentClassification {
  docType: "RECEIPT_SINGLE" | "BANK_STATEMENT" | "TODO_OR_NOTE";
  receipt?: OCRReceiptResult;
  statement?: ExtractedStatement;
  noteTitle?: string;
  noteContent?: string;
  todos?: Array<{ title: string; dueDate?: string; priority?: "HIGH" | "MEDIUM" | "LOW" }>;
  summaryMessage: string;
}

/**
 * Universal image / file / CSV analyzer for IV4N6Hub Assistant:
 * Automatically distinguishes between:
 * - Single shopping receipt / transfer slip photo -> RECEIPT_SINGLE
 * - Multi-row bank statement PDF / long screenshot / CSV / Excel text -> BANK_STATEMENT
 * - Screenshot of notes / task list / document memo -> TODO_OR_NOTE
 */
export async function analyzeUniversalFileWithAI(
  fileBase64: string,
  mimeType: string,
  fileName: string,
  userApiKey?: string,
  defaultCurrency = "MYR",
  accounts: SmartAccountInfo[] = []
): Promise<SmartDocumentClassification> {
  const apiKey = userApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("请先在 Settings 页面配置 Google Gemini API Key 以启用智能图片与文件识别！");
  }

  const lowerName = (fileName || "").toLowerCase();
  const isCsvOrText =
    lowerName.endsWith(".csv") ||
    lowerName.endsWith(".txt") ||
    lowerName.endsWith(".tsv") ||
    lowerName.endsWith(".json") ||
    mimeType.includes("csv") ||
    mimeType.includes("text/");

  const genAI = new GoogleGenerativeAI(apiKey);
  const today = getTodayDateString();
  const accountListStr =
    accounts.length > 0 ? accounts.map((a) => `- ${a.name} (${a.type || "Account"})`).join("\n") : "None";

  if (isCsvOrText) {
    let cleanBase64 = (fileBase64 || "").trim();
    if (cleanBase64.includes(",")) cleanBase64 = cleanBase64.split(",")[1].trim();
    const rawTextContent = Buffer.from(cleanBase64, "base64").toString("utf-8").slice(0, 45000);

    const csvPrompt = `You are the IV4N6Hub Financial Data & File Processor.
The user uploaded a text/CSV/tabular file named "${fileName}".
Current Date: ${today}
Default Currency: ${defaultCurrency}
Standard Categories: ${STANDARD_CATEGORIES.join(", ")}

File Content:
"""
${rawTextContent}
"""

Determine whether this file contains financial transactions (like a CSV bank statement/expense table) or notes/to-do tasks.
Return ONLY valid JSON:
{
  "docType": "BANK_STATEMENT" | "TODO_OR_NOTE",
  "bankName": string (e.g. "${fileName}"),
  "currency": "${defaultCurrency}",
  "totalDebit": number,
  "totalCredit": number,
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "amount": number (positive),
      "type": "EXPENSE" | "INCOME" | "TRANSFER",
      "description": string,
      "rawNarration": string,
      "category": string,
      "subCategory": string | null,
      "confidence": 0.95,
      "isAmbiguous": boolean,
      "ambiguityReason": string | null
    }
  ],
  "noteTitle": string | null,
  "noteContent": string | null,
  "todos": [{ "title": string, "dueDate": "YYYY-MM-DD" | null, "priority": "HIGH" | "MEDIUM" | "LOW" }],
  "summaryMessage": string (in Chinese)
}`;

    const result = await generateContentWithFallback(genAI, apiKey, csvPrompt, {
      responseMimeType: "application/json",
      temperature: 0.1,
      maxOutputTokens: 16384,
      timeoutMs: 45000,
    });
    const parsed = repairAndParseJson(result.response.text());
    if (parsed.docType === "TODO_OR_NOTE" && (!parsed.transactions || parsed.transactions.length === 0)) {
      return {
        docType: "TODO_OR_NOTE",
        noteTitle: parsed.noteTitle || fileName,
        noteContent: parsed.noteContent || rawTextContent.slice(0, 1000),
        todos: Array.isArray(parsed.todos) ? parsed.todos : [],
        summaryMessage: parsed.summaryMessage || `📄 已从文件 ${fileName} 提取笔记与待办数据！`,
      };
    }

    const txs: ExtractedStatementTransaction[] = (Array.isArray(parsed.transactions) ? parsed.transactions : []).map(
      (t: any) => ({
        date: t.date || today,
        amount: Math.abs(Number(t.amount) || 0),
        type: t.type === "INCOME" ? "INCOME" : t.type === "TRANSFER" ? "TRANSFER" : "EXPENSE",
        description: t.description || t.rawNarration || "CSV Entry",
        rawNarration: t.rawNarration || t.description || "",
        category: STANDARD_CATEGORIES.includes(t.category) ? t.category : "Other",
        subCategory: t.subCategory || undefined,
        confidence: Number(t.confidence) || 0.9,
        isAmbiguous: Boolean(t.isAmbiguous),
        ambiguityReason: t.ambiguityReason || undefined,
      })
    );

    return {
      docType: "BANK_STATEMENT",
      statement: {
        bankName: parsed.bankName || fileName,
        currency: parsed.currency || defaultCurrency,
        totalDebit: Number(parsed.totalDebit) || 0,
        totalCredit: Number(parsed.totalCredit) || 0,
        transactions: txs,
      },
      summaryMessage: parsed.summaryMessage || `📊 已解析数据文件 ${fileName}，共识别 ${txs.length} 条流水！`,
    };
  }

  // For PDFs, directly run bank statement parser
  if (lowerName.endsWith(".pdf") || mimeType.includes("pdf")) {
    const stmt = await parseBankStatementWithAI(fileBase64, "application/pdf", apiKey, defaultCurrency, accounts);
    return {
      docType: "BANK_STATEMENT",
      statement: stmt,
      summaryMessage: `📊 已解析 PDF 账单，共识别 ${stmt.transactions.length} 笔交易！`,
    };
  }

  // For images (PNG/JPG/WEBP): Ask Gemini Vision to classify whether it's a single receipt, multi-row bank statement, or memo/todo image!
  let cleanBase64 = (fileBase64 || "").trim();
  if (cleanBase64.includes(",")) cleanBase64 = cleanBase64.split(",")[1].trim();
  cleanBase64 = cleanBase64.replace(/\s+/g, "");

  let cleanMime = "image/jpeg";
  if (cleanBase64.startsWith("iVBORw0KGgo") || lowerName.endsWith(".png") || mimeType.includes("png")) {
    cleanMime = "image/png";
  } else if (lowerName.endsWith(".webp") || mimeType.includes("webp")) {
    cleanMime = "image/webp";
  }

  const visionPrompt = `You are the IV4N6Hub Multimodal Vision Assistant.
Examine this uploaded image carefully and classify it into ONE of 3 document types:
1. "RECEIPT_SINGLE": A photo/screenshot of a single store receipt, restaurant bill, invoice, e-wallet payment transfer confirmation slip (e.g. single DuitNow / Touch 'n Go / GrabPay payment receipt for 1 purchase).
2. "BANK_STATEMENT": A screenshot or page of a transaction history list / bank statement / e-wallet ledger showing MULTIPLE different transactions across dates.
3. "TODO_OR_NOTE": A photo/screenshot of a to-do list, schedule, memo, note, password, or general non-financial image/document.

Current Date: ${today}
Default Currency: ${defaultCurrency}
User Accounts:
${accountListStr}
Standard Categories:
${STANDARD_CATEGORIES.join(", ")}

Return ONLY valid JSON:
{
  "docType": "RECEIPT_SINGLE" | "BANK_STATEMENT" | "TODO_OR_NOTE",
  "receipt": {
    "merchant": string,
    "totalAmount": number,
    "currency": string,
    "date": "YYYY-MM-DD",
    "category": string,
    "tax": number,
    "items": [{ "name": string, "price": number, "quantity": number }],
    "notes": string
  } (fill if RECEIPT_SINGLE, else null),
  "statement": {
    "bankName": string,
    "currency": string,
    "totalDebit": number,
    "totalCredit": number,
    "transactions": [
      {
        "date": "YYYY-MM-DD",
        "amount": number,
        "type": "EXPENSE" | "INCOME" | "TRANSFER",
        "description": string,
        "rawNarration": string,
        "category": string,
        "subCategory": string | null,
        "confidence": number,
        "isAmbiguous": boolean,
        "ambiguityReason": string | null
      }
    ]
  } (fill if BANK_STATEMENT, else null),
  "noteTitle": string | null (fill if TODO_OR_NOTE),
  "noteContent": string | null (fill if TODO_OR_NOTE),
  "todos": [{ "title": string, "dueDate": "YYYY-MM-DD" | null, "priority": "HIGH" | "MEDIUM" | "LOW" }] (fill if TODO_OR_NOTE),
  "summaryMessage": string (friendly Chinese summary of what was recognized)
}`;

  const result = await generateContentWithFallback(
    genAI,
    apiKey,
    [visionPrompt, { inlineData: { data: cleanBase64, mimeType: cleanMime } }],
    {
      responseMimeType: "application/json",
      temperature: 0.1,
      maxOutputTokens: 16384,
      timeoutMs: 45000,
    }
  );

  const parsed = repairAndParseJson(result.response.text());

  if (parsed.docType === "RECEIPT_SINGLE" && parsed.receipt && Number(parsed.receipt.totalAmount) > 0) {
    const r = parsed.receipt;
    return {
      docType: "RECEIPT_SINGLE",
      receipt: {
        merchant: r.merchant || "Receipt Merchant",
        totalAmount: Math.abs(Number(r.totalAmount) || 0),
        currency: r.currency || defaultCurrency,
        date: r.date || today,
        category: STANDARD_CATEGORIES.includes(r.category) ? r.category : "Shopping & Groceries",
        items: Array.isArray(r.items) ? r.items : [],
        tax: Number(r.tax) || 0,
        notes: r.notes || r.merchant || "小票扫描记账",
      },
      summaryMessage:
        parsed.summaryMessage ||
        `🧾 识别到单张小票/回执：${r.merchant} (${r.currency || defaultCurrency} ${Number(r.totalAmount).toFixed(2)})`,
    };
  }

  if (parsed.docType === "TODO_OR_NOTE" && (!parsed.statement?.transactions || parsed.statement.transactions.length === 0)) {
    return {
      docType: "TODO_OR_NOTE",
      noteTitle: parsed.noteTitle || "图片识别便签",
      noteContent: parsed.noteContent || parsed.summaryMessage || "从图片提取的信息",
      todos: Array.isArray(parsed.todos) ? parsed.todos : [],
      summaryMessage: parsed.summaryMessage || "📝 已识别图片中的文字/待办信息并为您归档！",
    };
  }

  // Otherwise treat as BANK_STATEMENT (or if receipt had multiple transactions)
  const rawTxs = parsed.statement?.transactions || [];
  const txs: ExtractedStatementTransaction[] = rawTxs.map((t: any) => ({
    date: t.date || today,
    amount: Math.abs(Number(t.amount) || 0),
    type: t.type === "INCOME" ? "INCOME" : t.type === "TRANSFER" ? "TRANSFER" : "EXPENSE",
    description: t.description || t.rawNarration || "Transaction",
    rawNarration: t.rawNarration || t.description || "",
    category: STANDARD_CATEGORIES.includes(t.category) ? t.category : "Other",
    subCategory: t.subCategory || undefined,
    confidence: Number(t.confidence) || 0.88,
    isAmbiguous: Boolean(t.isAmbiguous),
    ambiguityReason: t.ambiguityReason || undefined,
  }));

  return {
    docType: "BANK_STATEMENT",
    statement: {
      bankName: parsed.statement?.bankName || "账单流水截图",
      currency: parsed.statement?.currency || defaultCurrency,
      totalDebit: Number(parsed.statement?.totalDebit) || 0,
      totalCredit: Number(parsed.statement?.totalCredit) || 0,
      transactions: txs,
    },
    summaryMessage: parsed.summaryMessage || `📊 已识别出 ${txs.length} 笔账单流水记录！`,
  };
}

/**
 * Answers natural language data management & financial analytics queries using live DB snapshot.
 */
export async function answerDataQueryWithAI(
  question: string,
  dbSnapshot: {
    month: string;
    defaultCurrency: string;
    totalMonthExpense: number;
    totalMonthIncome: number;
    categoryTotals: Record<string, number>;
    accounts: Array<{ name: string; type: string; balance: number; currency: string }>;
    recentTransactions: Array<{ date: string; description: string; amount: number; type: string; category: string; subCategory?: string | null; accountName?: string | null }>;
    pendingTodos: Array<{ title: string; priority: string; dueDate?: string | null }>;
    recentNotes: Array<{ title: string; content: string; category: string }>;
    savingsGoals?: Array<{ name: string; currentAmount: number; targetAmount: number; currency: string; isCompleted: boolean }>;
    openIous?: Array<{ personName: string; direction: string; remaining: number; currency: string; description?: string | null }>;
    lhdnYearTotals?: Array<{ code: string; label: string; spent: number; annualLimitMyr: number | null }>;
    activeBills?: Array<{ name: string; amount: number; currency: string; frequency: string; nextDueDate: string }>;
  },
  userApiKey?: string
): Promise<string> {
  const apiKey = userApiKey || process.env.GEMINI_API_KEY;
  const goalsText =
    dbSnapshot.savingsGoals && dbSnapshot.savingsGoals.length > 0
      ? dbSnapshot.savingsGoals
          .map((g) => {
            const pct = g.targetAmount > 0 ? Math.min(100, (g.currentAmount / g.targetAmount) * 100).toFixed(0) : "0";
            return `- ${g.name}: ${g.currency} ${g.currentAmount.toFixed(2)} / ${g.targetAmount.toFixed(2)} (${pct}%${g.isCompleted ? " · 已达成" : ""})`;
          })
          .join("\n")
      : "暂无存钱罐目标";

  const iouText =
    dbSnapshot.openIous && dbSnapshot.openIous.length > 0
      ? dbSnapshot.openIous
          .map(
            (i) =>
              `- ${i.direction === "I_OWE" ? `我欠 ${i.personName}` : `${i.personName} 欠我`}: ${i.currency} ${i.remaining.toFixed(2)}${i.description ? ` (${i.description})` : ""}`
          )
          .join("\n")
      : "暂无未结清借还/AA";

  const lhdnText =
    dbSnapshot.lhdnYearTotals && dbSnapshot.lhdnYearTotals.length > 0
      ? dbSnapshot.lhdnYearTotals
          .map(
            (t) =>
              `- ${t.code} (${t.label}): RM ${t.spent.toFixed(2)}${t.annualLimitMyr ? ` / 法定上限 RM ${t.annualLimitMyr}` : ""}`
          )
          .join("\n")
      : "今年暂无已打标 LHDN 报税减免记录";

  const billsText =
    dbSnapshot.activeBills && dbSnapshot.activeBills.length > 0
      ? dbSnapshot.activeBills
          .map((b) => `- ${b.name}: ${b.currency} ${b.amount.toFixed(2)} (${b.frequency}, 下次到期 ${b.nextDueDate})`)
          .join("\n")
      : "暂无活跃周期账单";

  if (apiKey) {
    try {
      const genAI = new GoogleGenerativeAI(apiKey);
      const prompt = `你是 IV4N6Hub 的私人财务与数据管家 AI。请根据以下实时数据库快照，用清晰、亲切、带 Emoji 的中文回答用户的查询或数据管理请求。

用户问题: "${question}"

【本月 (${dbSnapshot.month}) 财务汇总 (${dbSnapshot.defaultCurrency})】:
- 本月总支出: ${dbSnapshot.defaultCurrency} ${dbSnapshot.totalMonthExpense.toFixed(2)}
- 本月总收入: ${dbSnapshot.defaultCurrency} ${dbSnapshot.totalMonthIncome.toFixed(2)}
- 净结余: ${dbSnapshot.defaultCurrency} ${(dbSnapshot.totalMonthIncome - dbSnapshot.totalMonthExpense).toFixed(2)}
- 各分类支出明细: ${JSON.stringify(dbSnapshot.categoryTotals)}

【当前账户资产余额】:
${dbSnapshot.accounts.map((a) => `- ${a.name} (${a.type}): ${a.currency} ${a.balance.toFixed(2)}`).join("\n") || "暂无账户"}

【未结清 AA 垫付 / 借还 (IOU)】:
${iouText}

【存钱罐目标进度 (Savings Goals)】:
${goalsText}

【本年度马来西亚 LHDN 报税减免汇总】:
${lhdnText}

【活跃周期固定账单】:
${billsText}

【最近 15 笔交易流水】:
${dbSnapshot.recentTransactions.map((t) => `- [${t.date}] ${t.type === "INCOME" ? "+" : "-"}${dbSnapshot.defaultCurrency} ${t.amount.toFixed(2)} | ${t.description} (${t.category}${t.subCategory ? ` / ${t.subCategory}` : ""})${t.accountName ? ` [${t.accountName}]` : ""}`).join("\n") || "暂无交易"}

【未完成待办任务 (${dbSnapshot.pendingTodos.length} 项)】:
${dbSnapshot.pendingTodos.map((td) => `- [${td.priority}] ${td.title}${td.dueDate ? ` (截止: ${td.dueDate})` : ""}`).join("\n") || "全部已完成"}

【最近便签备忘】:
${dbSnapshot.recentNotes.map((n) => `- ${n.title}: ${n.content.slice(0, 80)}`).join("\n") || "暂无便签"}

要求：
1. 直接给出准确的数字、列表或统计结论，排版清晰（使用项目符号）。
2. 不要编造快照之外的数据。`;

      const result = await generateContentWithFallback(genAI, apiKey, prompt, {
        temperature: 0.2,
        maxOutputTokens: 1200,
      });
      return result.response.text().trim();
    } catch (e) {
      console.warn("Data query AI fallback:", e);
    }
  }

  // Fallback local summary without AI key
  const catLines = Object.entries(dbSnapshot.categoryTotals)
    .sort((a, b) => b[1] - a[1])
    .map(([cat, amt]) => `• ${cat}: ${dbSnapshot.defaultCurrency} ${amt.toFixed(2)}`)
    .join("\n");
  const accLines = dbSnapshot.accounts
    .map((a) => `• ${a.name}: ${a.currency} ${a.balance.toFixed(2)}`)
    .join("\n");

  return `📊 **${dbSnapshot.month} 账本实时数据汇总**\n\n💰 **本月收支**：\n• 总支出：${dbSnapshot.defaultCurrency} ${dbSnapshot.totalMonthExpense.toFixed(2)}\n• 总收入：${dbSnapshot.defaultCurrency} ${dbSnapshot.totalMonthIncome.toFixed(2)}\n\n📂 **分类支出**：\n${catLines || "• 暂无记录"}\n\n💳 **账户余额**：\n${accLines || "• 暂无账户"}\n\n🤝 **未结清借还**：\n${iouText}\n\n🎯 **存钱罐**：\n${goalsText}\n\n📋 **待办事项**：共 ${dbSnapshot.pendingTodos.length} 项待完成`;
}

