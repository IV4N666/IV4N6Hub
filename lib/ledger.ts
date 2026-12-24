import { Prisma } from "@prisma/client";
import { addDays, addWeeks, addMonths, addYears } from "date-fns";
import { db } from "@/lib/db";
import { roundMoney } from "@/lib/date-utils";

export const VALID_TX_TYPES = new Set(["EXPENSE", "INCOME", "TRANSFER"]);
export const VALID_RECURRING_TYPES = new Set(["EXPENSE", "INCOME"]);
export const VALID_FREQUENCIES = new Set(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]);

export type MoneyLike = number | string | { toString(): string } | null | undefined;

export function toMoneyNumber(val: MoneyLike): number {
  if (typeof val === "number") return Number.isFinite(val) ? roundMoney(val) : 0;
  if (val === null || val === undefined) return 0;
  const num = Number(typeof val === "string" ? val : val.toString());
  return Number.isFinite(num) ? roundMoney(num) : 0;
}

type SerializedAccount<A> = Omit<A, "balance" | "initialBalance"> & {
  balance: number;
  initialBalance?: number;
};

export function serializeAccount<T extends { balance: MoneyLike; initialBalance?: MoneyLike }>(
  acc: T
): SerializedAccount<T> {
  const out: any = { ...acc, balance: toMoneyNumber(acc.balance) };
  if (acc.initialBalance !== undefined) {
    out.initialBalance = toMoneyNumber(acc.initialBalance);
  }
  return out;
}

export function serializeTransaction<
  T extends {
    amount: MoneyLike;
    account?: { balance: MoneyLike; initialBalance?: MoneyLike } | null;
    toAccount?: { balance: MoneyLike; initialBalance?: MoneyLike } | null;
  },
>(
  tx: T
): Omit<T, "amount" | "account" | "toAccount"> & {
  amount: number;
  account: T["account"] extends null | undefined
    ? T["account"]
    : SerializedAccount<NonNullable<T["account"]>> | null;
  toAccount: T["toAccount"] extends null | undefined
    ? T["toAccount"]
    : SerializedAccount<NonNullable<T["toAccount"]>> | null;
} {
  const out: any = { ...tx, amount: toMoneyNumber(tx.amount) };
  if (tx.account) out.account = serializeAccount(tx.account);
  if (tx.toAccount) out.toAccount = serializeAccount(tx.toAccount);
  return out;
}

export function serializeRecurringBill<
  T extends {
    amount: MoneyLike;
    account?: { balance: MoneyLike; initialBalance?: MoneyLike } | null;
  },
>(
  bill: T
): Omit<T, "amount" | "account"> & {
  amount: number;
  account: T["account"] extends null | undefined
    ? T["account"]
    : SerializedAccount<NonNullable<T["account"]>> | null;
} {
  const out: any = { ...bill, amount: toMoneyNumber(bill.amount) };
  if (bill.account) out.account = serializeAccount(bill.account);
  return out;
}

export function serializeBudget<T extends { monthlyLimit: MoneyLike }>(
  budget: T
): Omit<T, "monthlyLimit"> & { monthlyLimit: number } {
  return { ...budget, monthlyLimit: toMoneyNumber(budget.monthlyLimit) };
}

export function serializeGoal<T extends { targetAmount: MoneyLike; currentAmount: MoneyLike }>(
  goal: T
): Omit<T, "targetAmount" | "currentAmount"> & { targetAmount: number; currentAmount: number } {
  return {
    ...goal,
    targetAmount: toMoneyNumber(goal.targetAmount),
    currentAmount: toMoneyNumber(goal.currentAmount),
  };
}

export function serializeIou<T extends { amount: MoneyLike; paidAmount: MoneyLike }>(
  iou: T
): Omit<T, "amount" | "paidAmount"> & { amount: number; paidAmount: number } {
  return {
    ...iou,
    amount: toMoneyNumber(iou.amount),
    paidAmount: toMoneyNumber(iou.paidAmount),
  };
}

export interface MerchantRuleLike {
  keyword: string;
  category: string;
  subCategory?: string | null;
  accountId?: string | null;
  taxCategory?: string | null;
}

/**
 * Longest-keyword-first case-insensitive match against user's personal Merchant Rules.
 */
export function matchMerchantRule<T extends MerchantRuleLike>(
  text: string | null | undefined,
  rules: T[]
): T | null {
  const haystack = (text || "").toLowerCase().trim();
  if (!haystack || rules.length === 0) return null;
  const sorted = [...rules].sort((a, b) => b.keyword.length - a.keyword.length);
  for (const r of sorted) {
    const kw = (r.keyword || "").toLowerCase().trim();
    if (kw && haystack.includes(kw)) return r;
  }
  return null;
}

export class LedgerValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "LedgerValidationError";
    this.status = status;
  }
}

