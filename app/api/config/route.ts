import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { getPersistedCreditUsage } from "@/lib/gemini";
import { requireAuth, handleApiError } from "@/lib/api-utils";
import { DEFAULT_CURRENCY, VALID_CURRENCY_CODES } from "@/lib/constants";

export const dynamic = "force-dynamic";

function maskApiKey(key?: string | null): string {
  if (!key) return "";
  if (key.length <= 8) return "********";
  return `${key.substring(0, 6)}...${key.substring(key.length - 4)}`;
}

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const [config, aiCreditUsage] = await Promise.all([
      db.appConfig.findUnique({ where: { id: "default" } }),
      getPersistedCreditUsage(),
    ]);
    const effectiveGeminiKey = config?.geminiApiKey || process.env.GEMINI_API_KEY || null;

    return NextResponse.json({
      success: true,
      config: {
        id: config?.id || "default",
        defaultCurrency: config?.defaultCurrency || DEFAULT_CURRENCY,
        theme: config?.theme || "dark",
        hasGeminiKey: Boolean(effectiveGeminiKey),
        maskedGeminiKey: maskApiKey(effectiveGeminiKey),
        hasAdminPassword: Boolean(config?.adminPasswordHash || process.env.ADMIN_PASSWORD),
        aiCreditUsage,
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to load configuration");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const updateData: Record<string, any> = {};

    if (body.defaultCurrency !== undefined) {
      if (typeof body.defaultCurrency !== "string" || !VALID_CURRENCY_CODES.has(body.defaultCurrency)) {
        return NextResponse.json({ success: false, error: "Unsupported currency code" }, { status: 400 });
      }
      updateData.defaultCurrency = body.defaultCurrency;
    }

    if (body.theme !== undefined) {
      if (body.theme !== "dark" && body.theme !== "light") {
        return NextResponse.json({ success: false, error: "Invalid theme" }, { status: 400 });
      }
      updateData.theme = body.theme;
    }

    if (body.clearGeminiKey === true) {
      updateData.geminiApiKey = null;
    } else if (typeof body.geminiApiKey === "string" && body.geminiApiKey.trim() !== "") {
      const trimmed = body.geminiApiKey.trim();
      if (!trimmed.includes("...")) {
        updateData.geminiApiKey = trimmed;
      }
    }

    // Require current passcode + >= 8 chars before changing master passcode
    if (body.newAdminPassword !== undefined && body.newAdminPassword !== "") {
      if (typeof body.newAdminPassword !== "string" || body.newAdminPassword.trim().length < 8) {
        return NextResponse.json(
          { success: false, error: "New passcode must be at least 8 characters." },
          { status: 400 }
        );
      }
      const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword.trim() : "";
      const existing = await db.appConfig.findUnique({
        where: { id: "default" },
        select: { adminPasswordHash: true },
      });
      const currentValid = await verifyPassword(currentPassword, existing?.adminPasswordHash);
      if (!currentValid) {
        return NextResponse.json(
          { success: false, error: "Current passcode is required and must be correct." },
          { status: 403 }
        );
      }
      updateData.adminPasswordHash = await hashPassword(body.newAdminPassword.trim());
    }

    const updated = await db.appConfig.upsert({
      where: { id: "default" },
      update: updateData,
      create: {
        id: "default",
        defaultCurrency: updateData.defaultCurrency || DEFAULT_CURRENCY,
        geminiApiKey: updateData.geminiApiKey ?? null,
        adminPasswordHash: updateData.adminPasswordHash ?? null,
        theme: updateData.theme || "dark",
      },
    });

    const effectiveKey = updated.geminiApiKey || process.env.GEMINI_API_KEY || null;
    return NextResponse.json({
      success: true,
      message: "Configuration updated successfully",
      config: {
        defaultCurrency: updated.defaultCurrency,
        theme: updated.theme,
        hasGeminiKey: Boolean(effectiveKey),
        maskedGeminiKey: maskApiKey(effectiveKey),
      },
    });
  } catch (error) {
    return handleApiError(error, "Failed to save configuration");
  }
}
