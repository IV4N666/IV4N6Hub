import { NextRequest, NextResponse } from "next/server";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { db } from "@/lib/db";
import { createChallengeToken, verifyChallengeToken } from "@/lib/auth";
import { getRpContext, PASSKEY_CHALLENGE_COOKIE } from "@/lib/passkey";
import { requireAuth, handleApiError } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const listOnly = searchParams.get("list") === "true";

    const existing = await db.passkeyCredential.findMany({
      orderBy: { createdAt: "desc" },
    });

    const passkeys = existing.map((p) => ({
      id: p.id,
      deviceName: p.deviceName || "Passkey Device",
      createdAt: p.createdAt.toISOString(),
      lastUsedAt: p.lastUsedAt ? p.lastUsedAt.toISOString() : null,
    }));

    if (listOnly) {
      return NextResponse.json({ success: true, passkeys });
    }

    const { rpName, rpID } = getRpContext(request);
    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userName: "admin@iv4n6hub",
      userDisplayName: "IV4N6Hub Vault Owner",
      attestationType: "none",
      excludeCredentials: existing.map((c) => ({
        id: c.id,
        transports: c.transports ? JSON.parse(c.transports) : undefined,
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
        authenticatorAttachment: "platform",
      },
    });

    const signedChallenge = await createChallengeToken(options.challenge);
    const res = NextResponse.json({ success: true, options, passkeys });
    res.cookies.set(PASSKEY_CHALLENGE_COOKIE, signedChallenge, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 300,
    });
    return res;
  } catch (error) {
    return handleApiError(error, "Failed to initialize passkey registration");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const challengeCookie = request.cookies.get(PASSKEY_CHALLENGE_COOKIE)?.value;
    const expectedChallenge = await verifyChallengeToken(challengeCookie);
    if (!expectedChallenge) {
      return NextResponse.json(
        { success: false, error: "Registration challenge expired. Please try again." },
        { status: 400 }
      );
    }

    const body = await request.json();
    const { response, deviceName } = body || {};
    if (!response?.id) {
      return NextResponse.json({ success: false, error: "Invalid WebAuthn response" }, { status: 400 });
    }

    const { rpID, expectedOrigin } = getRpContext(request);
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return NextResponse.json(
        { success: false, error: "Passkey verification failed" },
        { status: 400 }
      );
    }

    const { credential } = verification.registrationInfo;
    const publicKeyB64Url = Buffer.from(credential.publicKey).toString("base64url");
    const transports = Array.isArray(credential.transports)
      ? JSON.stringify(credential.transports)
      : null;

    const saved = await db.passkeyCredential.upsert({
      where: { id: credential.id },
      create: {
        id: credential.id,
        publicKey: publicKeyB64Url,
        counter: credential.counter,
        deviceName:
          typeof deviceName === "string" && deviceName.trim()
            ? deviceName.trim().slice(0, 60)
            : "This Device",
        transports,
      },
      update: {
        publicKey: publicKeyB64Url,
        counter: credential.counter,
        transports,
      },
    });

    const res = NextResponse.json({
      success: true,
      passkey: {
        id: saved.id,
        deviceName: saved.deviceName,
        createdAt: saved.createdAt.toISOString(),
        lastUsedAt: null,
      },
    });
    res.cookies.delete(PASSKEY_CHALLENGE_COOKIE);
    return res;
  } catch (error) {
    return handleApiError(error, "Failed to verify passkey registration");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "Passkey ID is required" }, { status: 400 });
    }
    await db.passkeyCredential.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete passkey");
  }
}