async function applyDelta(
  tx: Prisma.TransactionClient,
  type: string,
  amount: MoneyLike,
  accountId: string | null | undefined,
  toAccountId: string | null | undefined,
  revert: boolean
) {
  const sign = revert ? -1 : 1;
  const amt = roundMoney(Math.abs(toMoneyNumber(amount)));
  if (amt <= 0) return;

  if (type === "TRANSFER") {
    if (accountId) {
      await tx.account.update({
        where: { id: accountId },
        data: { balance: { increment: roundMoney(-sign * amt) } },
      });
    }
    if (toAccountId) {
      await tx.account.update({
        where: { id: toAccountId },
        data: { balance: { increment: roundMoney(sign * amt) } },
      });
    }
    return;
  }

  if (accountId) {
    const delta = type === "EXPENSE" ? -sign * amt : type === "INCOME" ? sign * amt : 0;
    if (delta !== 0) {
      await tx.account.update({
        where: { id: accountId },
        data: { balance: { increment: roundMoney(delta) } },
      });
    }
  }
}

export interface CreateTxInput {
  amount: number;
  type: string;
  category?: string;
  subCategory?: string | null;
  tags?: string | null;
  description?: string | null;
  source?: string;
  rawInput?: string | null;
  currency?: string;
  taxCategory?: string | null;
  accountId?: string | null;
  toAccountId?: string | null;
  date?: Date;
}

export async function createLedgerTransaction(input: CreateTxInput) {
  const amount = roundMoney(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new LedgerValidationError("Amount must be a positive number");
  }

  const type = VALID_TX_TYPES.has(input.type) ? input.type : "EXPENSE";
  const accountId = input.accountId || null;
  const toAccountId = type === "TRANSFER" ? input.toAccountId || null : null;

  if (type === "TRANSFER") {
    if (!accountId || !toAccountId) {
      throw new LedgerValidationError("Transfers require both source and destination accounts");
    }
    if (accountId === toAccountId) {
      throw new LedgerValidationError("Source and destination accounts must be different");
    }
  }

  const created = await db.$transaction(async (tx) => {
    const record = await tx.transaction.create({
      data: {
        amount,
        type,
        category: type === "TRANSFER" ? "Transfer" : input.category || "Other",
        subCategory: input.subCategory || null,
        tags: input.tags || null,
        description: input.description || null,
        source: input.source || "WEB_MANUAL",
        rawInput: input.rawInput || null,
        currency: input.currency || "MYR",
        taxCategory: input.taxCategory || null,
        accountId,
        toAccountId,
        date: input.date || new Date(),
      },
      include: { account: true, toAccount: true },
    });

    await applyDelta(tx, type, amount, accountId, toAccountId, false);
    return record;
  });

  return serializeTransaction(created);
}

export interface UpdateTxInput {
  id: string;
  amount?: number;
  type?: string;
  category?: string;
  subCategory?: string | null;
  tags?: string | null;
  description?: string | null;
  taxCategory?: string | null;
  accountId?: string | null;
  toAccountId?: string | null;
  date?: Date;
}

export async function updateLedgerTransaction(input: UpdateTxInput) {
  const updated = await db.$transaction(async (tx) => {
    const oldTx = await tx.transaction.findUnique({ where: { id: input.id } });
    if (!oldTx) {
      throw new LedgerValidationError("Transaction not found", 404);
    }

    const oldAmount = toMoneyNumber(oldTx.amount);
    const newAmount =
      input.amount !== undefined ? roundMoney(Number(input.amount)) : oldAmount;
    if (!Number.isFinite(newAmount) || newAmount <= 0) {
      throw new LedgerValidationError("Amount must be a positive number");
    }

    const newType = input.type !== undefined ? input.type : oldTx.type;
    if (!VALID_TX_TYPES.has(newType)) {
      throw new LedgerValidationError("Invalid transaction type");
    }

    const newAccountId =
      input.accountId !== undefined ? input.accountId || null : oldTx.accountId;
    const newToAccountId =
      newType === "TRANSFER"
        ? input.toAccountId !== undefined
          ? input.toAccountId || null
          : oldTx.toAccountId
        : null; // Always clear toAccountId when switching away from TRANSFER

    if (newType === "TRANSFER") {
      if (!newAccountId || !newToAccountId) {
        throw new LedgerValidationError("Transfers require both source and destination accounts");
      }
      if (newAccountId === newToAccountId) {
        throw new LedgerValidationError("Source and destination accounts must be different");
      }
    }

    // 1. Revert previous account impact
    await applyDelta(tx, oldTx.type, oldAmount, oldTx.accountId, oldTx.toAccountId, true);

    // 2. Apply new account impact
    await applyDelta(tx, newType, newAmount, newAccountId, newToAccountId, false);

    // 3. Persist transaction update
    return tx.transaction.update({
      where: { id: input.id },
      data: {
        amount: newAmount,
        type: newType,
        category:
          newType === "TRANSFER"
            ? "Transfer"
            : input.category !== undefined
            ? input.category
            : oldTx.category,
        subCategory: input.subCategory !== undefined ? input.subCategory : oldTx.subCategory,
        tags: input.tags !== undefined ? input.tags : oldTx.tags,
        description: input.description !== undefined ? input.description : oldTx.description,
        taxCategory: input.taxCategory !== undefined ? input.taxCategory || null : oldTx.taxCategory,
        accountId: newAccountId,
        toAccountId: newToAccountId,
        date: input.date !== undefined ? input.date : oldTx.date,
      },
      include: { account: true, toAccount: true },
    });
  });

  return serializeTransaction(updated);
}

