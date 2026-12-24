import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { db } from "@/lib/db";
import { generateContentWithFallback } from "@/lib/gemini";
import { requireAuth } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}));
    let apiKey =
      typeof body?.apiKey === "string" && body.apiKey.trim() && !body.apiKey.includes("...")
        ? body.apiKey.trim()
        : undefined;

    if (!apiKey) {
      const appConfig = await db.appConfig.findUnique({
        where: { id: "default" },
        select: { geminiApiKey: true },
      });
      apiKey = appConfig?.geminiApiKey || process.env.GEMINI_API_KEY || undefined;
    }

    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: "No Gemini API Key configured or provided." },
        { status: 400 }
      );
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const result = await generateContentWithFallback(
      genAI,
      apiKey,
      'Reply strictly with "OK".',
      { maxOutputTokens: 16, timeoutMs: 12000 },
      { skipUsageRecord: true }
    );

    const modelName = result.model || "gemini-2.5-flash";
    return NextResponse.json({
      success: true,
      model: modelName,
      message: `Connected successfully via ${modelName}!`,
    });
  } catch (error: any) {
    const msg = error?.message || "Connection test failed";
    const isAuthErr = /api key|permission|unauthorized|401|403|invalid/i.test(msg);
    return NextResponse.json(
      { success: false, error: isAuthErr ? "Invalid or unauthorized Gemini API key." : msg },
      { status: isAuthErr ? 400 : 502 }
    );
  }
}
