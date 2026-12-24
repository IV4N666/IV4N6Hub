/**
 * Core invariant self-check for IV4N6Hub (zero test-framework dependencies).
 * Run with: node scripts/verify-core.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const nodeRequire = createRequire(import.meta.url);

// Minimal in-memory TS loader supporting `@/*` aliases and optional stubs for DB/Next runtime
const moduleCache = new Map();
function loadTs(relPath, stubs = {}) {
  const fullPath = path.resolve(ROOT, relPath);
  const cacheKey = `${fullPath}::${Object.keys(stubs).sort().join(",")}`;
  if (moduleCache.has(cacheKey)) return moduleCache.get(cacheKey).exports;

  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  moduleCache.set(cacheKey, mod);

  const localRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(stubs, specifier)) {
      return stubs[specifier];
    }
    if (specifier.startsWith("@/")) {
      const target = path.join(ROOT, specifier.slice(2));
      const tsPath = fs.existsSync(`${target}.ts`) ? `${target}.ts` : `${target}/index.ts`;
      return loadTs(path.relative(ROOT, tsPath), stubs);
    }
    if (specifier.startsWith(".")) {
      const target = path.resolve(path.dirname(fullPath), specifier);
      const tsPath = fs.existsSync(`${target}.ts`) ? `${target}.ts` : `${target}/index.ts`;
      return loadTs(path.relative(ROOT, tsPath), stubs);
    }
    return nodeRequire(specifier);
  };

  const fn = new Function("exports", "require", "module", "__filename", "__dirname", outputText);
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

async function run() {
  // Set deterministic test secret for auth tests
  process.env.AUTH_SECRET = "verify-core-test-secret-do-not-use-in-prod";

  // 1. Auth invariants
  const auth = loadTs("lib/auth.ts");
  assert.equal(auth.constantTimeEqual("abc123", "abc123"), true);
  assert.equal(auth.constantTimeEqual("abc123", "abc124"), false);
  assert.equal(auth.constantTimeEqual("short", "longer"), false);

  const hash1 = await auth.hashPassword("MyStrongPass!2026");
  const hash2 = await auth.hashPassword("MyStrongPass!2026");
  assert.ok(hash1.startsWith("pbkdf2:310000:"), "PBKDF2 prefix missing");
  assert.notEqual(hash1, hash2, "Random salt must differ per hash");
  assert.equal(auth.isLegacyPasswordHash(hash1), false);
  assert.equal(auth.isLegacyPasswordHash(`legacySalt:${"a".repeat(64)}`), true);
  assert.equal(await auth.verifyPassword("MyStrongPass!2026", hash1), true);
  assert.equal(await auth.verifyPassword("WrongPass", hash1), false);
  assert.equal(await auth.verifyPassword("MyStrongPass!2026", "malformed"), false);

  const token = await auth.createSessionToken();
  assert.ok(!/[+/=]/.test(token), "Session token must be Base64URL safe");
  assert.equal(await auth.verifySessionToken(token), true);
  assert.equal(await auth.verifySessionToken(`${token}x`), false);
  assert.equal(await auth.verifySessionToken("invalid.token"), false);

  const chToken = await auth.createChallengeToken("test-webauthn-challenge-123");
  assert.equal(await auth.verifyChallengeToken(chToken), "test-webauthn-challenge-123");
  assert.equal(await auth.verifyChallengeToken(`${chToken}z`), null);
  console.log("✔ lib/auth.ts passed");

  // 2. Date & MYT Timezone invariants
  const dateUtils = loadTs("lib/date-utils.ts");
  // 2026-04-30T16:30:00Z == 2026-05-01 00:30 MYT (+08:00)
  assert.equal(dateUtils.toMytDateString("2026-04-30T16:30:00.000Z"), "2026-05-01");
  const mayRange = dateUtils.getMytMonthRange("2026-05");
  assert.equal(mayRange.start.toISOString(), "2026-04-30T16:00:00.000Z");
  assert.equal(mayRange.end.toISOString(), "2026-05-31T15:59:59.999Z");
  const parsedMay1 = dateUtils.parseUserDate("2026-05-01");
  assert.equal(dateUtils.toMytDateString(parsedMay1), "2026-05-01");
  assert.equal(dateUtils.roundMoney(0.1 + 0.2), 0.3);
  console.log("✔ lib/date-utils.ts passed");

  // 3. Finance aggregation invariants
  const finance = loadTs("lib/finance-utils.ts");
  const sampleTxs = [
    {
      id: "1",
      amount: 15,
      type: "EXPENSE",
      category: "Food & Dining",
      description: "Late night supper (May 1 00:30 MYT)",
      date: "2026-04-30T16:30:00.000Z",
    },
    {
      id: "2",
      amount: 5000,
      type: "INCOME",
      category: "Salary",
      description: "Monthly salary",
      date: "2026-05-02T04:00:00.000Z",
    },
    {
      id: "3",
      amount: 200,
      type: "TRANSFER",
      category: "Transfer",
      description: "Maybank to TNG",
      date: "2026-05-03T04:00:00.000Z",
    },
  ];
  const mayStats = finance.computeMonthlyStats(sampleTxs, "2026-05");
  assert.equal(mayStats.totalExpense, 15);
  assert.equal(mayStats.totalIncome, 5000);
  assert.equal(mayStats.transactionCount, 2, "TRANSFER must not inflate transactionCount");
  const aprStats = finance.computeMonthlyStats(sampleTxs, "2026-04");
  assert.equal(aprStats.totalExpense, 0, "May 1 00:30 MYT must NOT leak into April");
  const yearly = finance.computeYearlyStats(sampleTxs, 2026);
  assert.equal(yearly.totalExpense, 15);
  assert.equal(yearly.totalIncome, 5000);
  assert.equal(yearly.monthlyBreakdown[4].expense, 15);

  // Safe-to-Spend & 12-Month Net Worth History invariants
  const sts = finance.computeSafeToSpend({
    monthlyExpense: 500,
    monthlyIncome: 5000,
    budgets: [{ monthlyLimit: 1200 }, { monthlyLimit: 800 }],
    upcomingBillsTotal: 300,
    yearMonth: "2026-05",
  });
  assert.equal(sts.basis, "BUDGET");
  assert.equal(sts.referenceCap, 2000);
  assert.equal(sts.remainingTotal, 1200);
  assert.equal(sts.isOverspent, false);

  const nwHistory = finance.computeNetWorthHistory(10000, sampleTxs, 3, "2026-05");
  assert.equal(nwHistory.length, 3);
  assert.equal(nwHistory[2].month, "2026-05");
  assert.equal(nwHistory[2].netWorth, 10000);
  // May net cashflow = +5000 - 15 = +4985 (transfer ignored), so Apr ending net worth = 10000 - 4985 = 5015
  assert.equal(nwHistory[1].netWorth, 5015);

  // Zero-cost Smart Insights invariants
  assert.equal(finance.getPreviousYearMonth("2026-01"), "2025-12");
  assert.equal(finance.getPreviousYearMonth("2026-05"), "2026-04");
  const prevMock = {
    ...mayStats,
    month: "2026-04",
    totalExpense: 200,
    categoryBreakdown: [{ category: "Food & Dining", total: 100, percentage: 50, color: "#000", count: 2 }],
  };
  const currMock = {
    ...mayStats,
    month: "2026-05",
    totalExpense: 400,
    categoryBreakdown: [{ category: "Food & Dining", total: 220, percentage: 55, color: "#000", count: 4 }],
  };
  const insights = finance.computeSmartInsights({
    current: currMock,
    previous: prevMock,
    budgets: [{ category: "Food & Dining", monthlyLimit: 200 }],
    openIousOwedToMe: 150,
    openIousCount: 2,
    currencySymbol: "RM",
  });
  assert.ok(insights.some((i) => i.id === "budget-over"), "Should detect over-budget");
  assert.ok(insights.some((i) => i.id === "cat-spike"), "Should detect >=25% category spike");
  assert.ok(insights.some((i) => i.id === "iou-open"), "Should surface open IOUs");
  console.log("✔ lib/finance-utils.ts passed");

  // 3b. Multi-currency FX invariants
  const fx = loadTs("lib/fx.ts");
  assert.equal(fx.convertCurrency(123.45, "MYR", "MYR"), 123.45);
  assert.equal(fx.convertCurrency(100, "USD", "MYR", { MYR: 1, USD: 0.25 }), 400);
  assert.equal(fx.detectMultiCurrency(["MYR", "MYR"], "MYR"), false);
  assert.equal(fx.detectMultiCurrency(["MYR", "SGD"], "MYR"), true);
  console.log("✔ lib/fx.ts passed");

  // 4. Currency formatting invariants
  const catMeta = loadTs("lib/category-meta.ts");
  assert.equal(catMeta.formatCurrency(-50, "MYR"), "-RM50.00");
  assert.equal(catMeta.formatCurrency(1234.5, "CAD"), "C$1,234.50");
  assert.equal(catMeta.formatCurrency(100, "CNY"), "CN¥100.00");
  assert.equal(catMeta.formatCurrency(100, "JPY"), "JP¥100.00");
  assert.equal(catMeta.formatCurrency(Number.NaN, "MYR"), "RM0.00");
  console.log("✔ lib/category-meta.ts passed");

  // 5. API utility invariants (CSV neutralization & numeric parsers)
  const apiUtils = loadTs("lib/api-utils.ts", {
    "next/server": { NextResponse: { json: (b, init) => ({ b, init }) } },
  });
  assert.equal(apiUtils.neutralizeCsvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
  assert.equal(apiUtils.neutralizeCsvCell("+1+2"), `"'+1+2"`);
  assert.equal(apiUtils.neutralizeCsvCell("Nasi Lemak"), `"Nasi Lemak"`);
  assert.equal(apiUtils.parsePositiveAmount("12.5"), 12.5);
  assert.equal(apiUtils.parsePositiveAmount(0), null);
  assert.equal(apiUtils.parsePositiveAmount(-5), null);
  assert.equal(apiUtils.parsePositiveAmount("abc"), null);
  assert.equal(apiUtils.parseSafeLimit("999999"), 500);
  assert.equal(apiUtils.parseSafeLimit("NaN", 100), 100);
  console.log("✔ lib/api-utils.ts passed");

  // 6. Ledger pure invariants (Decimal adapters, Credit card sign convention & month-end due date)
  const ledger = loadTs("lib/ledger.ts", { "@/lib/db": { db: {} } });
  const fakeDecimal = (s) => ({ toString: () => s });
  assert.equal(ledger.toMoneyNumber(fakeDecimal("123.45")), 123.45);
  assert.equal(ledger.toMoneyNumber(fakeDecimal("-50.10")), -50.1);
  assert.deepEqual(
    ledger.serializeAccount({ id: "a1", balance: fakeDecimal("1000.50"), initialBalance: fakeDecimal("500.00") }),
    { id: "a1", balance: 1000.5, initialBalance: 500 }
  );
  assert.deepEqual(
    ledger.serializeTransaction({ id: "t1", amount: fakeDecimal("19.90"), account: { balance: fakeDecimal("80.10") } }),
    { id: "t1", amount: 19.9, account: { balance: 80.1 } }
  );

  const summary1 = ledger.computeAccountSummary([
    { balance: fakeDecimal("1000.00"), type: "BANK" },
    { balance: fakeDecimal("-200.00"), type: "CREDIT_CARD" },
  ]);
  assert.deepEqual(summary1, { totalAssets: 1000, totalLiabilities: 200, netWorth: 800 });

  const summary2 = ledger.computeAccountSummary([
    { balance: 50, type: "CREDIT_CARD" }, // overpayment is positive credit, not debt
  ]);
  assert.deepEqual(summary2, { totalAssets: 50, totalLiabilities: 0, netWorth: 50 });

  const jan31 = new Date("2026-01-31T04:00:00.000Z");
  const febDue = ledger.advanceDueDate(jan31, "MONTHLY");
  assert.equal(dateUtils.toMytDateString(febDue), "2026-02-28", "Jan 31 + 1 month must clamp to Feb 28");

  const matchedRule = ledger.matchMerchantRule("99 Speedmart Subang Jaya", [
    { keyword: "speed", category: "Other" },
    { keyword: "99 speedmart", category: "Shopping & Groceries", taxCategory: null },
  ]);
  assert.equal(matchedRule?.category, "Shopping & Groceries", "Longest keyword rule must win");
  assert.deepEqual(
    ledger.serializeGoal({ id: "g1", targetAmount: fakeDecimal("5000.00"), currentAmount: fakeDecimal("1250.50") }),
    { id: "g1", targetAmount: 5000, currentAmount: 1250.5 }
  );
  assert.deepEqual(
    ledger.serializeIou({ id: "i1", amount: fakeDecimal("120.00"), paidAmount: fakeDecimal("40.00") }),
    { id: "i1", amount: 120, paidAmount: 40 }
  );
  console.log("✔ lib/ledger.ts passed");

  // 7. Gemini model list & stack-based JSON repair invariants
  const gemini = loadTs("lib/gemini.ts");
  assert.equal(gemini.isModelDeprecated("gemini-2.5-flash"), false);
  assert.equal(gemini.isModelDeprecated("gemini-2.5-flash-lite"), false);
  assert.equal(gemini.isModelDeprecated("gemini-1.5-pro"), true);
  assert.equal(gemini.isModelDeprecated("gemini-1.0-pro"), true);
  assert.ok(gemini.CANDIDATE_MODELS.includes("gemini-2.5-flash"));
  assert.ok(gemini.CANDIDATE_MODELS.every((m) => !gemini.isModelDeprecated(m)));

  const repaired = gemini.repairAndParseJson('{"items":[{"amount":12,"category":"Food');
  assert.equal(repaired.items[0].amount, 12);
  assert.equal(repaired.items[0].category, "Food");
  const repairedPartial = gemini.repairAndParseJson('{"items":[{"amount":12},{"amount":');
  assert.equal(repairedPartial.items.length, 1);
  assert.equal(repairedPartial.items[0].amount, 12);
  console.log("✔ lib/gemini.ts passed");

  console.log("\nALL CORE VERIFICATION CHECKS PASSED!");
}

run().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
