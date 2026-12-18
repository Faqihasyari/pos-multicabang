import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { StoreDashboardView, DashboardMode } from "@/components/dashboard/StoreDashboardView";
import { authStore, UserProfile } from "@/lib/authStore";

export const Route = createFileRoute("/dashboard")({
  validateSearch: (search: Record<string, unknown>): { outlet?: DashboardMode } => {
    const raw = search?.outlet;
    if (raw === "toko-1" || raw === "toko-2" || raw === "hq") {
      return { outlet: raw };
    }
    return {};
  },
  component: DashboardPage,
});

function DashboardPage() {
  const navigate = useNavigate();
  const { outlet: requestedOutlet } = Route.useSearch();
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => authStore.getUser());
  const [sessionChecked, setSessionChecked] = useState<boolean>(() => authStore.isSessionChecked());

  useEffect(() => {
    const unsub = authStore.subscribe((u) => setCurrentUser(u));
    const unsubSession = authStore.subscribeSessionChecked((c) => setSessionChecked(c));
    authStore.initSession();
    return () => {
      unsub();
      unsubSession();
    };
  }, []);

  const isOwner = currentUser?.outletId === "ALL";
  const assignedOutlet: DashboardMode | null = !currentUser
    ? null
    : isOwner
      ? requestedOutlet || "hq"
      : currentUser.outletId === "toko-1"
        ? "toko-1"
        : "toko-2";

  // Prevent RBAC flash & normalize URL if staff requests another outlet
  useEffect(() => {
    if (sessionChecked && currentUser && !isOwner && assignedOutlet && requestedOutlet !== assignedOutlet) {
      navigate({
        to: "/dashboard",
        search: { outlet: assignedOutlet },
        replace: true,
      });
    }
  }, [sessionChecked, currentUser, isOwner, assignedOutlet, requestedOutlet, navigate]);

  const activeMode: DashboardMode = assignedOutlet || "hq";

  const title =
    !sessionChecked || !currentUser
      ? "Dashboard"
      : activeMode === "toko-1"
        ? "Dashboard Toko 1 — Pusat & Gudang"
        : activeMode === "toko-2"
          ? "Dashboard Toko 2 — Cabang Satelit"
          : "Dashboard Eksekutif HQ — Multi-Cabang";

  const handleSelectMode = (next: DashboardMode) => {
    if (!isOwner) return;
    navigate({
      to: "/dashboard",
      search: { outlet: next },
    });
  };

  return (
    <DashboardLayout title={title}>
      {!sessionChecked || !currentUser ? (
        <div className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 rounded-2xl bg-zinc-100 dark:bg-zinc-900 motion-safe:animate-pulse" />
            ))}
          </div>
          <div className="h-64 rounded-2xl bg-zinc-100 dark:bg-zinc-900 motion-safe:animate-pulse" />
        </div>
      ) : (
        <StoreDashboardView
          mode={activeMode}
          canSwitchStore={isOwner}
          onSelectMode={handleSelectMode}
        />
      )}
    </DashboardLayout>
  );
}
