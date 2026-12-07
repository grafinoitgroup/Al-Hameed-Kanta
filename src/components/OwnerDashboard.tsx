import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  Edit3,
  FileDown,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  PaperSizeOption,
  PrinterInfo,
  StationSettings,
  TicketRecord,
  UserRole,
} from '../types/kanta';
import {
  calculateMaunds37324,
  calculateMaunds40,
  calculateNetWeight,
  compareSerialDesc,
  computeDailyClosingSummary,
  computeLedgerStats,
  filterTickets,
  formatIsoDate,
  formatTicketDate,
  formatTicketTime,
  ticketsToCsv,
} from '../utils/weighingMath';
import { PrinterSelectorBar } from './PrinterSelectorBar';

interface OwnerDashboardProps {
  role: UserRole;
  tickets: TicketRecord[];
  nextSerialNo: number | string;
  isOnline?: boolean;
  settings: StationSettings;
  printers: PrinterInfo[];
  onSaveTicket: (ticket: TicketRecord, isNew: boolean) => void;
  onDeleteTicket?: (ticket: TicketRecord) => Promise<void> | void;
  onReprint: (ticket: TicketRecord) => void;
  onSavePdf: (ticket: TicketRecord) => void;
  onChangePrinterSettings: (patch: { printerName?: string; paperSize?: PaperSizeOption }) => void;
  onRefreshPrinters: () => void;
}

interface EditorState {
  isNew: boolean;
  id?: string;
  serialNo: number | string;
  vehicleNumber: string;
  customerName: string;
  productName: string;
  firstWeight: string;
  secondWeight: string;
  fee: string;
  dateStr: string;
  timeStr: string;
  firstWeightTime: string;
  secondWeightTime: string;
  isoDate: string;
}

