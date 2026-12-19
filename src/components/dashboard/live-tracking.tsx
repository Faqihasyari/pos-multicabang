"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Truck,
  MapPin,
  Clock,
  CheckCircle2,
  Printer,
  MessageCircle,
  FileText,
  Building2,
  Store,
  LayoutGrid,
  Filter,
  SlidersHorizontal,
  Download,
  Plus,
  ChevronDown,
  X,
  Check,
  ArrowRight,
} from "lucide-react";
import { UserProfile } from "@/lib/authStore";
import { StatsCards, StatItem } from "@/components/dashboard/stats-cards";
import { BagTable, ColumnDef, TableRow } from "@/components/dashboard/bag-table";

export interface ShipmentRecord {
  id: string;
  trackingNo: string;
  type: "TRANSFER" | "DELIVERY";
  typeLabel: string;
  fromName: string;
  fromAddress: string;
  toName: string;
  toAddress: string;
  courierName: string;
  courierVehicle: string;
  courierPhone: string;
  status: "REQUESTED" | "PACKED" | "IN_TRANSIT" | "RECEIVED";
  statusLabel: string;
  eta: string;
  notes: string;
  items: { name: string; sku: string; qty: number; unit: string }[];
  steps: { title: string; time: string; actor: string; done: boolean; active?: boolean }[];
}

