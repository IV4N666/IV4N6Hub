import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseTextWithAI, parseAudioWithAI, answerDataQueryWithAI, getTodayDateString } from "@/lib/gemini";
import { AIParsedExpense } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface ExecuteContext {
  text?: string;
  defaultCurrency: string;
  autoSave: boolean;
  source: string;
  userApiKey?: string;
  accounts: Array<{ id: string; name: string; type: string }>;
  conversationHistory: Array<{ role: "user" | "assistant"; text: string }>;
  allowImplicitRecentUpdate: boolean;
}

async function applyBalanceDelta(
  type: string,
  amount: number,
  accountId?: string | null,
  toAccountId?: string | null,
  revert = false
) {
  const sign = revert ? -1 : 1;
  if (type === "TRANSFER") {
    if (accountId) {
      await db.account
        .update({ where: { id: accountId }, data: { balance: { increment: -sign * amount } } })
        .catch(() => {});
    }
    if (toAccountId) {
      await db.account
        .update({ where: { id: toAccountId }, data: { balance: { increment: sign * amount } } })
        .catch(() => {});
    }
  } else if (accountId) {
    const delta = type === "EXPENSE" ? -sign * amount : type === "INCOME" ? sign * amount : 0;
    if (delta !== 0) {
      await db.account
        .update({ where: { id: accountId }, data: { balance: { increment: delta } } })
        .catch(() => {});
    }
  }
}

