import { NextRequest, NextResponse } from "next/server";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { db } from "@/lib/db";
import {
  AUTH_CONFIG,
  createChallengeToken,
  createSessionToken,
  verifyChallengeToken,
} from "@/lib/auth";
import { getRpContext, PASSKEY_CHALLENGE_COOKIE } from "@/lib/passkey";
import { handleApiError } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const credentials = await db.passkeyCredential.findMany({
      select: { id: true, transports: true },
    });
    if (credentials.length === 0) {
      return NextResponse.json({ success: true, available: false });
    }

    const { rpID } = getRpContext(request);
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      allowCredentials: credentials.map((c) => ({
        id: c.id,
        transports: c.transports ? JSON.parse(c.transports) : undefined,
      })),
    });

    const signedChallenge = await createChallengeToken(options.challenge);
    const res = NextResponse.json({ success: true, available: true, options });
    res.cookies.set(PASSKEY_CHALLENGE_COOKIE, signedChallenge, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 300,
    });
    return res;
  } catch (error) {
    return handleApiError(error, "Failed to start passkey authentication");
  }
}

export async function POST(request: NextRequest) {
  try {
    const challengeCookie = request.cookies.get(PASSKEY_CHALLENGE_COOKIE)?.value;
    const expectedChallenge = await verifyChallengeToken(challengeCookie);
    if (!expectedChallenge) {
      return NextResponse.json(
        { success: false, error: "Passkey challenge expired. Please tap again." },
        { status: 400 }
      );
    }

    const body = await request.json();
    const { response } = body || {};
    if (!response?.id) {
      return NextResponse.json({ success: false, error: "Invalid WebAuthn assertion" }, { status: 400 });
    }

    const stored = await db.passkeyCredential.findUnique({
      where: { id: String(response.id) },
    });
    if (!stored) {
      return NextResponse.json({ success: false, error: "Unrecognized passkey" }, { status: 401 });
    }

    const { rpID, expectedOrigin } = getRpContext(request);
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: stored.id,
        publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64url")),
        counter: stored.counter,
        transports: stored.transports ? JSON.parse(stored.transports) : undefined,
      },
    });

    if (!verification.verified) {
      return NextResponse.json({ success: false, error: "Passkey verification failed" }, { status: 401 });
    }

    await db.passkeyCredential.update({
      where: { id: stored.id },
      data: {
        counter: verification.authenticationInfo.newCounter,
        lastUsedAt: new Date(),
      },
    });

    const token = await createSessionToken();
    const res = NextResponse.json({ success: true });
    res.cookies.delete(PASSKEY_CHALLENGE_COOKIE);
    res.cookies.set(AUTH_CONFIG.COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: AUTH_CONFIG.MAX_AGE,
    });
    return res;
  } catch (error) {
    return handleApiError(error, "Failed to verify passkey");
  }
}
