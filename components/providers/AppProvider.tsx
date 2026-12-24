"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { DEFAULT_CURRENCY, emitAppRefresh } from "@/lib/constants";

export type TxInitialType = "EXPENSE" | "INCOME" | "TRANSFER";

interface AppContextValue {
  currency: string;
  setCurrency: (nextCurrency: string) => Promise<void>;
  refresh: () => void;
  openAddTransaction: (initialType?: TxInitialType) => void;
}

const AppContext = createContext<AppContextValue>({
  currency: DEFAULT_CURRENCY,
  setCurrency: async () => {},
  refresh: () => {},
  openAddTransaction: () => {},
});

export function useApp() {
  return useContext(AppContext);
}

interface AppProviderProps {
  isLoginPage: boolean;
  children: React.ReactNode;
  onOpenAddModal: (initialType?: TxInitialType) => void;
}

export const AppProvider: React.FC<AppProviderProps> = ({
  isLoginPage,
  children,
  onOpenAddModal,
}) => {
  const [currency, setCurrencyState] = useState(DEFAULT_CURRENCY);

  useEffect(() => {
    if (isLoginPage) return;
    const ctrl = new AbortController();
    fetch("/api/config", { signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && data.config?.defaultCurrency) {
          setCurrencyState(data.config.defaultCurrency);
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [isLoginPage]);

  const setCurrency = useCallback(
    async (newCurrency: string) => {
      const prev = currency;
      setCurrencyState(newCurrency);
      try {
        const res = await fetch("/api/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ defaultCurrency: newCurrency }),
        });
        if (!res.ok) throw new Error();
        emitAppRefresh();
      } catch {
        setCurrencyState(prev);
      }
    },
    [currency]
  );

  const refresh = useCallback(() => emitAppRefresh(), []);

  return (
    <AppContext.Provider
      value={{ currency, setCurrency, refresh, openAddTransaction: onOpenAddModal }}
    >
      {children}
    </AppContext.Provider>
  );
};
