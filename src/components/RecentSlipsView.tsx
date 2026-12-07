import React, { useState } from 'react';
import { Eye, FileDown, Printer, Search } from 'lucide-react';
import type { PaperSizeOption, PrinterInfo, StationSettings, TicketRecord } from '../types/kanta';
import { compareSerialDesc, filterTickets } from '../utils/weighingMath';
import { ReceiptSlip, type ReceiptSlipData } from './ReceiptSlip';
import { PrinterSelectorBar } from './PrinterSelectorBar';

interface RecentSlipsViewProps {
  tickets: TicketRecord[];
  settings: StationSettings;
  printers: PrinterInfo[];
  onReprint: (ticket: TicketRecord) => void;
  onSavePdf: (ticket: TicketRecord) => void;
  onChangePrinterSettings: (patch: { printerName?: string; paperSize?: PaperSizeOption }) => void;
  onRefreshPrinters: () => void;
}

export const RecentSlipsView: React.FC<RecentSlipsViewProps> = ({
  tickets,
  settings,
  printers,
  onReprint,
  onSavePdf,
  onChangePrinterSettings,
  onRefreshPrinters,
}) => {
  const [search, setSearch] = useState('');
  const [selectedTicket, setSelectedTicket] = useState<TicketRecord | null>(tickets[0] ?? null);

  const sorted = [...tickets].sort((a, b) => compareSerialDesc(a.serialNo, b.serialNo));
  const filtered = filterTickets(sorted, search);

  const activeSlip: ReceiptSlipData | null = selectedTicket
    ? {
        serialNo: selectedTicket.serialNo,
        vehicleNumber: selectedTicket.vehicleNumber,
        customerName: selectedTicket.customerName,
        productName: selectedTicket.productName,
        firstWeight: selectedTicket.firstWeight,
        secondWeight: selectedTicket.secondWeight,
        fee: selectedTicket.fee,
        dateStr: selectedTicket.dateStr,
        timeStr: selectedTicket.timeStr,
        firstWeightTime: selectedTicket.firstWeightTime ?? selectedTicket.timeStr,
        secondWeightTime: selectedTicket.secondWeightTime ?? selectedTicket.timeStr,
      }
    : null;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Recent Slips (Reprint Only)</h2>
          <p className="text-xs text-slate-500">
            Search completed tickets by serial number, vehicle, party, or product and reprint slips.
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <label htmlFor="slips-search" className="sr-only">
            Search slips
          </label>
          <input
            id="slips-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search S.No, Vehicle, Customer..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1.05fr_1.15fr] gap-6 items-start">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No matching slips found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2.5 px-2.5">S.No</th>
                    <th className="py-2.5 px-2.5">Vehicle</th>
                    <th className="py-2.5 px-2.5">Customer / Product</th>
                    <th className="py-2.5 px-2.5 text-right">Net (Kg)</th>
                    <th className="py-2.5 px-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((t) => (
                    <tr
                      key={t.id}
                      className={`hover:bg-slate-50 ${
                        selectedTicket?.id === t.id ? 'bg-slate-50' : ''
                      }`}
                    >
                      <td className="py-2.5 px-2.5 font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                        #{t.serialNo}
                      </td>
                      <td className="py-2.5 px-2.5 font-semibold text-slate-900 whitespace-nowrap">
                        <div>{t.vehicleNumber}</div>
                        <div className="text-[11px] font-normal text-slate-500 tabular-nums">
                          {t.dateStr} · {t.timeStr}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 max-w-[175px]">
                        <div className="font-medium text-slate-800 truncate">{t.customerName}</div>
                        <div className="text-[11px] text-slate-500 truncate">{t.productName}</div>
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        {t.netWeight.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedTicket(t)}
                            aria-label={`Preview slip ${t.serialNo}`}
                            title="Preview Slip"
                            className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 text-slate-700"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTicket(t);
                              onSavePdf(t);
                            }}
                            aria-label={`Save PDF slip ${t.serialNo}`}
                            title="Save as PDF"
                            className="p-1.5 border border-slate-300 rounded hover:bg-slate-100 text-slate-800"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTicket(t);
                              onReprint(t);
                            }}
                            aria-label={`Reprint slip ${t.serialNo}`}
                            title="Reprint Slip"
                            className="p-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              {selectedTicket ? `Slip Preview · S.No #${selectedTicket.serialNo}` : 'Slip Preview'}
            </h3>
            {selectedTicket && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSavePdf(selectedTicket)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Save as PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => onReprint(selectedTicket)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Reprint Slip</span>
                </button>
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
            <div className="overflow-x-auto bg-slate-100 border border-slate-200 rounded-lg p-3 flex justify-center">
              <div className="shadow-md border border-slate-300 bg-white shrink-0">
                <ReceiptSlip data={activeSlip} settings={settings} />
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              Select a ticket from the table to preview its receipt.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
