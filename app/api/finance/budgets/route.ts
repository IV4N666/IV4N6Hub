import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAuth, parseNonNegativeAmount, handleApiError } from "@/lib/api-utils";
import { serializeBudget } from "@/lib/ledger";
import { getCategoryMeta } from "@/lib/category-meta";

export const dynamic = "force-dynamic";

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const category = typeof body?.category === "string" ? body.category.trim() : "";
    const monthlyLimit = parseNonNegativeAmount(body?.monthlyLimit);

    if (!category || monthlyLimit === null) {
      return NextResponse.json(
        { success: false, error: "Valid category and non-negative monthlyLimit are required" },
        { status: 400 }
      );
    }

    const meta = getCategoryMeta(category);
    const updated = await db.categoryBudget.upsert({
      where: { category },
      update: { monthlyLimit },
      create: {
        category,
        monthlyLimit,
        color: typeof body.color === "string" && body.color.trim() ? body.color.trim() : meta.color,
        icon: typeof body.icon === "string" && body.icon.trim() ? body.icon.trim() : meta.icon,
      },
    });

    return NextResponse.json({ success: true, budget: serializeBudget(updated) });
  } catch (error) {
    return handleApiError(error, "Failed to update budget");
  }
}
