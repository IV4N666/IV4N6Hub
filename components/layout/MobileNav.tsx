"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Receipt,
  MessageSquare,
  StickyNote,
  Plus,
} from "lucide-react";

interface MobileNavProps {
  onOpenAddModal?: () => void;
}

export const MobileNav: React.FC<MobileNavProps> = ({ onOpenAddModal }) => {
  const pathname = usePathname();
  const [pendingCount, setPendingCount] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/todos?status=PENDING")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && typeof data.count === "number") {
          setPendingCount(data.count);
        }
      })
      .catch(() => {});
  }, [pathname]);

  const leftNavItems = [
    { name: "Finance", path: "/finance", icon: LayoutDashboard },
    { name: "Ledger", path: "/transactions", icon: Receipt },
  ];

  const rightNavItems = [
    {
      name: "Tasks",
      path: "/notes",
      icon: StickyNote,
      badge: pendingCount && pendingCount > 0 ? pendingCount : null,
    },
    { name: "AI Hub", path: "/whatsapp-hub", icon: MessageSquare },
  ];

  return (
    <nav
      aria-label="Bottom navigation"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-800 bg-[#0b101d] md:hidden"
    >
      <div className="flex h-16 items-center justify-around px-2">
      {leftNavItems.map((item) => {
        const isActive = pathname === item.path;
        const Icon = item.icon;
        return (
          <Link
            key={item.path}
            href={item.path}
            className={`flex min-w-[56px] flex-col items-center justify-center gap-1 py-1.5 text-[11px] font-medium transition-colors ${
              isActive ? "text-blue-400 font-semibold" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Icon className={`h-5 w-5 ${isActive ? "text-blue-400" : "text-slate-400"}`} />
            <span>{item.name}</span>
          </Link>
        );
      })}

      {/* Center Action Button */}
      {onOpenAddModal && (
        <button
          type="button"
          onClick={onOpenAddModal}
          aria-label="Add transaction"
          title="Add Transaction"
          className="-mt-4 flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg shadow-blue-900/50 active:scale-95 transition-transform hover:bg-blue-500"
        >
          <Plus className="h-6 w-6 stroke-[2.5]" />
        </button>
      )}

      {rightNavItems.map((item) => {
        const isActive = pathname === item.path;
        const Icon = item.icon;
        return (
          <Link
            key={item.path}
            href={item.path}
            className={`relative flex min-w-[56px] flex-col items-center justify-center gap-1 py-1.5 text-[11px] font-medium transition-colors ${
              isActive ? "text-blue-400 font-semibold" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <div className="relative">
              <Icon className={`h-5 w-5 ${isActive ? "text-blue-400" : "text-slate-400"}`} />
              {item.badge ? (
                <span
                  aria-label={`${item.badge} pending tasks`}
                  className="absolute -top-1.5 -right-2.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-slate-950 tabular-nums"
                >
                  {item.badge > 9 ? "9+" : item.badge}
                </span>
              ) : null}
            </div>
            <span>{item.name}</span>
          </Link>
        );
      })}
      </div>
    </nav>
  );
};
