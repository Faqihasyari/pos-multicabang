"use client";

import { useState, useEffect } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { motion, AnimatePresence } from "motion/react";
import { Sun, Moon, Bell, ShoppingBag, ArrowRight, UserCheck, Menu } from "lucide-react";
import { themeStore } from "@/lib/themeStore";
import { UserProfile } from "@/lib/authStore";
import { useOnlineOrderAlerts } from "@/lib/useOnlineOrderAlerts";
import { getSidebarConfig } from "./sidebar";

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={checked ? "Matikan mode gelap" : "Aktifkan mode gelap"}
      onClick={() => onChange(!checked)}
      className={`relative flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
        checked ? "bg-gray-900 dark:bg-neutral-50" : "bg-gray-200 dark:bg-neutral-700"
      }`}
    >
      <motion.span
        layout
        transition={{ type: "spring", stiffness: 500, damping: 30 }}
        className="h-4 w-4 rounded-full bg-white shadow-xs dark:bg-neutral-900"
        style={{ marginLeft: checked ? "18px" : "2px" }}
      />
    </button>
  );
}

function ThemeToggle({
  darkMode,
  setDarkMode,
}: {
  darkMode: boolean;
  setDarkMode: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 rounded-lg px-2 py-1">
      <button
        type="button"
        onClick={() => setDarkMode(false)}
        aria-label="Mode Terang"
        className={`flex h-4 w-4 cursor-pointer items-center justify-center ${
          darkMode ? "text-gray-500 hover:text-gray-300" : "text-gray-900"
        }`}
      >
        <Sun size={14} />
      </button>

      <Toggle checked={darkMode} onChange={setDarkMode} />

      <button
        type="button"
        onClick={() => setDarkMode(true)}
        aria-label="Mode Gelap"
        className={`flex h-4 w-4 cursor-pointer items-center justify-center ${
          darkMode ? "text-gray-50" : "text-gray-500 hover:text-gray-700"
        }`}
      >
        <Moon size={14} />
      </button>
    </div>
  );
}

export function TopBar({
  title,
  currentUser,
  onNotify,
  onOpenMobileMenu,
  actions,
}: {
  title: string;
  currentUser: UserProfile | null;
  onNotify?: (msg: string) => void;
  onOpenMobileMenu?: () => void;
  actions?: React.ReactNode;
}) {
  const location = useLocation();
  const [darkMode, setDarkMode] = useState(() => themeStore.getTheme() === "dark");
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    setNotifOpen(false);
  }, [location.href]);
  const config = getSidebarConfig(currentUser);
  const outletScope =
    currentUser?.outletId === "toko-1" || currentUser?.outletId === "toko-2"
      ? currentUser.outletId
      : "ALL";

  const { pendingCount, latestOrder } = useOnlineOrderAlerts(outletScope, (order) => {
    onNotify?.(
      `Pesanan online baru ${order.id} dari ${order.customerName} (Rp ${order.totalAmount.toLocaleString("id-ID")})`
    );
  });

  useEffect(() => {
    const unsub = themeStore.subscribe((t) => setDarkMode(t === "dark"));
    return unsub;
  }, []);

  const handleToggleDark = (toDark: boolean) => {
    setDarkMode(toDark);
    themeStore.setTheme(toDark ? "dark" : "light");
  };

  return (
    <div className="relative z-30 flex flex-col">
      {/* Ambient Outlet Brand Stripe */}
      <div className={`h-1 w-full bg-gradient-to-r ${config.accentStripe}`} />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-3 sm:px-5 py-3 dark:border-neutral-800 bg-white/90 dark:bg-black/90 backdrop-blur-xs">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="Buka menu navigasi"
              className="lg:hidden flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              <Menu size={18} aria-hidden="true" />
            </button>
          )}
          <h1 className="text-base sm:text-lg font-bold text-gray-900 dark:text-neutral-50 truncate">
            {title}
          </h1>
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide uppercase shrink-0 ${config.badgeColor}`}
          >
            <config.storeIcon size={11} className="shrink-0" />
            {config.storeTag}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {actions}

          <ThemeToggle darkMode={darkMode} setDarkMode={handleToggleDark} />

          {/* Live Online Order Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label="Notifikasi Pesanan Online Masuk"
              title="Notifikasi Pesanan Online Masuk"
              className="relative flex h-8.5 w-8.5 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
            >
              <Bell size={17} />
              {pendingCount > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-rose-600 text-[9px] font-bold text-white motion-safe:animate-pulse">
                  {pendingCount}
                </span>
              )}
            </button>

            <AnimatePresence>
              {notifOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.96 }}
                  transition={{ duration: 0.15 }}
                  className="absolute right-0 mt-2 w-72 rounded-2xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-xl p-3.5 z-50 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-900 dark:text-neutral-50 flex items-center gap-1.5">
                      <ShoppingBag size={13} className="text-rose-500" />
                      Antrean Pesanan Online
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400">
                      {pendingCount} Menunggu
                    </span>
                  </div>

                  {pendingCount > 0 && latestOrder ? (
                    <div className="rounded-xl bg-gray-50 dark:bg-neutral-800/60 p-2.5 text-[11px] space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-gray-900 dark:text-neutral-100">
                          {latestOrder.id}
                        </span>
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          Rp {latestOrder.totalAmount.toLocaleString("id-ID")}
                        </span>
                      </div>
                      <p className="text-gray-600 dark:text-neutral-400 truncate">
                        Pemesan:{" "}
                        <span className="font-semibold text-gray-900 dark:text-neutral-200">
                          {latestOrder.customerName}
                        </span>
                      </p>
                      <p className="text-[10px] text-gray-500 dark:text-neutral-400">
                        Layanan: {latestOrder.fulfillmentType === "DELIVERY" ? "Kirim Kurir" : "Ambil di Toko"}
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-gray-500 dark:text-neutral-400 py-2 text-center">
                      Tidak ada pesanan online yang menunggu konfirmasi.
                    </p>
                  )}

                  <Link
                    to="/online-orders"
                    onClick={() => setNotifOpen(false)}
                    className="w-full py-2 px-3 rounded-xl bg-gray-900 hover:bg-gray-800 dark:bg-neutral-100 dark:hover:bg-neutral-200 text-white dark:text-neutral-900 text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <span>Buka Halaman Pesanan Online</span>
                    <ArrowRight size={12} />
                  </Link>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Active Logged-in User Pill (Dynamic, no hardcoded avatars) */}
          {currentUser && (
            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-gray-200 dark:border-neutral-800">
              <img
                src={currentUser.avatar}
                alt={currentUser.name}
                className="size-7 rounded-full object-cover border border-gray-200 dark:border-neutral-700"
              />
              <div className="leading-tight max-w-[165px] min-w-0">
                <p className="text-xs font-bold text-gray-900 dark:text-neutral-100 truncate">
                  {currentUser.name}
                </p>
                <p className="text-[10px] text-gray-500 dark:text-neutral-400 flex items-center gap-1 min-w-0">
                  <UserCheck size={10} className="shrink-0 text-emerald-500" />
                  <span className="truncate">{currentUser.roleLabel}</span>
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
