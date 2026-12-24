import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { createLedgerTransaction, serializeIou, toMoneyNumber } from "@/lib/ledger";
import { parseUserDate, roundMoney } from "@/lib/date-utils";
import { requireAuth, parsePositiveAmount, handleApiError } from "@/lib/api-utils";
import { DEFAULT_CURRENCY, VALID_CURRENCY_CODES } from "@/lib/constants";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const rawRecords = await db.iouRecord.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });
    const records = rawRecords.map(serializeIou);

    let totalOwedToMe = 0;
    let totalIOwe = 0;
    for (const r of records) {
      if (r.status !== "OPEN") continue;
      const remaining = Math.max(0, roundMoney(r.amount - r.paidAmount));
      if (r.direction === "I_OWE") totalIOwe += remaining;
      else totalOwedToMe += remaining;
    }

    return NextResponse.json({
      success: true,
      records,
      summary: {
        totalOwedToMe: roundMoney(totalOwedToMe),
        totalIOwe: roundMoney(totalIOwe),
        netIou: roundMoney(totalOwedToMe - totalIOwe),
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load IOU records");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const personName = typeof body?.personName === "string" ? body.personName.trim() : "";
    const amount = parsePositiveAmount(body?.amount);
    if (!personName || amount === null) {
      return NextResponse.json(
        { success: false, error: "Person name and positive amount are required" },
        { status: 400 }
      );
    }

    const direction = body.direction === "I_OWE" ? "I_OWE" : "OWED_TO_ME";
    const currency =
      typeof body.currency === "string" && VALID_CURRENCY_CODES.has(body.currency)
        ? body.currency
        : DEFAULT_CURRENCY;
    const dueDate = body.dueDate ? parseUserDate(body.dueDate) : null;

    const created = await db.iouRecord.create({
      data: {
        personName,
        direction,
        amount,
        paidAmount: 0,
        currency,
        description: typeof body.description === "string" && body.description.trim() ? body.description.trim() : null,
        status: "OPEN",
        dueDate,
      },
    });

    return NextResponse.json({ success: true, record: serializeIou(created) });
  } catch (error) {
    return handleApiError(error, "Failed to create IOU record");
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ success: false, error: "IOU ID is required" }, { status: 400 });
    }

    const existing = await db.iouRecord.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: "IOU record not found" }, { status: 404 });
    }

    // Record partial or full settlement, optionally syncing cashflow to an account in the ledger
    if (body.action === "SETTLE") {
      const totalAmt = toMoneyNumber(existing.amount);
      const alreadyPaid = toMoneyNumber(existing.paidAmount);
      const remaining = roundMoney(Math.max(0, totalAmt - alreadyPaid));
      const payAmt =
        body.payAmount !== undefined && body.payAmount !== ""
          ? parsePositiveAmount(body.payAmount)
          : remaining;

      if (payAmt === null || payAmt <= 0) {
        return NextResponse.json({ success: false, error: "Already settled or invalid amount" }, { status: 400 });
      }

      const appliedPay = Math.min(payAmt, remaining || payAmt);
      const nextPaid = roundMoney(alreadyPaid + appliedPay);
      const nextStatus = nextPaid >= totalAmt ? "SETTLED" : "OPEN";

      const updated = await db.iouRecord.update({
        where: { id },
        data: { paidAmount: nextPaid, status: nextStatus },
      });

      let transaction = null;
      if (body.recordToLedger && body.accountId) {
        transaction = await createLedgerTransaction({
          amount: appliedPay,
          type: existing.direction === "OWED_TO_ME" ? "INCOME" : "EXPENSE",
          category: existing.direction === "OWED_TO_ME" ? "Salary & Income" : "Other",
          description:
            existing.direction === "OWED_TO_ME"
              ? `IOU Repaid by ${existing.personName}${existing.description ? ` (${existing.description})` : ""}`
              : `Repaid IOU to ${existing.personName}${existing.description ? ` (${existing.description})` : ""}`,
          source: "WEB_MANUAL",
          currency: existing.currency,
          accountId: String(body.accountId),
          date: new Date(),
        });
      }

      return NextResponse.json({
        success: true,
        record: serializeIou(updated),
        transaction,
      });
    }

    const updateData: Record<string, any> = {};
    if (typeof body.personName === "string" && body.personName.trim()) {
      updateData.personName = body.personName.trim();
    }
    if (body.description !== undefined) {
      updateData.description = typeof body.description === "string" && body.description.trim() ? body.description.trim() : null;
    }
    if (body.status === "OPEN" || body.status === "SETTLED") {
      updateData.status = body.status;
      if (body.status === "OPEN") updateData.paidAmount = 0;
    }

    const updated = await db.iouRecord.update({ where: { id }, data: updateData });
    return NextResponse.json({ success: true, record: serializeIou(updated) });
  } catch (error) {
    return handleApiError(error, "Failed to update IOU record");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "IOU ID is required" }, { status: 400 });
    }
    await db.iouRecord.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete IOU record");
  }
}
