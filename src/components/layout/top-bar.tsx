"use client";

import { useState, useEffect } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { motion, AnimatePresence } from "motion/react";
import { Bell, ShoppingBag, ArrowRight, UserCheck, Menu } from "lucide-react";
import { UserProfile } from "@/lib/authStore";
import { useOnlineOrderAlerts } from "@/lib/useOnlineOrderAlerts";
import { getSidebarConfig } from "./sidebar";
import { ThemeSwitch } from "@/components/ui/theme-switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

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

  return (
    <div className="relative z-30 flex flex-col">
      {/* Ambient Outlet Brand Stripe */}
      <div className={`h-1 w-full bg-gradient-to-r ${config.accentStripe}`} />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 sm:px-5 py-3 bg-card/90 backdrop-blur-xs">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {onOpenMobileMenu && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={onOpenMobileMenu}
              aria-label="Buka menu navigasi"
              className="lg:hidden rounded-xl cursor-pointer"
            >
              <Menu size={18} aria-hidden="true" />
            </Button>
          )}
          <h1 className="text-base sm:text-lg font-bold text-foreground truncate">
            {title}
          </h1>
          <Badge
            variant="secondary"
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-extrabold tracking-wide uppercase shrink-0 border-0 ${config.badgeColor}`}
          >
            <config.storeIcon size={11} className="shrink-0" />
            {config.storeTag}
          </Badge>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {actions}

          <ThemeSwitch />

          {/* Live Online Order Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label="Notifikasi Pesanan Online Masuk"
              title="Notifikasi Pesanan Online Masuk"
              className="relative flex h-8.5 w-8.5 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground cursor-pointer"
            >
              <Bell size={17} />
              {pendingCount > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-rose-600 text-xs font-bold text-white motion-safe:animate-pulse">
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
                  className="absolute right-0 mt-2 w-72 rounded-2xl border border-border bg-card shadow-xl p-3.5 z-50 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <ShoppingBag size={13} className="text-rose-500" />
                      Antrean Pesanan Online
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400">
                      {pendingCount} Menunggu
                    </span>
                  </div>

                  {pendingCount > 0 && latestOrder ? (
                    <div className="rounded-xl bg-muted p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-foreground">
                          {latestOrder.id}
                        </span>
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          Rp {latestOrder.totalAmount.toLocaleString("id-ID")}
                        </span>
                      </div>
                      <p className="text-muted-foreground truncate">
                        Pemesan:{" "}
                        <span className="font-semibold text-foreground">
                          {latestOrder.customerName}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Layanan: {latestOrder.fulfillmentType === "DELIVERY" ? "Kirim Kurir" : "Ambil di Toko"}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground py-2 text-center">
                      Tidak ada pesanan online yang menunggu konfirmasi.
                    </p>
                  )}

                  <Link
                    to="/online-orders"
                    onClick={() => setNotifOpen(false)}
                    className="w-full py-2 px-3 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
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
            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-border">
              <img
                src={currentUser.avatar}
                alt={currentUser.name}
                className="size-7 rounded-full object-cover border border-border"
              />
              <div className="leading-tight max-w-[165px] min-w-0">
                <p className="text-xs font-bold text-foreground truncate">
                  {currentUser.name}
                </p>
                <p className="text-xs text-muted-foreground flex items-center gap-1 min-w-0">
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