const INITIAL_SHIPMENTS: ShipmentRecord[] = [
  {
    id: "trf-1",
    trackingNo: "SJ-TRF-202611-001",
    type: "TRANSFER",
    typeLabel: "Mutasi Pasokan (T1 ke T2)",
    fromName: "Toko 1 (Pusat & Gudang)",
    fromAddress: "Jl. Pemuda No. 12, Cirebon (Hub Pasokan)",
    toName: "Toko 2 (Cabang Satelit Kesambi)",
    toAddress: "Jl. Kesambi No. 45, Cirebon (Frontline Kasir)",
    courierName: "Bpk. Ahmad Subarjo",
    courierVehicle: "Mobil Pickup Carry Toko 1 • Plat E 4821 YZ",
    courierPhone: "081234567890",
    status: "IN_TRANSIT",
    statusLabel: "Dalam Perjalanan (In-Transit)",
    eta: "± 8 Menit lagi tiba (Jarak: 1.2 km)",
    notes: "Pasokan darurat sembako untuk mengisi rak display Toko 2 yang menipis.",
    items: [
      { sku: "BRG-001", name: "Beras Pandan Wangi 5kg", qty: 20, unit: "Karung" },
      { sku: "BRG-002", name: "Minyak Goreng Sawit 2L", qty: 20, unit: "Pouch" },
      { sku: "BRG-003", name: "Gula Pasir Kristal 1kg", qty: 20, unit: "Bungkus" },
    ],
    steps: [
      { title: "Permintaan Pasokan Diajukan", time: "07:30 WIB", actor: "Dewi Lestari (Kasir T2)", done: true },
      { title: "Barang Dipacking di Gudang Pusat", time: "07:45 WIB", actor: "Rian Kurniawan (Kepala Gudang T1)", done: true },
      { title: "Armada Berangkat Menuju Toko 2", time: "08:05 WIB", actor: "Kurir: Bpk. Ahmad", done: true, active: true },
      { title: "Penerimaan & Cek Barcode di Toko 2", time: "Est. 08:20 WIB", actor: "Menunggu Kedatangan", done: false },
    ],
  },
  {
    id: "onl-1",
    trackingNo: "DO-ONL-202611-088",
    type: "DELIVERY",
    typeLabel: "Delivery Belanja Online (/shop)",
    fromName: "Toko 1 (Pusat & Gudang)",
    fromAddress: "Jl. Pemuda No. 12, Cirebon",
    toName: "Ibu Siti Rahmawati (Pelanggan Online)",
    toAddress: "Jl. Siliwangi No. 24, Cirebon (1.8 km dari Hub Toko 1)",
    courierName: "Bpk. Dedi Supriyadi",
    courierVehicle: "Motor Kurir Toko • Plat E 3190 XY",
    courierPhone: "081398765432",
    status: "PACKED",
    statusLabel: "Sedang Dikemas (Packing)",
    eta: "Dijadwalkan berangkat 08:30 WIB",
    notes: "Pesanan belanja online portal /shop. Metode pembayaran QRIS Terverifikasi.",
    items: [
      { sku: "BRG-011", name: "Telur Ayam Ras 1 Tray (30 butir)", qty: 1, unit: "Tray" },
      { sku: "BRG-012", name: "Mie Instan Goreng Spesial (Dus)", qty: 1, unit: "Dus" },
      { sku: "BRG-007", name: "Kecap Manis Botol 600ml", qty: 2, unit: "Botol" },
    ],
    steps: [
      { title: "Pesanan Online Diterima Sistem", time: "07:55 WIB", actor: "Toko Online (/shop)", done: true },
      { title: "Barang Sedang Dikemas", time: "08:10 WIB", actor: "Kasir Toko 1", done: true, active: true },
      { title: "Kurir Berangkat ke Alamat Pelanggan", time: "Est. 08:30 WIB", actor: "Kurir: Bpk. Dedi", done: false },
      { title: "Serah Terima & Konfirmasi Pelanggan", time: "Est. 08:45 WIB", actor: "Pelanggan: Ibu Siti", done: false },
    ],
  },
  {
    id: "trf-0",
    trackingNo: "SJ-TRF-202611-000",
    type: "TRANSFER",
    typeLabel: "Mutasi Pasokan (T1 ke T2)",
    fromName: "Toko 1 (Pusat & Gudang)",
    fromAddress: "Jl. Pemuda No. 12, Cirebon",
    toName: "Toko 2 (Cabang Satelit Kesambi)",
    toAddress: "Jl. Kesambi No. 45, Cirebon",
    courierName: "Bpk. Ahmad Subarjo",
    courierVehicle: "Mobil Pickup Carry Toko 1",
    courierPhone: "081234567890",
    status: "RECEIVED",
    statusLabel: "Selesai Diterima Cabang",
    eta: "Telah diterima (16:30 WIB)",
    notes: "Pengisian stok bahan kue & sembako harian.",
    items: [
      { sku: "BRG-004", name: "Tepung Terigu Segitiga 1kg", qty: 15, unit: "Bungkus" },
      { sku: "BRG-005", name: "Kopi Arabika Robusta Blend 250g", qty: 10, unit: "Pouch" },
    ],
    steps: [
      { title: "Permintaan Diajukan", time: "15:00 WIB", actor: "Dewi Lestari", done: true },
      { title: "Packing di Gudang Pusat", time: "15:30 WIB", actor: "Rian Kurniawan", done: true },
      { title: "Armada Berangkat", time: "15:55 WIB", actor: "Bpk. Ahmad", done: true },
      { title: "Barang Diterima & Masuk Stok Toko 2", time: "16:30 WIB", actor: "Dewi Lestari (Kasir T2)", done: true },
    ],
  },
];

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
      onClick={() => onChange(!checked)}
      className={`relative flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer ${
        checked ? "bg-primary" : "bg-muted"
      }`}
    >
      <span
        className={`inline-block size-3.5 transform rounded-full bg-card transition-transform duration-200 ${
          checked ? "translate-x-4.5" : "translate-x-1"
        }`}
      />
    </button>
  );
}

function CustomizePopover({
  columns,
  visibleCols,
  toggleCol,
  onClose,
}: {
  columns: string[];
  visibleCols: Record<string, boolean>;
  toggleCol: (c: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [onClose]);

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      className="absolute right-6 top-14 z-30 w-60 rounded-xl border border-border bg-card p-2.5 shadow-xl"
    >
      <p className="px-2 pb-2 pt-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">
        Visibilitas Kolom Tabel
      </p>
      {columns.map((c) => {
        const checked = visibleCols[c] !== false;
        return (
          <button
            key={c}
            type="button"
            onClick={() => toggleCol(c)}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <span>{c}</span>
            <span
              className={`flex size-4 shrink-0 items-center justify-center rounded border transition-colors ${
                checked
                  ? "border-primary bg-primary"
                  : "border-border bg-card border-border bg-card"
              }`}
            >
              {checked && <Check size={11} strokeWidth={3} className="text-white dark:text-foreground" />}
            </span>
          </button>
        );
      })}
    </motion.div>
  );
}

