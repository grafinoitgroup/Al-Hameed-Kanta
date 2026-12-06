import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import type {
  AuditLogEntry,
  PendingVehicle,
  StationSettings,
  TicketRecord,
} from '../types/kanta';
import {
  formatIsoDate,
  ticketsToCsv,
  validateBackupJson,
} from '../utils/weighingMath';

import { firebaseConfig } from '../firebaseConfig';
import type { CloudSyncStatus } from '../services/syncService';

interface DeveloperBackendProps {
  settings: StationSettings;
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  auditLogs: AuditLogEntry[];
  isOnline: boolean;
  isSyncing: boolean;
  pendingSyncCount: number;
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
}

export const DeveloperBackend: React.FC<DeveloperBackendProps> = ({
  settings,
  tickets,
  pendingVehicles,
  auditLogs,
  isOnline,
  isSyncing,
  pendingSyncCount,
  lastSyncedAt,
  cloudStatus,
  cloudError,
  onUpdateSettings,
  onToggleLicense,
  onForceSync,
  onPullFromCloud,
  onRestoreBackup,
}) => {
  const [form, setForm] = useState<StationSettings>(settings);
  const [feedback, setFeedback] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({
      ...form,
      defaultFee: Number(form.defaultFee) || 400,
      updatedAt: new Date().toISOString(),
    });
    setFeedback('Station receipt settings & PINs saved.');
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
        setForm(validated.settings);
      }
      setFeedback(`Restored ${validated.tickets.length} tickets from backup.`);
    } catch {
      setRestoreError('Failed to read backup file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Row: Sync & License Status + Backup Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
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
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors"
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
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Pull Cloud</span>
            </button>
          </div>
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
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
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
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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

          <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4">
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
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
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
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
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
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
            >
              Save Configuration
            </button>
          </div>
        </form>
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

        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[340px]">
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
    </div>
  );
};
