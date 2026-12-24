// Web Crypto based authentication utilities (Edge & Node.js compatible)

const SESSION_COOKIE_NAME = "omnihub_session";
const SESSION_MAX_AGE = 7 * 24 * 60 * 60; // 7 days in seconds
const PBKDF2_ITERATIONS = 310_000;

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET environment variable must be configured in production.");
    }
    return "omnihub-dev-local-secret-only";
  }
  return secret;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function derivePbkdf2Hex(password: string, saltHex: string, iterations: number): Promise<string> {
  const saltBytes = hexToBytes(saltHex);
  if (!saltBytes) throw new Error("Invalid salt");
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes.buffer as ArrayBuffer, iterations, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

// Legacy SHA-256 helper retained solely for transparent verification & upgrade of pre-existing hashes
async function legacySha256Hex(password: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const data = enc.encode(password + salt + getAuthSecret());
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(hashBuffer));
}

export function isLegacyPasswordHash(storedHash?: string | null): boolean {
  return Boolean(storedHash && !storedHash.startsWith("pbkdf2:") && storedHash.includes(":"));
}

// Hash password using PBKDF2-SHA256 with 16-byte random salt (independent of AUTH_SECRET)
export async function hashPassword(password: string): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = bytesToHex(saltBytes);
  const hashHex = await derivePbkdf2Hex(password, saltHex, PBKDF2_ITERATIONS);
  return `pbkdf2:${PBKDF2_ITERATIONS}:${saltHex}:${hashHex}`;
}

// Verify password: DB storedHash takes precedence once set; otherwise env ADMIN_PASSWORD; dev-only fallback
export async function verifyPassword(password: string, storedHash?: string | null): Promise<boolean> {
  const candidate = password.trim();
  if (!candidate) return false;

  // 1. Authoritative DB password hash (revokes env password once configured in Settings)
  if (storedHash) {
    if (storedHash.startsWith("pbkdf2:")) {
      const parts = storedHash.split(":");
      if (parts.length !== 4) return false;
      const iterations = Number(parts[1]);
      if (!Number.isFinite(iterations) || iterations < 10_000) return false;
      const computed = await derivePbkdf2Hex(candidate, parts[2], iterations);
      return constantTimeEqual(computed, parts[3]);
    }
    if (storedHash.includes(":")) {
      const [salt, originalHash] = storedHash.split(":");
      if (!salt || !originalHash) return false;
      const computed = await legacySha256Hex(candidate, salt);
      return constantTimeEqual(computed, originalHash);
    }
    return false;
  }

  // 2. Environment variable password when no DB hash has been configured yet
  const envPassword = process.env.ADMIN_PASSWORD?.trim();
  if (envPassword) {
    return constantTimeEqual(candidate, envPassword);
  }

  // 3. Local development fallback only
  if (process.env.NODE_ENV !== "production") {
    return constantTimeEqual(candidate, "admin888");
  }

  return false;
}

// Create signed Base64URL Session Token using HMAC-SHA256
export async function createSessionToken(): Promise<string> {
  const payload = {
    sub: "admin",
    iat: Date.now(),
    exp: Date.now() + SESSION_MAX_AGE * 1000,
    nonce: crypto.randomUUID(),
  };

  const enc = new TextEncoder();
  const payloadB64 = toBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(getAuthSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));
  return `${payloadB64}.${sigB64}`;
}

// Verify HMAC-SHA256 signature FIRST, then parse and validate claims
export async function verifySessionToken(token: string): Promise<boolean> {
  try {
    if (!token) return false;
    const parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
    const [payloadB64, sigB64] = parts;

    const sigBytes = fromBase64Url(sigB64);
    if (!sigBytes) return false;

    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(getAuthSecret()),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer as ArrayBuffer,
      enc.encode(payloadB64)
    );
    if (!isValid) return false;

    const payloadBytes = fromBase64Url(payloadB64);
    if (!payloadBytes) return false;
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));

    return (
      payload?.sub === "admin" &&
      typeof payload.exp === "number" &&
      Date.now() < payload.exp
    );
  } catch {
    return false;
  }
}

// Create short-lived (5 min) HMAC-signed WebAuthn challenge token for stateless Serverless verification
export async function createChallengeToken(challenge: string): Promise<string> {
  const payload = {
    typ: "webauthn_challenge",
    ch: challenge,
    exp: Date.now() + 5 * 60 * 1000,
  };
  const enc = new TextEncoder();
  const payloadB64 = toBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(getAuthSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyChallengeToken(token?: string | null): Promise<string | null> {
  try {
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const [payloadB64, sigB64] = parts;
    const sigBytes = fromBase64Url(sigB64);
    if (!sigBytes) return null;

    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(getAuthSecret()),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer as ArrayBuffer,
      enc.encode(payloadB64)
    );
    if (!isValid) return null;

    const payloadBytes = fromBase64Url(payloadB64);
    if (!payloadBytes) return null;
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (
      payload?.typ === "webauthn_challenge" &&
      typeof payload.ch === "string" &&
      typeof payload.exp === "number" &&
      Date.now() < payload.exp
    ) {
      return payload.ch;
    }
    return null;
  } catch {
    return null;
  }
}

export const AUTH_CONFIG = {
  COOKIE_NAME: SESSION_COOKIE_NAME,
  MAX_AGE: SESSION_MAX_AGE,
};
