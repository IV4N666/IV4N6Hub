import { NextRequest } from "next/server";

export const PASSKEY_CHALLENGE_COOKIE = "iv4n6hub_webauthn_ch";
export const PASSKEY_RP_NAME = "IV4N6Hub";

/**
 * Derives Relying Party ID and Origin safely from trusted request host/protocol
 * so Passkeys work identically on https://iv4n6hub.vercel.app and http://localhost:3000.
 */
export function getRpContext(request: NextRequest): {
  rpName: string;
  rpID: string;
  expectedOrigin: string;
} {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const rawHost = (forwardedHost || request.headers.get("host") || new URL(request.url).host).trim();
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const proto =
    forwardedProto ||
    (rawHost.startsWith("localhost") || rawHost.startsWith("127.0.0.1") ? "http" : "https");

  const rpID = rawHost.split(":")[0].toLowerCase();
  const expectedOrigin = `${proto}://${rawHost}`;
  return { rpName: PASSKEY_RP_NAME, rpID, expectedOrigin };
}
