import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  createLedgerTransaction,
  updateLedgerTransaction,
  deleteLedgerTransaction,
  serializeTransaction,
  LedgerValidationError,
} from "@/lib/ledger";
import { getMytMonthRange, parseUserDate } from "@/lib/date-utils";
import {
  requireAuth,
  parsePositiveAmount,
  parseSafeLimit,
  handleApiError,
} from "@/lib/api-utils";
import { DEFAULT_CURRENCY, VALID_TAX_CATEGORY_CODES } from "@/lib/constants";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");
    const subCategory = searchParams.get("subCategory");
    const type = searchParams.get("type");
    const source = searchParams.get("source");
    const accountId = searchParams.get("accountId");
    const tag = searchParams.get("tag");
    const query = searchParams.get("q");
    const month = searchParams.get("month");
    const taxCategory = searchParams.get("taxCategory");
    const taxOnly = searchParams.get("taxOnly") === "true";
    const limit = parseSafeLimit(searchParams.get("limit"), 100, 500);
    const offsetRaw = parseInt(searchParams.get("offset") || "0", 10);
    const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;

    const where: any = {};
    if (category && category !== "ALL") where.category = category;
    if (subCategory && subCategory !== "ALL") where.subCategory = subCategory;
    if (type && type !== "ALL") where.type = type;

    if (source && source !== "ALL") {
      if (source === "AI_CHAT") {
        where.source = { in: ["AI_CHAT", "WHATSAPP_TEXT"] };
      } else if (source === "AI_VOICE") {
        where.source = { in: ["AI_VOICE", "WHATSAPP_VOICE"] };
      } else {
        where.source = source;
      }
    }

    const andConditions: any[] = [];
    if (accountId && accountId !== "ALL") {
      andConditions.push({ OR: [{ accountId }, { toAccountId: accountId }] });
    }
    if (tag) {
      where.tags = { contains: tag, mode: "insensitive" };
    }
    if (query) {
      andConditions.push({
        OR: [
          { description: { contains: query, mode: "insensitive" } },
          { category: { contains: query, mode: "insensitive" } },
          { subCategory: { contains: query, mode: "insensitive" } },
          { tags: { contains: query, mode: "insensitive" } },
          { rawInput: { contains: query, mode: "insensitive" } },
        ],
      });
    }
    if (andConditions.length > 0) where.AND = andConditions;

    if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      const { start, end } = getMytMonthRange(month);
      where.date = { gte: start, lte: end };
    }
    if (taxCategory && taxCategory !== "ALL") {
      where.taxCategory = taxCategory;
    } else if (taxOnly) {
      where.taxCategory = { not: null };
    }

    const [transactions, total] = await Promise.all([
      db.transaction.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: limit,
        skip: offset,
        include: { account: true, toAccount: true },
      }),
      db.transaction.count({ where }),
    ]);

    return NextResponse.json({
      success: true,
      count: transactions.length,
      total,
      hasMore: offset + transactions.length < total,
      transactions: transactions.map(serializeTransaction),
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch transactions");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const amount = parsePositiveAmount(body?.amount);
    if (amount === null) {
      return NextResponse.json(
        { success: false, error: "Valid positive amount is required" },
        { status: 400 }
      );
    }

    const parsedDate = parseUserDate(body.date, new Date());
    if (!parsedDate) {
      return NextResponse.json({ success: false, error: "Invalid transaction date" }, { status: 400 });
    }

    const transaction = await createLedgerTransaction({
      amount,
      type: body.type || "EXPENSE",
      category: body.category || "Other",
      subCategory: body.subCategory || null,
      tags: body.tags || null,
      description: body.description || null,
      source: body.source || "WEB_MANUAL",
      rawInput: body.rawInput || null,
      currency: body.currency || DEFAULT_CURRENCY,
      taxCategory:
        typeof body.taxCategory === "string" && VALID_TAX_CATEGORY_CODES.has(body.taxCategory)
          ? body.taxCategory
          : null,
      accountId: body.accountId || null,
      toAccountId: body.toAccountId || null,
      date: parsedDate,
    });

    return NextResponse.json({ success: true, transaction });
  } catch (error) {
    if (error instanceof LedgerValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return handleApiError(error, "Failed to create transaction");
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ success: false, error: "Transaction ID is required" }, { status: 400 });
    }

    let amount: number | undefined;
    if (body.amount !== undefined) {
      const parsed = parsePositiveAmount(body.amount);
      if (parsed === null) {
        return NextResponse.json(
          { success: false, error: "Amount must be a positive number" },
          { status: 400 }
        );
      }
      amount = parsed;
    }

    let date: Date | undefined;
    if (body.date !== undefined) {
      const parsed = parseUserDate(body.date);
      if (!parsed) {
        return NextResponse.json({ success: false, error: "Invalid date" }, { status: 400 });
      }
      date = parsed;
    }

    const updated = await updateLedgerTransaction({
      id,
      amount,
      type: body.type,
      category: body.category,
      subCategory: body.subCategory,
      tags: body.tags,
      description: body.description,
      taxCategory:
        body.taxCategory === undefined
          ? undefined
          : typeof body.taxCategory === "string" && VALID_TAX_CATEGORY_CODES.has(body.taxCategory)
          ? body.taxCategory
          : null,
      accountId: body.accountId,
      toAccountId: body.toAccountId,
      date,
    });

    return NextResponse.json({ success: true, transaction: updated });
  } catch (error) {
    if (error instanceof LedgerValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return handleApiError(error, "Failed to update transaction");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "Transaction ID is required" }, { status: 400 });
    }

    const deleted = await deleteLedgerTransaction(id);
    if (!deleted) {
      return NextResponse.json({ success: false, error: "Transaction not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete transaction");
  }
}