export default function LiveTrackingModule({
  currentUser,
  onNotify,
}: {
  currentUser: UserProfile | null;
  onNotify: (msg: string) => void;
}) {
  const [showStats, setShowStats] = useState(true);
  const [filterType, setFilterType] = useState<"ALL" | "TRANSFER" | "DELIVERY">("ALL");
  const [shipments, setShipments] = useState<ShipmentRecord[]>(INITIAL_SHIPMENTS);
  const [activeShipmentDetail, setActiveShipmentDetail] = useState<ShipmentRecord | null>(null);
  const [selectedForPrint, setSelectedForPrint] = useState<ShipmentRecord | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false);

  // Column visibility
  const [visibleCols, setVisibleCols] = useState<Record<string, boolean>>({
    "No. Surat Jalan & Resi": true,
    "Jenis Pengiriman": true,
    "Armada & Pengemudi": true,
    "Volume Muatan": true,
    "Status Real-time": true,
    "Tindakan": true,
  });

  const toggleCol = (c: string) => {
    setVisibleCols((prev) => ({ ...prev, [c]: !prev[c] }));
  };

  // Form State
  const [newType, setNewType] = useState<"TRANSFER" | "DELIVERY">("TRANSFER");
  const [newDriver, setNewDriver] = useState("Bpk. Ahmad Subarjo (Pickup Carry)");
  const [newNotes, setNewNotes] = useState("");

  const handleConfirmReceived = (id: string, trackingNo: string) => {
    setShipments((prev) =>
      prev.map((s) => {
        if (s.id === id) {
          const updatedSteps = s.steps.map((step, idx) => {
            if (idx === 3) {
              return {
                ...step,
                done: true,
                active: false,
                time: "Baru Saja",
                actor: `${currentUser?.name || "Kasir"} (Toko 2)`,
              };
            }
            return { ...step, active: false };
          });
          return {
            ...s,
            status: "RECEIVED",
            statusLabel: "Selesai Diterima Cabang",
            eta: "Telah diverifikasi & stok cabang diperbarui",
            steps: updatedSteps,
          };
        }
        return s;
      }),
    );
    if (activeShipmentDetail?.id === id) {
      setActiveShipmentDetail((prev) =>
        prev
          ? {
              ...prev,
              status: "RECEIVED",
              statusLabel: "Selesai Diterima Cabang",
              eta: "Telah diverifikasi & stok cabang diperbarui",
            }
          : null,
      );
    }
    onNotify(`Surat Jalan ${trackingNo} berhasil dikonfirmasi diterima! Stok di cabang telah otomatis bertambah.`);
  };

  const handleDispatch = (id: string, trackingNo: string) => {
    setShipments((prev) =>
      prev.map((s) => {
        if (s.id === id) {
          const updatedSteps = s.steps.map((step, idx) => {
            if (idx === 2) {
              return { ...step, done: true, active: true, time: "Baru Saja" };
            }
            if (idx === 1) return { ...step, active: false };
            return step;
          });
          return {
            ...s,
            status: "IN_TRANSIT",
            statusLabel: "Dalam Perjalanan (In-Transit)",
            eta: "Kurir sedang meluncur ke alamat tujuan",
            steps: updatedSteps,
          };
        }
        return s;
      }),
    );
    if (activeShipmentDetail?.id === id) {
      setActiveShipmentDetail((prev) =>
        prev
          ? {
              ...prev,
              status: "IN_TRANSIT",
              statusLabel: "Dalam Perjalanan (In-Transit)",
              eta: "Kurir sedang meluncur ke alamat tujuan",
            }
          : null,
      );
    }
    onNotify(`Pengiriman ${trackingNo} telah diserahkan ke armada kurir! Status: In-Transit.`);
  };

  const handleCreateShipment = (e: React.FormEvent) => {
    e.preventDefault();
    const newId = `trf-${Date.now()}`;
    const code =
      newType === "TRANSFER"
        ? `SJ-TRF-202611-${Math.floor(100 + Math.random() * 900)}`
        : `DO-ONL-202611-${Math.floor(100 + Math.random() * 900)}`;

    const newRecord: ShipmentRecord = {
      id: newId,
      trackingNo: code,
      type: newType,
      typeLabel: newType === "TRANSFER" ? "Mutasi Pasokan (T1 ke T2)" : "Delivery Belanja Online (/shop)",
      fromName: "Toko 1 (Pusat & Gudang Pasokan)",
      fromAddress: "Jl. Pemuda No. 12, Cirebon (Hub Pasokan)",
      toName: newType === "TRANSFER" ? "Toko 2 (Cabang Satelit Kesambi)" : "Pelanggan Online Cirebon",
      toAddress: newType === "TRANSFER" ? "Jl. Kesambi No. 45, Cirebon" : "Jl. Kartini No. 18, Cirebon",
      courierName: newDriver.includes("Ahmad") ? "Bpk. Ahmad Subarjo" : "Bpk. Dedi Supriyadi",
      courierVehicle: newDriver.includes("Ahmad")
        ? "Mobil Pickup Carry Toko 1 • Plat E 4821 YZ"
        : "Motor Kurir Toko • Plat E 3190 XY",
      courierPhone: newDriver.includes("Ahmad") ? "081234567890" : "081398765432",
      status: "PACKED",
      statusLabel: "Sedang Dikemas (Packing)",
      eta: "Siap diberangkatkan dari Hub Toko 1",
      notes: newNotes || "Pengiriman reguler logistik sembako.",
      items: [
        { sku: "BRG-001", name: "Beras Pandan Wangi 5kg", qty: 10, unit: "Karung" },
        { sku: "BRG-002", name: "Minyak Goreng Sawit 2L", qty: 12, unit: "Pouch" },
      ],
      steps: [
        { title: "Surat Jalan Dibuat", time: "Baru Saja", actor: `${currentUser?.name || "Admin"} (T1)`, done: true },
        { title: "Barang Disiapkan di Gudang", time: "Proses", actor: "Gudang Pusat", done: true, active: true },
        {
          title: "Penyerahan ke Armada Driver",
          time: "Est. 15 Mnt",
          actor: newDriver.includes("Ahmad") ? "Bpk. Ahmad" : "Bpk. Dedi",
          done: false,
        },
        { title: "Penerimaan & Verifikasi Fisik", time: "Est. 30 Mnt", actor: "Petugas Penerima", done: false },
      ],
    };

    setShipments([newRecord, ...shipments]);
    setIsCreateModalOpen(false);
    setNewNotes("");
    onNotify(`Surat Jalan ${code} berhasil diterbitkan dan masuk antrean manifest.`);
  };

  const handleExportCSV = () => {
    const headers = ["No Surat Jalan", "Jenis", "Asal", "Tujuan", "Kurir", "Status", "Manifest"];
    const rows = shipments.map((s) => [
      s.trackingNo,
      s.typeLabel,
      s.fromName,
      s.toName,
      s.courierName,
      s.status,
      `${s.items.reduce((a, b) => a + b.qty, 0)} Unit`,
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `tracking_manifest_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onNotify("Data manifest pengiriman berhasil diekspor ke CSV!");
  };

  // BagUI Stat Cards Data
  const stats: StatItem[] = [
    {
      label: "Total Pengiriman Aktif",
      value: `${shipments.filter((s) => s.status !== "RECEIVED").length} Pengiriman`,
      delta: "+1 aktif hari ini",
    },
    {
      label: "Armada In-Transit",
      value: "1 Pickup Carry",
      delta: "Kurir: Bpk. Ahmad",
    },
    {
      label: "Jarak Tempuh Antar-Toko",
      value: "1.2 km",
      delta: "±10 Menit Tempuh",
    },
    {
      label: "Akurasi Fisik Barcode",
      value: "100% Cocok",
      delta: "Verifikasi Digital",
    },
  ];

  // BagUI Table Definitions
  const allColumns: ColumnDef[] = [
    { key: "trackingNo", label: "No. Surat Jalan & Resi" },
    { key: "typeLabel", label: "Jenis Pengiriman" },
    { key: "courier", label: "Armada & Pengemudi" },
    { key: "manifest", label: "Volume Muatan" },
    { key: "status", label: "Status Real-time" },
    { key: "action", label: "Tindakan" },
  ];

  const columns = useMemo(() => {
    return allColumns.filter((c) => visibleCols[c.label] !== false);
  }, [visibleCols]);

  const tableRows: TableRow[] = useMemo(() => {
    const data = filterType === "ALL" ? shipments : shipments.filter((s) => s.type === filterType);
    return data.map((s) => {
      const totalUnits = s.items.reduce((acc, it) => acc + it.qty, 0);
      return {
        id: s.id,
        status: s.status,
        cells: {
          trackingNo: s.trackingNo,
          typeLabel: s.typeLabel,
          courier: `${s.courierName} (${s.courierVehicle.split("•")[0].trim()})`,
          manifest: `${totalUnits} Unit (${s.items.map((i) => i.name.split(" ")[0]).join(", ")})`,
          tindakan: "Pantau Rute & Cetak",
        },
      };
    });
  }, [shipments, filterType]);

  const handleActionClick = (_actionText: string, row: TableRow) => {
    const found = shipments.find((s) => s.id === row.id);
    if (found) {
      setActiveShipmentDetail(found);
    }
  };

  return (
    <div className="relative space-y-4 pb-12">
      {/* BagUI Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Table View Button */}
          <div className="relative">
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xs hover:bg-muted cursor-pointer"
            >
              <LayoutGrid size={14} className="text-muted-foreground" />
              <span>Table View</span>
              <ChevronDown size={13} className="text-muted-foreground" />
            </button>
          </div>

          {/* Filter Dropdown */}
          <div className="relative">
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value as any)}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring hover:bg-muted cursor-pointer"
            >
              <option value="ALL">Semua Jenis Rute</option>
              <option value="TRANSFER">Mutasi Pasokan Antar-Cabang</option>
              <option value="DELIVERY">Delivery Belanja Online</option>
            </select>
          </div>

          {/* Show Statistics Toggle */}
          <div className="ml-1 flex items-center gap-2 rounded-lg px-2 py-1">
            <span className="text-xs font-semibold text-foreground">
              Show Statistics
            </span>
            <Toggle checked={showStats} onChange={setShowStats} />
          </div>
        </div>

        {/* Right Action Buttons */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsCustomizeOpen((o) => !o)}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xs hover:bg-muted cursor-pointer"
          >
            <SlidersHorizontal size={14} className="text-muted-foreground" />
            <span>Customize</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xs hover:bg-muted cursor-pointer"
          >
            <Download size={14} className="text-muted-foreground" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground shadow-2xs hover:bg-primary/90 cursor-pointer"
          >
            <Plus size={14} />
            <span>Tambah Pengiriman</span>
          </button>
        </div>
      </div>

      {/* Customize Visible Columns Popover */}
      <AnimatePresence>
        {isCustomizeOpen && (
          <CustomizePopover
            columns={allColumns.map((c) => c.label)}
            visibleCols={visibleCols}
            toggleCol={toggleCol}
            onClose={() => setIsCustomizeOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* BagUI 4-Grid KPI Stat Cards */}
      {showStats && <StatsCards stats={stats} />}

      {/* Authentic BagUI Table */}
      <div className="pt-1">
        <BagTable
          columns={columns}
          rows={tableRows}
          onActionClick={handleActionClick}
          searchPlaceholder="Cari nomor surat jalan, driver, atau barang..."
        />
      </div>

      {/* BagUI Dialog: Detail & Tracking Cockpit */}
      <AnimatePresence>
        {activeShipmentDetail && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 8 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="w-full max-w-xl rounded-xl border border-border bg-card shadow-xl max-h-[90vh] flex flex-col overflow-hidden"
            >
              {/* Dialog Header */}
              <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <h3 className="font-mono text-sm font-bold text-foreground">
                      {activeShipmentDetail.trackingNo}
                    </h3>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-bold text-foreground">
                      {activeShipmentDetail.typeLabel}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground flex items-center gap-1.5 pt-0.5">
                    <span>{activeShipmentDetail.fromName.split(" ")[0]} {activeShipmentDetail.fromName.split(" ")[1]}</span>
                    <ArrowRight size={12} className="text-muted-foreground" />
                    <span className="font-semibold text-foreground">
                      {activeShipmentDetail.toName}
                    </span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveShipmentDetail(null)}
                  aria-label="Tutup detail pengiriman"
                  className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground transition-colors cursor-pointer"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              {/* Dialog Body */}
              <div className="px-6 py-5 space-y-5 overflow-y-auto overscroll-contain flex-1">
                {/* 4-Stage Stepper */}
                <div className="relative flex items-center justify-between py-1">
                  <div className="absolute left-6 right-6 top-3.5 h-0.5 bg-muted -z-0" />
                  {activeShipmentDetail.steps.map((step, idx) => (
                    <div
                      key={step.title}
                      className="relative z-10 flex flex-col items-center text-center max-w-[110px]"
                    >
                      <div
                        className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-all ${
                          step.done && !step.active
                            ? "bg-emerald-600 text-white shadow-2xs"
                            : step.active
                              ? "bg-primary text-primary-foreground ring-4 ring-gray-900/10 dark:ring-neutral-100/10"
                              : "bg-muted text-muted-foreground bg-card dark:text-muted-foreground border border-border"
                        }`}
                      >
                        {step.done && !step.active ? <CheckCircle2 size={14} /> : idx + 1}
                      </div>
                      <p
                        className={`mt-1.5 text-xs font-semibold leading-tight ${
                          step.active
                            ? "text-foreground font-bold"
                            : step.done
                              ? "text-foreground"
                              : "text-muted-foreground"
                        }`}
                      >
                        {step.title}
                      </p>
                      <p className="text-xs text-muted-foreground">{step.time}</p>
                    </div>
                  ))}
                </div>

                {/* Driver & ETA Cards */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border bg-muted p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Armada &amp; Pengemudi
                    </p>
                    <p className="mt-0.5 text-xs font-bold text-foreground flex items-center gap-1.5">
                      <Truck size={13} className="text-muted-foreground" />
                      {activeShipmentDetail.courierName}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {activeShipmentDetail.courierVehicle}
                    </p>
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 font-mono font-bold mt-1">
                      Telp: {activeShipmentDetail.courierPhone}
                    </p>
                  </div>

                  <div className="rounded-lg border border-border bg-muted p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Estimasi &amp; Lokasi Tujuan
                    </p>
                    <p className="mt-0.5 text-xs font-bold text-foreground flex items-center gap-1.5">
                      <Clock size={13} className="text-blue-500" />
                      {activeShipmentDetail.eta}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {activeShipmentDetail.toAddress}
                    </p>
                  </div>
                </div>

                {/* Manifest Items List */}
                <div>
                  <div className="flex items-center justify-between pb-1.5">
                    <p className="text-xs font-bold text-foreground">
                      Manifest Muatan (
                      {activeShipmentDetail.items.reduce((acc, i) => acc + i.qty, 0)} Unit)
                    </p>
                    <span className="text-xs text-muted-foreground">Kondisi: Tersegel Rapi</span>
                  </div>
                  <div className="rounded-lg border border-border overflow-hidden">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-border bg-muted text-xs font-bold uppercase text-muted-foreground">
                          <th className="py-2 px-3">SKU</th>
                          <th className="py-2 px-3">Nama Barang</th>
                          <th className="py-2 px-3 text-right">Qty</th>
                          <th className="py-2 px-3">Satuan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeShipmentDetail.items.map((it) => (
                          <tr
                            key={it.sku}
                            className="border-b border-border text-foreground last:border-0"
                          >
                            <td className="py-2 px-3 font-mono font-bold text-foreground">
                              {it.sku}
                            </td>
                            <td className="py-2 px-3">{it.name}</td>
                            <td className="py-2 px-3 text-right font-bold">{it.qty}</td>
                            <td className="py-2 px-3 text-muted-foreground">{it.unit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Dialog Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-6 py-3.5 bg-muted shrink-0">
                <div className="flex items-center gap-2">
                  <a
                    href={`https://wa.me/${activeShipmentDetail.courierPhone}?text=Halo%20${encodeURIComponent(
                      activeShipmentDetail.courierName,
                    )}%20konfirmasi%20pengiriman%20${activeShipmentDetail.trackingNo}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-8.5 rounded-lg border border-emerald-500/30 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <MessageCircle size={14} />
                    <span>WhatsApp Driver</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => setSelectedForPrint(activeShipmentDetail)}
                    className="h-8.5 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground shadow-2xs hover:bg-muted inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Printer size={14} />
                    <span>Cetak Surat Jalan</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {activeShipmentDetail.status === "PACKED" && (
                    <button
                      type="button"
                      onClick={() => handleDispatch(activeShipmentDetail.id, activeShipmentDetail.trackingNo)}
                      className="h-8.5 rounded-lg bg-blue-600 px-3.5 text-xs font-bold text-white shadow-2xs hover:bg-blue-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Truck size={14} />
                      <span>Serahkan ke Kurir</span>
                    </button>
                  )}

                  {activeShipmentDetail.status === "IN_TRANSIT" && (
                    <button
                      type="button"
                      onClick={() =>
                        handleConfirmReceived(activeShipmentDetail.id, activeShipmentDetail.trackingNo)
                      }
                      className="h-8.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-bold text-white shadow-2xs hover:bg-emerald-700 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <CheckCircle2 size={14} />
                      <span>Konfirmasi Barang Tiba</span>
                    </button>
                  )}

                  {activeShipmentDetail.status === "RECEIVED" && (
                    <span className="h-8.5 rounded-lg bg-muted px-3 text-xs font-bold text-muted-foreground inline-flex items-center gap-1.5">
                      <CheckCircle2 size={14} className="text-emerald-500" />
                      <span>Selesai &amp; Stok Masuk</span>
                    </span>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* BagUI Dialog: Dokumen Resmi Surat Jalan / Pengiriman */}
      <AnimatePresence>
        {selectedForPrint && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 8 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="w-full max-w-2xl rounded-xl border border-border bg-card shadow-xl max-h-[92vh] flex flex-col overflow-hidden"
            >
              {/* Dialog Header */}
              <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
                <div className="flex items-center gap-2">
                  <FileText className="text-foreground size-4.5" />
                  <h3 className="font-bold text-sm text-foreground">
                    Dokumen Resmi Surat Jalan &amp; Pengiriman
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedForPrint(null)}
                  aria-label="Tutup pratinjau surat jalan"
                  className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground transition-colors cursor-pointer"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              {/* Printable Body */}
              <div className="px-6 py-5 overflow-y-auto overscroll-contain flex-1">
                <div className="p-6 rounded-lg border border-border bg-card text-xs text-foreground space-y-4 shadow-2xs">
                  <div className="flex justify-between items-start border-b border-border pb-3">
                    <div>
                      <p className="font-bold text-sm text-foreground">POS SEMBAKO MULTI-CABANG</p>
                      <p className="text-muted-foreground">PT. Sembako Makmur Indonesia</p>
                      <p className="text-muted-foreground">Jl. Pemuda No. 12, Cirebon • Telp: (0231) 234567</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono font-bold text-sm text-foreground">
                        {selectedForPrint.trackingNo}
                      </p>
                      <p className="text-muted-foreground">Tanggal: 20 Nov 2026</p>
                      <p className="font-bold text-foreground">SURAT JALAN / PENGANTAR</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg border border-border bg-muted">
                      <p className="font-bold text-muted-foreground text-xs uppercase">PENGIRIM (ASAL):</p>
                      <p className="font-bold text-foreground mt-0.5">{selectedForPrint.fromName}</p>
                      <p className="text-muted-foreground">{selectedForPrint.fromAddress}</p>
                    </div>
                    <div className="p-3 rounded-lg border border-border bg-muted">
                      <p className="font-bold text-muted-foreground text-xs uppercase">PENERIMA (TUJUAN):</p>
                      <p className="font-bold text-foreground mt-0.5">{selectedForPrint.toName}</p>
                      <p className="text-muted-foreground">{selectedForPrint.toAddress}</p>
                    </div>
                  </div>

                  <div>
                    <p className="font-bold text-foreground mb-2">RINCIAN BARANG:</p>
                    <table className="w-full text-left border-collapse border border-border">
                      <thead>
                        <tr className="bg-muted">
                          <th className="p-2 border border-border">No</th>
                          <th className="p-2 border border-border">SKU</th>
                          <th className="p-2 border border-border">Nama Barang</th>
                          <th className="p-2 border border-border text-right">Qty</th>
                          <th className="p-2 border border-border">Satuan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedForPrint.items.map((it, idx) => (
                          <tr key={it.sku}>
                            <td className="p-2 border border-border">{idx + 1}</td>
                            <td className="p-2 border border-border font-mono">{it.sku}</td>
                            <td className="p-2 border border-border font-medium">{it.name}</td>
                            <td className="p-2 border border-border text-right font-bold">
                              {it.qty}
                            </td>
                            <td className="p-2 border border-border">{it.unit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center pt-4 border-t border-border">
                    <div>
                      <p className="text-muted-foreground text-xs">Petugas Gudang (Pengirim)</p>
                      <div className="h-12 flex items-end justify-center font-bold">Rian Kurniawan</div>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Kurir / Pengemudi</p>
                      <div className="h-12 flex items-end justify-center font-bold">{selectedForPrint.courierName}</div>
                    </div>
                    <div>
                      <p className="text-muted-foreground text-xs">Penerima Barang</p>
                      <div className="h-12 flex items-end justify-center font-bold">Dewi Lestari</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Dialog Footer Actions */}
              <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-3.5 bg-muted shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedForPrint(null)}
                  className="h-8.5 rounded-lg border border-border bg-card px-3.5 text-xs font-semibold text-foreground shadow-2xs hover:bg-muted transition-colors cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.print();
                    onNotify("Mencetak Surat Jalan resmi...");
                  }}
                  className="h-8.5 rounded-lg bg-primary px-4 text-xs font-bold text-primary-foreground shadow-2xs hover:bg-primary/90 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Printer size={14} />
                  <span>Print Dokumen</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* BagUI Dialog: Tambah Pengiriman Baru */}
      <AnimatePresence>
        {isCreateModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.98, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 8 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="w-full max-w-md rounded-xl border border-border bg-card shadow-xl flex flex-col overflow-hidden"
            >
              {/* Dialog Header */}
              <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
                <div className="space-y-0.5">
                  <h3 className="font-bold text-sm text-foreground">
                    Terbitkan Surat Jalan Baru
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Buat jadwal pengiriman mutasi cabang atau order online
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  aria-label="Tutup dialog surat jalan"
                  className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground transition-colors cursor-pointer"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              {/* Form Body */}
              <form onSubmit={handleCreateShipment}>
                <div className="px-6 py-5 space-y-4">
                  <div>
                    <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Jenis Rute Pengiriman
                    </label>
                    <div className="grid grid-cols-2 gap-2 mt-1.5">
                      <button
                        type="button"
                        onClick={() => setNewType("TRANSFER")}
                        className={`flex items-center justify-center gap-1.5 rounded-lg p-2.5 text-xs font-bold border transition-all cursor-pointer ${
                          newType === "TRANSFER"
                            ? "border-gray-900 bg-muted text-foreground dark:border-border bg-card text-foreground"
                            : "border-border text-muted-foreground border-border dark:text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        <Building2 size={13} />
                        <span>Mutasi Antar-Cabang</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewType("DELIVERY")}
                        className={`flex items-center justify-center gap-1.5 rounded-lg p-2.5 text-xs font-bold border transition-all cursor-pointer ${
                          newType === "DELIVERY"
                            ? "border-gray-900 bg-muted text-foreground dark:border-border bg-card text-foreground"
                            : "border-border text-muted-foreground border-border dark:text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        <Store size={13} />
                        <span>Delivery Online</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Pilih Armada &amp; Pengemudi
                    </label>
                    <select
                      value={newDriver}
                      onChange={(e) => setNewDriver(e.target.value)}
                      className="mt-1.5 h-9 w-full rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="Bpk. Ahmad Subarjo (Pickup Carry)">
                        Bpk. Ahmad Subarjo — Pickup Carry (Plat E 4821 YZ)
                      </option>
                      <option value="Bpk. Dedi Supriyadi (Motor Toko)">
                        Bpk. Dedi Supriyadi — Motor Kurir Cepat (Plat E 3190 XY)
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Catatan Pengiriman
                    </label>
                    <textarea
                      rows={2}
                      value={newNotes}
                      onChange={(e) => setNewNotes(e.target.value)}
                      placeholder="Contoh: Pasokan darurat sembako untuk Toko 2..."
                      className="mt-1.5 w-full rounded-lg border border-border bg-card p-2.5 text-xs text-foreground placeholder:text-muted-foreground shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>
                </div>

                {/* Dialog Footer Actions */}
                <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-3.5 bg-muted shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsCreateModalOpen(false)}
                    className="h-8.5 rounded-lg border border-border bg-card px-3.5 text-xs font-semibold text-foreground shadow-2xs hover:bg-muted transition-colors cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="h-8.5 rounded-lg bg-primary px-4 text-xs font-bold text-primary-foreground shadow-2xs hover:bg-primary/90 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Check size={14} />
                    <span>Terbitkan Surat Jalan</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
