"use client";

import { useState, useMemo } from "react";
import { motion, AnimatePresence, type Variants } from "motion/react";
import {
  Search,
  Filter,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ChevronUp,
  ChevronDown,
  ArrowUpRight,
  Download,
  Check,
  X,
  Trash2,
  MoreHorizontal,
} from "lucide-react";

export type ColumnDef = {
  key: string;
  label: string;
  numeric?: boolean;
};

export type TableRow = {
  id: string;
  status?: string;
  cells: Record<string, string | number>;
};

const stagger: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.03, delayChildren: 0.02 } },
};
const fadeUp: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.25, ease: "easeOut" } },
};

function StatusBadge({ status }: { status: string }) {
  const s = status.toUpperCase();
  const isGreen = ["ACTIVE", "IN STOCK", "COMPLETED", "RESOLVED", "RECEIVED", "AMAN"].includes(s);
  const isAmber = ["RESTOCK", "PENDING", "PROCESSING", "REQUESTED", "DISPATCHED", "DRAFT", "KRITIS"].includes(s);
  const isRed = ["OUT OF STOCK", "CANCELLED", "RETURN"].includes(s);

  const colorClass = isGreen
    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20"
    : isAmber
      ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20"
      : isRed
        ? "bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20"
        : "bg-muted text-foreground bg-card text-foreground border-border";

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold border ${colorClass}`}>
      <span
        className={`size-1.5 rounded-full ${
          isGreen ? "bg-emerald-500" : isAmber ? "bg-amber-500 animate-pulse" : isRed ? "bg-red-500" : "bg-gray-400"
        }`}
      />
      {status}
    </span>
  );
}

function Checkbox({
  checked,
  onChange,
  ariaLabel = "Pilih baris",
}: {
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      aria-label={ariaLabel}
      aria-pressed={checked}
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        checked
          ? "border-primary bg-primary"
          : "border-border bg-card hover:border-foreground/40"
      }`}
    >
      {checked && (
        <Check
          size={11}
          className="text-white dark:text-foreground"
          strokeWidth={3}
        />
      )}
    </button>
  );
}

