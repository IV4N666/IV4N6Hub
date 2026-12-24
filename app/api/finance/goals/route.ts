import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { serializeGoal, toMoneyNumber } from "@/lib/ledger";
import { parseUserDate, roundMoney } from "@/lib/date-utils";
import {
  requireAuth,
  parsePositiveAmount,
  parseNonNegativeAmount,
  handleApiError,
} from "@/lib/api-utils";
import { DEFAULT_CURRENCY, VALID_CURRENCY_CODES } from "@/lib/constants";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const rawGoals = await db.savingsGoal.findMany({
      orderBy: [{ isCompleted: "asc" }, { createdAt: "desc" }],
    });
    const goals = rawGoals.map(serializeGoal);
    return NextResponse.json({ success: true, goals });
  } catch (error) {
    return handleApiError(error, "Failed to load savings goals");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const targetAmount = parsePositiveAmount(body?.targetAmount);
    const currentAmount =
      body?.currentAmount === undefined || body?.currentAmount === ""
        ? 0
        : parseNonNegativeAmount(body.currentAmount);

    if (!name || targetAmount === null || currentAmount === null) {
      return NextResponse.json(
        { success: false, error: "Goal name and valid positive target amount are required" },
        { status: 400 }
      );
    }

    const currency =
      typeof body.currency === "string" && VALID_CURRENCY_CODES.has(body.currency)
        ? body.currency
        : DEFAULT_CURRENCY;
    const deadline = body.deadline ? parseUserDate(body.deadline) : null;
    if (body.deadline && !deadline) {
      return NextResponse.json({ success: false, error: "Invalid deadline date" }, { status: 400 });
    }

    const created = await db.savingsGoal.create({
      data: {
        name,
        targetAmount,
        currentAmount,
        currency,
        deadline,
        color: typeof body.color === "string" && body.color.trim() ? body.color.trim() : "#10b981",
        isCompleted: currentAmount >= targetAmount,
      },
    });

    return NextResponse.json({ success: true, goal: serializeGoal(created) });
  } catch (error) {
    return handleApiError(error, "Failed to create savings goal");
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ success: false, error: "Goal ID is required" }, { status: 400 });
    }

    const existing = await db.savingsGoal.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: "Goal not found" }, { status: 404 });
    }

    // Quick top-up / withdraw action
    if (body.action === "CONTRIBUTE") {
      const delta = Number(body.delta);
      if (!Number.isFinite(delta) || delta === 0) {
        return NextResponse.json({ success: false, error: "Non-zero amount required" }, { status: 400 });
      }
      const nextCurrent = roundMoney(Math.max(0, toMoneyNumber(existing.currentAmount) + delta));
      const target = toMoneyNumber(existing.targetAmount);
      const updated = await db.savingsGoal.update({
        where: { id },
        data: {
          currentAmount: nextCurrent,
          isCompleted: nextCurrent >= target,
        },
      });
      return NextResponse.json({ success: true, goal: serializeGoal(updated) });
    }

    const updateData: Record<string, any> = {};
    if (typeof body.name === "string" && body.name.trim()) updateData.name = body.name.trim();
    if (body.targetAmount !== undefined) {
      const t = parsePositiveAmount(body.targetAmount);
      if (t === null) return NextResponse.json({ success: false, error: "Positive target required" }, { status: 400 });
      updateData.targetAmount = t;
    }
    if (body.currentAmount !== undefined) {
      const c = parseNonNegativeAmount(body.currentAmount);
      if (c === null) return NextResponse.json({ success: false, error: "Non-negative amount required" }, { status: 400 });
      updateData.currentAmount = c;
    }
    if (body.deadline !== undefined) {
      updateData.deadline = body.deadline ? parseUserDate(body.deadline) : null;
    }
    if (typeof body.color === "string" && body.color.trim()) updateData.color = body.color.trim();

    const finalTarget = updateData.targetAmount ?? toMoneyNumber(existing.targetAmount);
    const finalCurrent = updateData.currentAmount ?? toMoneyNumber(existing.currentAmount);
    updateData.isCompleted =
      typeof body.isCompleted === "boolean" ? body.isCompleted : finalCurrent >= finalTarget;

    const updated = await db.savingsGoal.update({ where: { id }, data: updateData });
    return NextResponse.json({ success: true, goal: serializeGoal(updated) });
  } catch (error) {
    return handleApiError(error, "Failed to update savings goal");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "Goal ID is required" }, { status: 400 });
    }
    await db.savingsGoal.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete savings goal");
  }
}
