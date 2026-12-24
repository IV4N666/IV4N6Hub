import "./globals.css";
import type { Metadata, Viewport } from "next";
import React from "react";
import { AppShell } from "@/components/layout/AppShell";

export const metadata: Metadata = {
  title: "IV4N6Hub - Personal Finance & AI Ledger",
  description:
    "IV4N6Hub is a personal MYR multi-account finance ledger with AI chat, multi-item voice logging, and receipt OCR capture.",
  manifest: "/manifest.json",
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "IV4N6Hub",
    statusBarStyle: "black-translucent",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#090d16",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#090d16] text-slate-100 antialiased selection:bg-blue-600 selection:text-white relative overflow-x-hidden">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
