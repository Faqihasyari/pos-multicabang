import { createFileRoute } from "@tanstack/react-router";
import { useState, useEffect, useCallback } from "react";
import {
  Users,
  Store,
  Shield,
  Plus,
  CheckCircle2,
  XCircle,
  Edit3,
  MapPin,
  Phone,
  RefreshCw,
  AlertTriangle,
  X,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/dashboard-layout";
import { authStore } from "@/lib/authStore";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

interface AdminRole {
  id: string;
  code: string;
  name: string;
  description: string;
}

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: "OWNER" | "WAREHOUSE" | "CASHIER" | "BRANCH_STAFF" | "CUSTOMER";
  roleLabel: string;
  outletId: string | null;
  outletName: string;
  phone?: string | null;
  isActive: boolean;
}

interface AdminOutlet {
  id: string;
  name: string;
  code: string;
  address: string;
  phone?: string | null;
  officialWhatsapp?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  maxDeliveryRadiusKm?: number;
  isPusat?: boolean;
}

const ROLE_BADGE_MAP: Record<string, string> = {
  OWNER: "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border-purple-200 dark:border-purple-800",
  WAREHOUSE: "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200 dark:border-blue-800",
  CASHIER: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800",
  BRANCH_STAFF: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800",
  CUSTOMER: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700",
};

