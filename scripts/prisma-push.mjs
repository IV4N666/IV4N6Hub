/**
 * Safe Prisma schema push helper for Supabase PgBouncer environments.
 * Uses DIRECT_URL when set, or automatically derives Supabase Session Pooler (port 5432, no pgbouncer=true)
 * from a port 6543 Transaction Pooler DATABASE_URL so DDL never hangs on PgBouncer.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function readEnvFileVar(name) {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return undefined;
  const content = fs.readFileSync(envPath, "utf8");
  const match = content.match(new RegExp(`^\\s*${name}\\s*=\\s*['"]?([^'"\\r\\n]+)['"]?`, "m"));
  return match ? match[1].trim() : undefined;
}

export function resolveDirectDatabaseUrl() {
  const explicit = process.env.DIRECT_URL || readEnvFileVar("DIRECT_URL");
  if (explicit) return explicit;

  const base = process.env.DATABASE_URL || readEnvFileVar("DATABASE_URL");
  if (!base) {
    throw new Error("Neither DIRECT_URL nor DATABASE_URL is configured.");
  }

  const parsed = new URL(base);
  if (parsed.port === "6543" || parsed.searchParams.has("pgbouncer")) {
    parsed.port = "5432";
    parsed.searchParams.delete("pgbouncer");
    parsed.searchParams.delete("connection_limit");
  }
  return parsed.toString();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const directUrl = resolveDirectDatabaseUrl();
  const extraArgs = process.argv.slice(2);
  const res = spawnSync("npx", ["prisma", "db", "push", ...extraArgs], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, DATABASE_URL: directUrl },
  });
  process.exit(res.status ?? 1);
}
