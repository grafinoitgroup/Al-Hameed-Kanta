import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AuditLogEntry,
  OrientationOption,
  PaperSizeOption,
  PendingVehicle,
  StationSettings,
  TicketRecord,
} from '../types/kanta';
import {
  compareSerialDesc,
  filterTickets,
  formatIsoDate,
  formatTicketDate,
  formatTicketTime,
  ticketsToCsv,
  validateBackupJson,
} from '../utils/weighingMath';
import { ReceiptSlip, printSlipDocument, type ReceiptSlipData } from './ReceiptSlip';

import {
  DEFAULT_RECEIPT_LAYOUT,
  loadReceiptLayoutPrefs,
  normalizeReceiptLayoutPrefs,
  saveReceiptLayoutPrefs,
} from '../services/storage';
import { firebaseConfig } from '../firebaseConfig';
import {
  runSyncDiagnostics,
  type CloudSyncStatus,
  type SyncDiagnosticReport,
} from '../services/syncService';

export type BulkDeleteScope = 'tickets' | 'pending' | 'audit_logs' | 'all';

interface DeveloperBackendProps {
  settings: StationSettings;
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  auditLogs: AuditLogEntry[];
  isOnline: boolean;
  isSyncing: boolean;
  pendingSyncCount: number;
  pendingDeleteCount: number;
  lastSyncedAt: string | null;
  cloudStatus: CloudSyncStatus;
  cloudError: string | null;
  onUpdateSettings: (next: StationSettings) => void;
  onToggleLicense: (active: boolean) => void;
  onForceSync: () => Promise<void>;
  onPullFromCloud: () => Promise<void>;
  onRestoreBackup: (payload: {
    tickets: TicketRecord[];
    auditLogs?: AuditLogEntry[];
    settings?: StationSettings;
  }) => void;
  onDeleteTicket: (ticket: TicketRecord) => Promise<void> | void;
  onDeletePending: (pending: PendingVehicle) => Promise<void> | void;
  onBulkDeleteData: (scope: BulkDeleteScope) => Promise<void> | void;
}