export async function deleteLedgerTransaction(id: string) {
  const deleted = await db.$transaction(async (tx) => {
    const existing = await tx.transaction.findUnique({
      where: { id },
      include: { account: true, toAccount: true },
    });
    if (!existing) return null;

    await applyDelta(
      tx,
      existing.type,
      toMoneyNumber(existing.amount),
      existing.accountId,
      existing.toAccountId,
      true
    );
    await tx.transaction.delete({ where: { id } });
    return existing;
  });

  return deleted ? serializeTransaction(deleted) : null;
}

export function advanceDueDate(current: Date, frequency: string): Date {
  switch (frequency) {
    case "DAILY":
      return addDays(current, 1);
    case "WEEKLY":
      return addWeeks(current, 1);
    case "YEARLY":
      return addYears(current, 1);
    default:
      return addMonths(current, 1);
  }
}

/**
 * Atomically executes a recurring bill using an optimistic lock on `nextDueDate`
 * so concurrent tabs or rapid double-clicks can never double-charge an account.
 */
export async function executeRecurringBillById(
  billId: string,
  defaultCurrency = "MYR",
  labelSuffix = "Recurring"
) {
  const result = await db.$transaction(async (tx) => {
    const bill = await tx.recurringBill.findUnique({
      where: { id: billId },
      include: { account: true },
    });
    if (!bill) throw new LedgerValidationError("Recurring bill not found", 404);
    if (!VALID_RECURRING_TYPES.has(bill.type)) {
      throw new LedgerValidationError("Invalid recurring bill type");
    }

    const nextDue = advanceDueDate(new Date(bill.nextDueDate), bill.frequency);

    // Optimistic concurrency guard: claim this exact billing cycle
    const claimed = await tx.recurringBill.updateMany({
      where: { id: bill.id, nextDueDate: bill.nextDueDate },
      data: { lastPaidDate: new Date(), nextDueDate: nextDue },
    });
    if (claimed.count === 0) {
      return null; // Already executed by a concurrent request
    }

    const billAmount = toMoneyNumber(bill.amount);
    const currency = bill.currency || bill.account?.currency || defaultCurrency;
    const createdTx = await tx.transaction.create({
      data: {
        amount: billAmount,
        type: bill.type,
        category: bill.category,
        subCategory: bill.subCategory,
        description: `${bill.name} (${labelSuffix})`,
        source: "RECURRING",
        currency,
        accountId: bill.accountId || null,
        date: new Date(),
      },
      include: { account: true },
    });

    await applyDelta(tx, bill.type, billAmount, bill.accountId, null, false);
    const updatedBill = await tx.recurringBill.findUnique({
      where: { id: bill.id },
      include: { account: true },
    });

    return {
      transaction: serializeTransaction(createdTx),
      bill: updatedBill ? serializeRecurringBill(updatedBill) : null,
    };
  });

  return result;
}

export async function executeDueRecurringBills(defaultCurrency = "MYR"): Promise<number> {
  const dueBills = await db.recurringBill.findMany({
    where: {
      isActive: true,
      autoExecute: true,
      nextDueDate: { lte: new Date() },
    },
    select: { id: true, account: { select: { isArchived: true } } },
  });

  let executed = 0;
  for (const bill of dueBills) {
    if (bill.account?.isArchived) continue;
    const result = await executeRecurringBillById(bill.id, defaultCurrency, "Auto Recurring").catch(
      (err) => {
        console.warn("Recurring auto-exec skipped for", bill.id, err);
        return null;
      }
    );
    if (result) executed += 1;
  }
  return executed;
}

/**
 * Canonical Net Worth calculation:
 * Negative balance on ANY account (including CREDIT_CARD) is a liability;
 * positive balance (including credit card overpayment/refund) is an asset.
 */
export function computeAccountSummary(
  accounts: Array<{ balance: MoneyLike; type: string }>
) {
  let totalAssets = 0;
  let totalLiabilities = 0;

  for (const acc of accounts) {
    const bal = toMoneyNumber(acc.balance);
    if (bal >= 0) {
      totalAssets += bal;
    } else {
      totalLiabilities += Math.abs(bal);
    }
  }

  return {
    totalAssets: roundMoney(totalAssets),
    totalLiabilities: roundMoney(totalLiabilities),
    netWorth: roundMoney(totalAssets - totalLiabilities),
  };
}
