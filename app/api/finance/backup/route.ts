import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  serializeAccount,
  serializeBudget,
  serializeGoal,
  serializeIou,
  serializeRecurringBill,
  serializeTransaction,
  toMoneyNumber,
} from "@/lib/ledger";
import { requireAuth, neutralizeCsvCell, handleApiError } from "@/lib/api-utils";
import { getMytCurrentYear, getMytTodayString, getMytYearRange, toMytDateString } from "@/lib/date-utils";
import { getTaxCategoryMeta } from "@/lib/constants";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const format = searchParams.get("format") || "json";
    const today = getMytTodayString();

    if (format === "lhdn-csv") {
      const parsedYear = parseInt(searchParams.get("year") || "", 10);
      const year =
        Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
          ? parsedYear
          : getMytCurrentYear();
      const { start, end } = getMytYearRange(year);

      const taxTxs = await db.transaction.findMany({
        where: {
          taxCategory: { not: null },
          date: { gte: start, lte: end },
        },
        orderBy: { date: "asc" },
        include: { account: true },
      });

      const headers = [
        "Date",
        "LHDN_Relief_Code",
        "LHDN_Relief_Category",
        "Annual_Limit_MYR",
        "Description",
        "Amount",
        "Currency",
        "Account",
        "Tags",
      ];

      const rows = taxTxs.map((t) => {
        const meta = getTaxCategoryMeta(t.taxCategory);
        return [
          toMytDateString(t.date),
          t.taxCategory || "",
          meta?.label || t.taxCategory || "",
          meta?.annualLimitMyr != null ? String(meta.annualLimitMyr) : "Varies",
          t.description || t.category,
          toMoneyNumber(t.amount).toFixed(2),
          t.currency,
          t.account?.name || "",
          t.tags || "",
        ];
      });

      const csvContent =
        "\uFEFF" +
        headers.join(",") +
        "\n" +
        rows.map((r) => r.map((cell) => neutralizeCsvCell(cell)).join(",")).join("\n");

      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="iv4n6hub_lhdn_relief_YA${year}.csv"`,
        },
      });
    }

    if (format === "csv") {
      const transactions = await db.transaction.findMany({
        orderBy: { date: "desc" },
        include: { account: true, toAccount: true },
      });

      const headers = [
        "Date",
        "Type",
        "Category",
        "SubCategory",
        "Description",
        "Amount",
        "Currency",
        "Account",
        "ToAccount",
        "Tags",
        "TaxCategory",
        "Source",
      ];

      const rows = transactions.map((t) => [
        toMytDateString(t.date),
        t.type,
        t.category,
        t.subCategory || "",
        t.description || "",
        toMoneyNumber(t.amount).toFixed(2),
        t.currency,
        t.account?.name || "",
        t.toAccount?.name || "",
        t.tags || "",
        t.taxCategory || "",
        t.source,
      ]);

      const csvContent =
        "\uFEFF" +
        headers.join(",") +
        "\n" +
        rows.map((r) => r.map((cell) => neutralizeCsvCell(cell)).join(",")).join("\n");

      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="iv4n6hub_transactions_${today}.csv"`,
        },
      });
    }

    const [accounts, budgets, recurring, transactions, todos, notes, merchantRules, savingsGoals, iouRecords] =
      await Promise.all([
        db.account.findMany({ orderBy: { createdAt: "asc" } }),
        db.categoryBudget.findMany({ orderBy: { category: "asc" } }),
        db.recurringBill.findMany({ orderBy: { createdAt: "asc" } }),
        db.transaction.findMany({ orderBy: { date: "desc" } }),
        db.todoTask.findMany({ orderBy: { createdAt: "desc" } }),
        db.note.findMany({ orderBy: { createdAt: "desc" } }),
        db.merchantRule.findMany({ orderBy: { createdAt: "desc" } }),
        db.savingsGoal.findMany({ orderBy: { createdAt: "desc" } }),
        db.iouRecord.findMany({ orderBy: { createdAt: "desc" } }),
      ]);

    return NextResponse.json({
      success: true,
      exportedAt: new Date().toISOString(),
      version: "2.3",
      stats: {
        accountsCount: accounts.length,
        transactionsCount: transactions.length,
        budgetsCount: budgets.length,
        recurringCount: recurring.length,
        todosCount: todos.length,
        notesCount: notes.length,
        merchantRulesCount: merchantRules.length,
        savingsGoalsCount: savingsGoals.length,
        iouRecordsCount: iouRecords.length,
      },
      data: {
        accounts: accounts.map(serializeAccount),
        budgets: budgets.map(serializeBudget),
        recurring: recurring.map(serializeRecurringBill),
        transactions: transactions.map(serializeTransaction),
        todos,
        notes,
        merchantRules,
        savingsGoals: savingsGoals.map(serializeGoal),
        iouRecords: iouRecords.map(serializeIou),
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to export backup");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    if (body?.mode !== "RESTORE_JSON" || !body?.data?.data) {
      return NextResponse.json({ success: false, error: "Invalid backup JSON format" }, { status: 400 });
    }

    const {
      accounts = [],
      budgets = [],
      recurring = [],
      transactions: txs = [],
      todos = [],
      notes = [],
      merchantRules = [],
      savingsGoals = [],
      iouRecords = [],
    } = body.data.data;

    if (!Array.isArray(accounts) || !Array.isArray(txs)) {
      return NextResponse.json({ success: false, error: "Backup data arrays are malformed" }, { status: 400 });
    }

    // Atomic full-snapshot restore inside a single Prisma transaction
    await db.$transaction(
      async (tx) => {
        for (const acc of accounts) {
          if (!acc?.id || !acc?.name) continue;
          const bal = Number.isFinite(Number(acc.balance)) ? Number(acc.balance) : 0;
          const initBal = Number.isFinite(Number(acc.initialBalance)) ? Number(acc.initialBalance) : bal;
          await tx.account.upsert({
            where: { id: acc.id },
            create: {
              id: acc.id,
              name: String(acc.name),
              type: acc.type || "BANK",
              currency: acc.currency || "MYR",
              balance: bal,
              initialBalance: initBal,
              color: acc.color || "#3b82f6",
              icon: acc.icon || "Wallet",
              isArchived: Boolean(acc.isArchived),
            },
            update: {
              name: String(acc.name),
              type: acc.type || "BANK",
              currency: acc.currency || "MYR",
              balance: bal,
              initialBalance: initBal,
              color: acc.color || "#3b82f6",
              icon: acc.icon || "Wallet",
              isArchived: Boolean(acc.isArchived),
            },
          });
        }

        for (const b of Array.isArray(budgets) ? budgets : []) {
          if (!b?.category) continue;
          const limit = Number.isFinite(Number(b.monthlyLimit)) ? Math.max(0, Number(b.monthlyLimit)) : 500;
          await tx.categoryBudget.upsert({
            where: { category: String(b.category) },
            create: {
              category: String(b.category),
              monthlyLimit: limit,
              color: b.color || "#3b82f6",
              icon: b.icon || "DollarSign",
            },
            update: { monthlyLimit: limit, color: b.color || "#3b82f6", icon: b.icon || "DollarSign" },
          });
        }

        for (const r of Array.isArray(recurring) ? recurring : []) {
          if (!r?.id || !r?.name) continue;
          await tx.recurringBill.upsert({
            where: { id: r.id },
            create: {
              id: r.id,
              name: String(r.name),
              amount: Math.abs(Number(r.amount) || 0),
              currency: r.currency || "MYR",
              type: r.type === "INCOME" ? "INCOME" : "EXPENSE",
              category: r.category || "Bills & Utilities",
              subCategory: r.subCategory || null,
              frequency: r.frequency || "MONTHLY",
              nextDueDate: r.nextDueDate ? new Date(r.nextDueDate) : new Date(),
              lastPaidDate: r.lastPaidDate ? new Date(r.lastPaidDate) : null,
              isActive: r.isActive !== false,
              autoExecute: Boolean(r.autoExecute),
              accountId: r.accountId || null,
            },
            update: {
              name: String(r.name),
              amount: Math.abs(Number(r.amount) || 0),
              currency: r.currency || "MYR",
              type: r.type === "INCOME" ? "INCOME" : "EXPENSE",
              category: r.category || "Bills & Utilities",
              subCategory: r.subCategory || null,
              frequency: r.frequency || "MONTHLY",
              nextDueDate: r.nextDueDate ? new Date(r.nextDueDate) : new Date(),
              lastPaidDate: r.lastPaidDate ? new Date(r.lastPaidDate) : null,
              isActive: r.isActive !== false,
              autoExecute: Boolean(r.autoExecute),
              accountId: r.accountId || null,
            },
          });
        }

        for (const item of txs) {
          if (!item?.id) continue;
          await tx.transaction.upsert({
            where: { id: item.id },
            create: {
              id: item.id,
              amount: Math.abs(Number(item.amount) || 0),
              type: item.type || "EXPENSE",
              category: item.category || "Other",
              subCategory: item.subCategory || null,
              tags: item.tags || null,
              description: item.description || null,
              source: item.source || "WEB_MANUAL",
              rawInput: item.rawInput || null,
              currency: item.currency || "MYR",
              taxCategory: item.taxCategory || null,
              accountId: item.accountId || null,
              toAccountId: item.type === "TRANSFER" ? item.toAccountId || null : null,
              date: item.date ? new Date(item.date) : new Date(),
            },
            update: {
              amount: Math.abs(Number(item.amount) || 0),
              type: item.type || "EXPENSE",
              category: item.category || "Other",
              subCategory: item.subCategory || null,
              tags: item.tags || null,
              description: item.description || null,
              source: item.source || "WEB_MANUAL",
              rawInput: item.rawInput || null,
              currency: item.currency || "MYR",
              taxCategory: item.taxCategory || null,
              accountId: item.accountId || null,
              toAccountId: item.type === "TRANSFER" ? item.toAccountId || null : null,
              date: item.date ? new Date(item.date) : new Date(),
            },
          });
        }

        for (const td of Array.isArray(todos) ? todos : []) {
          if (!td?.id || !td?.title) continue;
          await tx.todoTask.upsert({
            where: { id: td.id },
            create: {
              id: td.id,
              title: String(td.title),
              description: td.description || null,
              status: td.status === "COMPLETED" ? "COMPLETED" : "PENDING",
              priority: ["HIGH", "MEDIUM", "LOW"].includes(td.priority) ? td.priority : "MEDIUM",
              dueDate: td.dueDate ? new Date(td.dueDate) : null,
            },
            update: {
              title: String(td.title),
              description: td.description || null,
              status: td.status === "COMPLETED" ? "COMPLETED" : "PENDING",
              priority: ["HIGH", "MEDIUM", "LOW"].includes(td.priority) ? td.priority : "MEDIUM",
              dueDate: td.dueDate ? new Date(td.dueDate) : null,
            },
          });
        }

        for (const n of Array.isArray(notes) ? notes : []) {
          if (!n?.id || !n?.title) continue;
          await tx.note.upsert({
            where: { id: n.id },
            create: {
              id: n.id,
              title: String(n.title),
              content: String(n.content || ""),
              category: n.category || "General",
              isPinned: Boolean(n.isPinned),
              color: n.color || "#3b82f6",
            },
            update: {
              title: String(n.title),
              content: String(n.content || ""),
              category: n.category || "General",
              isPinned: Boolean(n.isPinned),
              color: n.color || "#3b82f6",
            },
          });
        }

        for (const r of Array.isArray(merchantRules) ? merchantRules : []) {
          if (!r?.keyword || !r?.category) continue;
          const kw = String(r.keyword).trim().toLowerCase();
          if (kw.length < 2) continue;
          await tx.merchantRule.upsert({
            where: { keyword: kw },
            create: {
              keyword: kw,
              category: String(r.category),
              subCategory: r.subCategory || null,
              accountId: r.accountId || null,
              taxCategory: r.taxCategory || null,
            },
            update: {
              category: String(r.category),
              subCategory: r.subCategory || null,
              accountId: r.accountId || null,
              taxCategory: r.taxCategory || null,
            },
          });
        }

        for (const g of Array.isArray(savingsGoals) ? savingsGoals : []) {
          if (!g?.id || !g?.name) continue;
          const target = Math.max(0.01, Number(g.targetAmount) || 0.01);
          const current = Math.max(0, Number(g.currentAmount) || 0);
          await tx.savingsGoal.upsert({
            where: { id: g.id },
            create: {
              id: g.id,
              name: String(g.name),
              targetAmount: target,
              currentAmount: current,
              currency: g.currency || "MYR",
              deadline: g.deadline ? new Date(g.deadline) : null,
              color: g.color || "#10b981",
              isCompleted: Boolean(g.isCompleted),
            },
            update: {
              name: String(g.name),
              targetAmount: target,
              currentAmount: current,
              currency: g.currency || "MYR",
              deadline: g.deadline ? new Date(g.deadline) : null,
              color: g.color || "#10b981",
              isCompleted: Boolean(g.isCompleted),
            },
          });
        }

        for (const iou of Array.isArray(iouRecords) ? iouRecords : []) {
          if (!iou?.id || !iou?.personName) continue;
          const amt = Math.max(0.01, Number(iou.amount) || 0.01);
          const paid = Math.max(0, Number(iou.paidAmount) || 0);
          await tx.iouRecord.upsert({
            where: { id: iou.id },
            create: {
              id: iou.id,
              personName: String(iou.personName),
              direction: iou.direction === "I_OWE" ? "I_OWE" : "OWED_TO_ME",
              amount: amt,
              paidAmount: paid,
              currency: iou.currency || "MYR",
              description: iou.description || null,
              status: iou.status === "SETTLED" ? "SETTLED" : "OPEN",
              dueDate: iou.dueDate ? new Date(iou.dueDate) : null,
            },
            update: {
              personName: String(iou.personName),
              direction: iou.direction === "I_OWE" ? "I_OWE" : "OWED_TO_ME",
              amount: amt,
              paidAmount: paid,
              currency: iou.currency || "MYR",
              description: iou.description || null,
              status: iou.status === "SETTLED" ? "SETTLED" : "OPEN",
              dueDate: iou.dueDate ? new Date(iou.dueDate) : null,
            },
          });
        }
      },
      { timeout: 45000 }
    );

    return NextResponse.json({
      success: true,
      message: `Restored ${accounts.length} accounts, ${txs.length} transactions, ${budgets.length} budgets, ${recurring.length} bills.`,
    });
  } catch (error) {
    return handleApiError(error, "Failed to restore backup");
  }
}
