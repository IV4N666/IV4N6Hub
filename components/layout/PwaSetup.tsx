"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Download, Share, PlusSquare, X, Smartphone } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_KEY = "iv4n6hub_pwa_banner_dismissed_at";
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const PwaSetup: React.FC = () => {
  const pathname = usePathname();
  const [isStandalone, setIsStandalone] = useState(true); // avoid flash before hydration
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [platform, setPlatform] = useState<"ios" | "android" | "other">("other");
  const [isIosNonSafari, setIsIosNonSafari] = useState(false);
  const [showBanner, setShowBanner] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);

  useEffect(() => {
    // 1. Register Service Worker for standalone PWA installability
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
        console.warn("SW registration skipped:", err);
      });
    }

    // 2. Detect standalone mode (already launched from Home Screen)
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);
    if (standalone) return;

    // 3. Detect mobile platform
    const ua = navigator.userAgent;
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const android = /Android/i.test(ua);

    if (ios) {
      setPlatform("ios");
      setIsIosNonSafari(/CriOS|FxiOS|EdgiOS|MicroMessenger|Line\//i.test(ua));
    } else if (android) {
      setPlatform("android");
    }

    let dismissedAt = 0;
    try {
      dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || "0");
    } catch {}
    const recentlyDismissed = Date.now() - dismissedAt < DISMISS_TTL_MS;

    if (ios && !recentlyDismissed) {
      setShowBanner(true);
    }

    // 4. Listen for Android/Chrome native install prompt
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      if (!recentlyDismissed) {
        setShowBanner(true);
      }
    };

    const handleInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
      setShowBanner(false);
      setShowGuideModal(false);
    };

    const handleManualOpen = () => {
      setShowGuideModal(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleInstalled);
    window.addEventListener("iv4n6hub:open-install", handleManualOpen);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleInstalled);
      window.removeEventListener("iv4n6hub:open-install", handleManualOpen);
    };
  }, []);

  useEffect(() => {
    if (!showGuideModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowGuideModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showGuideModal]);

  const handleDismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
    setShowBanner(false);
  };

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setShowBanner(false);
        setShowGuideModal(false);
      }
      setDeferredPrompt(null);
      return;
    }
    setShowGuideModal(true);
  };

  if (isStandalone) return null;

  return (
    <>
      {/* Compact Mobile Install Banner (lifted above MobileNav + button & safe-area, hidden on /login) */}
      {showBanner && pathname !== "/login" && (
        <div
          role="region"
          aria-label="Install app to home screen"
          className="fixed left-3 right-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 md:hidden rounded-2xl border border-blue-500/35 bg-[#0f172a]/95 backdrop-blur-md px-3.5 py-3 shadow-2xl shadow-black/60"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-400">
                <Smartphone className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  添加到手机桌面 (全屏 App)
                </p>
                <p className="text-[11px] text-slate-400 truncate">
                  直接从首页打开，无需每次开浏览器
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleInstallClick}
                className="flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-semibold text-white active:scale-95 transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{deferredPrompt ? "安装" : "教程"}</span>
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Dismiss install banner"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Install Instructions Modal (iOS / Manual fallback / Triggered from menu) */}
      {showGuideModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add to Home Screen guide"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuideModal(false);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-[#111827] p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30">
                  <Smartphone className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-white">添加到手机桌面</h2>
                  <p className="text-[11px] text-slate-400">独立全屏运行，像原生 App 一样打开</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close install guide"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deferredPrompt ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-300 leading-relaxed">
                  你的手机支持一键安装 IV4N6Hub 到主屏幕，点击下方按钮即可直接安装。
                </p>
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 py-2.5 text-sm font-semibold text-white transition-colors"
                >
                  <Download className="h-4 w-4" />
                  <span>立即安装到桌面</span>
                </button>
              </div>
            ) : platform === "ios" ? (
              <div className="space-y-3 text-xs text-slate-300">
                {isIosNonSafari && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-amber-200 leading-relaxed">
                    建议先用 iPhone 自带的 <strong>Safari 浏览器</strong> 打开本网站，体验最完整。
                  </div>
                )}
                <ol className="space-y-2.5">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-blue-400 font-bold text-[11px]">
                      1
                    </span>
                    <span className="leading-relaxed">
                      点击浏览器底部的{" "}
                      <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-white font-medium">
                        <Share className="h-3 w-3 text-blue-400" />
                        分享
                      </span>{" "}
                      图标
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-blue-400 font-bold text-[11px]">
                      2
                    </span>
                    <span className="leading-relaxed">
                      向上滑动菜单，选择{" "}
                      <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-white font-medium">
                        <PlusSquare className="h-3 w-3 text-emerald-400" />
                        添加到主屏幕
                      </span>
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-blue-400 font-bold text-[11px]">
                      3
                    </span>
                    <span className="leading-relaxed">
                      点击右上角 <strong>添加</strong>，桌面就会出现 IV4N6Hub 图标，点开即为无地址栏全屏 App。
                    </span>
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-slate-300">
                <ol className="space-y-2.5">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-blue-400 font-bold text-[11px]">
                      1
                    </span>
                    <span className="leading-relaxed">
                      使用 <strong>Chrome / Edge</strong> 打开本页面，点击右上角 <strong>⋮</strong> 菜单。
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-blue-400 font-bold text-[11px]">
                      2
                    </span>
                    <span className="leading-relaxed">
                      选择 <strong>「安装应用」</strong> 或 <strong>「添加到主屏幕」</strong>。
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-blue-400 font-bold text-[11px]">
                      3
                    </span>
                    <span className="leading-relaxed">
                      确认安装后，即可直接从手机桌面全屏启动 IV4N6Hub。
                    </span>
                  </li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="mt-5 w-full rounded-xl bg-slate-800 hover:bg-slate-700 py-2.5 text-xs font-semibold text-slate-200 transition-colors"
            >
              知道了
            </button>
          </div>
        </div>
      )}
    </>
  );
};
