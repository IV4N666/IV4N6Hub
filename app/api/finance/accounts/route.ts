import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeAccountSummary, serializeAccount } from "@/lib/ledger";
import { convertCurrency, detectMultiCurrency, getFxRates } from "@/lib/fx";
import { requireAuth, parseFiniteNumber, handleApiError } from "@/lib/api-utils";
import { DEFAULT_CURRENCY, VALID_CURRENCY_CODES } from "@/lib/constants";

export const dynamic = "force-dynamic";

const VALID_ACCOUNT_TYPES = new Set([
  "CASH",
  "BANK",
  "E_WALLET",
  "CREDIT_CARD",
  "INVESTMENT",
  "OTHER",
]);

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const includeArchived = searchParams.get("includeArchived") === "true";

    const [rawAccounts, config, fxTable] = await Promise.all([
      db.account.findMany({
        where: includeArchived ? undefined : { isArchived: false },
        orderBy: { createdAt: "asc" },
        include: {
          _count: { select: { transactions: true, transfersIn: true } },
        },
      }),
      db.appConfig.findUnique({
        where: { id: "default" },
        select: { defaultCurrency: true },
      }),
      getFxRates(),
    ]);

    const baseCurrency = config?.defaultCurrency || DEFAULT_CURRENCY;
    const accounts = rawAccounts.map(serializeAccount);
    // Net worth counts only active (non-archived) accounts, converted into baseCurrency
    const activeAccounts = accounts.filter((a) => !a.isArchived);
    const isMultiCurrency = detectMultiCurrency(
      activeAccounts.map((a) => a.currency),
      baseCurrency
    );
    const convertedActive = activeAccounts.map((a) => ({
      ...a,
      balance: convertCurrency(a.balance, a.currency, baseCurrency, fxTable.rates),
    }));
    const summary = computeAccountSummary(convertedActive);

    return NextResponse.json({
      success: true,
      count: accounts.length,
      accounts,
      summary,
      fxInfo: {
        baseCurrency,
        isMultiCurrency,
        source: fxTable.source,
        updatedAt: fxTable.updatedAt,
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch accounts");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json({ success: false, error: "Account name is required" }, { status: 400 });
    }

    const type = VALID_ACCOUNT_TYPES.has(body.type) ? body.type : "BANK";
    const currency =
      typeof body.currency === "string" && VALID_CURRENCY_CODES.has(body.currency)
        ? body.currency
        : DEFAULT_CURRENCY;

    const parsedBal = body.balance === undefined || body.balance === "" ? 0 : parseFiniteNumber(body.balance);
    if (parsedBal === null) {
      return NextResponse.json({ success: false, error: "Invalid initial balance" }, { status: 400 });
    }

    const account = await db.account.create({
      data: {
        name,
        type,
        currency,
        balance: parsedBal,
        initialBalance: parsedBal,
        color: typeof body.color === "string" && body.color.trim() ? body.color.trim() : "#3b82f6",
        icon: typeof body.icon === "string" && body.icon.trim() ? body.icon.trim() : "Wallet",
      },
    });

    return NextResponse.json({ success: true, account: serializeAccount(account) });
  } catch (error) {
    return handleApiError(error, "Failed to create account");
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ success: false, error: "Account ID is required" }, { status: 400 });
    }

    const updateData: Record<string, any> = {};
    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return NextResponse.json({ success: false, error: "Account name cannot be empty" }, { status: 400 });
      }
      updateData.name = name;
    }
    if (body.type !== undefined) {
      if (!VALID_ACCOUNT_TYPES.has(body.type)) {
        return NextResponse.json({ success: false, error: "Invalid account type" }, { status: 400 });
      }
      updateData.type = body.type;
    }
    if (body.currency !== undefined) {
      if (typeof body.currency !== "string" || !VALID_CURRENCY_CODES.has(body.currency)) {
        return NextResponse.json({ success: false, error: "Invalid currency" }, { status: 400 });
      }
      updateData.currency = body.currency;
    }
    if (body.balance !== undefined && body.balance !== "") {
      const bal = parseFiniteNumber(body.balance);
      if (bal === null) {
        return NextResponse.json({ success: false, error: "Invalid balance value" }, { status: 400 });
      }
      updateData.balance = bal;
    }
    if (typeof body.color === "string" && body.color.trim()) updateData.color = body.color.trim();
    if (typeof body.icon === "string" && body.icon.trim()) updateData.icon = body.icon.trim();
    if (typeof body.isArchived === "boolean") updateData.isArchived = body.isArchived;

    const updated = await db.account.update({ where: { id }, data: updateData });
    return NextResponse.json({ success: true, account: serializeAccount(updated) });
  } catch (error) {
    return handleApiError(error, "Failed to update account");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const hard = searchParams.get("hard") === "true";

    if (!id) {
      return NextResponse.json({ success: false, error: "Account ID is required" }, { status: 400 });
    }

    if (hard) {
      const txCount = await db.transaction.count({
        where: { OR: [{ accountId: id }, { toAccountId: id }] },
      });
      if (txCount > 0) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot permanently delete an account with ${txCount} historical transactions. Archive it instead.`,
          },
          { status: 400 }
        );
      }
      await db.account.delete({ where: { id } });
      return NextResponse.json({ success: true, message: "Account permanently deleted" });
    }

    // Soft-archive account and pause linked auto-executing recurring bills
    const [archived] = await db.$transaction([
      db.account.update({ where: { id }, data: { isArchived: true } }),
      db.recurringBill.updateMany({ where: { accountId: id }, data: { isActive: false } }),
    ]);

    return NextResponse.json({ success: true, account: serializeAccount(archived) });
  } catch (error) {
    return handleApiError(error, "Failed to archive/delete account");
  }
}
