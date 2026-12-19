import { useState } from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { TrendingUp } from "lucide-react";

export interface SalesTrendPoint {
  day: string;
  dateKey?: string;
  toko1: number;
  toko2: number;
  offline: number;
  online: number;
  total: number;
}

const fmtCompact = (v: number) => {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}jt`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}rb`;
  return String(v);
};

const fmtRp = (v: number) => `Rp ${(v || 0).toLocaleString("id-ID")}`;

export function SalesTrendChart({
  data,
  loading,
  title = "Tren Penjualan 7 Hari Terakhir",
  subtitle = "Perbandingan omzet antar cabang & kanal transaksi",
}: {
  data?: SalesTrendPoint[];
  loading?: boolean;
  title?: string;
  subtitle?: string;
}) {
  const [breakdown, setBreakdown] = useState<"outlet" | "channel">("outlet");

  return (
    <section
      aria-label={title}
      className="mx-6 rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="size-8 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <TrendingUp className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-foreground truncate">
              {title}
            </h2>
            <p className="text-xs text-muted-foreground truncate">
              {subtitle}
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-background p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setBreakdown("outlet")}
            className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
              breakdown === "outlet"
                ? "bg-card text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground dark:text-muted-foreground"
            }`}
          >
            Toko 1 vs Toko 2
          </button>
          <button
            type="button"
            onClick={() => setBreakdown("channel")}
            className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
              breakdown === "channel"
                ? "bg-card text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground dark:text-muted-foreground"
            }`}
          >
            POS Offline vs Online
          </button>
        </div>
      </div>

      {loading || !data ? (
        <div className="h-56 w-full rounded-xl bg-muted motion-safe:animate-pulse flex items-center justify-center text-xs text-muted-foreground">
          Memuat grafik tren penjualan...
        </div>
      ) : (
        <>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradPrimary" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#4f46e5" stopOpacity={0.25} />
                    <stop offset="100%" stopColor="#4f46e5" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gradSecondary" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#059669" stopOpacity={0.25} />
                    <stop offset="100%" stopColor="#059669" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={fmtCompact}
                  tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    fmtRp(Number(value) || 0),
                    String(name),
                  ]}
                  contentStyle={{
                    borderRadius: "12px",
                    border: "1px solid var(--border)",
                    backgroundColor: "var(--popover)",
                    color: "var(--popover-foreground)",
                    fontSize: "12px",
                  }}
                />
                {breakdown === "outlet" ? (
                  <>
                    <Area
                      type="monotone"
                      dataKey="toko1"
                      name="Toko 1 (Pusat)"
                      stroke="#4f46e5"
                      strokeWidth={2.5}
                      fill="url(#gradPrimary)"
                    />
                    <Area
                      type="monotone"
                      dataKey="toko2"
                      name="Toko 2 (Cabang)"
                      stroke="#059669"
                      strokeWidth={2.5}
                      fill="url(#gradSecondary)"
                    />
                  </>
                ) : (
                  <>
                    <Area
                      type="monotone"
                      dataKey="offline"
                      name="Kasir POS (Offline)"
                      stroke="#4f46e5"
                      strokeWidth={2.5}
                      fill="url(#gradPrimary)"
                    />
                    <Area
                      type="monotone"
                      dataKey="online"
                      name="Etalase Online"
                      stroke="#059669"
                      strokeWidth={2.5}
                      fill="url(#gradSecondary)"
                    />
                  </>
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-end gap-4 text-xs font-semibold text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-indigo-600" aria-hidden="true" />
              {breakdown === "outlet" ? "Toko 1 (Pusat)" : "Kasir POS (Offline)"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
              {breakdown === "outlet" ? "Toko 2 (Cabang)" : "Etalase Online"}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
