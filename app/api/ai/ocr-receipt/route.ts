import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseReceiptImageWithAI } from "@/lib/gemini";
import { createLedgerTransaction } from "@/lib/ledger";
import { parseUserDate } from "@/lib/date-utils";
import { requireAuth, handleApiError } from "@/lib/api-utils";
import { DEFAULT_CURRENCY } from "@/lib/constants";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const { imageBase64, mimeType = "image/jpeg", autoSave = false, accountId, defaultCurrency } = body;

    if (typeof imageBase64 !== "string" || !imageBase64.trim()) {
      return NextResponse.json({ success: false, error: "Image data is required" }, { status: 400 });
    }

    const appConfig = await db.appConfig.findUnique({
      where: { id: "default" },
      select: { defaultCurrency: true, geminiApiKey: true },
    });

    const resolvedCurrency = defaultCurrency || appConfig?.defaultCurrency || DEFAULT_CURRENCY;
    const userApiKey = appConfig?.geminiApiKey || undefined;

    const cleanBase64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
    const receipt = await parseReceiptImageWithAI(cleanBase64, mimeType, userApiKey, resolvedCurrency);

    let savedTransaction = null;
    if (autoSave && receipt.totalAmount > 0) {
      const itemsDesc =
        receipt.items?.length > 0 ? ` (${receipt.items.slice(0, 3).map((i) => i.name).join(", ")})` : "";
      savedTransaction = await createLedgerTransaction({
        amount: receipt.totalAmount,
        type: "EXPENSE",
        category: receipt.category,
        description: `${receipt.merchant}${itemsDesc}`,
        source: "RECEIPT_OCR",
        rawInput: `[Receipt Scan] ${receipt.merchant}`,
        currency: receipt.currency || resolvedCurrency,
        accountId: accountId || null,
        date: parseUserDate(receipt.date, new Date()) || new Date(),
      });
    }

    return NextResponse.json({ success: true, receipt, transaction: savedTransaction });
  } catch (error) {
    return handleApiError(error, "Failed to scan receipt");
  }
}