export function BagTable({
  columns,
  rows,
  onActionClick,
  searchPlaceholder = "Cari data...",
}: {
  columns: ColumnDef[];
  rows: TableRow[];
  onActionClick?: (actionText: string, row: TableRow) => void;
  searchPlaceholder?: string;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Distinct statuses
  const statusOptions = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => {
      if (r.status) set.add(r.status);
    });
    return ["ALL", ...Array.from(set)];
  }, [rows]);

  // Filter & Sort
  const filteredRows = useMemo(() => {
    let result = rows;
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(
        (r) =>
          Object.values(r.cells).some((v) => String(v).toLowerCase().includes(q)) ||
          r.status?.toLowerCase().includes(q),
      );
    }
    if (statusFilter !== "ALL") {
      result = result.filter((r) => r.status === statusFilter);
    }
    if (sortKey) {
      result = [...result].sort((a, b) => {
        const av = sortKey === "status" ? (a.status ?? "") : (a.cells[sortKey] ?? "");
        const bv = sortKey === "status" ? (b.status ?? "") : (b.cells[sortKey] ?? "");
        const cmp =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av).localeCompare(String(bv));
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    return result;
  }, [rows, search, statusFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pagedRows = filteredRows.slice((page - 1) * pageSize, page * pageSize);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) =>
      prev.size === pagedRows.length ? new Set() : new Set(pagedRows.map((r) => r.id)),
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: Search & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 pt-3">
        <div className="flex items-center gap-2.5 flex-1 max-w-sm">
          <div className="relative w-full">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="w-full rounded-xl bg-muted py-1.5 pl-8 pr-8 text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Hapus pencarian"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground dark:text-muted-foreground cursor-pointer"
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          {statusOptions.length > 2 && (
            <select
              value={statusFilter}
              aria-label="Filter status"
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-border bg-card px-3 py-1.5 text-base sm:text-xs font-semibold text-foreground whitespace-nowrap shrink-0 min-w-[135px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              {statusOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === "ALL" ? "Semua Status" : opt}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>Total: <strong>{filteredRows.length}</strong> data</span>
        </div>
      </div>

      {/* Main Table + Mobile Cards */}
      <div className="px-4 sm:px-6">
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-2xs">
          {/* Mobile Card Stack (< 768px) — prevents horizontal overflow on 360px screens */}
          <div className="md:hidden divide-y divide-border">
            {pagedRows.length === 0 ? (
              <div className="py-10 px-4 text-center text-sm text-muted-foreground">
                Tidak ada data yang cocok dengan pencarian atau filter Anda.
              </div>
            ) : (
              pagedRows.map((r) => {
                const isSelected = selected.has(r.id);
                const firstCol = columns[0];
                const titleVal = firstCol ? r.cells[firstCol.key] : r.id;
                return (
                  <div
                    key={r.id}
                    onClick={() => toggleSelect(r.id)}
                    className={`p-3.5 space-y-2.5 transition-colors cursor-pointer ${
                      isSelected ? "bg-muted/80 border-l-4 border-l-primary" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Checkbox
                          checked={isSelected}
                          onChange={() => toggleSelect(r.id)}
                          ariaLabel={`Pilih ${String(titleVal ?? r.id)}`}
                        />
                        <span className="font-bold text-sm text-foreground truncate">
                          {titleVal ?? "—"}
                        </span>
                      </div>
                      {r.status && <StatusBadge status={r.status} />}
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                      {columns.slice(1).map((c) => {
                        if (c.key === "status" && r.status) return null;
                        if (c.key === "action" || c.key === "tindakan" || c.label === "Tindakan") {
                          const actionText = String(r.cells[c.key] ?? "");
                          return (
                            <div key={c.key} className="col-span-2 pt-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onActionClick?.(actionText, r);
                                }}
                                className="w-full min-h-10 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-muted hover:bg-muted/80 text-foreground border border-border cursor-pointer"
                              >
                                <span>{actionText}</span>
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </button>
                            </div>
                          );
                        }
                        return (
                          <div key={c.key} className="min-w-0">
                            <span className="block text-xs text-muted-foreground truncate">
                              {c.label}
                            </span>
                            <span
                              className={`block text-sm font-medium text-foreground truncate ${
                                c.numeric ? "font-mono tabular-nums" : ""
                              }`}
                            >
                              {r.cells[c.key] ?? "—"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table (>= 768px) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="border-b border-border bg-muted text-xs font-bold uppercase tracking-wider text-muted-foreground dark:text-muted-foreground">
                <th className="w-10 py-3 pl-4">
                  <Checkbox
                    checked={pagedRows.length > 0 && selected.size === pagedRows.length}
                    onChange={toggleAll}
                    ariaLabel="Pilih semua baris di halaman ini"
                  />
                </th>
                {columns.map((c) => (
                  <th key={c.key} className="py-3 pr-4">
                    <button
                      type="button"
                      onClick={() => handleSort(c.key)}
                      className="flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer"
                    >
                      <span>{c.label}</span>
                      {sortKey === c.key ? (
                        sortDir === "asc" ? <ChevronUp size={12} /> : <ChevronDown size={12} />
                      ) : (
                        <ChevronsUpDown size={11} className="opacity-30" />
                      )}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>

            <motion.tbody variants={stagger} initial="hidden" animate="visible">
              {pagedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length + 1}
                    className="py-12 text-center text-xs text-muted-foreground"
                  >
                    Tidak ada data yang cocok dengan pencarian atau filter Anda.
                  </td>
                </tr>
              ) : (
                pagedRows.map((r) => {
                  const isSelected = selected.has(r.id);

                  return (
                    <motion.tr
                      key={r.id}
                      variants={fadeUp}
                      onClick={() => toggleSelect(r.id)}
                      className={`border-b border-gray-50 text-xs transition-colors duration-150 border-border cursor-pointer ${
                        isSelected
                          ? "bg-muted border-l-4 border-l-gray-900 dark:border-l-neutral-100"
                          : "hover:bg-muted/40"
                      }`}
                    >
                      <td className="py-3 pl-4">
                        <Checkbox
                          checked={isSelected}
                          onChange={() => toggleSelect(r.id)}
                          ariaLabel={`Pilih ${String(r.cells[columns[0]?.key] ?? r.id)}`}
                        />
                      </td>

                      {columns.map((c, i) => {
                        if (c.key === "status" && r.status) {
                          return (
                            <td key={c.key} className="py-3 pr-4">
                              <StatusBadge status={r.status} />
                            </td>
                          );
                        }

                        if (c.key === "action" || c.key === "tindakan" || c.label === "Tindakan") {
                          const actionText = String(r.cells[c.key] ?? "");
                          return (
                            <td key={c.key} className="py-2.5 pr-4">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onActionClick?.(actionText, r);
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-muted hover:bg-muted text-foreground border border-border hover:border-border dark:hover:border-neutral-600 transition-all shadow-2xs group cursor-pointer"
                              >
                                <span>{actionText}</span>
                                <ArrowUpRight
                                  size={13}
                                  className="text-muted-foreground group-hover:text-foreground transition-colors"
                                />
                              </button>
                            </td>
                          );
                        }

                        const val = r.cells[c.key];
                        return (
                          <td
                            key={c.key}
                            className={`py-3 pr-4 text-sm ${
                              c.numeric ? "font-mono tabular-nums " : ""
                            }${
                              i === 0
                                ? "font-bold text-foreground"
                                : "text-muted-foreground"
                            }`}
                          >
                            {val ?? "—"}
                          </td>
                        );
                      })}
                    </motion.tr>
                  );
                })
              )}
            </motion.tbody>
          </table>
          </div>

          {/* Pagination Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground">
            <span>
              Menampilkan {(page - 1) * pageSize + 1}–
              {Math.min(page * pageSize, filteredRows.length)} dari {filteredRows.length} data
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                aria-label="Halaman sebelumnya"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="flex size-9 items-center justify-center rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <span className="px-2 font-bold text-foreground">
                Halaman {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                aria-label="Halaman berikutnya"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="flex size-9 items-center justify-center rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Action Bar Pill */}
      <AnimatePresence>
        {selected.size > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 rounded-full border border-border bg-card px-4 py-2 shadow-xl"
          >
            <span className="text-xs font-semibold text-foreground">
              {selected.size} Selected
            </span>
            <span className="h-3.5 w-px bg-muted" />
            <button
              type="button"
              className="text-xs font-medium text-muted-foreground hover:text-foreground dark:text-muted-foreground cursor-pointer"
            >
              Apply Code
            </button>
            <button
              type="button"
              className="text-xs font-medium text-muted-foreground hover:text-foreground dark:text-muted-foreground cursor-pointer"
            >
              Edit Info
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="flex items-center gap-1 text-xs font-medium text-red-500 hover:text-red-600 dark:text-red-400 cursor-pointer"
            >
              <Trash2 size={12} />
              Delete
            </button>
            <button
              type="button"
              aria-label="Opsi lainnya"
              className="flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground hover:bg-muted dark:text-muted-foreground"
            >
              <MoreHorizontal size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              aria-label="Batalkan pilihan"
              className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground cursor-pointer"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
export default BagTable;
