import React, { useMemo, useState } from 'react';
import { Calendar, Eye, FileDown, Printer, RotateCcw, Search } from 'lucide-react';
import type {
  PaperSizeOption,
  PendingVehicle,
  PrinterInfo,
  StationSettings,
  TicketRecord,
} from '../types/kanta';
import { compareSerialDesc, formatIsoDate } from '../utils/weighingMath';
import { type ReceiptSlipData, ResponsiveReceiptPreview } from './ReceiptSlip';
import { PrinterSelectorBar } from './PrinterSelectorBar';
import type { RecalledSlipPayload } from './WeighingTerminal';

type UnifiedSlipItem =
  | { kind: 'pending'; id: string; serialNo: number | string; pending: PendingVehicle }
  | { kind: 'ticket'; id: string; serialNo: number | string; ticket: TicketRecord };

interface RecentSlipsViewProps {
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  settings: StationSettings;
  printers: PrinterInfo[];
  onRecallSlip: (payload: RecalledSlipPayload) => void;
  onReprint: (ticket: TicketRecord) => void;
  onSavePdf: (ticket: TicketRecord) => void;
  onReprintPending: (pending: PendingVehicle) => void;
  onSavePdfPending: (pending: PendingVehicle) => void;
  onChangePrinterSettings: (patch: { printerName?: string; paperSize?: PaperSizeOption }) => void;
  onRefreshPrinters: () => void;
}

function getSlipFields(item: UnifiedSlipItem) {
  if (item.kind === 'pending') {
    const p = item.pending;
    return {
      serialNo: p.serialNo,
      vehicleNumber: p.vehicleNumber,
      customerName: p.customerName,
      productName: p.productName,
      firstWeight: p.firstWeight,
      secondWeight: 0,
      netWeight: 0,
      fee: p.fee,
      dateStr: p.dateStr,
      timeStr: p.timeStr,
      firstWeightTime: p.firstWeightTime || p.timeStr,
      secondWeightTime: '',
      isoDate: p.isoDate,
    };
  }
  const t = item.ticket;
  return {
    serialNo: t.serialNo,
    vehicleNumber: t.vehicleNumber,
    customerName: t.customerName,
    productName: t.productName,
    firstWeight: t.firstWeight,
    secondWeight: t.secondWeight,
    netWeight: t.netWeight,
    fee: t.fee,
    dateStr: t.dateStr,
    timeStr: t.timeStr,
    firstWeightTime: t.firstWeight > 0 ? t.firstWeightTime || t.timeStr : '',
    secondWeightTime: t.secondWeight > 0 ? t.secondWeightTime || t.timeStr : '',
    isoDate: t.isoDate,
  };
}

