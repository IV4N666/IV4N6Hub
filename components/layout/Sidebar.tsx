"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  MessageSquare,
  Receipt,
  Settings,
  PlusCircle,
  StickyNote,
  Vault,
} from "lucide-react";
import { NAV_ITEMS, NavIconKey } from "@/lib/constants";

const NAV_ICONS: Record<NavIconKey, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  MessageSquare,
  Receipt,
  Vault,
  StickyNote,
  Settings,
};

interface SidebarProps {
  onOpenAddModal?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ onOpenAddModal }) => {
  const pathname = usePathname();

  return (
    <aside className="hidden md:flex sticky top-16 h-[calc(100vh-4rem)] w-60 shrink-0 flex-col justify-between border-r border-slate-800 bg-[#0b101d] p-4">
      <div className="space-y-5">
        {onOpenAddModal && (
          <button
            type="button"
            onClick={onOpenAddModal}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-500 active:scale-[0.98]"
          >
            <PlusCircle className="h-4 w-4" />
            <span>Add Transaction</span>
          </button>
        )}

        <nav aria-label="Primary navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const isActive = pathname === item.path;
            const Icon = NAV_ICONS[item.icon];
            return (
              <Link
                key={item.path}
                href={item.path}
                aria-current={isActive ? "page" : undefined}
                className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-blue-600/15 text-blue-400 border border-blue-500/30 font-semibold"
                    : "text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent"
                }`}
              >
                <Icon
                  className={`h-4 w-4 transition-colors ${
                    isActive ? "text-blue-400" : "text-slate-400 group-hover:text-white"
                  }`}
                />
                <span>{item.name}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-slate-800 pt-3 text-[11px] text-slate-500">
        <span>IV4N6Hub v2.0</span>
      </div>
    </aside>
  );
};
