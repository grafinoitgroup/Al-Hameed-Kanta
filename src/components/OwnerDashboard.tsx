import React, { useState } from 'react';
import {
  Download,
  Edit3,
  FileDown,
  Plus,
  Printer,
  Search,
  X,
} from 'lucide-react';
import type { StationSettings, TicketRecord, UserRole } from '../types/kanta';
import {
  calculateMaunds37324,
  calculateMaunds40,
  calculateNetWeight,
  computeLedgerStats,
  filterTickets,
  formatIsoDate,
  formatTicketDate,
  formatTicketTime,
  ticketsToCsv,
} from '../utils/weighingMath';

interface OwnerDashboardProps {
  role: UserRole;
  tickets: TicketRecord[];
  nextSerialNo: number;
  settings: StationSettings;
  onSaveTicket: (ticket: TicketRecord, isNew: boolean) => void;
  onReprint: (ticket: TicketRecord) => void;
  onSavePdf: (ticket: TicketRecord) => void;
}

interface EditorState {
  isNew: boolean;
  id?: string;
  serialNo: number;
  vehicleNumber: string;
  customerName: string;
  productName: string;
  firstWeight: string;
  secondWeight: string;
  fee: string;
  dateStr: string;
  timeStr: string;
  isoDate: string;
}

export const OwnerDashboard: React.FC<OwnerDashboardProps> = ({
  role,
  tickets,
  nextSerialNo,
  settings,
  onSaveTicket,
  onReprint,
  onSavePdf,
}) => {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState('');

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

  const sorted = [...tickets].sort((a, b) => b.serialNo - a.serialNo);
  const filtered = filterTickets(sorted, search, dateFrom, dateTo);
  const stats = computeLedgerStats(tickets);
  const filteredStats = computeLedgerStats(filtered);

  const openAddModal = () => {
    const now = new Date();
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
      timeStr: formatTicketTime(now),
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

    const record: TicketRecord = {
      id: editor.id ?? `ticket-${Date.now()}`,
      serialNo: editor.serialNo,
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

          <div className="flex items-center gap-2 shrink-0">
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
                      {t.firstWeight.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {t.secondWeight.toLocaleString()}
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
    </div>
  );
};