function SettingsPage() {
  const [currentUser, setCurrentUser] = useState(() => authStore.getUser());
  const [activeTab, setActiveTab] = useState<"users" | "outlets">("users");
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [outlets, setOutlets] = useState<AdminOutlet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create User Modal State
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<AdminUser["role"]>("CASHIER");
  const [newOutletId, setNewOutletId] = useState<string>("toko-2");
  const [newPhone, setNewPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Edit Outlet Modal State
  const [editingOutlet, setEditingOutlet] = useState<AdminOutlet | null>(null);
  const [outletAddress, setOutletAddress] = useState("");
  const [outletWhatsapp, setOutletWhatsapp] = useState("");
  const [outletLat, setOutletLat] = useState("");
  const [outletLng, setOutletLng] = useState("");
  const [outletRadius, setOutletRadius] = useState("5");

  useEffect(() => {
    const unsub = authStore.subscribe((u) => setCurrentUser(u));
    return () => unsub();
  }, []);

  const loadData = useCallback(async () => {
    if (!currentUser || currentUser.role !== "OWNER") {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [rRes, uRes, oRes] = await Promise.all([
        fetch("/api/admin/roles", { credentials: "include" }),
        fetch("/api/admin/users", { credentials: "include" }),
        fetch("/api/admin/outlets", { credentials: "include" }),
      ]);
      if (!rRes.ok || !uRes.ok || !oRes.ok) {
        throw new Error("Gagal memuat data pengguna dan gerai dari server.");
      }
      const [rData, uData, oData] = await Promise.all([rRes.json(), uRes.json(), oRes.json()]);
      setRoles(Array.isArray(rData) ? rData : []);
      setUsers(Array.isArray(uData) ? uData : []);
      setOutlets(Array.isArray(oData) ? oData : []);
    } catch (err: any) {
      setError(err?.message || "Gagal memuat pengaturan.");
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: newName,
          email: newEmail,
          password: newPassword,
          role: newRole,
          outletId: newRole === "CASHIER" ? newOutletId : undefined,
          phone: newPhone || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menambah pengguna.");
      setShowCreateUser(false);
      setNewName("");
      setNewEmail("");
      setNewPassword("");
      setNewPhone("");
      setNotice(`Pengguna "${data.user.name}" berhasil ditambahkan.`);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Gagal menyimpan pengguna.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (target: AdminUser) => {
    setError(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isActive: !target.isActive }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal memperbarui status akun.");
      setNotice(
        `Akun ${data.user.name} sekarang ${data.user.isActive ? "Aktif" : "Dinonaktifkan"}.`
      );
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Gagal memperbarui status akun.");
    }
  };

  const openEditOutlet = (outlet: AdminOutlet) => {
    setEditingOutlet(outlet);
    setOutletAddress(outlet.address || "");
    setOutletWhatsapp(outlet.officialWhatsapp || outlet.phone || "");
    setOutletLat(outlet.latitude != null ? String(outlet.latitude) : "-6.72");
    setOutletLng(outlet.longitude != null ? String(outlet.longitude) : "108.55");
    setOutletRadius(String(outlet.maxDeliveryRadiusKm ?? 5));
  };

  const handleSaveOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOutlet) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/outlets/${editingOutlet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          address: outletAddress,
          officialWhatsapp: outletWhatsapp,
          latitude: Number(outletLat),
          longitude: Number(outletLng),
          maxDeliveryRadiusKm: Number(outletRadius),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal memperbarui gerai.");
      setEditingOutlet(null);
      setNotice(`Gerai "${data.outlet.name}" berhasil diperbarui.`);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Gagal memperbarui gerai.");
    } finally {
      setSubmitting(false);
    }
  };

  if (currentUser && currentUser.role !== "OWNER") {
    return (
      <DashboardLayout title="Pengaturan RBAC & Gerai">
        <div className="p-6 max-w-2xl mx-auto">
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-6 flex items-start gap-3">
            <AlertTriangle className="size-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-amber-900 dark:text-amber-200">
                Akses Dibatasi untuk Pemilik / Admin
              </h2>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
                Hanya peran Pemilik/Admin (OWNER) yang dapat mengelola akun pengguna, peran RBAC, dan koordinat gerai.
              </p>
            </div>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      title="Pengaturan Pengguna & Gerai (RBAC)"
      actions={
        activeTab === "users" ? (
          <button
            type="button"
            onClick={() => setShowCreateUser(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-3.5 py-2 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
          >
            <Plus size={14} />
            Tambah Pengguna
          </button>
        ) : undefined
      }
    >
      <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
        {notice && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
            <span className="flex items-center gap-2">
              <CheckCircle2 size={14} />
              {notice}
            </span>
            <button type="button" onClick={() => setNotice(null)} className="cursor-pointer opacity-70 hover:opacity-100">
              <X size={14} />
            </button>
          </div>
        )}

        {error && (
          <div className="flex items-center justify-between rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs font-semibold text-red-700 dark:text-red-300">
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} />
              {error}
            </span>
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1 rounded-lg border border-red-300 dark:border-red-800 px-2.5 py-1 text-[11px] font-bold hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
            >
              <RefreshCw size={12} /> Coba Lagi
            </button>
          </div>
        )}

        {/* Role Overview Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {roles.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 space-y-1"
            >
              <div className="flex items-center gap-1.5">
                <Shield size={13} className="text-zinc-500" />
                <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100">{r.name}</span>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">{r.description}</p>
            </div>
          ))}
        </div>

        {/* Sub-navigation Tabs */}
        <div className="inline-flex rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100/70 dark:bg-zinc-900 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("users")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === "users"
                ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs"
                : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
            }`}
          >
            <Users size={14} /> Daftar Pengguna ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("outlets")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === "outlets"
                ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs"
                : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
            }`}
          >
            <Store size={14} /> Gerai &amp; Koordinat ({outlets.length})
          </button>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 text-center text-xs text-zinc-500">
            Memuat data pengguna dan konfigurasi gerai...
          </div>
        ) : activeTab === "users" ? (
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] font-bold uppercase tracking-wider text-zinc-500 bg-zinc-50/70 dark:bg-zinc-950/40">
                  <th className="py-3 px-4">Nama &amp; Email</th>
                  <th className="py-3 px-4">Peran</th>
                  <th className="py-3 px-4">Penempatan Gerai</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-xs">
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-zinc-500">
                      Belum ada pengguna terdaftar.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id} className="hover:bg-zinc-50/60 dark:hover:bg-zinc-800/40">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">{u.name}</div>
                        <div className="text-[11px] text-zinc-500 font-mono">{u.email}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                            ROLE_BADGE_MAP[u.role] || ROLE_BADGE_MAP.CUSTOMER
                          }`}
                        >
                          {u.role}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-zinc-700 dark:text-zinc-300">{u.outletName}</td>
                      <td className="py-3 px-4">
                        {u.isActive ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 size={13} /> Aktif
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-semibold">
                            <XCircle size={13} /> Nonaktif
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={u.id === currentUser?.id}
                          onClick={() => handleToggleActive(u)}
                          className="rounded-lg border border-zinc-200 dark:border-zinc-700 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                        >
                          {u.isActive ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {outlets.map((o) => (
              <div
                key={o.id}
                className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 font-mono">
                      {o.id} • {o.isPusat ? "PUSAT & GUDANG" : "CABANG"}
                    </span>
                    <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 mt-0.5">{o.name}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditOutlet(o)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-700 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Edit3 size={12} /> Ubah
                  </button>
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">{o.address}</p>
                <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-zinc-600 dark:text-zinc-300 font-mono tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Phone size={12} className="text-emerald-600" /> WA: {o.officialWhatsapp || "-"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={12} className="text-blue-600" /> {o.latitude ?? "-"}, {o.longitude ?? "-"} (max{" "}
                    {o.maxDeliveryRadiusKm ?? 5} km)
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create User Modal */}
      {showCreateUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateUser}
            className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">Tambah Pengguna Baru</h3>
              <button type="button" onClick={() => setShowCreateUser(false)} className="text-zinc-400 hover:text-zinc-700 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">Nama Lengkap</span>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">Email</span>
                <input
                  required
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">Password</span>
                <input
                  required
                  minLength={6}
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none focus:border-zinc-900 dark:focus:border-zinc-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">Peran RBAC</span>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as AdminUser["role"])}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 outline-none"
                >
                  <option value="OWNER">Pemilik / Admin (OWNER)</option>
                  <option value="WAREHOUSE">Gudang Toko 1 (WAREHOUSE)</option>
                  <option value="CASHIER">Kasir POS (CASHIER)</option>
                  <option value="BRANCH_STAFF">Petugas Toko 2 (BRANCH_STAFF)</option>
                  <option value="CUSTOMER">Pelanggan Online (CUSTOMER)</option>
                </select>
              </label>
              {newRole === "CASHIER" && (
                <label className="block space-y-1">
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">Gerai Penempatan Kasir</span>
                  <select
                    value={newOutletId}
                    onChange={(e) => setNewOutletId(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 outline-none"
                  >
                    <option value="toko-1">Toko 1 (Pusat &amp; Gudang)</option>
                    <option value="toko-2">Toko 2 (Cabang Satelit)</option>
                  </select>
                </label>
              )}
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">No. WhatsApp / HP (Opsional)</span>
                <input
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateUser(false)}
                className="rounded-xl border border-zinc-200 dark:border-zinc-700 px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "Menyimpan..." : "Simpan Pengguna"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Outlet Modal */}
      {editingOutlet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleSaveOutlet}
            className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Ubah Gerai: {editingOutlet.name}
              </h3>
              <button type="button" onClick={() => setEditingOutlet(null)} className="text-zinc-400 hover:text-zinc-700 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">Alamat Lengkap</span>
                <input
                  required
                  value={outletAddress}
                  onChange={(e) => setOutletAddress(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">WhatsApp Resmi (format 628...)</span>
                <input
                  required
                  value={outletWhatsapp}
                  onChange={(e) => setOutletWhatsapp(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">Latitude</span>
                  <input
                    required
                    type="number"
                    step="any"
                    value={outletLat}
                    onChange={(e) => setOutletLat(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">Longitude</span>
                  <input
                    required
                    type="number"
                    step="any"
                    value={outletLng}
                    onChange={(e) => setOutletLng(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">Radius Delivery Maksimal (km)</span>
                <input
                  required
                  type="number"
                  step="0.5"
                  min={1}
                  max={50}
                  value={outletRadius}
                  onChange={(e) => setOutletRadius(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-3 py-2 outline-none font-mono"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingOutlet(null)}
                className="rounded-xl border border-zinc-200 dark:border-zinc-700 px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {submitting ? "Menyimpan..." : "Simpan Gerai"}
              </button>
            </div>
          </form>
        </div>
      )}
    </DashboardLayout>
  );
}
