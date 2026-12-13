import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  CheckCircle2,
  Clock,
  FileDown,
  Printer,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Usb,
} from 'lucide-react';
import type {
  PaperSizeOption,
  PendingVehicle,
  PrinterInfo,
  StationSettings,
  TicketRecord,
  UserRole,
} from '../types/kanta';
import {
  calculateMaunds37324,
  calculateMaunds40,
  calculateNetWeight,
  formatIsoDate,
  formatTicketDate,
  formatTicketTime,
  parseSerialWeight,
} from '../utils/weighingMath';
import { ReceiptSlip, type ReceiptSlipData } from './ReceiptSlip';
import { PrinterSelectorBar } from './PrinterSelectorBar';

export type RecalledSlipPayload =
  | { kind: 'pending'; pending: PendingVehicle }
  | { kind: 'ticket'; ticket: TicketRecord };

interface WeighingTerminalProps {
  role: UserRole;
  settings: StationSettings;
  printers: PrinterInfo[];
  nextSerialNo: number | string;
  isOnline?: boolean;
  pendingVehicles: PendingVehicle[];
  recalledSlip?: RecalledSlipPayload | null;
  onClearRecalledSlip?: () => void;
  onSavePending: (pending: PendingVehicle) => void;
  onCompleteTicket: (ticket: TicketRecord, pendingIdToRemove?: string) => void;
  onPrintSlip: (
    slip: ReceiptSlipData,
    completedTicketId?: string,
    executePrint?: () => Promise<void> | void
  ) => void;
  onSavePdf: (slip: ReceiptSlipData, completedTicketId?: string) => void;
  onChangePrinterSettings: (patch: { printerName?: string; paperSize?: PaperSizeOption }) => void;
  onRefreshPrinters: () => void;
}

interface SerialPortLike {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable?: ReadableStream<Uint8Array> | null;
}