export const RecentSlipsView: React.FC<RecentSlipsViewProps> = ({
  tickets,
  pendingVehicles,
  settings,
  printers,
  onRecallSlip,
  onReprint,
  onSavePdf,
  onReprintPending,
  onSavePdfPending,
  onChangePrinterSettings,
  onRefreshPrinters,
}) => {
  const todayIso = formatIsoDate(new Date());
  const [search, setSearch] = useState('');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    if (pendingVehicles[0]) return `pending:${pendingVehicles[0].id}`;
    if (tickets[0]) return `ticket:${tickets[0].id}`;
    return null;
  });

  const combinedSlips = useMemo<UnifiedSlipItem[]>(() => {
    const all: UnifiedSlipItem[] = [
      ...pendingVehicles.map((pending) => ({
        kind: 'pending' as const,
        id: `pending:${pending.id}`,
        serialNo: pending.serialNo,
        pending,
      })),
      ...tickets.map((ticket) => ({
        kind: 'ticket' as const,
        id: `ticket:${ticket.id}`,
        serialNo: ticket.serialNo,
        ticket,
      })),
    ];
    return all.sort((a, b) => compareSerialDesc(a.serialNo, b.serialNo));
  }, [tickets, pendingVehicles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return combinedSlips.filter((item) => {
      const f = getSlipFields(item);
      if (selectedDate && f.isoDate !== selectedDate) return false;
      if (!q) return true;
      return (
        f.vehicleNumber.toLowerCase().includes(q) ||
        String(f.serialNo).toLowerCase().includes(q) ||
        f.customerName.toLowerCase().includes(q) ||
        f.productName.toLowerCase().includes(q) ||
        f.dateStr.toLowerCase().includes(q)
      );
    });
  }, [combinedSlips, search, selectedDate]);

  const selectedItem =
    combinedSlips.find((item) => item.id === selectedKey) ?? filtered[0] ?? null;

  const activeSlip: ReceiptSlipData | null = selectedItem
    ? (() => {
        const f = getSlipFields(selectedItem);
        return {
          serialNo: f.serialNo,
          vehicleNumber: f.vehicleNumber,
          customerName: f.customerName,
          productName: f.productName,
          firstWeight: f.firstWeight,
          secondWeight: f.secondWeight,
          fee: f.fee,
          dateStr: f.dateStr,
          timeStr: f.timeStr,
          firstWeightTime: f.firstWeightTime,
          secondWeightTime: f.secondWeightTime,
        };
      })()
    : null;

  const handleRecallItem = (item: UnifiedSlipItem) => {
    if (item.kind === 'pending') {
      onRecallSlip({ kind: 'pending', pending: item.pending });
    } else {
      onRecallSlip({ kind: 'ticket', ticket: item.ticket });
    }
  };

  const handleReprintItem = (item: UnifiedSlipItem) => {
    setSelectedKey(item.id);
    if (item.kind === 'pending') {
      onReprintPending(item.pending);
    } else {
      onReprint(item.ticket);
    }
  };

  const handleSavePdfItem = (item: UnifiedSlipItem) => {
    setSelectedKey(item.id);
    if (item.kind === 'pending') {
      onSavePdfPending(item.pending);
    } else {
      onSavePdf(item.ticket);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      {/* Header with Live Search + Date Filter & Quick Toggle */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Recent Slips</h2>
            <p className="text-xs text-slate-500">
              Search pending 1st-weight and completed slips by S.No, vehicle, party, commodity, or date — recall any slip to add/edit weights or reprint.
            </p>
          </div>
          <div className="text-xs font-medium text-slate-500 tabular-nums whitespace-nowrap">
            Showing <span className="font-bold text-slate-900">{filtered.length}</span> of{' '}
            {combinedSlips.length} slips
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap lg:flex-nowrap sm:items-center gap-3">
          {/* Live Search Bar */}
          <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <label htmlFor="slips-search" className="sr-only">
              Search slips by Vehicle No, S.No, Party Name, or Commodity
            </label>
            <input
              id="slips-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Vehicle No, S.No, Party Name, or Commodity..."
              className="w-full pl-9 pr-3 py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          {/* Date Filter: All Dates / Today Quick Toggle + Date Picker */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
            <div
              role="group"
              aria-label="Quick date filter"
              className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 flex-1 sm:flex-initial"
            >
              <button
                type="button"
                aria-pressed={selectedDate === ''}
                onClick={() => setSelectedDate('')}
                className={`flex-1 sm:flex-initial px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-semibold rounded-md whitespace-nowrap ${
                  selectedDate === ''
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Dates
              </button>
              <button
                type="button"
                aria-pressed={selectedDate === todayIso}
                onClick={() => setSelectedDate(todayIso)}
                className={`flex-1 sm:flex-initial px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-semibold rounded-md whitespace-nowrap ${
                  selectedDate === todayIso
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Today
              </button>
            </div>

            <div className="relative inline-flex items-center flex-1 sm:flex-initial">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <label htmlFor="slips-date-filter" className="sr-only">
                Filter slips by date
              </label>
              <input
                id="slips-date-filter"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full sm:w-auto pl-8 pr-2.5 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            {(search || selectedDate) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedDate('');
                }}
                className="px-2.5 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-xs font-medium text-slate-600 hover:text-slate-900 underline whitespace-nowrap"
              >
                Clear Filters
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_auto] gap-4 sm:gap-6 items-start">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden min-w-0">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No matching slips found{selectedDate ? ` for ${selectedDate}` : ''}.
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2.5 px-2.5">S.No / Vehicle</th>
                    <th className="py-2.5 px-2">Customer / Product</th>
                    <th className="py-2.5 px-2 text-right">Weight (Kg)</th>
                    <th className="py-2.5 px-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((item) => {
                    const f = getSlipFields(item);
                    const hasBoth = f.firstWeight > 0 && f.secondWeight > 0;
                    const isPending = item.kind === 'pending';

                    return (
                      <tr
                        key={item.id}
                        className={`hover:bg-slate-50 ${
                          selectedItem?.id === item.id ? 'bg-slate-50' : ''
                        }`}
                      >
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold tabular-nums text-slate-900">
                              #{f.serialNo}
                            </span>
                            <span className="font-semibold text-slate-900">
                              {f.vehicleNumber}
                            </span>
                            {isPending ? (
                              <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1 py-0.25">
                                1st Wt
                              </span>
                            ) : !hasBoth ? (
                              <span className="text-[10px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded px-1 py-0.25">
                                {f.secondWeight > 0 ? '2nd Wt' : '1st Wt'}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] font-normal text-slate-500 tabular-nums mt-0.5">
                            {f.dateStr} · {f.timeStr}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 max-w-[140px] whitespace-nowrap">
                          <div className="font-medium text-slate-800 truncate">{f.customerName}</div>
                          <div className="text-[11px] text-slate-500 truncate">{f.productName}</div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {hasBoth ? (
                            <>
                              <div className="font-semibold text-slate-900">
                                {f.netWeight.toLocaleString()}
                              </div>
                              <div className="text-[10px] text-slate-500">Net</div>
                            </>
                          ) : f.firstWeight > 0 ? (
                            <>
                              <div className="font-semibold text-amber-800">
                                {f.firstWeight.toLocaleString()}
                              </div>
                              <div className="text-[10px] text-amber-700">1st Only</div>
                            </>
                          ) : (
                            <>
                              <div className="font-semibold text-sky-800">
                                {f.secondWeight.toLocaleString()}
                              </div>
                              <div className="text-[10px] text-sky-700">2nd Only</div>
                            </>
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex flex-col items-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleRecallItem(item)}
                              aria-label={`Recall or edit slip ${f.serialNo}`}
                              title="Recall / Edit in Weighing Terminal"
                              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] sm:min-h-0 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold rounded text-[11px]"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Recall</span>
                              <span className="font-urdu text-[10px] leading-[1.4]" dir="rtl">
                                ری کال
                              </span>
                            </button>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedKey(item.id)}
                                aria-label={`Preview slip ${f.serialNo}`}
                                title="Preview Slip"
                                className="p-1.5 sm:p-1 border border-slate-200 rounded hover:bg-slate-100 text-slate-700"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSavePdfItem(item)}
                                aria-label={`Save PDF slip ${f.serialNo}`}
                                title="Save as PDF"
                                className="p-1.5 sm:p-1 border border-slate-300 rounded hover:bg-slate-100 text-slate-800"
                              >
                                <FileDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReprintItem(item)}
                                aria-label={`Reprint slip ${f.serialNo}`}
                                title="Reprint Slip"
                                className="p-1.5 sm:p-1 bg-slate-900 hover:bg-slate-800 text-white rounded"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3 min-w-0">
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              {selectedItem
                ? `Slip Preview · S.No #${selectedItem.serialNo}${
                    selectedItem.kind === 'pending' ? ' (Pending 1st Weight)' : ''
                  }`
                : 'Slip Preview'}
            </h3>
            {selectedItem && (
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleRecallItem(selectedItem)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold rounded-lg whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Recall / Edit</span>
                  <span className="font-urdu text-[11px] leading-[1.4]" dir="rtl">
                    (ری کال)
                  </span>
                </button>
                <div className="grid grid-cols-2 sm:flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSavePdfItem(selectedItem)}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg whitespace-nowrap"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>Save as PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReprintItem(selectedItem)}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Reprint Slip</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <PrinterSelectorBar
            settings={settings}
            printers={printers}
            onChange={onChangePrinterSettings}
            onRefreshPrinters={onRefreshPrinters}
          />

          {activeSlip ? (
            <ResponsiveReceiptPreview data={activeSlip} settings={settings} />
          ) : (
            <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              Select a slip from the table to preview its receipt.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
