import { useState, useEffect, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchAuditLogs, type AuditLogRecord } from '@/lib/reportsApi';

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  ALL: 'Semua Aktivitas',
  PRICE_HPP_CHANGE: 'Perubahan Harga / HPP',
  STOCK_OPNAME: 'Stock Opname',
  TRANSFER_DAMAGED_LOSS: 'Selisih Barang Rusak',
  POS_REFUND: 'Retur & Refund POS',
  ONLINE_ORDER_STATUS_CHANGE: 'Status Pesanan Online',
};

export function AuditLogPanel({ enabled }: { enabled: boolean }) {
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditAction, setAuditAction] = useState<string>('ALL');

  const loadAuditLogs = useCallback(
    async (signal?: AbortSignal) => {
      if (!enabled) return;
      setAuditLoading(true);
      setAuditError(null);
      try {
        const rows = await fetchAuditLogs(auditAction, signal);
        setAuditLogs(rows);
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setAuditError('Gagal memuat log audit sistem.');
      } finally {
        setAuditLoading(false);
      }
    },
    [auditAction, enabled]
  );

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadAuditLogs(controller.signal);
    return () => controller.abort();
  }, [enabled, loadAuditLogs]);

  if (!enabled) return null;

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {Object.entries(AUDIT_ACTION_LABELS).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setAuditAction(key)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                auditAction === key
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-card border border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => loadAuditLogs()}
          disabled={auditLoading}
          className="rounded-xl text-xs font-semibold gap-1.5 cursor-pointer"
        >
          <RefreshCw size={12} className={auditLoading ? 'animate-spin' : ''} />
          <span>Muat Ulang Log</span>
        </Button>
      </div>

      {auditError && (
        <Alert variant="destructive" className="rounded-xl text-xs">
          <AlertDescription>{auditError}</AlertDescription>
        </Alert>
      )}

      {auditLoading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : auditLogs.length === 0 ? (
        <Card className="rounded-2xl p-8 text-center text-xs text-muted-foreground shadow-none">
          Belum ada catatan log audit untuk kategori ini.
        </Card>
      ) : (
        <div className="space-y-2">
          {auditLogs.map((log) => (
            <Card key={log.id} className="rounded-2xl p-4 text-xs gap-1.5 shadow-none">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge
                    variant="secondary"
                    className="rounded-full text-xs font-bold font-mono bg-blue-500/10 text-blue-700 dark:text-blue-300 border-0"
                  >
                    {log.action}
                  </Badge>
                  <span className="font-bold text-foreground">{log.actorName}</span>
                  <span className="text-muted-foreground font-mono text-xs">
                    &bull; {log.entityType} #{log.entityId}
                  </span>
                </div>
                <span className="text-xs text-muted-foreground font-mono">
                  {new Date(log.createdAt).toLocaleString('id-ID')}
                </span>
              </div>
              {log.reason && <p className="text-foreground">Catatan: {log.reason}</p>}
              {(log.oldValue !== undefined || log.newValue !== undefined) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 font-mono text-xs">
                  <div className="rounded-lg bg-muted p-2 overflow-x-auto text-foreground">
                    <span className="text-muted-foreground block mb-0.5">Nilai Lama</span>
                    {JSON.stringify(log.oldValue ?? '-')}
                  </div>
                  <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 p-2 overflow-x-auto text-foreground">
                    <span className="text-emerald-700 dark:text-emerald-400 block mb-0.5">
                      Nilai Baru
                    </span>
                    {JSON.stringify(log.newValue ?? '-')}
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
