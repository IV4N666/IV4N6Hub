import { NextRequest, NextResponse } from "next/server";
import { AUTH_CONFIG, verifySessionToken } from "@/lib/auth";
import { roundMoney } from "@/lib/date-utils";

/**
 * Defense-in-depth auth guard for API handlers (complements middleware.ts).
 */
export async function requireAuth(request: NextRequest): Promise<NextResponse | null> {
  const token = request.cookies.get(AUTH_CONFIG.COOKIE_NAME)?.value;
  if (!token || !(await verifySessionToken(token))) {
    return NextResponse.json(
      { success: false, error: "Unauthorized: Master passcode required" },
      { status: 401 }
    );
  }
  return null;
}

export function parsePositiveAmount(val: unknown): number | null {
  if (val === "" || val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return roundMoney(n);
}

export function parseNonNegativeAmount(val: unknown): number | null {
  if (val === "" || val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return roundMoney(n);
}

export function parseFiniteNumber(val: unknown): number | null {
  if (val === "" || val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return roundMoney(n);
}

export function parseSafeLimit(raw: string | null, fallback = 100, max = 500): number {
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

export function neutralizeCsvCell(val: unknown): string {
  const raw = String(val ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function handleApiError(error: unknown, fallbackMessage: string): NextResponse {
  if (error instanceof SyntaxError) {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }
  const code = (error as any)?.code;
  if (code === "P2025") {
    return NextResponse.json({ success: false, error: "Record not found" }, { status: 404 });
  }
  if (code === "P2002") {
    return NextResponse.json({ success: false, error: "Duplicate record conflict" }, { status: 409 });
  }
  if (code === "P2003") {
    return NextResponse.json({ success: false, error: "Referenced record does not exist" }, { status: 400 });
  }
  console.error(fallbackMessage, error);
  return NextResponse.json({ success: false, error: fallbackMessage }, { status: 500 });
}
