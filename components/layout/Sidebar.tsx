"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  MessageSquare,
  Receipt,
  Grid,
  Settings,
  PlusCircle,
  Monitor,
  StickyNote,
  Vault,
  FileText,
} from "lucide-react";

interface SidebarProps {
  onOpenAddModal?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ onOpenAddModal }) => {
  const pathname = usePathname();

  const navItems = [
    {
      name: "Dashboard",
      path: "/finance",
      icon: LayoutDashboard,
    },
    {
      name: "Accounts & Assets",
      path: "/accounts",
      icon: Vault,
    },
    {
      name: "Transactions",
      path: "/transactions",
      icon: Receipt,
    },
    {
      name: "Notes & Tasks",
      path: "/notes",
      icon: StickyNote,
    },
    {
      name: "WhatsApp AI Hub",
      path: "/whatsapp-hub",
      icon: MessageSquare,
    },
    {
      name: "File Studio (Word/PDF)",
      path: "/file-studio",
      icon: FileText,
    },
    {
      name: "PC & System Monitor",
      path: "/system-monitor",
      icon: Monitor,
    },
    {
      name: "Modular Apps",
      path: "/modules",
      icon: Grid,
    },
    {
      name: "Settings",
      path: "/settings",
      icon: Settings,
    },
  ];

  return (
    <aside className="hidden md:flex w-60 flex-col justify-between border-r border-slate-800 bg-[#0b101d] p-4">
      <div className="space-y-5">
        {/* Quick Add Button */}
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

        {/* Navigation Section */}
        <nav aria-label="Primary navigation" className="space-y-1">
          {navItems.map((item) => {
            const isActive = pathname === item.path;
            const Icon = item.icon;
            return (
              <Link
                key={item.path}
                href={item.path}
                className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-blue-600/15 text-blue-400 border border-blue-500/30 font-semibold"
                    : "text-slate-300 hover:bg-slate-800/70 hover:text-white border border-transparent"
                }`}
              >
                <Icon
                  className={`h-4 w-4 transition-colors ${
                    isActive
                      ? "text-blue-400"
                      : "text-slate-400 group-hover:text-white"
                  }`}
                />
                <span>{item.name}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Footer Info */}
      <div className="border-t border-slate-800 pt-3 text-[11px] text-slate-500">
        <span>IV4N6Hub v1.0</span>
      </div>
    </aside>
  );
};