export const OwnerDashboard: React.FC<OwnerDashboardProps> = ({
  role,
  tickets,
  nextSerialNo,
  isOnline = true,
  settings,
  printers,
  onSaveTicket,
  onDeleteTicket,
  onReprint,
  onSavePdf,
  onChangePrinterSettings,
  onRefreshPrinters,
}) => {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<TicketRecord | null>(null);
  const [isDeletingTicket, setIsDeletingTicket] = useState(false);

  if (!settings.licenseActive && role !== 'super_admin') {
    return (
      <div className="max-w-2xl mx-auto my-12 bg-white border border-red-200 rounded-xl p-8 text-center">
        <h2 className="text-lg font-bold text-red-700">Software License Locked</h2>
        <p className="mt-2 text-sm text-slate-600">
          Owner dashboard access is paused while the software license is locked. Contact Grafino IT
          Group to restore activation.
        </p>
      </div>
    );
  }

  const sorted = [...tickets].sort((a, b) => compareSerialDesc(a.serialNo, b.serialNo));
  const filtered = filterTickets(sorted, search, dateFrom, dateTo);
  const stats = computeLedgerStats(tickets);
  const filteredStats = computeLedgerStats(filtered);
  const todayIso = formatIsoDate(new Date());
  const todayClosing = computeDailyClosingSummary(tickets, todayIso);

  const openAddModal = () => {
    const now = new Date();
    const nowTime = formatTicketTime(now);
    setEditorError('');
    setEditor({
      isNew: true,
      serialNo: nextSerialNo,
      vehicleNumber: '',
      customerName: '',
      productName: '',
      firstWeight: '',
      secondWeight: '',
      fee: String(settings.defaultFee),
      dateStr: formatTicketDate(now),
      timeStr: nowTime,
      firstWeightTime: nowTime,
      secondWeightTime: nowTime,
      isoDate: formatIsoDate(now),
    });
  };

  const openEditModal = (t: TicketRecord) => {
    setEditorError('');
    setEditor({
      isNew: false,
      id: t.id,
      serialNo: t.serialNo,
      vehicleNumber: t.vehicleNumber,
      customerName: t.customerName,
      productName: t.productName,
      firstWeight: String(t.firstWeight),
      secondWeight: String(t.secondWeight),
      fee: String(t.fee),
      dateStr: t.dateStr,
      timeStr: t.timeStr,
      firstWeightTime: t.firstWeightTime || t.timeStr,
      secondWeightTime: t.secondWeightTime || t.timeStr,
      isoDate: t.isoDate,
    });
  };

  const handleSaveEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;

    const w1 = Number.parseFloat(editor.firstWeight) || 0;
    const w2 = Number.parseFloat(editor.secondWeight) || 0;
    const feeVal = Number.parseFloat(editor.fee) || 0;

    if (!editor.vehicleNumber.trim()) {
      setEditorError('Vehicle Number is required.');
      return;
    }
    if (w1 <= 0 || w2 <= 0) {
      setEditorError('Both 1st Weight and 2nd Weight must be greater than 0.');
      return;
    }

    const net = calculateNetWeight(w1, w2);
    const nowIso = new Date().toISOString();
    const existing = tickets.find((item) => item.id === editor.id);

    const offlineMode =
      editor.isNew &&
      ((typeof navigator !== 'undefined' && !navigator.onLine) ||
        isOnline === false ||
        typeof editor.serialNo === 'string');

    const record: TicketRecord = {
      id: editor.id ?? `ticket-${Date.now()}`,
      serialNo: editor.serialNo,
      isOfflineSerial: editor.isNew
        ? typeof editor.serialNo === 'string' || offlineMode
        : existing?.isOfflineSerial,
      clientId:
        existing?.clientId ??
        `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      vehicleNumber: editor.vehicleNumber.trim().toUpperCase(),
      customerName: editor.customerName.trim() || 'Cash Party',
      productName: editor.productName.trim() || 'General Cargo',
      firstWeight: Math.round(w1),
      secondWeight: Math.round(w2),
      netWeight: net,
      maunds40: calculateMaunds40(net),
      maunds37324: calculateMaunds37324(net),
      fee: Math.round(feeVal),
      dateStr: editor.dateStr,
      timeStr: editor.timeStr,
      firstWeightTime: editor.firstWeightTime.trim() || editor.timeStr,
      secondWeightTime: editor.secondWeightTime.trim() || editor.timeStr,
      isoDate: editor.isoDate,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      createdByRole: existing?.createdByRole ?? role,
      syncStatus: 'pending',
      reprintCount: existing?.reprintCount ?? 0,
    };

    onSaveTicket(record, editor.isNew);
    setEditor(null);
  };

  const handlePrintDailyClosingReport = () => {
    const prevTitle = document.title;
    document.title = `AlHameed-Daily-Closing-${todayClosing.isoDate}`;
    document.body.classList.add('printing-closing-report');

    const cleanup = () => {
      document.body.classList.remove('printing-closing-report');
      document.title = prevTitle;
    };

    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        if (window.electronAPI?.silentPrint) {
          Promise.resolve(
            window.electronAPI.silentPrint({
              printerName: settings.printerName ?? '',
              paperSize: settings.paperSize ?? 'A4',
            })
          )
            .catch(() => {
              window.print();
            })
            .finally(cleanup);
        } else {
          window.print();
          cleanup();
        }
      }, 60);
    });
  };

  const handleExportCsv = () => {
    const csv = ticketsToCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `al-hameed-kanta-ledger-${formatIsoDate(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* 4-Column Financial & Tonnage KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Today&apos;s Cash Collection</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {stats.dailyCash.toLocaleString()} <span className="text-xs font-semibold text-slate-500">Rs</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.dailyTickets} slips weighed today
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Monthly Cash Total</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {stats.monthlyCash.toLocaleString()} <span className="text-xs font-semibold text-slate-500">Rs</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.monthlyTickets} slips this month
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Total Net Weight (Filtered)</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {filteredStats.totalNetKg.toLocaleString()} <span className="text-xs font-semibold text-slate-500">Kg</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {filteredStats.totalMaunds40.toLocaleString()} Maunds @40 Kg
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Filtered Cash / Slips</div>
          <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {filteredStats.totalCash.toLocaleString()} <span className="text-xs font-semibold text-slate-500">Rs</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {filteredStats.totalSlips} matching records
          </div>
        </div>
      </section>

      {/* Search, Date Filter & Action Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <label htmlFor="owner-search" className="sr-only">
                Search ledger
              </label>
              <input
                id="owner-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Vehicle, Customer, Product, S.No..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="owner-date-from" className="text-xs font-medium text-slate-600">
                From
              </label>
              <input
                id="owner-date-from"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <label htmlFor="owner-date-to" className="text-xs font-medium text-slate-600">
                To
              </label>
              <input
                id="owner-date-to"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              {(dateFrom || dateTo || search) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 underline"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrintDailyClosingReport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Daily Closing Report</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Entry</span>
            </button>
          </div>
        </div>

        <PrinterSelectorBar
          settings={settings}
          printers={printers}
          onChange={onChangePrinterSettings}
          onRefreshPrinters={onRefreshPrinters}
        />

        {/* High-Density Ledger Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">S.No</th>
                <th className="py-2.5 px-3">Date & Time</th>
                <th className="py-2.5 px-3">Vehicle</th>
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Product</th>
                <th className="py-2.5 px-3 text-right">1st (Kg)</th>
                <th className="py-2.5 px-3 text-right">2nd (Kg)</th>
                <th className="py-2.5 px-3 text-right">Net (Kg)</th>
                <th className="py-2.5 px-3 text-right">@40 Kg</th>
                <th className="py-2.5 px-3 text-right">Fee (Rs)</th>
                <th className="py-2.5 px-3">Sync</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-slate-500">
                    No ledger records match the active filter.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono font-bold tabular-nums text-slate-900">
                      #{t.serialNo}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {t.dateStr} {t.timeStr}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                      {t.vehicleNumber}
                    </td>
                    <td className="py-2.5 px-3 text-slate-800">{t.customerName}</td>
                    <td className="py-2.5 px-3 text-slate-700">{t.productName}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      <div>{t.firstWeight.toLocaleString()}</div>
                      <div className="text-[10px] font-normal text-slate-500">
                        {t.firstWeightTime || t.timeStr}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      <div>{t.secondWeight.toLocaleString()}</div>
                      <div className="text-[10px] font-normal text-slate-500">
                        {t.secondWeightTime || t.timeStr}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900">
                      {t.netWeight.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {t.maunds40}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {t.fee}
                    </td>
                    <td className="py-2.5 px-3 text-xs font-medium whitespace-nowrap">
                      {t.syncStatus === 'synced' ? (
                        <span className="text-emerald-700">Synced</span>
                      ) : (
                        <span className="text-amber-700">Pending</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(t)}
                          aria-label={`Edit ticket ${t.serialNo}`}
                          className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-700"
                          title="Edit Entry"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSavePdf(t)}
                          aria-label={`Save PDF ticket ${t.serialNo}`}
                          className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-700"
                          title="Save as PDF"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onReprint(t)}
                          aria-label={`Reprint ticket ${t.serialNo}`}
                          className="p-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded"
                          title="Reprint Slip"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {role === 'super_admin' && onDeleteTicket && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(t)}
                            aria-label={`Delete ledger ticket ${t.serialNo}`}
                            className="p-1.5 border border-red-200 rounded hover:bg-red-50 text-red-700"
                            title="Delete Entry (Super Admin)"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit Modal */}
      {editor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editor.isNew ? 'Add Ledger Entry' : `Edit Ticket #${editor.serialNo}`}
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editor.isNew ? `Add Manual Entry (S.No #${editor.serialNo})` : `Edit Entry (S.No #${editor.serialNo})`}
              </h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setEditor(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditor} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-vehicle" className="block text-xs font-semibold text-slate-700 mb-1">
                    Vehicle Number
                  </label>
                  <input
                    id="edit-vehicle"
                    type="text"
                    value={editor.vehicleNumber}
                    onChange={(e) =>
                      setEditor({ ...editor, vehicleNumber: e.target.value.toUpperCase() })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg uppercase"
                  />
                </div>
                <div>
                  <label htmlFor="edit-fee" className="block text-xs font-semibold text-slate-700 mb-1">
                    Fee (Rs)
                  </label>
                  <input
                    id="edit-fee"
                    type="number"
                    min={0}
                    value={editor.fee}
                    onChange={(e) => setEditor({ ...editor, fee: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-customer" className="block text-xs font-semibold text-slate-700 mb-1">
                    Customer
                  </label>
                  <input
                    id="edit-customer"
                    type="text"
                    value={editor.customerName}
                    onChange={(e) => setEditor({ ...editor, customerName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="edit-product" className="block text-xs font-semibold text-slate-700 mb-1">
                    Product
                  </label>
                  <input
                    id="edit-product"
                    type="text"
                    value={editor.productName}
                    onChange={(e) => setEditor({ ...editor, productName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-w1" className="block text-xs font-semibold text-slate-700 mb-1">
                    1st Weight (Kg)
                  </label>
                  <input
                    id="edit-w1"
                    type="number"
                    min={0}
                    value={editor.firstWeight}
                    onChange={(e) => setEditor({ ...editor, firstWeight: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="edit-w2" className="block text-xs font-semibold text-slate-700 mb-1">
                    2nd Weight (Kg)
                  </label>
                  <input
                    id="edit-w2"
                    type="number"
                    min={0}
                    value={editor.secondWeight}
                    onChange={(e) => setEditor({ ...editor, secondWeight: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-w1-time" className="block text-xs font-semibold text-slate-700 mb-1">
                    1st Weight Time
                  </label>
                  <input
                    id="edit-w1-time"
                    type="text"
                    value={editor.firstWeightTime}
                    onChange={(e) => setEditor({ ...editor, firstWeightTime: e.target.value })}
                    placeholder="HH:mm"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="edit-w2-time" className="block text-xs font-semibold text-slate-700 mb-1">
                    2nd Weight Time
                  </label>
                  <input
                    id="edit-w2-time"
                    type="text"
                    value={editor.secondWeightTime}
                    onChange={(e) => setEditor({ ...editor, secondWeightTime: e.target.value })}
                    placeholder="HH:mm"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs flex items-center justify-between tabular-nums">
                <span className="text-slate-600">Calculated Net Weight:</span>
                <span className="font-mono font-bold text-slate-900">
                  {calculateNetWeight(
                    Number(editor.firstWeight) || 0,
                    Number(editor.secondWeight) || 0
                  ).toLocaleString()}{' '}
                  Kg
                </span>
              </div>

              {editorError && (
                <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {editorError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditor(null)}
                  className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                >
                  {editor.isNew ? 'Save Entry' : 'Update Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Super Admin Delete Confirmation Modal */}
      {deleteTarget && onDeleteTicket && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Delete Ticket #${deleteTarget.serialNo}`}
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              Delete Slip #{deleteTarget.serialNo}?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will permanently remove vehicle{' '}
              <span className="font-semibold text-slate-900">{deleteTarget.vehicleNumber}</span>{' '}
              ({deleteTarget.customerName} · Net {deleteTarget.netWeight.toLocaleString()} Kg) from
              the local ledger and queue deletion in Cloud Firestore.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeletingTicket}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingTicket}
                onClick={async () => {
                  setIsDeletingTicket(true);
                  try {
                    await onDeleteTicket(deleteTarget);
                    setDeleteTarget(null);
                  } finally {
                    setIsDeletingTicket(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg"
              >
                {isDeletingTicket ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Print-Only Daily Closing Report Portal (portaled outside .no-print) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div id="daily-closing-report-portal" className="hidden bg-white text-black">
            <div className="border-b-2 border-black pb-3 mb-4 flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold">Daily Closing Report</h2>
                <p className="text-xs">
                  Date: {formatTicketDate(new Date())} ({todayClosing.isoDate})
                </p>
              </div>
              <div className="text-right">
                <div className="font-urdu text-lg font-bold leading-[1.9]" dir="rtl">
                  {settings.titleUrdu}
                </div>
                <div className="font-urdu text-xs leading-[1.8]" dir="rtl">
                  {settings.addressUrdu}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-5 gap-3 mb-4 border border-black p-3 text-xs tabular-nums">
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-600">Total Vehicles</div>
                <div className="text-base font-bold font-mono">{todayClosing.totalVehicles}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-600">Net Weight (Kg)</div>
                <div className="text-base font-bold font-mono">
                  {todayClosing.totalNetKg.toLocaleString()} Kg
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-600">Maunds @40 Kg</div>
                <div className="text-base font-bold font-mono">{todayClosing.maunds40}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-600">Maunds @37.324 Kg</div>
                <div className="text-base font-bold font-mono">{todayClosing.maunds37324}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-600">Total Cash</div>
                <div className="text-base font-bold font-mono">
                  {todayClosing.totalCash.toLocaleString()} Rs
                </div>
              </div>
            </div>

            <table className="w-full border-collapse text-[11px] border border-black mb-4">
              <thead>
                <tr className="border-b border-black bg-slate-100">
                  <th className="p-1.5 text-left border-r border-black">S.No</th>
                  <th className="p-1.5 text-left border-r border-black">Vehicle</th>
                  <th className="p-1.5 text-left border-r border-black">Customer / Product</th>
                  <th className="p-1.5 text-right border-r border-black">1st Wt (Time)</th>
                  <th className="p-1.5 text-right border-r border-black">2nd Wt (Time)</th>
                  <th className="p-1.5 text-right border-r border-black">Net (Kg)</th>
                  <th className="p-1.5 text-right">Fee (Rs)</th>
                </tr>
              </thead>
              <tbody>
                {todayClosing.tickets.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-3 text-center">
                      No completed vehicles recorded for today.
                    </td>
                  </tr>
                ) : (
                  todayClosing.tickets.map((t) => (
                    <tr key={t.id} className="border-b border-black/40">
                      <td className="p-1.5 font-mono border-r border-black">#{t.serialNo}</td>
                      <td className="p-1.5 font-semibold border-r border-black">{t.vehicleNumber}</td>
                      <td className="p-1.5 border-r border-black">
                        {t.customerName} — {t.productName}
                      </td>
                      <td className="p-1.5 text-right font-mono border-r border-black">
                        {t.firstWeight.toLocaleString()} ({t.firstWeightTime || t.timeStr})
                      </td>
                      <td className="p-1.5 text-right font-mono border-r border-black">
                        {t.secondWeight.toLocaleString()} ({t.secondWeightTime || t.timeStr})
                      </td>
                      <td className="p-1.5 text-right font-mono font-bold border-r border-black">
                        {t.netWeight.toLocaleString()}
                      </td>
                      <td className="p-1.5 text-right font-mono font-semibold">{t.fee}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            <div className="flex items-center justify-between text-xs pt-2">
              <span>Generated: {new Date().toLocaleString()}</span>
              <span>Owner / Operator Signature: __________________</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
