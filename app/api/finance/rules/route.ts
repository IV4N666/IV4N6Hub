import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAuth, handleApiError } from "@/lib/api-utils";
import { VALID_TAX_CATEGORY_CODES } from "@/lib/constants";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const rules = await db.merchantRule.findMany({
      orderBy: [{ createdAt: "desc" }],
    });
    return NextResponse.json({ success: true, rules });
  } catch (error) {
    return handleApiError(error, "Failed to load merchant rules");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const keyword = typeof body?.keyword === "string" ? body.keyword.trim().toLowerCase() : "";
    const category = typeof body?.category === "string" ? body.category.trim() : "";

    if (!keyword || keyword.length < 2 || !category) {
      return NextResponse.json(
        { success: false, error: "Keyword (at least 2 characters) and category are required" },
        { status: 400 }
      );
    }

    const taxCategory =
      typeof body.taxCategory === "string" && VALID_TAX_CATEGORY_CODES.has(body.taxCategory)
        ? body.taxCategory
        : null;

    const rule = await db.merchantRule.upsert({
      where: { keyword },
      create: {
        keyword,
        category,
        subCategory: typeof body.subCategory === "string" && body.subCategory.trim() ? body.subCategory.trim() : null,
        accountId: typeof body.accountId === "string" && body.accountId.trim() ? body.accountId.trim() : null,
        taxCategory,
      },
      update: {
        category,
        subCategory: typeof body.subCategory === "string" && body.subCategory.trim() ? body.subCategory.trim() : null,
        accountId: typeof body.accountId === "string" && body.accountId.trim() ? body.accountId.trim() : null,
        taxCategory,
      },
    });

    return NextResponse.json({ success: true, rule });
  } catch (error) {
    return handleApiError(error, "Failed to save merchant rule");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "Rule ID is required" }, { status: 400 });
    }
    await db.merchantRule.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete merchant rule");
  }
}
