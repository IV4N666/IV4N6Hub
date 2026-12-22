"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Coins,
  RefreshCw,
  Menu,
  X,
  Lock,
  LayoutDashboard,
  Receipt,
  MessageSquare,
  Vault,
  StickyNote,
  Monitor,
  Grid,
  Settings,
  Command,
  Smartphone,
} from "lucide-react";

interface HeaderProps {
  currentCurrency: string;
  onCurrencyChange: (currency: string) => void;
  onRefresh?: () => void;
}

const HeaderClock: React.FC = () => {
  const [currentTime, setCurrentTime] = useState<string>("");

  useEffect(() => {
    const update = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    };
    update();
    const timer = setInterval(update, 30000);
    return () => clearInterval(timer);
  }, []);

  if (!currentTime) return null;

  return (
    <div className="hidden md:block text-right">
      <div className="text-xs font-medium text-slate-400 tabular-nums">{currentTime}</div>
    </div>
  );
};

export const Header: React.FC<HeaderProps> = ({
  currentCurrency,
  onCurrencyChange,
  onRefresh,
}) => {
  const pathname = usePathname();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    setIsStandalone(
      window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  }, []);

  // Close mobile drawer on route change
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsMobileMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMobileMenuOpen]);

  const handleRefresh = async () => {
    if (onRefresh) {
      setIsRefreshing(true);
      await onRefresh();
      setTimeout(() => setIsRefreshing(false), 500);
    }
  };

  const navLinks = [
    { name: "Finance Dashboard", path: "/finance", icon: LayoutDashboard },
    { name: "Accounts & Assets", path: "/accounts", icon: Vault },
    { name: "Transactions Ledger", path: "/transactions", icon: Receipt },
    { name: "Notes & Smart Tasks", path: "/notes", icon: StickyNote },
    { name: "WhatsApp AI Hub", path: "/whatsapp-hub", icon: MessageSquare },
    { name: "File Studio (Word/PDF)", path: "/file-studio", icon: Receipt },
    { name: "PC & System Monitor", path: "/system-monitor", icon: Monitor },
    { name: "Modular Apps", path: "/modules", icon: Grid },
    { name: "Settings", path: "/settings", icon: Settings },
  ];

  return (
    <>
      <header
        style={{ paddingTop: "env(safe-area-inset-top)" }}
        className="sticky top-0 z-30 w-full border-b border-slate-800 bg-[#090d16]/95"
      >
        <div className="flex h-16 w-full items-center justify-between gap-2 px-3 sm:px-6">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {/* Mobile Hamburger Menu Button */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={isMobileMenuOpen}
            className="flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-slate-300 hover:text-white border border-slate-800 active:scale-95 transition-colors"
            title="Open Menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <Link href="/finance" className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl bg-blue-600 text-white shrink-0">
              <Vault className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-lg font-bold tracking-tight text-white truncate">
                IV4N6Hub
              </h1>
              <p className="hidden text-[11px] text-slate-400 sm:block">
                Personal Finance Ledger
              </p>
            </div>
          </Link>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          {/* Quick AI Command Palette Trigger (Ctrl+K) */}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("iv4n6-open-ai-bar"))}
            aria-label="Open AI quick command (Ctrl+K)"
            title="AI Quick Assistant (Ctrl+K)"
            className="hidden sm:flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 px-2.5 py-1.5 text-xs font-semibold transition-colors active:scale-95 cursor-pointer"
          >
            <Command className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
            <span>AI</span>
            <kbd className="hidden md:inline-block rounded bg-slate-950 px-1 py-0.5 text-[10px] font-mono text-slate-400 border border-slate-800">
              Ctrl+K
            </kbd>
          </button>
          {/* Currency Switcher */}
          <div className="flex items-center gap-1 rounded-lg bg-slate-900 px-1.5 py-1 border border-slate-800 shrink-0">
            <Coins className="hidden sm:block ml-0.5 h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <select
              aria-label="Display currency"
              value={currentCurrency}
              onChange={(e) => onCurrencyChange(e.target.value)}
              className="bg-transparent px-1 py-0.5 text-xs font-semibold text-white cursor-pointer rounded whitespace-nowrap focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <option value="MYR" className="bg-slate-900 text-white">MYR (RM)</option>
              <option value="USD" className="bg-slate-900 text-white">USD ($)</option>
              <option value="SGD" className="bg-slate-900 text-white">SGD (S$)</option>
              <option value="EUR" className="bg-slate-900 text-white">EUR (€)</option>
              <option value="GBP" className="bg-slate-900 text-white">GBP (£)</option>
              <option value="CNY" className="bg-slate-900 text-white">CNY (¥)</option>
            </select>
          </div>

          {/* Refresh button */}
          {onRefresh && (
            <button
              type="button"
              onClick={handleRefresh}
              aria-label="Refresh data"
              title="Refresh Data"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white border border-slate-800 transition-colors active:scale-95"
            >
              <RefreshCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin text-blue-400" : ""}`}
              />
            </button>
          )}

          {/* Quick Lock / Logout button */}
          <button
            type="button"
            onClick={async () => {
              try {
                await fetch("/api/auth/logout", { method: "POST" });
                window.location.href = "/login";
              } catch (err) {
                console.error(err);
              }
            }}
            aria-label="Lock platform and log out"
            title="Lock Platform"
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/50 text-slate-300 hover:text-rose-300 border border-slate-800 hover:border-rose-500/40 px-2.5 py-2 text-xs font-semibold transition-colors active:scale-95"
          >
            <Lock className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Lock</span>
          </button>

          {/* Isolated Clock */}
          <HeaderClock />
        </div>
        </div>
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      {isMobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          className="fixed inset-0 z-50 flex md:hidden"
        >
          {/* Backdrop overlay */}
          <button
            type="button"
            aria-label="Close navigation menu"
            className="fixed inset-0 bg-black/75 cursor-default"
            onClick={() => setIsMobileMenuOpen(false)}
          />

          {/* Drawer panel */}
          <div
            style={{
              paddingTop: "calc(1.25rem + env(safe-area-inset-top))",
              paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))",
            }}
            className="relative z-10 flex w-4/5 max-w-xs flex-1 flex-col bg-[#090d16] border-r border-slate-800 px-5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
                  <Vault className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white">IV4N6Hub</h2>
                  <p className="text-[11px] text-slate-400">Navigation</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Navigation links */}
            <nav aria-label="Mobile navigation" className="flex-1 overflow-y-auto py-4 space-y-1">
              {navLinks.map((item) => {
                const isActive = pathname === item.path;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.path}
                    href={item.path}
                    onClick={() => setIsMobileMenuOpen(false)}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                      isActive
                        ? "bg-blue-600/15 text-blue-400 border border-blue-500/30 font-semibold"
                        : "text-slate-300 hover:bg-slate-900 hover:text-white"
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${
                        isActive ? "text-blue-400" : "text-slate-400"
                      }`}
                    />
                    <span>{item.name}</span>
                  </Link>
                );
              })}
            </nav>

            {!isStandalone && (
              <div className="border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    window.dispatchEvent(new CustomEvent("iv4n6hub:open-install"));
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 px-3 py-2.5 text-xs font-semibold text-blue-300 transition-colors"
                >
                  <Smartphone className="h-4 w-4" />
                  <span>添加到手机桌面 (App)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
