"use client";

import "./globals.css";
import React, { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { Header } from "@/components/layout/Header";
import { Sidebar } from "@/components/layout/Sidebar";
import { MobileNav } from "@/components/layout/MobileNav";
import { AddTransactionModal } from "@/components/finance/AddTransactionModal";
import { GlobalAIQuickBar } from "@/components/layout/GlobalAIQuickBar";
import { PwaSetup } from "@/components/layout/PwaSetup";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isLoginPage = pathname === "/login";

  const [currency, setCurrency] = useState("MYR"); // Default to MYR (RM)
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  useEffect(() => {
    if (isLoginPage) return;
    // Load config from backend
    fetch("/api/config")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && data.config?.defaultCurrency) {
          setCurrency(data.config.defaultCurrency);
        } else {
          setCurrency("MYR");
        }
      })
      .catch((err) => console.error(err));
  }, [isLoginPage]);

  const handleCurrencyChange = async (newCurrency: string) => {
    setCurrency(newCurrency);
    try {
      await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultCurrency: newCurrency }),
      });
    } catch (e) {
      console.error("Failed to save currency:", e);
    }
  };

  const handleRefresh = () => {
    window.dispatchEvent(new CustomEvent("iv4n6hub:refresh"));
  };

  return (
    <html lang="en" className="dark">
      <head>
        <title>IV4N6Hub - Personal Finance & Ledger</title>
        <meta
          name="description"
          content="IV4N6Hub is a personal MYR multi-account finance ledger with AI chat, voice logging, and receipt OCR capture."
        />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <meta name="theme-color" content="#090d16" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="IV4N6Hub" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
      </head>
      <body className="min-h-screen bg-[#090d16] text-slate-100 antialiased selection:bg-blue-600 selection:text-white relative overflow-x-hidden">
        {isLoginPage ? (
          /* Centered Vault on Login Page */
          <main className="relative z-10 min-h-screen w-full flex items-center justify-center">
            {children}
          </main>
        ) : (
          /* Full App Shell */
          <div className="flex min-h-screen flex-col relative z-10">
            <Header
              currentCurrency={currency}
              onCurrencyChange={handleCurrencyChange}
              onRefresh={handleRefresh}
            />

            <div className="flex flex-1">
              <Sidebar onOpenAddModal={() => setIsAddModalOpen(true)} />
              <main className="flex-1 pb-20 md:pb-10 overflow-y-auto">{children}</main>
            </div>

            <MobileNav onOpenAddModal={() => setIsAddModalOpen(true)} />

            <GlobalAIQuickBar currency={currency} />

            <AddTransactionModal
              isOpen={isAddModalOpen}
              onClose={() => setIsAddModalOpen(false)}
              onSuccess={() => window.dispatchEvent(new CustomEvent("iv4n6hub:refresh"))}
              currency={currency}
            />
          </div>
        )}
        <PwaSetup />
      </body>
    </html>
  );
}
