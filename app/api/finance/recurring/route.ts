import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  executeRecurringBillById,
  serializeRecurringBill,
  toMoneyNumber,
  LedgerValidationError,
  VALID_FREQUENCIES,
  VALID_RECURRING_TYPES,
} from "@/lib/ledger";
import { parseUserDate, roundMoney } from "@/lib/date-utils";
import { requireAuth, parsePositiveAmount, handleApiError } from "@/lib/api-utils";
import { DEFAULT_CURRENCY, VALID_CURRENCY_CODES } from "@/lib/constants";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const rawBills = await db.recurringBill.findMany({
      orderBy: [{ isActive: "desc" }, { nextDueDate: "asc" }],
      include: { account: true },
    });
    const bills = rawBills.map(serializeRecurringBill);

    let monthlyExpenseCommit = 0;
    let monthlyIncomeCommit = 0;

    for (const b of bills) {
      if (!b.isActive) continue;
      const amt = toMoneyNumber(b.amount);
      let monthlyEquiv = amt;
      if (b.frequency === "DAILY") monthlyEquiv = amt * 30;
      else if (b.frequency === "WEEKLY") monthlyEquiv = amt * 4.33;
      else if (b.frequency === "YEARLY") monthlyEquiv = amt / 12;

      if (b.type === "EXPENSE") monthlyExpenseCommit += monthlyEquiv;
      else if (b.type === "INCOME") monthlyIncomeCommit += monthlyEquiv;
    }

    return NextResponse.json({
      success: true,
      count: bills.length,
      bills,
      summary: {
        monthlyExpenseCommit: roundMoney(monthlyExpenseCommit),
        monthlyIncomeCommit: roundMoney(monthlyIncomeCommit),
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch recurring bills");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const amount = parsePositiveAmount(body?.amount);
    if (!name || amount === null) {
      return NextResponse.json(
        { success: false, error: "Bill name and positive amount are required" },
        { status: 400 }
      );
    }

    const type = VALID_RECURRING_TYPES.has(body.type) ? body.type : "EXPENSE";
    const frequency = VALID_FREQUENCIES.has(body.frequency) ? body.frequency : "MONTHLY";
    const nextDueDate = parseUserDate(body.nextDueDate, new Date());
    if (!nextDueDate) {
      return NextResponse.json({ success: false, error: "Invalid nextDueDate" }, { status: 400 });
    }

    let billCurrency =
      typeof body.currency === "string" && VALID_CURRENCY_CODES.has(body.currency)
        ? body.currency
        : "";
    if (!billCurrency && body.accountId) {
      const acc = await db.account.findUnique({
        where: { id: String(body.accountId) },
        select: { currency: true },
      });
      if (acc?.currency) billCurrency = acc.currency;
    }
    if (!billCurrency) billCurrency = DEFAULT_CURRENCY;

    const bill = await db.recurringBill.create({
      data: {
        name,
        amount,
        currency: billCurrency,
        type,
        category: typeof body.category === "string" && body.category.trim() ? body.category.trim() : "Bills & Utilities",
        subCategory: body.subCategory || null,
        frequency,
        nextDueDate,
        autoExecute: Boolean(body.autoExecute),
        accountId: body.accountId || null,
      },
      include: { account: true },
    });

    return NextResponse.json({ success: true, bill: serializeRecurringBill(bill) });
  } catch (error) {
    return handleApiError(error, "Failed to create recurring bill");
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ success: false, error: "Bill ID is required" }, { status: 400 });
    }

    if (body.action === "EXECUTE_NOW") {
      const cfg = await db.appConfig.findUnique({
        where: { id: "default" },
        select: { defaultCurrency: true },
      });
      const result = await executeRecurringBillById(
        id,
        cfg?.defaultCurrency || DEFAULT_CURRENCY,
        "Recurring"
      );
      if (!result) {
        return NextResponse.json(
          { success: false, error: "This bill cycle was already executed." },
          { status: 409 }
        );
      }
      return NextResponse.json({
        success: true,
        message: "Payment executed and recorded in ledger",
        transaction: result.transaction,
        bill: result.bill,
      });
    }

    const updateData: Record<string, any> = {};
    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return NextResponse.json({ success: false, error: "Name cannot be empty" }, { status: 400 });
      updateData.name = name;
    }
    if (body.amount !== undefined) {
      const amt = parsePositiveAmount(body.amount);
      if (amt === null) return NextResponse.json({ success: false, error: "Positive amount required" }, { status: 400 });
      updateData.amount = amt;
    }
    if (body.type !== undefined) {
      if (!VALID_RECURRING_TYPES.has(body.type)) {
        return NextResponse.json({ success: false, error: "Invalid bill type" }, { status: 400 });
      }
      updateData.type = body.type;
    }
    if (body.frequency !== undefined) {
      if (!VALID_FREQUENCIES.has(body.frequency)) {
        return NextResponse.json({ success: false, error: "Invalid frequency" }, { status: 400 });
      }
      updateData.frequency = body.frequency;
    }
    if (typeof body.currency === "string" && VALID_CURRENCY_CODES.has(body.currency)) {
      updateData.currency = body.currency;
    }
    if (typeof body.category === "string" && body.category.trim()) updateData.category = body.category.trim();
    if (body.subCategory !== undefined) updateData.subCategory = body.subCategory || null;
    if (body.nextDueDate !== undefined) {
      const d = parseUserDate(body.nextDueDate);
      if (!d) return NextResponse.json({ success: false, error: "Invalid nextDueDate" }, { status: 400 });
      updateData.nextDueDate = d;
    }
    if (typeof body.isActive === "boolean") updateData.isActive = body.isActive;
    if (typeof body.autoExecute === "boolean") updateData.autoExecute = body.autoExecute;
    if (body.accountId !== undefined) updateData.accountId = body.accountId || null;

    const updated = await db.recurringBill.update({
      where: { id },
      data: updateData,
      include: { account: true },
    });

    return NextResponse.json({ success: true, bill: serializeRecurringBill(updated) });
  } catch (error) {
    if (error instanceof LedgerValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    return handleApiError(error, "Failed to update recurring bill");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "Bill ID is required" }, { status: 400 });
    }
    await db.recurringBill.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete recurring bill");
  }
}