export const DeveloperBackend: React.FC<DeveloperBackendProps> = ({
  settings,
  tickets,
  pendingVehicles,
  auditLogs,
  isOnline,
  isSyncing,
  pendingSyncCount,
  pendingDeleteCount,
  lastSyncedAt,
  cloudStatus,
  cloudError,
  onUpdateSettings,
  onToggleLicense,
  onForceSync,
  onPullFromCloud,
  onRestoreBackup,
  onDeleteTicket,
  onDeletePending,
  onBulkDeleteData,
}) => {
  const [form, setForm] = useState<StationSettings>(() => {
    const fallbackLayout = loadReceiptLayoutPrefs();
    return {
      ...settings,
      ...normalizeReceiptLayoutPrefs({
        paperSize: settings.paperSize ?? fallbackLayout.paperSize,
        orientation: settings.orientation ?? fallbackLayout.orientation,
        receiptFontScale: settings.receiptFontScale ?? fallbackLayout.receiptFontScale,
        receiptWidthMm: settings.receiptWidthMm ?? fallbackLayout.receiptWidthMm,
        receiptHeightMm: settings.receiptHeightMm ?? fallbackLayout.receiptHeightMm,
        receiptMarginMm: settings.receiptMarginMm,
        marginTopMm: settings.marginTopMm ?? fallbackLayout.marginTopMm,
        marginBottomMm: settings.marginBottomMm ?? fallbackLayout.marginBottomMm,
        marginLeftMm: settings.marginLeftMm ?? fallbackLayout.marginLeftMm,
        marginRightMm: settings.marginRightMm ?? fallbackLayout.marginRightMm,
      }),
    };
  });
  const [feedback, setFeedback] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [dataViewTab, setDataViewTab] = useState<'tickets' | 'pending'>('tickets');
  const [dataSearch, setDataSearch] = useState('');
  const [confirmRowId, setConfirmRowId] = useState<string | null>(null);
  const [confirmBulkScope, setConfirmBulkScope] = useState<BulkDeleteScope | null>(null);
  const [deleteFeedback, setDeleteFeedback] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRunningDiag, setIsRunningDiag] = useState(false);
  const [diagReport, setDiagReport] = useState<SyncDiagnosticReport | null>(null);
  const [testPrintSlip, setTestPrintSlip] = useState<ReceiptSlipData | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleRunDiagnostics = async () => {
    setIsRunningDiag(true);
    try {
      const report = await runSyncDiagnostics();
      setDiagReport(report);
    } finally {
      setIsRunningDiag(false);
    }
  };

  const applyPaperSizePreset = (nextPaperSize: PaperSizeOption, currentOrientation: OrientationOption) => {
    setForm((prev) => {
      if (nextPaperSize === 'A4') {
        return {
          ...prev,
          paperSize: 'A4',
          receiptWidthMm: currentOrientation === 'landscape' ? 297 : 210,
          receiptHeightMm: currentOrientation === 'landscape' ? 210 : 148,
        };
      }
      if (nextPaperSize === 'A5') {
        return {
          ...prev,
          paperSize: 'A5',
          receiptWidthMm: currentOrientation === 'landscape' ? 210 : 148,
          receiptHeightMm: currentOrientation === 'landscape' ? 148 : 210,
        };
      }
      if (nextPaperSize === 'Thermal80mm') {
        return {
          ...prev,
          paperSize: 'Thermal80mm',
          receiptWidthMm: 80,
          receiptHeightMm: 148,
        };
      }
      return {
        ...prev,
        paperSize: nextPaperSize,
      };
    });
  };

  const handleOrientationChange = (nextOrientation: OrientationOption) => {
    setForm((prev) => {
      const paper = prev.paperSize ?? 'A4';
      if (paper === 'A4') {
        return {
          ...prev,
          orientation: nextOrientation,
          receiptWidthMm: nextOrientation === 'landscape' ? 297 : 210,
          receiptHeightMm: nextOrientation === 'landscape' ? 210 : 148,
        };
      }
      if (paper === 'A5') {
        return {
          ...prev,
          orientation: nextOrientation,
          receiptWidthMm: nextOrientation === 'landscape' ? 210 : 148,
          receiptHeightMm: nextOrientation === 'landscape' ? 148 : 210,
        };
      }
      return {
        ...prev,
        orientation: nextOrientation,
      };
    });
  };

  const handleResetPrintDefaults = () => {
    setForm((prev) => ({
      ...prev,
      ...DEFAULT_RECEIPT_LAYOUT,
      receiptMarginMm: DEFAULT_RECEIPT_LAYOUT.marginTopMm,
    }));
    setFeedback('Reset print settings to A4 Portrait Half-Page defaults. Click Save Configuration to persist.');
  };

  const handleTestPrint = () => {
    const now = new Date();
    const nowTime = formatTicketTime(now);
    const sampleSlip: ReceiptSlipData = {
      serialNo: 1001,
      vehicleNumber: 'AHK-1234',
      customerName: 'بسم اللہ رائس ملز',
      productName: 'گندم / Wheat',
      firstWeight: 28450,
      secondWeight: 12150,
      fee: Number(form.defaultFee) || 0,
      dateStr: formatTicketDate(now),
      timeStr: nowTime,
      firstWeightTime: nowTime,
      secondWeightTime: nowTime,
    };

    const layout = saveReceiptLayoutPrefs({
      paperSize: form.paperSize,
      orientation: form.orientation,
      receiptFontScale: form.receiptFontScale,
      receiptWidthMm: form.receiptWidthMm,
      receiptHeightMm: form.receiptHeightMm,
      marginTopMm: form.marginTopMm,
      marginBottomMm: form.marginBottomMm,
      marginLeftMm: form.marginLeftMm,
      marginRightMm: form.marginRightMm,
    });
    const normalizedForm: StationSettings = {
      ...form,
      ...layout,
      receiptMarginMm: layout.marginTopMm,
    };

    setTestPrintSlip(sampleSlip);
    document.body.classList.add('printing-test-receipt');

    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        printSlipDocument({
          printerName: normalizedForm.printerName ?? '',
          deviceName: normalizedForm.printerName ?? '',
          paperSize: normalizedForm.paperSize ?? 'A4',
          landscape: normalizedForm.orientation === 'landscape',
          receiptWidthMm: normalizedForm.receiptWidthMm,
          receiptHeightMm: normalizedForm.receiptHeightMm,
        })
          .catch(() => {
            window.print();
          })
          .finally(() => {
            document.body.classList.remove('printing-test-receipt');
            setTestPrintSlip(null);
          });
      }, 80);
    });
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const layout = saveReceiptLayoutPrefs({
      paperSize: form.paperSize,
      orientation: form.orientation,
      receiptFontScale: form.receiptFontScale,
      receiptWidthMm: form.receiptWidthMm,
      receiptHeightMm: form.receiptHeightMm,
      marginTopMm: form.marginTopMm,
      marginBottomMm: form.marginBottomMm,
      marginLeftMm: form.marginLeftMm,
      marginRightMm: form.marginRightMm,
    });
    const nextSettings: StationSettings = {
      ...form,
      ...layout,
      receiptMarginMm: layout.marginTopMm,
      defaultFee: Number(form.defaultFee) || 0,
      updatedAt: new Date().toISOString(),
    };
    setForm(nextSettings);
    onUpdateSettings(nextSettings);
    setFeedback('Receipt print settings, station branding & PINs saved.');
  };

  const handleDownloadJsonBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      developer: 'Grafino IT Group',
      settings,
      tickets,
      pendingVehicles,
      auditLogs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `al-hameed-kanta-backup-${formatIsoDate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsv = () => {
    const csv = ticketsToCsv(tickets);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `al-hameed-kanta-tickets-${formatIsoDate(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setRestoreError('');
    setFeedback('');
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const validated = validateBackupJson(text);
      if (!validated) {
        setRestoreError('Invalid JSON backup file. Could not verify tickets array.');
        return;
      }
      onRestoreBackup(validated);
      if (validated.settings) {
        setForm({
          ...validated.settings,
          ...normalizeReceiptLayoutPrefs(validated.settings),
        });
      }
      setFeedback(`Restored ${validated.tickets.length} tickets from backup.`);
    } catch {
      setRestoreError('Failed to read backup file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const filteredTickets = filterTickets(
    [...tickets].sort((a, b) => compareSerialDesc(a.serialNo, b.serialNo)),
    dataSearch
  );

  const qLower = dataSearch.trim().toLowerCase();
  const filteredPending = [...pendingVehicles]
    .sort((a, b) => compareSerialDesc(a.serialNo, b.serialNo))
    .filter((p) => {
      if (!qLower) return true;
      return (
        p.vehicleNumber.toLowerCase().includes(qLower) ||
        p.customerName.toLowerCase().includes(qLower) ||
        p.productName.toLowerCase().includes(qLower) ||
        String(p.serialNo).includes(qLower)
      );
    });

  const handleConfirmSingleDelete = async (
    item: TicketRecord | PendingVehicle,
    type: 'ticket' | 'pending'
  ) => {
    setIsDeleting(true);
    setDeleteFeedback('');
    try {
      if (type === 'ticket') {
        await onDeleteTicket(item as TicketRecord);
        setDeleteFeedback(`Deleted slip #${item.serialNo} (${item.vehicleNumber}).`);
      } else {
        await onDeletePending(item as PendingVehicle);
        setDeleteFeedback(`Deleted pending vehicle #${item.serialNo} (${item.vehicleNumber}).`);
      }
      setConfirmRowId(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (!confirmBulkScope) return;
    const scope = confirmBulkScope;
    setIsDeleting(true);
    setDeleteFeedback('');
    try {
      await onBulkDeleteData(scope);
      const label =
        scope === 'tickets'
          ? 'All completed tickets deleted.'
          : scope === 'pending'
          ? 'All pending vehicles deleted.'
          : scope === 'audit_logs'
          ? 'All audit logs cleared.'
          : 'All tickets, pending vehicles, and audit logs wiped.';
      setDeleteFeedback(label);
      setConfirmBulkScope(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const bulkScopeLabel: Record<BulkDeleteScope, string> = {
    tickets: `all ${tickets.length} completed tickets`,
    pending: `all ${pendingVehicles.length} pending vehicles`,
    audit_logs: `all ${auditLogs.length} audit log entries`,
    all: `ALL data (${tickets.length} tickets, ${pendingVehicles.length} pending, ${auditLogs.length} audit logs)`,
  };

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      {/* Top Row: Sync & License Status + Backup Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Sync Engine Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Firebase Cloud Sync Engine</h2>
            <Database className="w-4 h-4 text-slate-500" />
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Firebase Project:</span>
              <span className="font-mono font-semibold text-slate-900">
                {firebaseConfig.projectId}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Firestore Cloud:</span>
              <span
                className={`font-semibold ${
                  cloudStatus === 'connected'
                    ? 'text-emerald-700'
                    : cloudStatus === 'rules_required' || cloudStatus === 'offline'
                    ? 'text-amber-700'
                    : 'text-slate-700'
                }`}
              >
                {cloudStatus === 'connected'
                  ? 'Connected'
                  : cloudStatus === 'rules_required'
                  ? 'Rules Update Needed'
                  : cloudStatus === 'offline'
                  ? 'Offline (IndexedDB)'
                  : 'Checking...'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Pending Queue:</span>
              <span className="font-mono font-bold tabular-nums text-slate-900">
                {pendingSyncCount} items
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Last Synced:</span>
              <span className="font-mono tabular-nums text-slate-700">
                {lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : 'Not yet synced'}
              </span>
            </div>
          </div>
          {cloudStatus === 'rules_required' && cloudError && (
            <div className="text-[11px] leading-relaxed text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              {cloudError}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => {
                onForceSync().catch(() => undefined);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-0 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Force Sync'}</span>
            </button>
            <button
              type="button"
              disabled={isSyncing || !isOnline}
              onClick={() => {
                onPullFromCloud().catch(() => undefined);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-0 border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Pull Cloud</span>
            </button>
          </div>
          <button
            type="button"
            disabled={isRunningDiag}
            onClick={() => {
              handleRunDiagnostics().catch(() => undefined);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-0 border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold rounded-lg transition-colors"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{isRunningDiag ? 'Running Self-Test...' : 'Test Offline/Online Sync'}</span>
          </button>
          {diagReport && (
            <div
              data-testid="sync-diagnostics-report"
              className="space-y-1.5 border border-slate-200 bg-slate-50 rounded-lg p-2.5 text-[11px]"
            >
              {[
                diagReport.localStorageCheck,
                diagReport.fontCacheCheck,
                diagReport.firebaseCheck,
              ].map((item) => (
                <div key={item.label} className="leading-snug">
                  <div className="flex items-center justify-between font-semibold">
                    <span className="text-slate-800">{item.label}</span>
                    <span
                      className={
                        item.status === 'pass'
                          ? 'text-emerald-700'
                          : item.status === 'warn'
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }
                    >
                      {item.status.toUpperCase()}
                    </span>
                  </div>
                  <div className="text-slate-600">{item.detail}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* License Control Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">License Governance</h2>
            <ShieldAlert className={`w-4 h-4 ${settings.licenseActive ? 'text-emerald-600' : 'text-red-600'}`} />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {settings.licenseHolder}. Locking the license immediately disables Weighing Terminal and
            Owner Dashboard access for non-developer roles.
          </p>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-semibold text-slate-800">
              Status:{' '}
              <span className={settings.licenseActive ? 'text-emerald-700' : 'text-red-700'}>
                {settings.licenseActive ? 'ACTIVE' : 'LOCKED'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onToggleLicense(!settings.licenseActive)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                settings.licenseActive
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-emerald-700 hover:bg-emerald-800 text-white'
              }`}
            >
              {settings.licenseActive ? 'Lock Terminal License' : 'Activate License'}
            </button>
          </div>
        </section>

        {/* Backup & Restore Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">Backup & Restore</h2>
          <p className="text-xs text-slate-500">
            Export raw JSON database snapshots, CSV spreadsheets, or restore from a saved JSON backup.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleDownloadJsonBackup}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 text-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JSON Backup</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 text-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV Export</span>
            </button>
          </div>

          <div>
            <input
              ref={fileInputRef}
              id="restore-json-input"
              type="file"
              accept=".json,application/json"
              onChange={handleRestoreFile}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-900 text-slate-900 hover:bg-slate-900 hover:text-white rounded-lg transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Restore JSON Backup</span>
            </button>
          </div>
          {restoreError && (
            <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2">
              {restoreError}
            </div>
          )}
        </section>
      </div>

      {/* Receipt Header, Operator, Capacity & PIN Configuration */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Receipt Branding, Station Info & Role PINs
            </h2>
            <p className="text-xs text-slate-500">
              Changes immediately update the live printed slip template across all stations.
            </p>
          </div>
          {feedback && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-4 h-4" />
              <span>{feedback}</span>
            </div>
          )}
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="cfg-title" className="block text-xs font-semibold text-slate-700 mb-1">
                Kanta Title (Urdu)
              </label>
              <input
                id="cfg-title"
                type="text"
                dir="rtl"
                value={form.titleUrdu}
                onChange={(e) => setForm({ ...form, titleUrdu: e.target.value })}
                className="w-full px-3 py-2.5 text-sm font-urdu leading-[2.2] min-h-[46px] border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-address" className="block text-xs font-semibold text-slate-700 mb-1">
                Address Subtitle (Urdu)
              </label>
              <input
                id="cfg-address"
                type="text"
                dir="rtl"
                value={form.addressUrdu}
                onChange={(e) => setForm({ ...form, addressUrdu: e.target.value })}
                className="w-full px-3 py-2.5 text-sm font-urdu leading-[2.2] min-h-[46px] border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-capacity" className="block text-xs font-semibold text-slate-700 mb-1">
                Truck Capacity Label
              </label>
              <input
                id="cfg-capacity"
                type="text"
                dir="rtl"
                value={form.capacityLabel}
                onChange={(e) => setForm({ ...form, capacityLabel: e.target.value })}
                className="w-full px-3 py-2.5 text-sm font-urdu leading-[2.2] min-h-[46px] border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-op-name" className="block text-xs font-semibold text-slate-700 mb-1">
                Operator Name (Urdu)
              </label>
              <input
                id="cfg-op-name"
                type="text"
                dir="rtl"
                value={form.operatorName}
                onChange={(e) => setForm({ ...form, operatorName: e.target.value })}
                className="w-full px-3 py-2.5 text-sm font-urdu leading-[2.2] min-h-[46px] border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-phone1" className="block text-xs font-semibold text-slate-700 mb-1">
                Primary Phone
              </label>
              <input
                id="cfg-phone1"
                type="text"
                value={form.operatorPhone1}
                onChange={(e) => setForm({ ...form, operatorPhone1: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-phone2" className="block text-xs font-semibold text-slate-700 mb-1">
                Operator Number (Phone 2)
              </label>
              <input
                id="cfg-phone2"
                type="text"
                value={form.operatorPhone2}
                onChange={(e) => setForm({ ...form, operatorPhone2: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-fee" className="block text-xs font-semibold text-slate-700 mb-1">
                Default Slip Fee (Rs)
              </label>
              <input
                id="cfg-fee"
                type="number"
                min={0}
                value={form.defaultFee}
                onChange={(e) => setForm({ ...form, defaultFee: Number(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-banner" className="block text-xs font-semibold text-slate-700 mb-1">
                Black Banner Text
              </label>
              <input
                id="cfg-banner"
                type="text"
                dir="rtl"
                value={form.serviceBanner}
                onChange={(e) => setForm({ ...form, serviceBanner: e.target.value })}
                className="w-full px-3 py-2.5 text-sm font-urdu leading-[2.2] min-h-[46px] border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="cfg-slogan" className="block text-xs font-semibold text-slate-700 mb-1">
                Footer Slogan (Urdu)
              </label>
              <input
                id="cfg-slogan"
                type="text"
                dir="rtl"
                value={form.sloganUrdu}
                onChange={(e) => setForm({ ...form, sloganUrdu: e.target.value })}
                className="w-full px-3 py-2.5 text-sm font-urdu leading-[2.2] min-h-[46px] border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Receipt Print Settings Card */}
          <div className="border border-slate-200 bg-slate-50/70 rounded-xl p-4 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Receipt Print Settings
                </h3>
                <p className="text-xs text-slate-500">
                  Configure paper size, portrait/landscape orientation, dimensions, font size, and 4-side margins.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleResetPrintDefaults}
                  className="inline-flex items-center justify-center px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  Reset to A4 Portrait Half-Page
                </button>
                <button
                  type="button"
                  onClick={handleTestPrint}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold border border-slate-900 bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Test Print</span>
                </button>
              </div>
            </div>

            {/* Row 1: Paper Size, Orientation, Width, Height, Font Size */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div>
                <label htmlFor="cfg-paper-size" className="block text-xs font-semibold text-slate-700 mb-1">
                  Paper Size
                </label>
                <select
                  id="cfg-paper-size"
                  value={
                    form.paperSize === 'A5' ||
                    form.paperSize === 'Thermal80mm' ||
                    form.paperSize === 'Custom'
                      ? form.paperSize
                      : 'A4'
                  }
                  onChange={(e) =>
                    applyPaperSizePreset(
                      e.target.value as PaperSizeOption,
                      form.orientation ?? DEFAULT_RECEIPT_LAYOUT.orientation
                    )
                  }
                  className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                  <option value="Thermal80mm">80mm Thermal</option>
                  <option value="Custom">Custom</option>
                </select>
              </div>

              <div>
                <label htmlFor="cfg-orientation" className="block text-xs font-semibold text-slate-700 mb-1">
                  Orientation
                </label>
                <select
                  id="cfg-orientation"
                  value={form.orientation ?? DEFAULT_RECEIPT_LAYOUT.orientation}
                  onChange={(e) => handleOrientationChange(e.target.value as OrientationOption)}
                  className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>

              <div>
                <label htmlFor="cfg-width-mm" className="block text-xs font-semibold text-slate-700 mb-1">
                  Receipt Width (mm)
                </label>
                <input
                  id="cfg-width-mm"
                  aria-label="Receipt Width (mm)"
                  type="number"
                  min={40}
                  max={400}
                  value={form.receiptWidthMm ?? DEFAULT_RECEIPT_LAYOUT.receiptWidthMm}
                  onChange={(e) =>
                    setForm({ ...form, receiptWidthMm: Number(e.target.value) || 40 })
                  }
                  className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="cfg-height-mm" className="block text-xs font-semibold text-slate-700 mb-1">
                  Receipt Height (mm)
                </label>
                <input
                  id="cfg-height-mm"
                  aria-label="Receipt Height (mm)"
                  type="number"
                  min={40}
                  max={400}
                  value={form.receiptHeightMm ?? DEFAULT_RECEIPT_LAYOUT.receiptHeightMm}
                  onChange={(e) =>
                    setForm({ ...form, receiptHeightMm: Number(e.target.value) || 40 })
                  }
                  className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="cfg-font-scale" className="text-xs font-semibold text-slate-700">
                    Font Size (%)
                  </label>
                  <span className="text-xs font-mono font-bold text-slate-900 tabular-nums">
                    {form.receiptFontScale ?? DEFAULT_RECEIPT_LAYOUT.receiptFontScale}%
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="cfg-font-scale"
                    type="range"
                    min={70}
                    max={180}
                    step={5}
                    value={form.receiptFontScale ?? DEFAULT_RECEIPT_LAYOUT.receiptFontScale}
                    onChange={(e) =>
                      setForm({ ...form, receiptFontScale: Number(e.target.value) })
                    }
                    className="flex-1 accent-slate-900"
                  />
                  <input
                    aria-label="Font Size Percentage"
                    type="number"
                    min={70}
                    max={180}
                    value={form.receiptFontScale ?? DEFAULT_RECEIPT_LAYOUT.receiptFontScale}
                    onChange={(e) =>
                      setForm({ ...form, receiptFontScale: Number(e.target.value) || 70 })
                    }
                    className="w-16 min-h-[44px] sm:min-h-0 px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Row 2: 4 Separate Margins (Top, Bottom, Left, Right) */}
            <div className="pt-2 border-t border-slate-200/80">
              <div className="text-xs font-semibold text-slate-700 mb-2">
                Inner Page Margins (mm) · 0–40mm
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="cfg-margin-top" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Top Margin (mm)
                  </label>
                  <input
                    id="cfg-margin-top"
                    type="number"
                    min={0}
                    max={40}
                    value={form.marginTopMm ?? DEFAULT_RECEIPT_LAYOUT.marginTopMm}
                    onChange={(e) =>
                      setForm({ ...form, marginTopMm: Math.max(0, Math.min(40, Number(e.target.value) || 0)) })
                    }
                    className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-margin-bottom" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Bottom Margin (mm)
                  </label>
                  <input
                    id="cfg-margin-bottom"
                    type="number"
                    min={0}
                    max={40}
                    value={form.marginBottomMm ?? DEFAULT_RECEIPT_LAYOUT.marginBottomMm}
                    onChange={(e) =>
                      setForm({ ...form, marginBottomMm: Math.max(0, Math.min(40, Number(e.target.value) || 0)) })
                    }
                    className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-margin-left" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Left Margin (mm)
                  </label>
                  <input
                    id="cfg-margin-left"
                    type="number"
                    min={0}
                    max={40}
                    value={form.marginLeftMm ?? DEFAULT_RECEIPT_LAYOUT.marginLeftMm}
                    onChange={(e) =>
                      setForm({ ...form, marginLeftMm: Math.max(0, Math.min(40, Number(e.target.value) || 0)) })
                    }
                    className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-margin-right" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Right Margin (mm)
                  </label>
                  <input
                    id="cfg-margin-right"
                    type="number"
                    min={0}
                    max={40}
                    value={form.marginRightMm ?? DEFAULT_RECEIPT_LAYOUT.marginRightMm}
                    onChange={(e) =>
                      setForm({ ...form, marginRightMm: Math.max(0, Math.min(40, Number(e.target.value) || 0)) })
                    }
                    className="w-full min-h-[44px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white tabular-nums"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="pin-operator" className="block text-xs font-semibold text-slate-700 mb-1">
                Operator PIN
              </label>
              <input
                id="pin-operator"
                type="text"
                value={form.pins.operator}
                onChange={(e) =>
                  setForm({ ...form, pins: { ...form.pins, operator: e.target.value } })
                }
                className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pin-admin" className="block text-xs font-semibold text-slate-700 mb-1">
                Owner / Admin PIN
              </label>
              <input
                id="pin-admin"
                type="text"
                value={form.pins.admin}
                onChange={(e) =>
                  setForm({ ...form, pins: { ...form.pins, admin: e.target.value } })
                }
                className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pin-super" className="block text-xs font-semibold text-slate-700 mb-1">
                Super Admin PIN
              </label>
              <input
                id="pin-super"
                type="text"
                value={form.pins.super_admin}
                onChange={(e) =>
                  setForm({ ...form, pins: { ...form.pins, super_admin: e.target.value } })
                }
                className="w-full px-3 py-2 min-h-[44px] sm:min-h-0 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="w-full sm:w-auto px-5 py-2.5 min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
            >
              Save Configuration
            </button>
          </div>
        </form>
      </section>

      {/* Super Admin Data Management & Deletion */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Data Management &amp; Deletion (Super Admin)
            </h2>
            <p className="text-xs text-slate-500">
              Delete individual slips/pending vehicles or bulk-clear records from local storage and Firebase Firestore.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
            <span className="px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-md text-slate-800">
              Tickets: {tickets.length}
            </span>
            <span className="px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-md text-slate-800">
              Pending: {pendingVehicles.length}
            </span>
            <span className="px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-md text-slate-800">
              Logs: {auditLogs.length}
            </span>
            {pendingDeleteCount > 0 && (
              <span className="px-2.5 py-1 bg-amber-50 border border-amber-200 rounded-md text-amber-800">
                Cloud Delete Queue: {pendingDeleteCount}
              </span>
            )}
          </div>
        </div>

        {/* Bulk Delete Controls */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={tickets.length === 0 || isDeleting}
              onClick={() => setConfirmBulkScope('tickets')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold border border-red-200 bg-white hover:bg-red-50 disabled:opacity-50 text-red-700 rounded-lg"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete All Tickets</span>
            </button>
            <button
              type="button"
              disabled={pendingVehicles.length === 0 || isDeleting}
              onClick={() => setConfirmBulkScope('pending')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold border border-red-200 bg-white hover:bg-red-50 disabled:opacity-50 text-red-700 rounded-lg"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete All Pending</span>
            </button>
            <button
              type="button"
              disabled={auditLogs.length === 0 || isDeleting}
              onClick={() => setConfirmBulkScope('audit_logs')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold border border-red-200 bg-white hover:bg-red-50 disabled:opacity-50 text-red-700 rounded-lg"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Audit Logs</span>
            </button>
            <button
              type="button"
              disabled={(tickets.length === 0 && pendingVehicles.length === 0 && auditLogs.length === 0) || isDeleting}
              onClick={() => setConfirmBulkScope('all')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Wipe All Data</span>
            </button>
          </div>

          {deleteFeedback && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{deleteFeedback}</span>
            </div>
          )}
        </div>

        {/* Two-Step Bulk Confirmation Bar */}
        {confirmBulkScope && (
          <div
            role="alertdialog"
            aria-label="Confirm bulk deletion"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-red-50 border border-red-300 rounded-lg p-3.5 text-xs text-red-900"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Confirm permanent deletion:</span> This will delete{' '}
                <span className="font-semibold">{bulkScopeLabel[confirmBulkScope]}</span> from this terminal and queue removal from Cloud Firestore.
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmBulkScope(null)}
                className="px-3 py-1.5 font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  handleConfirmBulkDelete().catch(() => undefined);
                }}
                className="px-3 py-1.5 font-semibold bg-red-700 hover:bg-red-800 text-white rounded-md"
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        )}

        {/* Filter & Tab Toggle for Individual Record Deletion */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
            <button
              type="button"
              onClick={() => {
                setDataViewTab('tickets');
                setConfirmRowId(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                dataViewTab === 'tickets'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Completed Tickets ({tickets.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setDataViewTab('pending');
                setConfirmRowId(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md ${
                dataViewTab === 'pending'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pending Vehicles ({pendingVehicles.length})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <label htmlFor="super-admin-data-search" className="sr-only">
              Search records to delete
            </label>
            <input
              id="super-admin-data-search"
              type="search"
              value={dataSearch}
              onChange={(e) => setDataSearch(e.target.value)}
              placeholder="Search S.No, Vehicle, Customer..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>

        {/* Individual Record Delete Table */}
        <div className="w-full overflow-x-auto border border-slate-200 rounded-lg max-h-[300px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-2 px-3">S.No</th>
                <th className="py-2 px-3">Date / Time</th>
                <th className="py-2 px-3">Vehicle</th>
                <th className="py-2 px-3">Customer / Product</th>
                <th className="py-2 px-3 text-right">
                  {dataViewTab === 'tickets' ? 'Net (Kg)' : '1st Wt (Kg)'}
                </th>
                <th className="py-2 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dataViewTab === 'tickets' ? (
                filteredTickets.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No completed tickets found.
                    </td>
                  </tr>
                ) : (
                  filteredTickets.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                        #{t.serialNo}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {t.dateStr} {t.timeStr}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {t.vehicleNumber}
                      </td>
                      <td className="py-2 px-3 text-slate-700">
                        {t.customerName} · {t.productName}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        {t.netWeight.toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {confirmRowId === t.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isDeleting}
                              aria-label={`Confirm delete ticket ${t.serialNo}`}
                              onClick={() => {
                                handleConfirmSingleDelete(t, 'ticket').catch(() => undefined);
                              }}
                              className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-semibold rounded text-[11px]"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmRowId(null)}
                              className="px-2 py-1 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Delete ticket ${t.serialNo}`}
                            onClick={() => setConfirmRowId(t.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-200 text-red-700 hover:bg-red-50 rounded text-[11px] font-semibold"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )
              ) : filteredPending.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    No pending vehicles found.
                  </td>
                </tr>
              ) : (
                filteredPending.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                      #{p.serialNo}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {p.dateStr} {p.timeStr}
                    </td>
                    <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {p.vehicleNumber}
                    </td>
                    <td className="py-2 px-3 text-slate-700">
                      {p.customerName} · {p.productName}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {p.firstWeight.toLocaleString()}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {confirmRowId === p.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isDeleting}
                            aria-label={`Confirm delete pending ${p.serialNo}`}
                            onClick={() => {
                              handleConfirmSingleDelete(p, 'pending').catch(() => undefined);
                            }}
                            className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-semibold rounded text-[11px]"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmRowId(null)}
                            className="px-2 py-1 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded text-[11px]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete pending ${p.serialNo}`}
                          onClick={() => setConfirmRowId(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-red-200 text-red-700 hover:bg-red-50 rounded text-[11px] font-semibold"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Immutable System Audit Logs */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">System Audit Logs</h2>
            <p className="text-xs text-slate-500">
              Chronological trail of every slip creation, reprint, edit, and configuration change.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {auditLogs.length} events
          </span>
        </div>

        <div className="w-full overflow-x-auto border border-slate-200 rounded-lg max-h-[340px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-2 px-3">Timestamp</th>
                <th className="py-2 px-3">Role</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Summary</th>
                <th className="py-2 px-3">Sync</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[...auditLogs]
                .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
                .map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                      {log.actorRole}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2 px-3 text-slate-800">{log.summary}</td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className={log.syncStatus === 'synced' ? 'text-emerald-700' : 'text-amber-700'}>
                        {log.syncStatus === 'synced' ? 'Synced' : 'Pending'}
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      {testPrintSlip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div id="test-print-only-portal" className="hidden">
            <ReceiptSlip data={testPrintSlip} settings={form} />
          </div>,
          document.body
        )}
    </div>
  );
};
