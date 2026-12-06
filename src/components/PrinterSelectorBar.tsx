import React from 'react';
import { Printer, RefreshCw } from 'lucide-react';
import type { PaperSizeOption, PrinterInfo, StationSettings } from '../types/kanta';

export const PAPER_SIZE_OPTIONS: Array<{ value: PaperSizeOption; label: string }> = [
  { value: 'A4', label: 'A4 (210 × 297 mm) · Default' },
  { value: 'Half-A4', label: 'Half-A4 Slip (210 × 95 mm)' },
  { value: 'A5', label: 'A5 (148 × 210 mm)' },
  { value: 'Letter', label: 'Letter (8.5 × 11 in)' },
];

interface PrinterSelectorBarProps {
  settings: StationSettings;
  printers: PrinterInfo[];
  onChange: (patch: { printerName?: string; paperSize?: PaperSizeOption }) => void;
  onRefreshPrinters?: () => void;
}

export const PrinterSelectorBar: React.FC<PrinterSelectorBarProps> = ({
  settings,
  printers,
  onChange,
  onRefreshPrinters,
}) => {
  const selectedPrinter = settings.printerName ?? '';
  const selectedPaperSize: PaperSizeOption = settings.paperSize ?? 'A4';
  const hasElectronPrinters = typeof window !== 'undefined' && Boolean(window.electronAPI?.getPrinters);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 whitespace-nowrap">
          <Printer className="w-3.5 h-3.5 text-slate-500" />
          <span>Printer:</span>
        </span>
        <select
          aria-label="Select Printer"
          value={selectedPrinter}
          onChange={(e) => onChange({ printerName: e.target.value })}
          className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 max-w-[230px] focus:outline-none focus:ring-2 focus:ring-slate-900"
        >
          <option value="">
            {hasElectronPrinters
              ? 'System Default Printer'
              : 'System Default Printer (Browser Dialog)'}
          </option>
          {printers.map((p) => (
            <option key={p.name} value={p.name}>
              {p.displayName}
              {p.isDefault ? ' (Default)' : ''}
            </option>
          ))}
        </select>
        {hasElectronPrinters && onRefreshPrinters && (
          <button
            type="button"
            onClick={onRefreshPrinters}
            title="Refresh installed printers"
            aria-label="Refresh Printers"
            className="p-1.5 border border-slate-300 bg-white hover:bg-slate-100 rounded-md text-slate-700"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <label htmlFor="paper-size-select" className="font-semibold text-slate-700 whitespace-nowrap">
          Paper Size:
        </label>
        <select
          id="paper-size-select"
          aria-label="Select Paper Size"
          value={selectedPaperSize}
          onChange={(e) => onChange({ paperSize: e.target.value as PaperSizeOption })}
          className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
        >
          {PAPER_SIZE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
