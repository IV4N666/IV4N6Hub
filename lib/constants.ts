export const DEFAULT_CURRENCY = "MYR";

export interface CurrencyOption {
  code: string;
  label: string;
  shortLabel: string;
  symbol: string;
}

export const SUPPORTED_CURRENCIES: CurrencyOption[] = [
  { code: "MYR", label: "MYR - Malaysian Ringgit (RM)", shortLabel: "MYR (RM)", symbol: "RM" },
  { code: "USD", label: "USD - US Dollar ($)", shortLabel: "USD ($)", symbol: "$" },
  { code: "SGD", label: "SGD - Singapore Dollar (S$)", shortLabel: "SGD (S$)", symbol: "S$" },
  { code: "EUR", label: "EUR - Euro (€)", shortLabel: "EUR (€)", symbol: "€" },
  { code: "GBP", label: "GBP - British Pound (£)", shortLabel: "GBP (£)", symbol: "£" },
  { code: "AUD", label: "AUD - Australian Dollar (A$)", shortLabel: "AUD (A$)", symbol: "A$" },
  { code: "CAD", label: "CAD - Canadian Dollar (C$)", shortLabel: "CAD (C$)", symbol: "C$" },
  { code: "CNY", label: "CNY - Chinese Yuan (CN¥)", shortLabel: "CNY (¥)", symbol: "CN¥" },
];

export const VALID_CURRENCY_CODES = new Set(SUPPORTED_CURRENCIES.map((c) => c.code));

export function getCurrencySymbol(code = DEFAULT_CURRENCY): string {
  const found = SUPPORTED_CURRENCIES.find((c) => c.code === code);
  if (found) return found.symbol;
  if (code === "JPY") return "JP¥";
  return `${code} `;
}

export type NavIconKey =
  | "LayoutDashboard"
  | "MessageSquare"
  | "Receipt"
  | "Vault"
  | "StickyNote"
  | "Settings";

export interface NavItem {
  name: string;
  path: string;
  icon: NavIconKey;
}

export const NAV_ITEMS: NavItem[] = [
  { name: "Dashboard", path: "/finance", icon: "LayoutDashboard" },
  { name: "AI Chat", path: "/ai-chat", icon: "MessageSquare" },
  { name: "Transactions", path: "/transactions", icon: "Receipt" },
  { name: "Accounts & Assets", path: "/accounts", icon: "Vault" },
  { name: "Tasks & Notes", path: "/notes", icon: "StickyNote" },
  { name: "Settings", path: "/settings", icon: "Settings" },
];

export const APP_REFRESH_EVENT = "iv4n6hub:refresh";

export function emitAppRefresh(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(APP_REFRESH_EVENT));
  }
}

export interface LhdnTaxCategoryOption {
  code: string;
  label: string;
  annualLimitMyr: number | null; // null = percentage-based or varies
  description: string;
}

// Malaysia LHDN Individual Income Tax Relief Categories (YA 2025/2026 reference)
export const LHDN_TAX_CATEGORIES: LhdnTaxCategoryOption[] = [
  {
    code: "LIFESTYLE",
    label: "Lifestyle (Books, Devices, Internet)",
    annualLimitMyr: 2500,
    description: "Books, PC/smartphone/tablet, broadband internet, self-skill courses",
  },
  {
    code: "SPORTS",
    label: "Sports Equipment & Gym",
    annualLimitMyr: 1000,
    description: "Sports equipment, facility rental, competition fees, gym/training",
  },
  {
    code: "MEDICAL",
    label: "Medical, Dental & Health Checkup",
    annualLimitMyr: 10000,
    description: "Serious diseases, vaccination, dental, full medical checkup",
  },
  {
    code: "EDUCATION",
    label: "Self Education & Upskilling",
    annualLimitMyr: 7000,
    description: "Degree, Masters/PhD, recognized professional/upskilling courses",
  },
  {
    code: "INSURANCE_EPF",
    label: "Life Insurance & EPF",
    annualLimitMyr: 7000,
    description: "Voluntary/mandatory EPF & life insurance premiums",
  },
  {
    code: "MEDICAL_INSURANCE",
    label: "Education & Medical Insurance",
    annualLimitMyr: 4000,
    description: "Education and medical insurance premiums",
  },
  {
    code: "EV_CHARGING",
    label: "EV Charging / Green Home",
    annualLimitMyr: 2500,
    description: "EV charging facility purchase, installation, rental or subscription",
  },
  {
    code: "ZAKAT_DONATION",
    label: "Zakat / Approved Donations",
    annualLimitMyr: null,
    description: "Zakat rebate or approved Section 44(6) charitable donations",
  },
];

export const VALID_TAX_CATEGORY_CODES = new Set(LHDN_TAX_CATEGORIES.map((c) => c.code));

export function getTaxCategoryMeta(code?: string | null): LhdnTaxCategoryOption | undefined {
  if (!code) return undefined;
  return LHDN_TAX_CATEGORIES.find((c) => c.code === code);
}
