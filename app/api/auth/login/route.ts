import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  verifyPassword,
  hashPassword,
  isLegacyPasswordHash,
  createSessionToken,
  AUTH_CONFIG,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

// ponytail: per-instance login failure limiter; upgrade to Upstash Redis for strict multi-region lockout.
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 10 * 60 * 1000;
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

function getClientKey(request: NextRequest): string {
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd ? fwd.split(",")[0].trim() : request.headers.get("x-real-ip")) || "unknown";
}

function checkRateLimit(key: string): number | null {
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry) return null;
  if (now > entry.resetAt) {
    failedAttempts.delete(key);
    return null;
  }
  if (entry.count >= MAX_ATTEMPTS) {
    return Math.ceil((entry.resetAt - now) / 1000);
  }
  return null;
}

function recordFailure(key: string) {
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    failedAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function buildAuthenticatedResponse(token: string) {
  const response = NextResponse.json({
    success: true,
    message: "Authentication successful",
  });
  response.cookies.set({
    name: AUTH_CONFIG.COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: AUTH_CONFIG.MAX_AGE,
    path: "/",
  });
  return response;
}

export async function POST(request: NextRequest) {
  try {
    const clientKey = getClientKey(request);
    const retryAfterSec = checkRateLimit(clientKey);
    if (retryAfterSec !== null) {
      return NextResponse.json(
        { success: false, error: `Too many failed attempts. Retry in ${retryAfterSec}s.` },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => null);
    const password = typeof body?.password === "string" ? body.password.trim() : "";
    if (!password) {
      return NextResponse.json(
        { success: false, error: "Passcode is required" },
        { status: 400 }
      );
    }

    // Small uniform delay to slow online guessing
    await new Promise((resolve) => setTimeout(resolve, 350));

    let storedHash: string | null = null;
    try {
      const appConfig = await db.appConfig.findUnique({
        where: { id: "default" },
        select: { adminPasswordHash: true },
      });
      storedHash = appConfig?.adminPasswordHash ?? null;
    } catch (dbErr) {
      console.warn("AppConfig lookup skipped during auth:", dbErr);
    }

    const isValid = await verifyPassword(password, storedHash);
    if (!isValid) {
      recordFailure(clientKey);
      return NextResponse.json(
        { success: false, error: "Incorrect passcode. Access denied." },
        { status: 401 }
      );
    }

    failedAttempts.delete(clientKey);

    // Transparently upgrade legacy SHA-256 hash to PBKDF2-SHA256 on successful login
    if (isLegacyPasswordHash(storedHash)) {
      const upgraded = await hashPassword(password);
      await db.appConfig
        .update({ where: { id: "default" }, data: { adminPasswordHash: upgraded } })
        .catch(() => {});
    }

    const token = await createSessionToken();
    return buildAuthenticatedResponse(token);
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json(
      { success: false, error: "Authentication service error" },
      { status: 500 }
    );
  }
}
