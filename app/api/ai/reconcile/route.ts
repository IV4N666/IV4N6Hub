import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  parseBankStatementWithAI,
  ExtractedStatementTransaction,
  parseTextWithAI,
  analyzeUniversalFileWithAI,
} from "@/lib/gemini";
import {
  createLedgerTransaction,
  updateLedgerTransaction,
  toMoneyNumber,
  matchMerchantRule,
  LedgerValidationError,
} from "@/lib/ledger";
import { parseUserDate, toMytDateString, roundMoney } from "@/lib/date-utils";
import { requireAuth, parsePositiveAmount, handleApiError } from "@/lib/api-utils";
import { formatCurrency } from "@/lib/category-meta";
import { DEFAULT_CURRENCY } from "@/lib/constants";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function normalizeCompact(str: string): string {
  return (str || "").toLowerCase().replace(/[^\w\u4e00-\u9fa5]/g, "");
}

// Split tokens BEFORE stripping whitespace so multi-word merchant matching works properly
function areDescriptionsSimilar(descA: string, descB: string): boolean {
  const a = normalizeCompact(descA);
  const b = normalizeCompact(descB);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;

  const tokensA = (descA || "")
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((t) => t.length >= 3);
  return tokensA.some((token) => b.includes(token));
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const { action = "ANALYZE" } = body;

    const config = await db.appConfig
      .findUnique({
        where: { id: "default" },
        select: { geminiApiKey: true, defaultCurrency: true },
      })
      .catch(() => null);
    const userApiKey = config?.geminiApiKey || undefined;
    const defaultCurrency = config?.defaultCurrency || DEFAULT_CURRENCY;

    // 1. ANALYZE
    if (action === "ANALYZE") {
      const { fileBase64, mimeType = "application/pdf", fileName, accountId, currency = defaultCurrency } = body;
      if (typeof fileBase64 !== "string" || !fileBase64.trim()) {
        return NextResponse.json({ success: false, error: "File data is required" }, { status: 400 });
      }

      const lowerName = String(fileName || "").toLowerCase();
      let resolvedMime = String(mimeType || "").toLowerCase();
      if (lowerName.endsWith(".csv")) resolvedMime = "text/csv";
      else if (lowerName.endsWith(".txt") || lowerName.endsWith(".tsv")) resolvedMime = "text/plain";
      else if (lowerName.endsWith(".json")) resolvedMime = "application/json";
      else if (lowerName.endsWith(".webp")) resolvedMime = "image/webp";
      else if (lowerName.endsWith(".pdf") || fileBase64.startsWith("JVBERi0")) resolvedMime = "application/pdf";
      else if (lowerName.endsWith(".png") || fileBase64.startsWith("iVBORw0KGgo")) resolvedMime = "image/png";
      else if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg") || fileBase64.startsWith("/9j/")) resolvedMime = "image/jpeg";
      else if (!resolvedMime || resolvedMime.includes("octet-stream")) resolvedMime = "application/pdf";

      const accounts = await db.account.findMany({
        where: { isArchived: false },
        select: { id: true, name: true, type: true },
      });

      let statement;
      try {
        const smartDoc = await analyzeUniversalFileWithAI(
          fileBase64,
          resolvedMime,
          fileName || "uploaded-file",
          userApiKey,
          currency,
          accounts
        );

        // Case A: Single Receipt -> Atomic ledger write (apply Merchant Rules if matched)
        if (smartDoc.docType === "RECEIPT_SINGLE" && smartDoc.receipt && smartDoc.receipt.totalAmount > 0) {
          const r = smartDoc.receipt;
          const rules = await db.merchantRule.findMany().catch(() => []);
          const matchedRule = matchMerchantRule(r.merchant, rules);
          const resolvedCategory = matchedRule?.category || r.category || "Shopping & Groceries";
          const itemsDesc =
            r.items?.length > 0 ? ` (${r.items.slice(0, 3).map((i) => i.name).join(", ")})` : "";
          const savedTx = await createLedgerTransaction({
            amount: r.totalAmount,
            type: "EXPENSE",
            category: resolvedCategory,
            subCategory: matchedRule?.subCategory || null,
            description: `${r.merchant}${itemsDesc}`,
            source: "RECEIPT_OCR",
            rawInput: `[Receipt Scan] ${r.merchant}`,
            currency: r.currency || currency,
            taxCategory: matchedRule?.taxCategory || null,
            accountId: accountId || matchedRule?.accountId || null,
            date: parseUserDate(r.date, new Date()) || new Date(),
          });

          return NextResponse.json({
            success: true,
            docType: "RECEIPT_SINGLE",
            receipt: { ...r, category: resolvedCategory },
            transaction: savedTx,
            message: `🧾 已自动识别小票并记入账本：${r.merchant} (${formatCurrency(r.totalAmount, r.currency || currency)}) [${resolvedCategory}]`,
          });
        }

        // Case B: Todo / Note image or text file
        if (smartDoc.docType === "TODO_OR_NOTE") {
          const createdTodos = [];
          for (const td of Array.isArray(smartDoc.todos) ? smartDoc.todos : []) {
            if (td.title) {
              createdTodos.push(
                await db.todoTask.create({
                  data: {
                    title: td.title,
                    priority: td.priority || "MEDIUM",
                    status: "PENDING",
                    dueDate: parseUserDate(td.dueDate),
                  },
                })
              );
            }
          }

          let savedNote = null;
          if (smartDoc.noteContent || createdTodos.length === 0) {
            savedNote = await db.note.create({
              data: {
                title: smartDoc.noteTitle || fileName || "文件提取便签",
                content: smartDoc.noteContent || smartDoc.summaryMessage,
                category: "General",
                color: "#3b82f6",
              },
            });
          }

          return NextResponse.json({
            success: true,
            docType: "TODO_OR_NOTE",
            note: savedNote,
            todos: createdTodos,
            message:
              createdTodos.length > 0
                ? `📋 已提取并创建 ${createdTodos.length} 项待办任务`
                : `📝 已保存便签：“${savedNote?.title}”`,
          });
        }

        // Case C: Multi-row Statement
        statement =
          smartDoc.statement ||
          (await parseBankStatementWithAI(fileBase64, resolvedMime, userApiKey, currency, accounts));
      } catch (parseErr: any) {
        return NextResponse.json(
          { success: false, error: parseErr.message || "Failed to parse document" },
          { status: 400 }
        );
      }

      if (!statement.transactions || statement.transactions.length === 0) {
        return NextResponse.json({
          success: true,
          statement,
          summary: { totalStatementTransactions: 0, matchedCount: 0, discrepancyCount: 0, missingCount: 0, ambiguousCount: 0 },
          matched: [],
          discrepancies: [],
          missing: [],
          ambiguous: [],
          message: "未在账单文件中检测到有效交易记录。",
        });
      }

      // Safely compute min/max date window from valid statement dates
      let minDate: Date | null = null;
      let maxDate: Date | null = null;
      for (const t of statement.transactions) {
        const d = parseUserDate(t.date);
        if (!d) continue;
        if (!minDate || d < minDate) minDate = d;
        if (!maxDate || d > maxDate) maxDate = d;
      }
      const fallbackDate = new Date();
      const rangeStart = new Date((minDate || fallbackDate).getTime() - 4 * 24 * 60 * 60 * 1000);
      const rangeEnd = new Date((maxDate || fallbackDate).getTime() + 4 * 24 * 60 * 60 * 1000);

      const whereClause: any = { date: { gte: rangeStart, lte: rangeEnd } };
      if (accountId) whereClause.OR = [{ accountId }, { toAccountId: accountId }];

      const dbTransactions = await db.transaction.findMany({
        where: whereClause,
        include: { account: true },
        orderBy: { date: "asc" },
      });

      const matchedDbIds = new Set<string>();
      const matched: any[] = [];
      const discrepancies: any[] = [];
      const missing: ExtractedStatementTransaction[] = [];
      const ambiguous: ExtractedStatementTransaction[] = [];
      const stmtCurrency = statement.currency || currency;

      for (const stmtTx of statement.transactions) {
        const stmtDate = parseUserDate(stmtTx.date, fallbackDate) || fallbackDate;

        const exactMatch = dbTransactions.find((dbTx) => {
          if (matchedDbIds.has(dbTx.id)) return false;
          if (dbTx.type !== stmtTx.type) return false;
          if (dbTx.currency && stmtCurrency && dbTx.currency !== stmtCurrency) return false;
          if (Math.abs(toMoneyNumber(dbTx.amount) - stmtTx.amount) > 0.05) return false;
          const daysDiff = Math.abs(dbTx.date.getTime() - stmtDate.getTime()) / (1000 * 60 * 60 * 24);
          return daysDiff <= 3.5;
        });

        if (exactMatch) {
          matchedDbIds.add(exactMatch.id);
          matched.push({
            statementTx: stmtTx,
            dbTx: {
              id: exactMatch.id,
              date: toMytDateString(exactMatch.date),
              amount: toMoneyNumber(exactMatch.amount),
              description: exactMatch.description || "Transaction",
              category: exactMatch.category,
              subCategory: exactMatch.subCategory,
              accountName: exactMatch.account?.name,
            },
          });
          continue;
        }

        const discMatch = dbTransactions.find((dbTx) => {
          if (matchedDbIds.has(dbTx.id)) return false;
          if (dbTx.type !== stmtTx.type) return false;
          const daysDiff = Math.abs(dbTx.date.getTime() - stmtDate.getTime()) / (1000 * 60 * 60 * 24);
          if (daysDiff > 3.5) return false;
          return (
            areDescriptionsSimilar(dbTx.description || "", stmtTx.description) ||
            areDescriptionsSimilar(dbTx.description || "", stmtTx.rawNarration)
          );
        });

        if (discMatch) {
          const discDbAmount = toMoneyNumber(discMatch.amount);
          matchedDbIds.add(discMatch.id);
          discrepancies.push({
            statementTx: stmtTx,
            dbTx: {
              id: discMatch.id,
              date: toMytDateString(discMatch.date),
              amount: discDbAmount,
              description: discMatch.description || "Transaction",
              category: discMatch.category,
              subCategory: discMatch.subCategory,
              accountName: discMatch.account?.name,
            },
            difference: roundMoney(stmtTx.amount - discDbAmount),
          });
          continue;
        }

        if (stmtTx.isAmbiguous) ambiguous.push(stmtTx);
        else missing.push(stmtTx);
      }

      return NextResponse.json({
        success: true,
        statement: {
          bankName: statement.bankName,
          accountNumber: statement.accountNumber,
          statementPeriod: statement.statementPeriod,
          currency: stmtCurrency,
          totalDebit: statement.totalDebit,
          totalCredit: statement.totalCredit,
        },
        summary: {
          totalStatementTransactions: statement.transactions.length,
          matchedCount: matched.length,
          discrepancyCount: discrepancies.length,
          missingCount: missing.length,
          ambiguousCount: ambiguous.length,
        },
        matched,
        discrepancies,
        missing,
        ambiguous,
      });
    }

    // 2. BATCH_IMPORT (Atomic + dedup guard against double-click imports)
    if (action === "BATCH_IMPORT") {
      const { items, accountId } = body;
      if (!Array.isArray(items) || items.length === 0) {
        return NextResponse.json({ success: false, error: "No items provided" }, { status: 400 });
      }

      const rules = await db.merchantRule.findMany().catch(() => []);
      let importedCount = 0;
      let skippedCount = 0;

      for (const item of items) {
        const amt = parsePositiveAmount(item?.amount);
        if (amt === null) continue;

        const txType =
          item.type === "INCOME" ? "INCOME" : item.type === "TRANSFER" && item.toAccountId ? "TRANSFER" : "EXPENSE";
        const txDate = parseUserDate(item.date, new Date()) || new Date();
        const desc = String(item.description || "").trim() || "Statement Transaction";
        const matchedRule = txType !== "TRANSFER" ? matchMerchantRule(`${desc} ${item.rawNarration || ""}`, rules) : null;

        // Idempotency guard: skip if an identical AI_STATEMENT record was created in the last 10 minutes
        const dup = await db.transaction.findFirst({
          where: {
            source: "AI_STATEMENT",
            amount: amt,
            description: desc,
            createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) },
          },
          select: { id: true },
        });
        if (dup) {
          skippedCount += 1;
          continue;
        }

        await createLedgerTransaction({
          amount: amt,
          type: txType,
          category: matchedRule?.category || item.category || "Other",
          subCategory: matchedRule?.subCategory || item.subCategory || null,
          description: desc,
          rawInput: item.rawNarration || desc,
          source: "AI_STATEMENT",
          currency: item.currency || defaultCurrency,
          taxCategory: matchedRule?.taxCategory || null,
          accountId: item.accountId || accountId || matchedRule?.accountId || null,
          toAccountId: txType === "TRANSFER" ? item.toAccountId || null : null,
          date: txDate,
        });
        importedCount += 1;
      }

      return NextResponse.json({
        success: true,
        importedCount,
        skippedCount,
        message:
          skippedCount > 0
            ? `已导入 ${importedCount} 笔交易（跳过 ${skippedCount} 笔重复记录）。`
            : `成功批量导入 ${importedCount} 笔账单交易！`,
      });
    }

    // 3. APPLY_DISCREPANCY (Atomic via updateLedgerTransaction — works for EXPENSE, INCOME, and TRANSFER!)
    if (action === "APPLY_DISCREPANCY") {
      const { transactionId, newAmount, newDescription } = body;
      const targetAmount = parsePositiveAmount(newAmount);
      if (!transactionId || targetAmount === null) {
        return NextResponse.json(
          { success: false, error: "Valid transactionId and positive newAmount are required" },
          { status: 400 }
        );
      }

      const updated = await updateLedgerTransaction({
        id: String(transactionId),
        amount: targetAmount,
        ...(typeof newDescription === "string" && newDescription.trim()
          ? { description: newDescription.trim() }
          : {}),
      });

      return NextResponse.json({
        success: true,
        message: `已同步更新金额为 ${formatCurrency(updated.amount, updated.currency)}！`,
        transaction: updated,
      });
    }

    // 4. RESOLVE_CLARIFICATION (Atomic via createLedgerTransaction)
    if (action === "RESOLVE_CLARIFICATION") {
      const { item, userExplanation, accountId } = body;
      if (!item || typeof userExplanation !== "string" || !userExplanation.trim()) {
        return NextResponse.json(
          { success: false, error: "Item and explanation are required" },
          { status: 400 }
        );
      }

      const accounts = await db.account.findMany({
        where: { isArchived: false },
        select: { id: true, name: true, type: true },
      });

      const itemCurrency = item.currency || defaultCurrency;
      const parsed = await parseTextWithAI(
        `针对这笔账单交易（金额：${item.amount}，原描述：${item.rawNarration || item.description}），用户补充说明：${userExplanation}`,
        userApiKey,
        itemCurrency,
        accounts
      );

      const numAmount = parsePositiveAmount(item.amount) ?? parsePositiveAmount(parsed.amount);
      if (numAmount === null) {
        return NextResponse.json({ success: false, error: "Valid positive amount required" }, { status: 400 });
      }

      const txType =
        item.type === "INCOME"
          ? "INCOME"
          : (item.type === "TRANSFER" || parsed.type === "TRANSFER") &&
            (parsed.accountId || accountId || item.accountId) &&
            (parsed.toAccountId || item.toAccountId)
          ? "TRANSFER"
          : "EXPENSE";

      const finalCategory = parsed.category || item.category || "Other";
      const finalDescription = parsed.description || `${item.description} (${userExplanation.trim()})`;

      const createdTx = await createLedgerTransaction({
        amount: numAmount,
        type: txType,
        category: finalCategory,
        subCategory: parsed.subCategory || item.subCategory || null,
        description: finalDescription,
        rawInput: `${item.rawNarration || item.description} | 补充: ${userExplanation.trim()}`,
        source: "AI_STATEMENT",
        currency: itemCurrency,
        accountId: parsed.accountId || accountId || item.accountId || null,
        toAccountId: txType === "TRANSFER" ? parsed.toAccountId || item.toAccountId || null : null,
        date: parseUserDate(item.date, new Date()) || new Date(),
      });

      return NextResponse.json({
        success: true,
        message: `已补全并记录：${finalDescription} (${formatCurrency(numAmount, itemCurrency)})，分类：${finalCategory}`,
        transaction: createdTx,
      });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (error) {
    if (error instanceof LedgerValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return handleApiError(error, "Failed to process reconciliation");
  }
}