export const WeighingTerminal: React.FC<WeighingTerminalProps> = ({
  role,
  settings,
  printers,
  nextSerialNo,
  isOnline = true,
  pendingVehicles,
  recalledSlip = null,
  onClearRecalledSlip,
  onSavePending,
  onCompleteTicket,
  onPrintSlip,
  onSavePdf,
  onChangePrinterSettings,
  onRefreshPrinters,
}) => {
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [productName, setProductName] = useState('');
  const [firstWeight, setFirstWeight] = useState<string>('');
  const [firstWeightTime, setFirstWeightTime] = useState<string>('');
  const [secondWeight, setSecondWeight] = useState<string>('');
  const [secondWeightTime, setSecondWeightTime] = useState<string>('');
  const [fee, setFee] = useState<string>('0');
  const [activePendingId, setActivePendingId] = useState<string | null>(null);
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [activeTicketMeta, setActiveTicketMeta] = useState<{
    createdAt: string;
    createdByRole: UserRole;
    reprintCount: number;
    clientId?: string;
    dateStr: string;
    isoDate: string;
  } | null>(null);
  const [activeSerialNo, setActiveSerialNo] = useState<number | string>(nextSerialNo);
  const [formError, setFormError] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('');

  // Live Scale / Web Serial state
  const [scaleConnected, setScaleConnected] = useState(false);
  const [simulateScale, setSimulateScale] = useState(false);
  const [simBaseWeight, setSimBaseWeight] = useState(24580);
  const [liveWeight, setLiveWeight] = useState(0);
  const [scaleError, setScaleError] = useState('');
  const [liveClock, setLiveClock] = useState<Date>(() => new Date());
  const serialPortRef = useRef<SerialPortLike | null>(null);
  const readerCancelRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLiveClock(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Keep serial synced when not editing a recalled pending or completed slip
  useEffect(() => {
    if (!activePendingId && !activeTicketId) {
      setActiveSerialNo(nextSerialNo);
    }
  }, [nextSerialNo, activePendingId, activeTicketId]);

  // Populate terminal when a slip is recalled from Recent Slips
  useEffect(() => {
    if (!recalledSlip) return;
    if (recalledSlip.kind === 'pending') {
      const p = recalledSlip.pending;
      setActivePendingId(p.id);
      setActiveTicketId(null);
      setActiveTicketMeta(null);
      setActiveSerialNo(p.serialNo);
      setVehicleNumber(p.vehicleNumber);
      setCustomerName(p.customerName);
      setProductName(p.productName);
      setFirstWeight(p.firstWeight > 0 ? String(p.firstWeight) : '');
      setFirstWeightTime(p.firstWeightTime || p.timeStr);
      setSecondWeight('');
      setSecondWeightTime('');
      setFee(String(Number.isFinite(p.fee) ? p.fee : 0));
      setFormError('');
      setStatusMessage(`Recalled pending slip #${p.serialNo} (${p.vehicleNumber}). Add 2nd weight or edit and print.`);
    } else {
      const t = recalledSlip.ticket;
      setActivePendingId(null);
      setActiveTicketId(t.id);
      setActiveTicketMeta({
        createdAt: t.createdAt,
        createdByRole: t.createdByRole,
        reprintCount: t.reprintCount ?? 0,
        clientId: t.clientId,
        dateStr: t.dateStr,
        isoDate: t.isoDate,
      });
      setActiveSerialNo(t.serialNo);
      setVehicleNumber(t.vehicleNumber);
      setCustomerName(t.customerName);
      setProductName(t.productName);
      setFirstWeight(t.firstWeight > 0 ? String(t.firstWeight) : '');
      setFirstWeightTime(t.firstWeight > 0 ? t.firstWeightTime || t.timeStr : '');
      setSecondWeight(t.secondWeight > 0 ? String(t.secondWeight) : '');
      setSecondWeightTime(t.secondWeight > 0 ? t.secondWeightTime || t.timeStr : '');
      setFee(String(Number.isFinite(t.fee) ? t.fee : 0));
      setFormError('');
      setStatusMessage(`Recalled slip #${t.serialNo} (${t.vehicleNumber}). Update weights or details and reprint.`);
    }
    onClearRecalledSlip?.();
  }, [recalledSlip, onClearRecalledSlip]);

  // Simulated weighbridge scale stream
  useEffect(() => {
    if (!simulateScale) {
      if (!scaleConnected) setLiveWeight(0);
      return;
    }
    setLiveWeight(simBaseWeight);
    const timer = window.setInterval(() => {
      const jitter = Math.floor(Math.random() * 11) - 5; // +/- 5kg realistic indicator settle
      setLiveWeight(Math.max(0, simBaseWeight + jitter));
    }, 600);
    return () => window.clearInterval(timer);
  }, [simulateScale, simBaseWeight, scaleConnected]);

  // Cleanup serial port on unmount
  useEffect(() => {
    return () => {
      readerCancelRef.current = true;
      if (serialPortRef.current) {
        serialPortRef.current.close().catch(() => undefined);
      }
    };
  }, []);

  const handleConnectSerial = async () => {
    setScaleError('');
    const nav = navigator as Navigator & {
      serial?: { requestPort: () => Promise<SerialPortLike> };
    };
    if (!nav.serial) {
      setScaleError(
        'Web Serial API requires Chrome/Edge over HTTPS or localhost. Use "Simulate Scale" to test without hardware.'
      );
      return;
    }

    try {
      if (scaleConnected && serialPortRef.current) {
        readerCancelRef.current = true;
        await serialPortRef.current.close();
        serialPortRef.current = null;
        setScaleConnected(false);
        return;
      }

      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 9600 });
      serialPortRef.current = port;
      readerCancelRef.current = false;
      setSimulateScale(false);
      setScaleConnected(true);

      if (port.readable) {
        const decoder = new TextDecoderStream();
        const readableClosed = port.readable.pipeTo(
          decoder.writable as unknown as WritableStream<Uint8Array>
        );
        const reader = decoder.readable.getReader();
        let buffer = '';
        try {
          while (!readerCancelRef.current) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              buffer += value;
              const lines = buffer.split(/[\r\n]+/);
              buffer = lines.pop() ?? '';
              for (const line of lines) {
                const parsed = parseSerialWeight(line);
                if (parsed !== null) {
                  setLiveWeight(parsed);
                }
              }
            }
          }
        } finally {
          reader.releaseLock();
          await readableClosed.catch(() => undefined);
        }
      }
    } catch (err) {
      setScaleConnected(false);
      setScaleError(
        err instanceof Error ? err.message : 'Unable to connect to serial scale port.'
      );
    }
  };

  const w1 = Math.max(0, Number.parseFloat(firstWeight) || 0);
  const w2 = Math.max(0, Number.parseFloat(secondWeight) || 0);
  const hasFirstWeight = w1 > 0;
  const hasSecondWeight = w2 > 0;
  const hasAnyWeight = hasFirstWeight || hasSecondWeight;
  const hasBothWeights = hasFirstWeight && hasSecondWeight;
  const netWeight = hasBothWeights ? calculateNetWeight(w1, w2) : 0;
  const maunds40 = hasBothWeights ? calculateMaunds40(netWeight) : '—';
  const maunds37324 = hasBothWeights ? calculateMaunds37324(netWeight) : '—';
  const parsedFee = Number.parseFloat(fee);
  const feeAmount = Number.isFinite(parsedFee) && parsedFee >= 0 ? parsedFee : 0;

  const currentTimeStr = formatTicketTime(liveClock);
  const previewSlipData: ReceiptSlipData = {
    serialNo: activeSerialNo,
    vehicleNumber: vehicleNumber.trim().toUpperCase() || 'AHK1234',
    customerName: customerName.trim() || '—',
    productName: productName.trim() || '—',
    firstWeight: hasFirstWeight ? Math.round(w1) : 0,
    secondWeight: hasSecondWeight ? Math.round(w2) : 0,
    fee: Math.round(feeAmount),
    dateStr: activeTicketMeta?.dateStr || formatTicketDate(liveClock),
    timeStr: currentTimeStr,
    firstWeightTime: hasFirstWeight ? firstWeightTime || currentTimeStr : '',
    secondWeightTime: hasSecondWeight ? secondWeightTime || currentTimeStr : '',
  };

  const executeSlipPrint = async () => {
    if (window.electronAPI?.silentPrint) {
      await window.electronAPI.silentPrint({
        printerName: settings.printerName ?? '',
        paperSize: settings.paperSize ?? 'A4',
      });
    } else {
      window.print();
    }
  };

  const handleClearForm = () => {
    setVehicleNumber('');
    setCustomerName('');
    setProductName('');
    setFirstWeight('');
    setFirstWeightTime('');
    setSecondWeight('');
    setSecondWeightTime('');
    setFee('0');
    setActivePendingId(null);
    setActiveTicketId(null);
    setActiveTicketMeta(null);
    setActiveSerialNo(nextSerialNo);
    setFormError('');
    setStatusMessage('');
  };

  const handleRecallPending = (pending: PendingVehicle) => {
    setActivePendingId(pending.id);
    setActiveTicketId(null);
    setActiveTicketMeta(null);
    setActiveSerialNo(pending.serialNo);
    setVehicleNumber(pending.vehicleNumber);
    setCustomerName(pending.customerName);
    setProductName(pending.productName);
    setFirstWeight(String(pending.firstWeight));
    setFirstWeightTime(pending.firstWeightTime || pending.timeStr);
    setSecondWeight('');
    setSecondWeightTime('');
    setFee(String(Number.isFinite(pending.fee) ? pending.fee : 0));
    setFormError('');
    setStatusMessage(`Recalled pending vehicle ${pending.vehicleNumber} (S.No #${pending.serialNo}).`);
  };

  const handleSaveFirstWeight = () => {
    setFormError('');
    setStatusMessage('');
    if (!vehicleNumber.trim()) {
      setFormError('Vehicle number (گاڑی نمبر) is required.');
      return;
    }
    if (!hasFirstWeight) {
      setFormError('Enter or capture a valid 1st Weight (پہلا وزن) greater than 0.');
      return;
    }

    const stamp = new Date();
    const recordedTime = firstWeightTime || formatTicketTime(stamp);
    const offlineMode =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      isOnline === false ||
      typeof activeSerialNo === 'string';
    const assignedSerial = activePendingId
      ? activeSerialNo
      : offlineMode && typeof activeSerialNo === 'number'
      ? `OFF-${activeSerialNo}`
      : activeSerialNo;
    const clientId = `client-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;

    const pendingItem: PendingVehicle = {
      id: activePendingId ?? `pending-${Date.now()}`,
      serialNo: assignedSerial,
      isOfflineSerial: typeof assignedSerial === 'string' || offlineMode,
      clientId,
      vehicleNumber: vehicleNumber.trim().toUpperCase(),
      customerName: customerName.trim() || 'Cash Party',
      productName: productName.trim() || 'General Cargo',
      firstWeight: Math.round(w1),
      fee: Math.round(feeAmount),
      dateStr: formatTicketDate(stamp),
      timeStr: formatTicketTime(stamp),
      firstWeightTime: recordedTime,
      isoDate: formatIsoDate(stamp),
      createdAt: stamp.toISOString(),
      createdByRole: role,
      syncStatus: 'pending',
    };

    onSavePending(pendingItem);
    handleClearForm();
    setStatusMessage(
      `Saved 1st weight for ${pendingItem.vehicleNumber} (${pendingItem.firstWeight.toLocaleString()} Kg) to Pending Queue.`
    );
  };

  const handleCompleteTicket = (outputMode: 'print' | 'pdf') => {
    setFormError('');
    setStatusMessage('');
    if (!vehicleNumber.trim()) {
      setFormError('Vehicle number (گاڑی نمبر) is required.');
      return;
    }
    if (!hasAnyWeight) {
      setFormError('Enter or capture at least 1st Weight or 2nd Weight greater than 0.');
      return;
    }

    const stamp = new Date();
    const nowTime = formatTicketTime(stamp);
    const offlineMode =
      (typeof navigator !== 'undefined' && !navigator.onLine) ||
      isOnline === false ||
      typeof activeSerialNo === 'string';
    const assignedSerial =
      activePendingId || activeTicketId
        ? activeSerialNo
        : offlineMode && typeof activeSerialNo === 'number'
        ? `OFF-${activeSerialNo}`
        : activeSerialNo;
    const clientId =
      activeTicketMeta?.clientId ??
      `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    // Case (a): 1st Weight only on a new or pending vehicle -> save to Pending Queue AND print/PDF immediately
    if (hasFirstWeight && !hasSecondWeight && !activeTicketId) {
      const recordedFirstTime = firstWeightTime || nowTime;
      const pendingItem: PendingVehicle = {
        id: activePendingId ?? `pending-${Date.now()}`,
        serialNo: assignedSerial,
        isOfflineSerial: typeof assignedSerial === 'string' || offlineMode,
        clientId,
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
        customerName: customerName.trim() || 'Cash Party',
        productName: productName.trim() || 'General Cargo',
        firstWeight: Math.round(w1),
        fee: Math.round(feeAmount),
        dateStr: formatTicketDate(stamp),
        timeStr: nowTime,
        firstWeightTime: recordedFirstTime,
        isoDate: formatIsoDate(stamp),
        createdAt: stamp.toISOString(),
        createdByRole: role,
        syncStatus: 'pending',
      };

      onSavePending(pendingItem);

      const slipPayload: ReceiptSlipData = {
        serialNo: pendingItem.serialNo,
        vehicleNumber: pendingItem.vehicleNumber,
        customerName: pendingItem.customerName,
        productName: pendingItem.productName,
        firstWeight: pendingItem.firstWeight,
        secondWeight: 0,
        fee: pendingItem.fee,
        dateStr: pendingItem.dateStr,
        timeStr: pendingItem.timeStr,
        firstWeightTime: pendingItem.firstWeightTime,
        secondWeightTime: '',
      };

      if (outputMode === 'pdf') {
        onSavePdf(slipPayload);
      } else {
        onPrintSlip(slipPayload, undefined, executeSlipPrint);
      }

      handleClearForm();
      setStatusMessage(
        `Saved 1st weight slip S.No #${pendingItem.serialNo} (${pendingItem.vehicleNumber} — ${pendingItem.firstWeight.toLocaleString()} Kg)${outputMode === 'pdf' ? ' (PDF saved)' : ''}.`
      );
      return;
    }

    // Case (b): 2nd Weight only, Case (c): Both 1st & 2nd Weights, or updating a recalled ticket
    const resolvedFirstTime = hasFirstWeight ? firstWeightTime || nowTime : '';
    const resolvedSecondTime = hasSecondWeight ? secondWeightTime || nowTime : '';
    const computedNet = hasBothWeights ? calculateNetWeight(w1, w2) : 0;

    const ticket: TicketRecord = {
      id: activeTicketId ?? `ticket-${Date.now()}`,
      serialNo: assignedSerial,
      isOfflineSerial: typeof assignedSerial === 'string' || offlineMode,
      clientId,
      vehicleNumber: vehicleNumber.trim().toUpperCase(),
      customerName: customerName.trim() || 'Cash Party',
      productName: productName.trim() || 'General Cargo',
      firstWeight: hasFirstWeight ? Math.round(w1) : 0,
      secondWeight: hasSecondWeight ? Math.round(w2) : 0,
      netWeight: computedNet,
      maunds40: hasBothWeights ? calculateMaunds40(computedNet) : '0.00',
      maunds37324: hasBothWeights ? calculateMaunds37324(computedNet) : '0.00',
      fee: Math.round(feeAmount),
      dateStr: activeTicketMeta?.dateStr || formatTicketDate(stamp),
      timeStr: nowTime,
      firstWeightTime: resolvedFirstTime,
      secondWeightTime: resolvedSecondTime,
      isoDate: activeTicketMeta?.isoDate || formatIsoDate(stamp),
      createdAt: activeTicketMeta?.createdAt ?? stamp.toISOString(),
      updatedAt: stamp.toISOString(),
      createdByRole: activeTicketMeta?.createdByRole ?? role,
      syncStatus: 'pending',
      reprintCount: activeTicketMeta?.reprintCount ?? 0,
    };

    onCompleteTicket(ticket, activePendingId ?? undefined);
    const slipPayload: ReceiptSlipData = {
      serialNo: ticket.serialNo,
      vehicleNumber: ticket.vehicleNumber,
      customerName: ticket.customerName,
      productName: ticket.productName,
      firstWeight: ticket.firstWeight,
      secondWeight: ticket.secondWeight,
      fee: ticket.fee,
      dateStr: ticket.dateStr,
      timeStr: ticket.timeStr,
      firstWeightTime: ticket.firstWeightTime,
      secondWeightTime: ticket.secondWeightTime,
    };

    if (outputMode === 'pdf') {
      onSavePdf(slipPayload, ticket.id);
    } else {
      onPrintSlip(slipPayload, ticket.id, executeSlipPrint);
    }

    handleClearForm();
    const summaryLabel = hasBothWeights
      ? `Net ${ticket.netWeight.toLocaleString()} Kg`
      : hasSecondWeight
      ? `2nd Weight ${ticket.secondWeight.toLocaleString()} Kg`
      : `1st Weight ${ticket.firstWeight.toLocaleString()} Kg`;
    setStatusMessage(
      `${activeTicketId ? 'Updated' : 'Saved'} S.No #${ticket.serialNo} (${ticket.vehicleNumber}) — ${summaryLabel}${outputMode === 'pdf' ? ' (PDF saved)' : ''}.`
    );
  };

  if (!settings.licenseActive && role !== 'super_admin') {
    return (
      <div className="max-w-2xl mx-auto my-12 bg-white border border-red-200 rounded-xl p-8 text-center">
        <h2 className="text-lg font-bold text-red-700">Software License Locked</h2>
        <p className="mt-2 text-sm text-slate-600">
          This weighbridge terminal is currently locked by the system administrator. Please contact{' '}
          <span className="font-semibold text-slate-900">Grafino IT Group</span> or log in as Super
          Admin to reactivate the license.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Instrument Row: Live LED Weight Readout + Serial Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          {/* High-contrast LED Weight Indicator */}
          <div className="bg-slate-950 text-emerald-400 border border-slate-800 rounded-lg px-5 py-3 min-w-[230px] flex items-baseline justify-between gap-3">
            <div>
              <div className="text-[11px] font-medium text-slate-400">
                Live Scale Weight {scaleConnected ? '· RS-232' : simulateScale ? '· Simulated' : '· Standby'}
              </div>
              <div
                data-testid="live-scale-readout"
                className="font-mono-led text-3xl font-bold tracking-wider text-emerald-400 tabular-nums"
              >
                {liveWeight.toLocaleString()}
              </div>
            </div>
            <span className="font-mono text-xs font-semibold text-slate-400">KG</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleConnectSerial}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                scaleConnected
                  ? 'bg-emerald-700 border-emerald-700 text-white hover:bg-emerald-800'
                  : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
              }`}
            >
              <Usb className="w-4 h-4" />
              <span>{scaleConnected ? 'Disconnect Scale' : 'Connect Scale (کانٹا منسلک کریں)'}</span>
            </button>

            <button
              type="button"
              aria-pressed={simulateScale}
              onClick={() => {
                setScaleError('');
                setSimulateScale((prev) => !prev);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                simulateScale
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>{simulateScale ? 'Simulate Scale: ON' : 'Simulate Scale'}</span>
            </button>
          </div>
        </div>

        {/* Simulation Weight Preset Controls when Simulate Scale is enabled */}
        {simulateScale ? (
          <div className="flex items-center gap-2 flex-wrap">
            <SlidersHorizontal className="w-4 h-4 text-slate-500" />
            <label htmlFor="sim-weight-input" className="text-xs font-medium text-slate-600">
              Test Load (Kg):
            </label>
            <input
              id="sim-weight-input"
              type="number"
              min={0}
              max={120000}
              step={10}
              value={simBaseWeight}
              onChange={(e) => setSimBaseWeight(Math.max(0, Number(e.target.value) || 0))}
              className="w-28 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md tabular-nums"
            />
            {[12150, 28450, 42000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setSimBaseWeight(preset)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-md tabular-nums"
              >
                {preset.toLocaleString()}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-xs text-slate-500">
            Serial Port: <span className="font-mono text-slate-700">9600 baud · 8N1</span>
          </div>
        )}
      </section>

      {scaleError && (
        <div role="alert" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">
          {scaleError}
        </div>
      )}

      {/* Main Split Workspace: Left Entry Form + Pending Queue | Right Live Receipt Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.05fr_1.15fr] gap-6 items-start">
        {/* Left: Weighing Form & Pending Queue */}
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Weighing Entry{' '}
                  {activeTicketId
                    ? `(Editing S.No #${activeSerialNo})`
                    : activePendingId
                    ? `(Recalled S.No #${activeSerialNo})`
                    : `(Next S.No #${activeSerialNo})`}
                </h2>
                <p className="text-xs text-slate-500">
                  Enter 1st weight, 2nd weight, or both — save &amp; print immediately anytime
                </p>
              </div>
              <button
                type="button"
                onClick={handleClearForm}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="vehicle-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Vehicle Number · گاڑی نمبر
                </label>
                <input
                  id="vehicle-input"
                  type="text"
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                  placeholder="e.g. AHK1234"
                  className="w-full px-3 py-2 text-sm font-semibold uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="fee-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Weighing Fee (Rs) · فیس
                </label>
                <input
                  id="fee-input"
                  type="number"
                  min={0}
                  value={fee}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '' || Number(val) >= 0) {
                      setFee(val);
                    }
                  }}
                  placeholder="0"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="customer-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Customer / Party · پارٹی نام
                </label>
                <input
                  id="customer-input"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. بسم اللہ رائس ملز"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label htmlFor="product-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Product / Commodity · جنس
                </label>
                <input
                  id="product-input"
                  type="text"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="e.g. گندم / Wheat"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>

            {/* Weight Capture Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label htmlFor="first-weight-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  1st Weight (Kg) · پہلا وزن
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="first-weight-input"
                    type="number"
                    min={0}
                    value={firstWeight}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFirstWeight(val);
                      if (val && Number(val) > 0 && !firstWeightTime) {
                        setFirstWeightTime(formatTicketTime(new Date()));
                      } else if (!val || Number(val) <= 0) {
                        setFirstWeightTime('');
                      }
                    }}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm font-mono font-semibold border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setFirstWeight(String(liveWeight));
                      setFirstWeightTime(formatTicketTime(new Date()));
                    }}
                    aria-label="Capture 1st Weight"
                    title="Capture live scale weight into 1st Weight"
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>Capture</span>
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="second-weight-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  2nd Weight (Kg) · دوسرا وزن
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="second-weight-input"
                    type="number"
                    min={0}
                    value={secondWeight}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSecondWeight(val);
                      if (val && Number(val) > 0 && !secondWeightTime) {
                        setSecondWeightTime(formatTicketTime(new Date()));
                      } else if (!val || Number(val) <= 0) {
                        setSecondWeightTime('');
                      }
                    }}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm font-mono font-semibold border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSecondWeight(String(liveWeight));
                      setSecondWeightTime(formatTicketTime(new Date()));
                    }}
                    aria-label="Capture 2nd Weight"
                    title="Capture live scale weight into 2nd Weight"
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>Capture</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Auto-Computed Net Weight & Maunds Strip */}
            <div className="grid grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <div className="text-[11px] font-medium text-slate-500">صافی وزن · Net Weight</div>
                <div data-testid="computed-net-weight" className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {hasBothWeights ? (
                    <>
                      {netWeight.toLocaleString()} <span className="text-xs font-normal text-slate-500">Kg</span>
                    </>
                  ) : (
                    '—'
                  )}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500">Maunds @40 Kg</div>
                <div data-testid="computed-maunds-40" className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {maunds40}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500">Maunds @37.324 Kg</div>
                <div data-testid="computed-maunds-37324" className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {maunds37324}
                </div>
              </div>
            </div>

            {formError && (
              <div role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </div>
            )}

            {statusMessage && (
              <div className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{statusMessage}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {!activeTicketId && (
                <button
                  type="button"
                  onClick={handleSaveFirstWeight}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                >
                  <Save className="w-4 h-4" />
                  <span>Save 1st Weight</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleCompleteTicket('pdf')}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 border border-slate-900 bg-white hover:bg-slate-100 text-slate-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                <FileDown className="w-4 h-4" />
                <span>{activeTicketId ? 'Update & PDF' : 'Save & PDF'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleCompleteTicket('print')}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>
                  {activeTicketId
                    ? 'Update & Print'
                    : hasBothWeights
                    ? 'Complete & Print'
                    : 'Save & Print'}
                </span>
              </button>
            </div>
          </section>

          {/* Pending Vehicles Awaiting 2nd Weight */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Pending Vehicles ({pendingVehicles.length})
                </h3>
              </div>
              <span className="text-xs text-slate-500">Click to recall for 2nd weight</span>
            </div>

            {pendingVehicles.length === 0 ? (
              <div className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                No vehicles waiting for 2nd weight.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {pendingVehicles.map((p) => (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${
                      activePendingId === p.id ? 'bg-amber-50' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        #{p.serialNo} · {p.vehicleNumber}{' '}
                        <span className="font-normal text-slate-500">· {p.customerName}</span>
                      </div>
                      <div className="text-slate-500 mt-0.5 tabular-nums">
                        1st Weight: <span className="font-mono font-semibold text-slate-800">{p.firstWeight.toLocaleString()} Kg</span> · {p.dateStr} {p.timeStr}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRecallPending(p)}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-md whitespace-nowrap shrink-0"
                    >
                      Recall
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Real-Time Printed Receipt Preview */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Live Receipt Slip Preview</h2>
              <p className="text-xs text-slate-500">
                Paper: {settings.paperSize ?? 'A4'} ·{' '}
                {window.electronAPI?.silentPrint ? 'Electron Silent Print Ready' : 'Browser Print Ready'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onSavePdf(previewSlipData)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Save as PDF</span>
              </button>
              <button
                type="button"
                onClick={() => onPrintSlip(previewSlipData, undefined, executeSlipPrint)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Test Print</span>
              </button>
            </div>
          </div>

          <PrinterSelectorBar
            settings={settings}
            printers={printers}
            onChange={onChangePrinterSettings}
            onRefreshPrinters={onRefreshPrinters}
          />

          <div className="overflow-x-auto bg-slate-100 border border-slate-200 rounded-lg p-3 flex justify-center">
            <div className="shadow-md border border-slate-300 bg-white shrink-0">
              <ReceiptSlip data={previewSlipData} settings={settings} />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