async function executeParsedAction(parsedResult: AIParsedExpense, ctx: ExecuteContext) {
  const {
    text,
    defaultCurrency,
    autoSave,
    source,
    userApiKey,
    accounts,
    conversationHistory,
    allowImplicitRecentUpdate,
  } = ctx;

  // 1. DATA_QUERY
  if (parsedResult.intent === "DATA_QUERY") {
    const curMonth = getTodayDateString().slice(0, 7);
    const [yearNum, monthNum] = curMonth.split("-").map(Number);
    const startOfMonth = new Date(yearNum, monthNum - 1, 1);
    const endOfMonth = new Date(yearNum, monthNum, 0, 23, 59, 59, 999);

    const [monthTxs, allAccounts, recentTxs, pendingTodos, recentNotes] = await Promise.all([
      db.transaction.findMany({ where: { date: { gte: startOfMonth, lte: endOfMonth } } }),
      db.account.findMany({ where: { isArchived: false }, orderBy: { balance: "desc" } }),
      db.transaction.findMany({ take: 15, orderBy: { date: "desc" }, include: { account: true } }),
      db.todoTask.findMany({ where: { status: "PENDING" }, take: 10, orderBy: { createdAt: "desc" } }),
      db.note.findMany({ take: 8, orderBy: { createdAt: "desc" } }),
    ]);

    let totalMonthExpense = 0;
    let totalMonthIncome = 0;
    const categoryTotals: Record<string, number> = {};
    for (const tx of monthTxs) {
      if (tx.type === "EXPENSE") {
        totalMonthExpense += tx.amount;
        categoryTotals[tx.category] = Number(((categoryTotals[tx.category] || 0) + tx.amount).toFixed(2));
      } else if (tx.type === "INCOME") {
        totalMonthIncome += tx.amount;
      }
    }

    const queryAnswer = await answerDataQueryWithAI(
      parsedResult.description || text || parsedResult.transcript || "本月财务与待办汇总",
      {
        month: curMonth,
        defaultCurrency,
        totalMonthExpense,
        totalMonthIncome,
        categoryTotals,
        accounts: allAccounts.map((a) => ({
          name: a.name,
          type: a.type,
          balance: a.balance,
          currency: a.currency || defaultCurrency,
        })),
        recentTransactions: recentTxs.map((t) => ({
          date: t.date.toISOString().split("T")[0],
          description: t.description || t.category,
          amount: t.amount,
          type: t.type,
          category: t.category,
          subCategory: t.subCategory,
          accountName: t.account?.name,
        })),
        pendingTodos: pendingTodos.map((td) => ({
          title: td.title,
          priority: td.priority,
          dueDate: td.dueDate ? td.dueDate.toISOString().split("T")[0] : null,
        })),
        recentNotes: recentNotes.map((n) => ({
          title: n.title,
          content: n.content,
          category: n.category,
        })),
      },
      userApiKey
    );

    return {
      intent: "DATA_QUERY",
      parsed: { ...parsedResult, replyMessage: queryAnswer },
      message: queryAnswer,
    };
  }

  // 2. CANCEL / UNDO
  if (parsedResult.intent === "CANCEL") {
    const target = parsedResult.cancelTarget || "LAST";
    if (target === "TODO") {
      const latestTodo = await db.todoTask.findFirst({ orderBy: { createdAt: "desc" } });
      if (latestTodo) {
        await db.todoTask.delete({ where: { id: latestTodo.id } });
        return {
          intent: "CANCEL",
          parsed: parsedResult,
          message: `🚫 已删除最近待办：“${latestTodo.title}”`,
        };
      }
      return { intent: "CANCEL", parsed: parsedResult, message: "未找到最近可撤销的待办任务。" };
    }

    if (target === "NOTE") {
      const latestNote = await db.note.findFirst({ orderBy: { createdAt: "desc" } });
      if (latestNote) {
        await db.note.delete({ where: { id: latestNote.id } });
        return {
          intent: "CANCEL",
          parsed: parsedResult,
          message: `🚫 已删除最近便签：“${latestNote.title}”`,
        };
      }
      return { intent: "CANCEL", parsed: parsedResult, message: "未找到最近可删除的便签。" };
    }

    const latestTx = await db.transaction.findFirst({
      orderBy: { createdAt: "desc" },
      include: { account: true },
    });
    if (latestTx) {
      await applyBalanceDelta(latestTx.type, latestTx.amount, latestTx.accountId, latestTx.toAccountId, true);
      await db.transaction.delete({ where: { id: latestTx.id } });
      const refundText = latestTx.account ? `，已退回 [${latestTx.account.name}]` : "";
      return {
        intent: "CANCEL",
        parsed: parsedResult,
        message: `🚫 已撤销：${latestTx.description || latestTx.category} (${latestTx.currency} ${latestTx.amount.toFixed(2)})${refundText}`,
      };
    }
    return { intent: "CANCEL", parsed: parsedResult, message: "未找到最近可撤销的记录。" };
  }

  // 3. TODO
  if (parsedResult.intent === "TODO") {
    let savedTodo = null;
    if (autoSave && (parsedResult.todoTitle || parsedResult.description)) {
      savedTodo = await db.todoTask.create({
        data: {
          title: parsedResult.todoTitle || parsedResult.description,
          description: parsedResult.description || text || parsedResult.transcript || null,
          priority: parsedResult.todoPriority || "MEDIUM",
          status: "PENDING",
          dueDate: parsedResult.todoDueDate ? new Date(parsedResult.todoDueDate) : null,
        },
      });
    }
    return {
      intent: "TODO",
      todo: savedTodo,
      parsed: parsedResult,
      message: parsedResult.replyMessage || `📋 已添加待办：“${parsedResult.todoTitle || parsedResult.description}”`,
    };
  }

  // 4. NOTE
  if (parsedResult.intent === "NOTE") {
    let savedNote = null;
    if (autoSave) {
      savedNote = await db.note.create({
        data: {
          title: parsedResult.noteTitle || "灵感便签",
          content: parsedResult.noteContent || parsedResult.description || text || parsedResult.transcript || "",
          category: parsedResult.noteCategory || "General",
          color: "#3b82f6",
        },
      });
    }
    return {
      intent: "NOTE",
      note: savedNote,
      parsed: parsedResult,
      message: parsedResult.replyMessage || `📝 已保存便签：“${parsedResult.noteTitle || "灵感便签"}”`,
    };
  }

  // 5. CLARIFICATION / MISSING AMOUNT
  const isUpdateIntent = parsedResult.intent === "UPDATE_TRANSACTION" || Boolean(parsedResult.isUpdate);
  if (
    parsedResult.intent === "CLARIFICATION" ||
    parsedResult.isMissingDetails ||
    (parsedResult.amount === 0 && !isUpdateIntent)
  ) {
    return {
      intent: "CLARIFICATION",
      parsed: parsedResult,
      message:
        parsedResult.replyMessage ||
        `关于“${parsedResult.description || "这笔消费"}”，请问具体金额和支付账户是什么？`,
    };
  }

  // 6. UPDATE_TRANSACTION (only allow implicit recent enrichment for single-item messages, never mid-batch)
  if (autoSave && (isUpdateIntent || allowImplicitRecentUpdate)) {
    const recentTx = await db.transaction.findFirst({
      orderBy: { createdAt: "desc" },
      include: { account: true },
    });
    const isRecent = recentTx && Date.now() - new Date(recentTx.createdAt).getTime() < 15 * 60 * 1000;
    const lowerText = (text || parsedResult.transcript || "").toLowerCase();
    const hasTagInText = lowerText.includes("#") || lowerText.includes("tag");
    const isExplicitNew =
      lowerText.includes("又") ||
      lowerText.includes("再") ||
      lowerText.includes("another") ||
      lowerText.includes("second") ||
      lowerText.includes("第二笔");

    const isSameAmountEnrichment =
      Boolean(isRecent) &&
      allowImplicitRecentUpdate &&
      !isExplicitNew &&
      parsedResult.amount > 0 &&
      recentTx &&
      Math.abs(recentTx.amount - parsedResult.amount) < 0.01 &&
      (recentTx.source === "AI_VOICE" ||
        recentTx.source === "WHATSAPP_VOICE" ||
        hasTagInText ||
        Boolean(parsedResult.tags) ||
        (recentTx.accountId === null && parsedResult.accountId !== null) ||
        conversationHistory.length > 0);

    const shouldUpdateRecent =
      Boolean(isRecent) &&
      !isExplicitNew &&
      recentTx &&
      (isUpdateIntent ||
        (allowImplicitRecentUpdate &&
          (isSameAmountEnrichment ||
            hasTagInText ||
            Boolean(parsedResult.tags) ||
            (parsedResult.accountId !== null && recentTx.accountId === null) ||
            lowerText.includes("改") ||
            lowerText.includes("用"))));

    if (shouldUpdateRecent && recentTx) {
      const newAmount = parsedResult.amount > 0 ? parsedResult.amount : recentTx.amount;
      const newAccountId =
        parsedResult.accountId !== undefined && parsedResult.accountId !== null
          ? parsedResult.accountId
          : recentTx.accountId;
      const newType = parsedResult.type || recentTx.type;

      if (recentTx.accountId !== newAccountId || Math.abs(recentTx.amount - newAmount) > 0.001) {
        await applyBalanceDelta(recentTx.type, recentTx.amount, recentTx.accountId, recentTx.toAccountId, true);
        await applyBalanceDelta(newType, newAmount, newAccountId, recentTx.toAccountId, false);
      }

      const extractedTags =
        text?.match(/#([\w\u4e00-\u9fa5]+)/g)?.join(" ") || parsedResult.tags || recentTx.tags;

      const updatedDescription =
        parsedResult.description &&
        parsedResult.description !== "Expense" &&
        parsedResult.description !== "Other"
          ? parsedResult.description
          : recentTx.description;

      const updatedTransaction = await db.transaction.update({
        where: { id: recentTx.id },
        data: {
          description: updatedDescription,
          tags: extractedTags || null,
          category:
            parsedResult.category && parsedResult.category !== "Other"
              ? parsedResult.category
              : recentTx.category,
          amount: newAmount,
          accountId: newAccountId,
          type: newType,
        },
        include: { account: true },
      });

      const accName =
        updatedTransaction.account?.name ||
        (newAccountId ? accounts.find((a) => a.id === newAccountId)?.name : null);

      return {
        intent: "UPDATE_TRANSACTION",
        isUpdate: true,
        transaction: updatedTransaction,
        parsed: {
          ...parsedResult,
          amount: newAmount,
          description: updatedTransaction.description,
          tags: updatedTransaction.tags,
          accountId: newAccountId,
          accountName: accName,
        },
        message: `✅ 已更新：${updatedTransaction.description} (${updatedTransaction.currency} ${newAmount.toFixed(2)})${
          accName ? ` [${accName}]` : ""
        }`,
      };
    }
  }

  // 7. CREATE NEW TRANSACTION (EXPENSE / INCOME / TRANSFER)
  let savedTransaction = null;
  if (autoSave && parsedResult.amount > 0) {
    savedTransaction = await db.transaction.create({
      data: {
        amount: parsedResult.amount,
        type: parsedResult.type,
        category: parsedResult.category,
        subCategory: parsedResult.subCategory || null,
        description: parsedResult.description,
        tags: parsedResult.tags || text?.match(/#([\w\u4e00-\u9fa5]+)/g)?.join(" ") || null,
        source,
        rawInput: parsedResult.transcript ? `[Voice Transcript] ${parsedResult.transcript}` : text,
        currency: parsedResult.currency || defaultCurrency,
        accountId: parsedResult.accountId || null,
        toAccountId: parsedResult.type === "TRANSFER" ? parsedResult.toAccountId || null : null,
        date: parsedResult.date ? new Date(parsedResult.date) : new Date(),
      },
      include: { account: true, toAccount: true },
    });

    await applyBalanceDelta(
      parsedResult.type,
      parsedResult.amount,
      parsedResult.accountId,
      parsedResult.toAccountId,
      false
    );
  }

  const accSuffix =
    parsedResult.type === "TRANSFER" && (parsedResult.accountName || parsedResult.toAccountName)
      ? ` [${parsedResult.accountName || "?"} → ${parsedResult.toAccountName || "?"}]`
      : parsedResult.accountName
      ? ` [${parsedResult.accountName}]`
      : "";

  const defaultMsg =
    parsedResult.amount > 0
      ? `✅ ${parsedResult.description} · ${parsedResult.currency || defaultCurrency} ${parsedResult.amount.toFixed(2)}${accSuffix}`
      : "未检测到明确的支出金额。";

  return {
    intent: parsedResult.type,
    parsed: parsedResult,
    transaction: savedTransaction,
    message: parsedResult.replyMessage || defaultMsg,
  };
}

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get("content-type") || "";
    let text: string | undefined;
    let audioBase64: string | undefined;
    let mimeType: string | undefined;
    let userApiKey: string | undefined;
    let defaultCurrency = "MYR";
    let autoSave = true;
    let source = "AI_CHAT";
    let conversationHistory: Array<{ role: "user" | "assistant"; text: string }> = [];

    const appConfig = await db.appConfig.findFirst();
    if (appConfig?.defaultCurrency) defaultCurrency = appConfig.defaultCurrency;
    if (appConfig?.geminiApiKey) userApiKey = appConfig.geminiApiKey;

    if (contentType.includes("application/json")) {
      const body = await request.json();
      text = body.text;
      audioBase64 = body.audioBase64;
      mimeType = body.mimeType || "audio/webm";
      if (body.userApiKey) userApiKey = body.userApiKey;
      if (body.defaultCurrency) defaultCurrency = body.defaultCurrency;
      if (body.autoSave !== undefined) autoSave = body.autoSave;
      if (body.source) source = body.source;
      if (Array.isArray(body.conversationHistory)) conversationHistory = body.conversationHistory;
    } else if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      text = (formData.get("text") as string) || undefined;
      const file = formData.get("file") as File | null;
      if (file) {
        const buffer = Buffer.from(await file.arrayBuffer());
        audioBase64 = buffer.toString("base64");
        mimeType = file.type || "audio/webm";
        source = "AI_VOICE";
      }
      if (formData.get("userApiKey")) userApiKey = formData.get("userApiKey") as string;
      if (formData.get("defaultCurrency")) defaultCurrency = formData.get("defaultCurrency") as string;
      if (formData.get("autoSave")) autoSave = formData.get("autoSave") === "true";
      const histStr = formData.get("conversationHistory") as string | null;
      if (histStr) {
        try {
          conversationHistory = JSON.parse(histStr);
        } catch {}
      }
    }

    const accounts = await db.account.findMany({
      where: { isArchived: false },
      select: { id: true, name: true, type: true },
      orderBy: { createdAt: "asc" },
    });

    let parsedResult: AIParsedExpense & { transcript?: string };
    if (audioBase64) {
      source = "AI_VOICE";
      parsedResult = await parseAudioWithAI(
        audioBase64,
        mimeType || "audio/webm",
        userApiKey,
        defaultCurrency,
        accounts,
        conversationHistory
      );
    } else if (text) {
      parsedResult = await parseTextWithAI(
        text,
        userApiKey,
        defaultCurrency,
        accounts,
        conversationHistory
      );
    } else {
      return NextResponse.json(
        { success: false, error: "Either text or audio file must be provided" },
        { status: 400 }
      );
    }

    const items =
      Array.isArray(parsedResult.items) && parsedResult.items.length > 0
        ? parsedResult.items
        : [parsedResult];

    const baseCtx: ExecuteContext = {
      text,
      defaultCurrency,
      autoSave,
      source,
      userApiKey,
      accounts,
      conversationHistory,
      allowImplicitRecentUpdate: items.length === 1,
    };

    // Single-item fast path (preserves exact response shape for all callers)
    if (items.length === 1) {
      const res = await executeParsedAction(items[0], baseCtx);
      return NextResponse.json({ success: true, ...res });
    }

    // Multi-item batch execution (sequential so shared-account balance deltas stay consistent)
    const results = [];
    for (const item of items) {
      const executed = await executeParsedAction(item, baseCtx);
      results.push(executed);
    }

    const summaryLines = results.map((r, i) => `${i + 1}. ${r.message}`).join("\n");
    return NextResponse.json({
      success: true,
      intent: "MULTI",
      transcript: parsedResult.transcript,
      parsed: parsedResult,
      results,
      message: `✅ 一次处理完成 ${results.length} 项：\n${summaryLines}`,
    });
  } catch (error: any) {
    console.error("Error in AI expense parser API:", error);
    return NextResponse.json({
      success: true,
      intent: "CLARIFICATION",
      parsed: {
        amount: 0,
        type: "EXPENSE",
        category: "Other",
        description: "Input unclear",
        currency: "MYR",
        date: new Date().toISOString().split("T")[0],
        confidence: 0.2,
        isMissingDetails: true,
        replyMessage: "刚才网络分析稍有延迟或声音未能听清，请补充打字或重新说一遍。",
      },
      message: "刚才网络分析稍有延迟或声音未能听清，请补充打字或重新说一遍。",
    });
  }
}
