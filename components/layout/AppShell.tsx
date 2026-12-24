"use client";

import React, { useState } from "react";
import { usePathname } from "next/navigation";
import { AppProvider, TxInitialType, useApp } from "@/components/providers/AppProvider";
import { Header } from "@/components/layout/Header";
import { Sidebar } from "@/components/layout/Sidebar";
import { MobileNav } from "@/components/layout/MobileNav";
import { GlobalAIQuickBar } from "@/components/layout/GlobalAIQuickBar";
import { PwaSetup } from "@/components/layout/PwaSetup";
import { AddTransactionModal } from "@/components/finance/AddTransactionModal";

function ShellInner({
  isLoginPage,
  modalState,
  onCloseModal,
  children,
}: {
  isLoginPage: boolean;
  modalState: { open: boolean; initialType: TxInitialType };
  onCloseModal: () => void;
  children: React.ReactNode;
}) {
  const { currency, setCurrency, refresh, openAddTransaction } = useApp();

  if (isLoginPage) {
    return (
      <main className="relative z-10 min-h-screen w-full flex items-center justify-center">
        {children}
      </main>
    );
  }

  return (
    <div className="flex min-h-screen flex-col relative z-10">
      <Header
        currentCurrency={currency}
        onCurrencyChange={setCurrency}
        onRefresh={refresh}
      />

      <div className="flex flex-1">
        <Sidebar onOpenAddModal={() => openAddTransaction("EXPENSE")} />
        <main className="flex-1 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-10 overflow-y-auto">
          {children}
        </main>
      </div>

      <MobileNav onOpenAddModal={() => openAddTransaction("EXPENSE")} />
      <GlobalAIQuickBar currency={currency} />
      <AddTransactionModal
        isOpen={modalState.open}
        initialType={modalState.initialType}
        onClose={onCloseModal}
        onSuccess={refresh}
        currency={currency}
      />
    </div>
  );
}

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const pathname = usePathname();
  const isLoginPage = pathname === "/login";
  const [modalState, setModalState] = useState<{ open: boolean; initialType: TxInitialType }>({
    open: false,
    initialType: "EXPENSE",
  });

  return (
    <AppProvider
      isLoginPage={isLoginPage}
      onOpenAddModal={(initialType = "EXPENSE") =>
        setModalState({ open: true, initialType })
      }
    >
      <ShellInner
        isLoginPage={isLoginPage}
        modalState={modalState}
        onCloseModal={() => setModalState((s) => ({ ...s, open: false }))}
      >
        {children}
      </ShellInner>
      <PwaSetup />
    </AppProvider>
  );
};
