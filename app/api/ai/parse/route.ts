import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseTextWithAI, parseAudioWithAI, answerDataQueryWithAI } from "@/lib/gemini";
import {
  createLedgerTransaction,
  updateLedgerTransaction,
  deleteLedgerTransaction,
  toMoneyNumber,
  serializeGoal,
  serializeIou,
  matchMerchantRule,
  MerchantRuleLike,
  LedgerValidationError,
} from "@/lib/ledger";
import {
  getMytCurrentMonth,
  getMytCurrentYear,
  getMytMonthRange,
  getMytYearRange,
  parseUserDate,
  toMytDateString,
  roundMoney,
} from "@/lib/date-utils";
import { requireAuth, handleApiError } from "@/lib/api-utils";
import { DEFAULT_CURRENCY, LHDN_TAX_CATEGORIES } from "@/lib/constants";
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
  rules: MerchantRuleLike[];
  allowRecentUpdate: boolean;
}

async function executeParsedAction(parsedResult: AIParsedExpense, ctx: ExecuteContext) {
  const { text, defaultCurrency, autoSave, source, userApiKey, accounts, rules, allowRecentUpdate } = ctx;

  // 1. DATA_QUERY (Omniscient snapshot: cashflow, accounts, IOUs, goals, LHDN, bills, todos, notes)
  if (parsedResult.intent === "DATA_QUERY") {
    const curMonth = getMytCurrentMonth();
    const { start: startOfMonth, end: endOfMonth } = getMytMonthRange(curMonth);
    const { start: startOfYear, end: endOfYear } = getMytYearRange(getMytCurrentYear());

    const [
      monthTxs,
      allAccounts,
      recentTxs,
      pendingTodos,
      recentNotes,
      savingsGoals,
      openIous,
      lhdnYearTxs,
      activeBills,
    ] = await Promise.all([
      db.transaction.findMany({ where: { date: { gte: startOfMonth, lte: endOfMonth } } }),
      db.account.findMany({ where: { isArchived: false }, orderBy: { balance: "desc" } }),
      db.transaction.findMany({ take: 15, orderBy: { date: "desc" }, include: { account: true } }),
      db.todoTask.findMany({ where: { status: "PENDING" }, take: 10, orderBy: { createdAt: "desc" } }),
      db.note.findMany({ take: 8, orderBy: { createdAt: "desc" } }),
      db.savingsGoal.findMany({ orderBy: { createdAt: "desc" } }),
      db.iouRecord.findMany({ where: { status: "OPEN" }, orderBy: { createdAt: "desc" } }),
      db.transaction.findMany({
        where: { taxCategory: { not: null }, date: { gte: startOfYear, lte: endOfYear } },
        select: { taxCategory: true, amount: true },
      }),
      db.recurringBill.findMany({ where: { isActive: true }, orderBy: { nextDueDate: "asc" } }),
    ]);

    let totalMonthExpense = 0;
    let totalMonthIncome = 0;
    const categoryTotals: Record<string, number> = {};
    for (const tx of monthTxs) {
      const amt = toMoneyNumber(tx.amount);
      if (tx.type === "EXPENSE") {
        totalMonthExpense += amt;
        categoryTotals[tx.category] = roundMoney((categoryTotals[tx.category] || 0) + amt);
      } else if (tx.type === "INCOME") {
        totalMonthIncome += amt;
      }
    }

    const lhdnMap = new Map<string, number>();
    for (const t of lhdnYearTxs) {
      if (!t.taxCategory) continue;
      lhdnMap.set(t.taxCategory, roundMoney((lhdnMap.get(t.taxCategory) || 0) + toMoneyNumber(t.amount)));
    }
    const lhdnYearTotals = LHDN_TAX_CATEGORIES.filter((c) => (lhdnMap.get(c.code) || 0) > 0).map((c) => ({
      code: c.code,
      label: c.label,
      spent: lhdnMap.get(c.code) || 0,
      annualLimitMyr: c.annualLimitMyr,
    }));

    const queryAnswer = await answerDataQueryWithAI(
      parsedResult.description || text || parsedResult.transcript || "本月财务与待办汇总",
      {
        month: curMonth,
        defaultCurrency,
        totalMonthExpense: roundMoney(totalMonthExpense),
        totalMonthIncome: roundMoney(totalMonthIncome),
        categoryTotals,
        accounts: allAccounts.map((a) => ({
          name: a.name,
          type: a.type,
          balance: toMoneyNumber(a.balance),
          currency: a.currency || defaultCurrency,
        })),
        recentTransactions: recentTxs.map((t) => ({
          date: toMytDateString(t.date),
          description: t.description || t.category,
          amount: toMoneyNumber(t.amount),
          type: t.type,
          category: t.category,
          subCategory: t.subCategory,
          accountName: t.account?.name,
        })),
        pendingTodos: pendingTodos.map((td) => ({
          title: td.title,
          priority: td.priority,
          dueDate: td.dueDate ? toMytDateString(td.dueDate) : null,
        })),
        recentNotes: recentNotes.map((n) => ({
          title: n.title,
          content: n.content,
          category: n.category,
        })),
        savingsGoals: savingsGoals.map((g) => ({
          name: g.name,
          currentAmount: toMoneyNumber(g.currentAmount),
          targetAmount: toMoneyNumber(g.targetAmount),
          currency: g.currency,
          isCompleted: g.isCompleted,
        })),
        openIous: openIous.map((i) => ({
          personName: i.personName,
          direction: i.direction,
          remaining: roundMoney(Math.max(0, toMoneyNumber(i.amount) - toMoneyNumber(i.paidAmount))),
          currency: i.currency,
          description: i.description,
        })),
        lhdnYearTotals,
        activeBills: activeBills.map((b) => ({
          name: b.name,
          amount: toMoneyNumber(b.amount),
          currency: b.currency,
          frequency: b.frequency,
          nextDueDate: toMytDateString(b.nextDueDate),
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

  // 2. CANCEL / UNDO (scoped to records created within last 24h to prevent accidental historical deletion)
  if (parsedResult.intent === "CANCEL") {
    const target = parsedResult.cancelTarget || "LAST";
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

    if (target === "TODO") {
      const latestTodo = await db.todoTask.findFirst({
        where: { createdAt: { gte: cutoff } },
        orderBy: { createdAt: "desc" },
      });
      if (latestTodo) {
        await db.todoTask.delete({ where: { id: latestTodo.id } });
        return { intent: "CANCEL", parsed: parsedResult, message: `🚫 已删除最近待办：“${latestTodo.title}”` };
      }
      return { intent: "CANCEL", parsed: parsedResult, message: "24 小时内未找到可撤销的待办任务。" };
    }

    if (target === "NOTE") {
      const latestNote = await db.note.findFirst({
        where: { createdAt: { gte: cutoff } },
        orderBy: { createdAt: "desc" },
      });
      if (latestNote) {
        await db.note.delete({ where: { id: latestNote.id } });
        return { intent: "CANCEL", parsed: parsedResult, message: `🚫 已删除最近便签：“${latestNote.title}”` };
      }
      return { intent: "CANCEL", parsed: parsedResult, message: "24 小时内未找到可删除的便签。" };
    }

    if (target === "IOU") {
      const latestIou = await db.iouRecord.findFirst({
        where: { createdAt: { gte: cutoff } },
        orderBy: { createdAt: "desc" },
      });
      if (latestIou) {
        await db.iouRecord.delete({ where: { id: latestIou.id } });
        return {
          intent: "CANCEL",
          parsed: parsedResult,
          message: `🚫 已删除最近借还记录：${latestIou.personName} (${latestIou.currency} ${toMoneyNumber(latestIou.amount).toFixed(2)})`,
        };
      }
      return { intent: "CANCEL", parsed: parsedResult, message: "24 小时内未找到可删除的借还记录。" };
    }

    const latestTx = await db.transaction.findFirst({
      where: { createdAt: { gte: cutoff } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (latestTx) {
      const deleted = await deleteLedgerTransaction(latestTx.id);
      if (deleted) {
        const refundText = deleted.account ? `，已退回 [${deleted.account.name}]` : "";
        return {
          intent: "CANCEL",
          parsed: parsedResult,
          message: `🚫 已撤销：${deleted.description || deleted.category} (${deleted.currency} ${deleted.amount.toFixed(2)})${refundText}`,
        };
      }
    }
    return { intent: "CANCEL", parsed: parsedResult, message: "24 小时内未找到可撤销的交易记录。" };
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
          dueDate: parseUserDate(parsedResult.todoDueDate),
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

  // 4b. IOU / SPLIT BILL
  if (parsedResult.intent === "IOU") {
    const personName = parsedResult.iouPerson || parsedResult.description || "Friend";
    const amt = roundMoney(Math.abs(parsedResult.amount || 0));
    if (amt <= 0) {
      return {
        intent: "CLARIFICATION",
        parsed: { ...parsedResult, isMissingDetails: true },
        message: `识别到与 ${personName} 的借还/AA，但缺少具体金额，请补充金额。`,
      };
    }
    const direction = parsedResult.iouDirection === "I_OWE" ? "I_OWE" : "OWED_TO_ME";
    let savedIou = null;
    if (autoSave) {
      const created = await db.iouRecord.create({
        data: {
          personName,
          direction,
          amount: amt,
          paidAmount: 0,
          currency: parsedResult.currency || defaultCurrency,
          description: parsedResult.description || null,
          status: "OPEN",
        },
      });
      savedIou = serializeIou(created);
    }
    const dirLabel = direction === "I_OWE" ? `我欠 ${personName}` : `${personName} 欠我`;
    return {
      intent: "IOU",
      iou: savedIou,
      parsed: parsedResult,
      message: `🤝 已记录借还（${dirLabel}）：${parsedResult.currency || defaultCurrency} ${amt.toFixed(2)}${
        parsedResult.description ? ` · ${parsedResult.description}` : ""
      }`,
    };
  }

  // 4c. SAVINGS GOAL CONTRIBUTION
  if (parsedResult.intent === "GOAL_CONTRIBUTE") {
    const goalQuery = (parsedResult.goalName || parsedResult.description || "").trim();
    const amt = roundMoney(Math.abs(parsedResult.amount || 0));
    if (!goalQuery || amt <= 0) {
      return {
        intent: "CLARIFICATION",
        parsed: { ...parsedResult, isMissingDetails: true },
        message: "请说明要存入哪个存钱罐目标以及具体金额。",
      };
    }
    const goals = await db.savingsGoal.findMany({ orderBy: { createdAt: "desc" } });
    const qLower = goalQuery.toLowerCase();
    const matched = goals.find(
      (g) =>
        g.name.toLowerCase().includes(qLower) || qLower.includes(g.name.toLowerCase())
    );
    if (!matched) {
      const names = goals.map((g) => `「${g.name}」`).join("、");
      return {
        intent: "CLARIFICATION",
        parsed: { ...parsedResult, isMissingDetails: true },
        message: names
          ? `未找到名为“${goalQuery}”的存钱罐，当前已有目标：${names}。请先在账户页新建或指定已有目标名称。`
          : `尚未创建名为“${goalQuery}”的存钱罐，请先前往「账户与资产 → Savings Goals」创建目标。`,
      };
    }
    let updatedGoal = serializeGoal(matched);
    if (autoSave) {
      const nextCurrent = roundMoney(toMoneyNumber(matched.currentAmount) + amt);
      const target = toMoneyNumber(matched.targetAmount);
      const saved = await db.savingsGoal.update({
        where: { id: matched.id },
        data: { currentAmount: nextCurrent, isCompleted: nextCurrent >= target },
      });
      updatedGoal = serializeGoal(saved);
    }
    const pct =
      updatedGoal.targetAmount > 0
        ? Math.min(100, (updatedGoal.currentAmount / updatedGoal.targetAmount) * 100).toFixed(0)
        : "0";
    return {
      intent: "GOAL_CONTRIBUTE",
      goal: updatedGoal,
      parsed: { ...parsedResult, goalName: updatedGoal.name },
      message: `🎯 存钱罐「${updatedGoal.name}」+${updatedGoal.currency} ${amt.toFixed(2)}（当前进度 ${updatedGoal.currency} ${updatedGoal.currentAmount.toFixed(2)} / ${updatedGoal.targetAmount.toFixed(2)} · ${pct}%）`,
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

  // 6. Explicit UPDATE_TRANSACTION only (never implicitly hijack a fresh expense containing "用"/"#")
  if (autoSave && isUpdateIntent && allowRecentUpdate) {
    const recentTx = await db.transaction.findFirst({
      orderBy: { createdAt: "desc" },
      include: { account: true },
    });
    const isRecent = recentTx && Date.now() - new Date(recentTx.createdAt).getTime() < 15 * 60 * 1000;

    if (isRecent && recentTx) {
      const newAmount = parsedResult.amount > 0 ? parsedResult.amount : toMoneyNumber(recentTx.amount);
      const newAccountId =
        parsedResult.accountId !== undefined && parsedResult.accountId !== null
          ? parsedResult.accountId
          : recentTx.accountId;
      const newToAccountId =
        parsedResult.toAccountId !== undefined && parsedResult.toAccountId !== null
          ? parsedResult.toAccountId
          : recentTx.toAccountId;
      const newType = parsedResult.type || recentTx.type;
      const extractedTags =
        text?.match(/#([\w\u4e00-\u9fa5]+)/g)?.join(" ") || parsedResult.tags || recentTx.tags;
      const updatedDescription =
        parsedResult.description &&
        parsedResult.description !== "Expense" &&
        parsedResult.description !== "Other"
          ? parsedResult.description
          : recentTx.description;

      const updatedTransaction = await updateLedgerTransaction({
        id: recentTx.id,
        amount: newAmount,
        type: newType,
        category:
          parsedResult.category && parsedResult.category !== "Other"
            ? parsedResult.category
            : recentTx.category,
        description: updatedDescription,
        tags: extractedTags || null,
        accountId: newAccountId,
        toAccountId: newToAccountId,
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
          amount: updatedTransaction.amount,
          description: updatedTransaction.description,
          tags: updatedTransaction.tags,
          accountId: updatedTransaction.accountId,
          accountName: accName,
          toAccountName: updatedTransaction.toAccount?.name || null,
        },
        message: `✅ 已更新：${updatedTransaction.description} (${updatedTransaction.currency} ${updatedTransaction.amount.toFixed(2)})${
          accName ? ` [${accName}]` : ""
        }`,
      };
    }
  }

  // 7. CREATE NEW TRANSACTION (Atomic via lib/ledger.ts + personal Merchant Rules + LHDN auto-tag)
  let savedTransaction = null;
  let effectiveCategory = parsedResult.category;
  let effectiveSubCategory = parsedResult.subCategory || null;
  let effectiveAccountId = parsedResult.accountId || null;
  let effectiveAccountName = parsedResult.accountName || null;
  let effectiveTaxCategory: string | null =
    parsedResult.type === "EXPENSE" ? parsedResult.taxCategory || null : null;

  if (parsedResult.type !== "TRANSFER" && rules.length > 0) {
    const matched = matchMerchantRule(
      `${parsedResult.description || ""} ${parsedResult.transcript || ""} ${text || ""}`,
      rules
    );
    if (matched) {
      effectiveCategory = matched.category;
      if (matched.subCategory) effectiveSubCategory = matched.subCategory;
      if (!effectiveAccountId && matched.accountId) {
        effectiveAccountId = matched.accountId;
        effectiveAccountName = accounts.find((a) => a.id === matched.accountId)?.name || effectiveAccountName;
      }
      if (matched.taxCategory) effectiveTaxCategory = matched.taxCategory;
    }
  }

  if (autoSave && parsedResult.amount > 0) {
    // If TRANSFER is missing either account, ask for clarification instead of failing or corrupting balance
    if (
      parsedResult.type === "TRANSFER" &&
      (!effectiveAccountId || !parsedResult.toAccountId || effectiveAccountId === parsedResult.toAccountId)
    ) {
      return {
        intent: "CLARIFICATION",
        parsed: { ...parsedResult, isMissingDetails: true },
        message: `识别到转账 ${parsedResult.currency || defaultCurrency} ${parsedResult.amount.toFixed(2)}，请说明转出和转入的两个不同账户。`,
      };
    }

    savedTransaction = await createLedgerTransaction({
      amount: parsedResult.amount,
      type: parsedResult.type,
      category: effectiveCategory,
      subCategory: effectiveSubCategory,
      description: parsedResult.description,
      tags: parsedResult.tags || text?.match(/#([\w\u4e00-\u9fa5]+)/g)?.join(" ") || null,
      source,
      rawInput: parsedResult.transcript ? `[Voice Transcript] ${parsedResult.transcript}` : text,
      currency: parsedResult.currency || defaultCurrency,
      taxCategory: effectiveTaxCategory,
      accountId: effectiveAccountId,
      toAccountId: parsedResult.type === "TRANSFER" ? parsedResult.toAccountId || null : null,
      date: parseUserDate(parsedResult.date, new Date()) || new Date(),
    });
  }

  const resolvedParsed = {
    ...parsedResult,
    category: effectiveCategory,
    subCategory: effectiveSubCategory,
    taxCategory: effectiveTaxCategory,
    accountId: effectiveAccountId,
    accountName: effectiveAccountName,
  };

  const accSuffix =
    resolvedParsed.type === "TRANSFER" && (resolvedParsed.accountName || resolvedParsed.toAccountName)
      ? ` [${resolvedParsed.accountName || "?"} → ${resolvedParsed.toAccountName || "?"}]`
      : resolvedParsed.accountName
      ? ` [${resolvedParsed.accountName}]`
      : "";

  const defaultMsg =
    resolvedParsed.amount > 0
      ? `✅ ${resolvedParsed.description} · ${resolvedParsed.currency || defaultCurrency} ${resolvedParsed.amount.toFixed(2)}${accSuffix}`
      : "未检测到明确的支出金额。";

  return {
    intent: resolvedParsed.type,
    parsed: resolvedParsed,
    transaction: savedTransaction,
    message: resolvedParsed.replyMessage || defaultMsg,
  };
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const contentType = request.headers.get("content-type") || "";
    let text: string | undefined;
    let audioBase64: string | undefined;
    let mimeType: string | undefined;
    let userApiKey: string | undefined;
    let defaultCurrency = DEFAULT_CURRENCY;
    let autoSave = true;
    let source = "AI_CHAT";
    let conversationHistory: Array<{ role: "user" | "assistant"; text: string }> = [];

    const appConfig = await db.appConfig.findUnique({
      where: { id: "default" },
      select: { defaultCurrency: true, geminiApiKey: true },
    });
    if (appConfig?.defaultCurrency) defaultCurrency = appConfig.defaultCurrency;
    if (appConfig?.geminiApiKey) userApiKey = appConfig.geminiApiKey;

    if (contentType.includes("application/json")) {
      const body = await request.json();
      text = typeof body.text === "string" ? body.text : undefined;
      audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : undefined;
      mimeType = typeof body.mimeType === "string" ? body.mimeType : "audio/webm";
      if (typeof body.userApiKey === "string" && body.userApiKey) userApiKey = body.userApiKey;
      if (typeof body.defaultCurrency === "string" && body.defaultCurrency) defaultCurrency = body.defaultCurrency;
      if (body.autoSave !== undefined) autoSave = Boolean(body.autoSave);
      if (typeof body.source === "string" && body.source) source = body.source;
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
      if (formData.get("defaultCurrency")) defaultCurrency = String(formData.get("defaultCurrency"));
      if (formData.get("autoSave")) autoSave = formData.get("autoSave") === "true";
      const histStr = formData.get("conversationHistory") as string | null;
      if (histStr) {
        try {
          conversationHistory = JSON.parse(histStr);
        } catch {}
      }
    }

    const [accounts, rules] = await Promise.all([
      db.account.findMany({
        where: { isArchived: false },
        select: { id: true, name: true, type: true },
        orderBy: { createdAt: "asc" },
      }),
      db.merchantRule.findMany().catch(() => []),
    ]);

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
        { success: false, error: "Either text or audio must be provided" },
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
      rules,
      allowRecentUpdate: items.length === 1,
    };

    if (items.length === 1) {
      const res = await executeParsedAction(items[0], baseCtx);
      return NextResponse.json({ success: true, ...res });
    }

    const results = [];
    for (const item of items) {
      results.push(await executeParsedAction(item, baseCtx));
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
  } catch (error) {
    if (error instanceof LedgerValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return handleApiError(error, "AI parsing failed. Please try again.");
  }
}
