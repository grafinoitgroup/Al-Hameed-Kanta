import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Calendar,
  Clock,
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
  formatManKg,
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

type AnalyticsTab = 'hour' | 'date' | 'month';
type AnalyticsBarMetric = 'revenue' | 'weight' | 'slips';

interface SalesBucket {
  key: string;
  label: string;
  subLabel?: string;
  slipCount: number;
  totalRevenue: number;
  totalNetWeight: number;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function getLastDayOfMonth(ym: string): string {
  const match = ym.match(/^(\d{4})-(\d{2})$/);
  if (!match) return '';
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return '';
  const lastDay = new Date(year, month, 0).getDate();
  return `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`;
}

function normalizeTicketIsoDate(t: TicketRecord): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(t.isoDate ?? '')) {
    return t.isoDate;
  }
  const slashMatch = (t.dateStr ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const mm = slashMatch[1].padStart(2, '0');
    const dd = slashMatch[2].padStart(2, '0');
    return `${slashMatch[3]}-${mm}-${dd}`;
  }
  const parsed = new Date(t.createdAt || t.updatedAt || '');
  if (!Number.isNaN(parsed.getTime())) {
    return formatIsoDate(parsed);
  }
  return '';
}

function parseTicketHour24(t: TicketRecord): number | null {
  const candidates = [t.secondWeightTime, t.timeStr, t.firstWeightTime];
  for (const candidate of candidates) {
    const raw = (candidate ?? '').trim();
    if (!raw) continue;

    const match12 = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
    if (match12) {
      let hour = Number.parseInt(match12[1], 10);
      const period = match12[3].toUpperCase();
      if (hour >= 1 && hour <= 12) {
        if (period === 'AM') {
          hour = hour === 12 ? 0 : hour;
        } else {
          hour = hour === 12 ? 12 : hour + 12;
        }
        return hour;
      }
    }

    const match24 = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (match24) {
      const hour = Number.parseInt(match24[1], 10);
      if (hour >= 0 && hour <= 23) {
        return hour;
      }
    }
  }

  const fallbackDate = new Date(t.updatedAt || t.createdAt || '');
  if (!Number.isNaN(fallbackDate.getTime())) {
    const pktDate = new Date(fallbackDate.getTime() + 5 * 60 * 60 * 1000);
    return pktDate.getUTCHours();
  }
  return null;
}

function formatHourSlot(hour24: number): string {
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${String(hour12).padStart(2, '0')}:00 ${period}`;
}

function formatDisplayIsoDate(iso: string): { primary: string; secondary: string } {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return { primary: iso, secondary: '' };
  const year = Number.parseInt(match[1], 10);
  const monthIdx = Number.parseInt(match[2], 10) - 1;
  const day = Number.parseInt(match[3], 10);
  const dt = new Date(year, monthIdx, day);
  const weekday = WEEKDAY_SHORT[dt.getDay()] ?? '';
  return {
    primary: `${String(day).padStart(2, '0')} ${MONTH_SHORT[monthIdx] ?? match[2]} ${year}`,
    secondary: `${weekday} · ${match[2]}/${match[3]}/${year}`,
  };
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

  const todayIso = formatIsoDate(new Date());
  const currentMonth = todayIso.slice(0, 7);
  const currentYear = todayIso.slice(0, 4);

  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>('hour');
  const [analyticsDate, setAnalyticsDate] = useState<string>(todayIso);
  const [analyticsMonth, setAnalyticsMonth] = useState<string>(currentMonth);
  const [analyticsRangeFrom, setAnalyticsRangeFrom] = useState<string>(`${currentMonth}-01`);
  const [analyticsRangeTo, setAnalyticsRangeTo] = useState<string>(() =>
    getLastDayOfMonth(currentMonth)
  );
  const [analyticsYear, setAnalyticsYear] = useState<string>(currentYear);
  const [barMetric, setBarMetric] = useState<AnalyticsBarMetric>('revenue');
  const [activeMobileSection, setActiveMobileSection] = useState<'overview' | 'analytics' | 'ledger'>('overview');

  const scrollToMobileSection = (
    sectionId: string,
    tabKey: 'overview' | 'analytics' | 'ledger'
  ) => {
    setActiveMobileSection(tabKey);
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const availableYears = useMemo(() => {
    const yearSet = new Set<string>([currentYear]);
    for (const t of tickets) {
      const iso = normalizeTicketIsoDate(t);
      if (/^\d{4}/.test(iso)) {
        yearSet.add(iso.slice(0, 4));
      }
    }
    return Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  }, [tickets, currentYear]);

  const hourlyBuckets = useMemo<SalesBucket[]>(() => {
    const map = new Map<number, { slipCount: number; totalRevenue: number; totalNetWeight: number }>();
    for (const t of tickets) {
      if (normalizeTicketIsoDate(t) !== analyticsDate) continue;
      const hour = parseTicketHour24(t);
      if (hour === null) continue;
      const prev = map.get(hour) ?? { slipCount: 0, totalRevenue: 0, totalNetWeight: 0 };
      prev.slipCount += 1;
      prev.totalRevenue += Number.isFinite(t.fee) ? t.fee : 0;
      prev.totalNetWeight += Number.isFinite(t.netWeight) ? t.netWeight : 0;
      map.set(hour, prev);
    }

    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([hour, agg]) => ({
        key: String(hour).padStart(2, '0'),
        label: formatHourSlot(hour),
        subLabel: `${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59`,
        slipCount: agg.slipCount,
        totalRevenue: Math.round(agg.totalRevenue),
        totalNetWeight: Math.round(agg.totalNetWeight),
      }));
  }, [tickets, analyticsDate]);

  const dailyBuckets = useMemo<SalesBucket[]>(() => {
    const map = new Map<string, { slipCount: number; totalRevenue: number; totalNetWeight: number }>();
    for (const t of tickets) {
      const iso = normalizeTicketIsoDate(t);
      if (!iso) continue;
      if (analyticsRangeFrom && iso < analyticsRangeFrom) continue;
      if (analyticsRangeTo && iso > analyticsRangeTo) continue;
      const prev = map.get(iso) ?? { slipCount: 0, totalRevenue: 0, totalNetWeight: 0 };
      prev.slipCount += 1;
      prev.totalRevenue += Number.isFinite(t.fee) ? t.fee : 0;
      prev.totalNetWeight += Number.isFinite(t.netWeight) ? t.netWeight : 0;
      map.set(iso, prev);
    }

    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([iso, agg]) => {
        const display = formatDisplayIsoDate(iso);
        return {
          key: iso,
          label: display.primary,
          subLabel: display.secondary,
          slipCount: agg.slipCount,
          totalRevenue: Math.round(agg.totalRevenue),
          totalNetWeight: Math.round(agg.totalNetWeight),
        };
      });
  }, [tickets, analyticsRangeFrom, analyticsRangeTo]);

  const monthlyBuckets = useMemo<SalesBucket[]>(() => {
    const map = new Map<number, { slipCount: number; totalRevenue: number; totalNetWeight: number }>();
    for (let m = 0; m < 12; m += 1) {
      map.set(m, { slipCount: 0, totalRevenue: 0, totalNetWeight: 0 });
    }
    const yearPrefix = `${analyticsYear}-`;
    for (const t of tickets) {
      const iso = normalizeTicketIsoDate(t);
      if (!iso.startsWith(yearPrefix)) continue;
      const monthIdx = Number.parseInt(iso.slice(5, 7), 10) - 1;
      if (monthIdx < 0 || monthIdx > 11) continue;
      const prev = map.get(monthIdx)!;
      prev.slipCount += 1;
      prev.totalRevenue += Number.isFinite(t.fee) ? t.fee : 0;
      prev.totalNetWeight += Number.isFinite(t.netWeight) ? t.netWeight : 0;
    }

    return Array.from(map.entries()).map(([monthIdx, agg]) => ({
      key: `${analyticsYear}-${String(monthIdx + 1).padStart(2, '0')}`,
      label: MONTH_NAMES[monthIdx],
      subLabel: `${MONTH_SHORT[monthIdx]} ${analyticsYear}`,
      slipCount: agg.slipCount,
      totalRevenue: Math.round(agg.totalRevenue),
      totalNetWeight: Math.round(agg.totalNetWeight),
    }));
  }, [tickets, analyticsYear]);

  const activeBuckets =
    analyticsTab === 'hour'
      ? hourlyBuckets
      : analyticsTab === 'date'
      ? dailyBuckets
      : monthlyBuckets;

  const analyticsTotals = useMemo(
    () =>
      activeBuckets.reduce(
        (acc, b) => {
          acc.slipCount += b.slipCount;
          acc.totalRevenue += b.totalRevenue;
          acc.totalNetWeight += b.totalNetWeight;
          return acc;
        },
        { slipCount: 0, totalRevenue: 0, totalNetWeight: 0 }
      ),
    [activeBuckets]
  );

  const maxBarValue = useMemo(() => {
    let maxVal = 0;
    for (const b of activeBuckets) {
      const v =
        barMetric === 'revenue'
          ? b.totalRevenue
          : barMetric === 'weight'
          ? b.totalNetWeight
          : b.slipCount;
      if (v > maxVal) maxVal = v;
    }
    return maxVal > 0 ? maxVal : 1;
  }, [activeBuckets, barMetric]);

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
    <div className="space-y-4 sm:space-y-6 overflow-x-hidden min-w-0">
      {/* Mobile Sticky Section Navigation */}
      <nav
        aria-label="Owner Dashboard Sections"
        className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur border-b border-slate-200 -mx-3 px-3 py-2 md:hidden"
      >
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => scrollToMobileSection('owner-section-overview', 'overview')}
            className={`min-h-[44px] px-2 py-1.5 text-xs font-semibold rounded-lg text-center transition-colors ${
              activeMobileSection === 'overview'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            Overview &amp; KPIs
          </button>
          <button
            type="button"
            onClick={() => scrollToMobileSection('owner-section-analytics', 'analytics')}
            className={`min-h-[44px] px-2 py-1.5 text-xs font-semibold rounded-lg text-center transition-colors ${
              activeMobileSection === 'analytics'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            Sales Analytics
          </button>
          <button
            type="button"
            onClick={() => scrollToMobileSection('owner-section-ledger', 'ledger')}
            className={`min-h-[44px] px-2 py-1.5 text-xs font-semibold rounded-lg text-center transition-colors ${
              activeMobileSection === 'ledger'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            Slips Ledger
          </button>
        </div>
      </nav>

      {/* Overview & KPIs */}
      <div id="owner-section-overview" className="scroll-mt-16 space-y-3">
        {/* Mobile 2x2 KPI Grid */}
        <section aria-label="Mobile KPI Summary" className="grid grid-cols-2 gap-3 md:hidden">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 min-w-0">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center justify-between gap-1">
              <span>Total Cash</span>
              <span className="font-urdu text-[11px] text-slate-600 leading-[1.6]" dir="rtl">
                کل وصول رقم
              </span>
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums truncate">
              {filteredStats.totalCash.toLocaleString()}{' '}
              <span className="text-[11px] font-semibold text-slate-500">Rs</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums truncate">
              Today: {stats.dailyCash.toLocaleString()} Rs
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 min-w-0">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center justify-between gap-1">
              <span>Vehicles / Slips</span>
              <span className="font-urdu text-[11px] text-slate-600 leading-[1.6]" dir="rtl">
                کل گاڑیاں
              </span>
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {filteredStats.totalSlips.toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums truncate">
              Today: {stats.dailyTickets} · Mo: {stats.monthlyTickets}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 min-w-0">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center justify-between gap-1">
              <span>Net Weight</span>
              <span className="font-urdu text-[11px] text-slate-600 leading-[1.6]" dir="rtl">
                صافی وزن
              </span>
            </div>
            <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums truncate">
              {filteredStats.totalNetKg.toLocaleString()}{' '}
              <span className="text-[11px] font-semibold text-slate-500">Kg</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums truncate">
              Mo Cash: {stats.monthlyCash.toLocaleString()} Rs
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 min-w-0">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center justify-between gap-1">
              <span>Maunds @40 Kg</span>
              <span className="font-urdu text-[11px] text-slate-600 leading-[1.6]" dir="rtl">
                کل من
              </span>
            </div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums leading-snug">
              {formatManKg(filteredStats.totalNetKg, 40)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums truncate">
              @37.324: {formatManKg(filteredStats.totalNetKg, 37.324)}
            </div>
          </div>
        </section>

        {/* Mobile Full-Width Daily Closing Report CTA */}
        <button
          type="button"
          onClick={handlePrintDailyClosingReport}
          className="md:hidden w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold border border-slate-300 rounded-xl bg-white hover:bg-slate-50 text-slate-900 shadow-xs"
        >
          <Printer className="w-4 h-4 shrink-0" />
          <span>Print / Download Daily Closing Report</span>
          <span className="font-urdu text-xs leading-[1.6]" dir="rtl">
            (روزنامچہ کلوزنگ)
          </span>
        </button>

        {/* Desktop 4-Column Financial & Tonnage KPI Strip */}
        <section className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-4">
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
              {formatManKg(filteredStats.totalNetKg, 40)} @40 Kg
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
      </div>

      {/* Sales Analytics (سیلز رپورٹ) */}
      <section
        id="owner-section-analytics"
        aria-label="Sales Analytics"
        className="scroll-mt-16 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 min-w-0"
      >
        {/* Header & 3 Switchable Tabs */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <span>Sales Analytics</span>
                  <span className="font-urdu text-sm font-bold text-slate-600 leading-[1.8]" dir="rtl">
                    (سیلز رپورٹ)
                  </span>
                </h2>
                <p className="text-xs text-slate-500">
                  Live offline &amp; cloud-synced breakdown of completed slips, net weight, and revenue
                </p>
              </div>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Sales Analytics Granularity"
            className="grid grid-cols-3 md:inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg w-full md:w-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={analyticsTab === 'hour'}
              onClick={() => setAnalyticsTab('hour')}
              className={`min-h-[44px] md:min-h-0 inline-flex flex-col md:flex-row items-center justify-center gap-0.5 md:gap-1.5 px-2 md:px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                analyticsTab === 'hour'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                <span>By Hour</span>
              </span>
              <span className="font-urdu text-[11px] leading-[1.4]" dir="rtl">
                فی گھنٹہ
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={analyticsTab === 'date'}
              onClick={() => setAnalyticsTab('date')}
              className={`min-h-[44px] md:min-h-0 inline-flex flex-col md:flex-row items-center justify-center gap-0.5 md:gap-1.5 px-2 md:px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                analyticsTab === 'date'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                <span>By Date</span>
              </span>
              <span className="font-urdu text-[11px] leading-[1.4]" dir="rtl">
                روزانہ
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={analyticsTab === 'month'}
              onClick={() => setAnalyticsTab('month')}
              className={`min-h-[44px] md:min-h-0 inline-flex flex-col md:flex-row items-center justify-center gap-0.5 md:gap-1.5 px-2 md:px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                analyticsTab === 'month'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <BarChart3 className="w-3.5 h-3.5" />
                <span>By Month</span>
              </span>
              <span className="font-urdu text-[11px] leading-[1.4]" dir="rtl">
                ماہانہ
              </span>
            </button>
          </div>
        </div>

        {/* Contextual Filter Row + Visual Metric Selector */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-2.5 w-full md:w-auto">
            {analyticsTab === 'hour' && (
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <label htmlFor="analytics-hour-date" className="text-xs font-semibold text-slate-700">
                  Date:
                </label>
                <input
                  id="analytics-hour-date"
                  type="date"
                  value={analyticsDate}
                  onChange={(e) => setAnalyticsDate(e.target.value)}
                  className="min-h-[44px] md:min-h-0 flex-1 sm:flex-none px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                {analyticsDate !== todayIso && (
                  <button
                    type="button"
                    onClick={() => setAnalyticsDate(todayIso)}
                    className="min-h-[44px] md:min-h-0 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-300 rounded-md bg-white hover:bg-slate-100"
                  >
                    Today
                  </button>
                )}
              </div>
            )}

            {analyticsTab === 'date' && (
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2 w-full sm:w-auto">
                <div className="flex items-center gap-2">
                  <label htmlFor="analytics-month-filter" className="text-xs font-semibold text-slate-700 w-12 sm:w-auto">
                    Month:
                  </label>
                  <input
                    id="analytics-month-filter"
                    type="month"
                    value={analyticsMonth}
                    onChange={(e) => {
                      const nextMonth = e.target.value;
                      setAnalyticsMonth(nextMonth);
                      if (nextMonth) {
                        setAnalyticsRangeFrom(`${nextMonth}-01`);
                        setAnalyticsRangeTo(getLastDayOfMonth(nextMonth));
                      }
                    }}
                    className="min-h-[44px] md:min-h-0 flex-1 sm:flex-none px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
                <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                  |
                </span>
                <div className="flex items-center gap-2">
                  <label htmlFor="analytics-range-from" className="text-xs font-medium text-slate-600 w-12 sm:w-auto">
                    From
                  </label>
                  <input
                    id="analytics-range-from"
                    type="date"
                    value={analyticsRangeFrom}
                    onChange={(e) => {
                      setAnalyticsRangeFrom(e.target.value);
                      if (e.target.value) setAnalyticsMonth('');
                    }}
                    className="min-h-[44px] md:min-h-0 flex-1 sm:flex-none px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="analytics-range-to" className="text-xs font-medium text-slate-600 w-12 sm:w-auto">
                    To
                  </label>
                  <input
                    id="analytics-range-to"
                    type="date"
                    value={analyticsRangeTo}
                    onChange={(e) => {
                      setAnalyticsRangeTo(e.target.value);
                      if (e.target.value) setAnalyticsMonth('');
                    }}
                    className="min-h-[44px] md:min-h-0 flex-1 sm:flex-none px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
                {(analyticsMonth !== currentMonth ||
                  analyticsRangeFrom !== `${currentMonth}-01` ||
                  analyticsRangeTo !== getLastDayOfMonth(currentMonth)) && (
                  <button
                    type="button"
                    onClick={() => {
                      setAnalyticsMonth(currentMonth);
                      setAnalyticsRangeFrom(`${currentMonth}-01`);
                      setAnalyticsRangeTo(getLastDayOfMonth(currentMonth));
                    }}
                    className="min-h-[44px] md:min-h-0 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-300 rounded-md bg-white hover:bg-slate-100"
                  >
                    Current Month
                  </button>
                )}
              </div>
            )}

            {analyticsTab === 'month' && (
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <label htmlFor="analytics-year-select" className="text-xs font-semibold text-slate-700">
                  Year:
                </label>
                <select
                  id="analytics-year-select"
                  value={analyticsYear}
                  onChange={(e) => setAnalyticsYear(e.target.value)}
                  className="min-h-[44px] md:min-h-0 flex-1 sm:flex-none px-2.5 py-1.5 text-xs font-mono font-semibold border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
                {analyticsYear !== currentYear && (
                  <button
                    type="button"
                    onClick={() => setAnalyticsYear(currentYear)}
                    className="min-h-[44px] md:min-h-0 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-300 rounded-md bg-white hover:bg-slate-100"
                  >
                    Current Year
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs w-full md:w-auto">
            <span className="text-slate-500 font-medium mr-1">Bar Metric:</span>
            {(
              [
                { id: 'revenue', label: 'Revenue (Rs)' },
                { id: 'weight', label: 'Net Weight (Kg)' },
                { id: 'slips', label: 'Slips' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBarMetric(opt.id)}
                className={`min-h-[40px] md:min-h-0 px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
                  barMetric === opt.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Mobile Stacked Sales Analytics Cards (Zero Horizontal Scroll) */}
        <div className="block md:hidden space-y-2.5">
          <div className="bg-slate-900 text-white rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <div className="text-[11px] text-slate-300">
                Total ({activeBuckets.filter((b) => b.slipCount > 0).length}{' '}
                {analyticsTab === 'hour'
                  ? 'active hrs'
                  : analyticsTab === 'date'
                  ? 'active days'
                  : 'active mos'}
                )
              </div>
              <div className="font-mono font-bold text-sm tabular-nums">
                {analyticsTotals.totalRevenue.toLocaleString()} Rs
              </div>
            </div>
            <div className="text-right font-mono tabular-nums">
              <div className="font-semibold">{analyticsTotals.slipCount.toLocaleString()} slips</div>
              <div className="text-[11px] text-slate-300">
                {analyticsTotals.totalNetWeight.toLocaleString()} Kg
              </div>
            </div>
          </div>

          {activeBuckets.length === 0 ? (
            <div className="py-8 px-4 text-center text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
              {analyticsTab === 'hour'
                ? `No completed slips found for ${analyticsDate}.`
                : 'No completed slips match the selected date range.'}
            </div>
          ) : (
            activeBuckets.map((bucket) => {
              const revenueShare =
                analyticsTotals.totalRevenue > 0
                  ? Math.round((bucket.totalRevenue / analyticsTotals.totalRevenue) * 100)
                  : 0;
              const metricVal =
                barMetric === 'revenue'
                  ? bucket.totalRevenue
                  : barMetric === 'weight'
                  ? bucket.totalNetWeight
                  : bucket.slipCount;
              const pct = metricVal > 0 ? Math.max(3, Math.round((metricVal / maxBarValue) * 100)) : 0;
              const isMuted = bucket.slipCount === 0;

              return (
                <div
                  key={bucket.key}
                  className={`border border-slate-200 rounded-lg p-3 space-y-2 ${
                    isMuted ? 'bg-slate-50/50 text-slate-400' : 'bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className={`text-xs font-bold ${isMuted ? 'text-slate-400' : 'text-slate-900'}`}>
                        {bucket.label}
                      </div>
                      {bucket.subLabel && (
                        <div className="text-[10px] font-mono text-slate-400">{bucket.subLabel}</div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-mono font-bold tabular-nums ${
                          isMuted ? 'text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {bucket.totalRevenue.toLocaleString()} Rs
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                        {bucket.slipCount.toLocaleString()} {bucket.slipCount === 1 ? 'slip' : 'slips'}
                      </div>
                    </div>
                  </div>

                  <div className="h-2 w-full bg-slate-200/80 rounded-sm overflow-hidden">
                    <div
                      className={`h-full rounded-sm ${
                        barMetric === 'revenue'
                          ? 'bg-slate-900'
                          : barMetric === 'weight'
                          ? 'bg-emerald-600'
                          : 'bg-sky-600'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                    <span>Net: {bucket.totalNetWeight.toLocaleString()} Kg</span>
                    <span>Share: {revenueShare}%</span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Summary Table + Tailwind Horizontal Bar Visuals */}
        <div className="hidden md:grid md:grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Clean Summary Table */}
          <div className="xl:col-span-7 overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2 px-3">
                    {analyticsTab === 'hour'
                      ? 'Hour Slot'
                      : analyticsTab === 'date'
                      ? 'Date'
                      : 'Month'}
                  </th>
                  <th className="py-2 px-3 text-right">Slips</th>
                  <th className="py-2 px-3 text-right">Net Weight (Kg)</th>
                  <th className="py-2 px-3 text-right">Revenue (Rs)</th>
                  <th className="py-2 px-3 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeBuckets.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      {analyticsTab === 'hour'
                        ? `No completed slips found for ${analyticsDate}.`
                        : 'No completed slips match the selected date range.'}
                    </td>
                  </tr>
                ) : (
                  activeBuckets.map((bucket) => {
                    const revenueShare =
                      analyticsTotals.totalRevenue > 0
                        ? Math.round((bucket.totalRevenue / analyticsTotals.totalRevenue) * 100)
                        : 0;
                    const isMuted = bucket.slipCount === 0;
                    return (
                      <tr
                        key={bucket.key}
                        className={isMuted ? 'text-slate-400 bg-slate-50/40' : 'hover:bg-slate-50'}
                      >
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              isMuted ? 'text-slate-400' : 'text-slate-900'
                            }`}
                          >
                            {bucket.label}
                          </span>
                          {bucket.subLabel && (
                            <span className="ml-2 text-[10px] font-mono text-slate-400">
                              {bucket.subLabel}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                          {bucket.slipCount.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {bucket.totalNetWeight.toLocaleString()}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                            isMuted ? 'text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {bucket.totalRevenue.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                          {revenueShare}%
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                <tr className="bg-slate-900 text-white font-semibold border-t border-slate-200">
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    Total ({activeBuckets.filter((b) => b.slipCount > 0).length}{' '}
                    {analyticsTab === 'hour'
                      ? 'active hrs'
                      : analyticsTab === 'date'
                      ? 'active days'
                      : 'active mos'}
                    )
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {analyticsTotals.slipCount.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {analyticsTotals.totalNetWeight.toLocaleString()} Kg
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {analyticsTotals.totalRevenue.toLocaleString()} Rs
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {analyticsTotals.totalRevenue > 0 ? '100%' : '0%'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Tailwind Horizontal Progress / Bar Visuals */}
          <div className="xl:col-span-5 border border-slate-200 rounded-lg p-3.5 bg-slate-50/60 space-y-2.5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="text-xs font-bold text-slate-800">
                {barMetric === 'revenue'
                  ? 'Revenue Distribution (Rs)'
                  : barMetric === 'weight'
                  ? 'Net Weight Distribution (Kg)'
                  : 'Slip Volume Distribution'}
              </span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                Total:{' '}
                {barMetric === 'revenue'
                  ? `${analyticsTotals.totalRevenue.toLocaleString()} Rs`
                  : barMetric === 'weight'
                  ? `${analyticsTotals.totalNetWeight.toLocaleString()} Kg`
                  : `${analyticsTotals.slipCount.toLocaleString()} slips`}
              </span>
            </div>

            {activeBuckets.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No visual breakdown available for empty period.
              </div>
            ) : (
              <div className="space-y-2">
                {activeBuckets.map((bucket) => {
                  const val =
                    barMetric === 'revenue'
                      ? bucket.totalRevenue
                      : barMetric === 'weight'
                      ? bucket.totalNetWeight
                      : bucket.slipCount;
                  const pct = val > 0 ? Math.max(3, Math.round((val / maxBarValue) * 100)) : 0;
                  const valueLabel =
                    barMetric === 'revenue'
                      ? `${bucket.totalRevenue.toLocaleString()} Rs`
                      : barMetric === 'weight'
                      ? `${bucket.totalNetWeight.toLocaleString()} Kg`
                      : `${bucket.slipCount} ${bucket.slipCount === 1 ? 'slip' : 'slips'}`;

                  return (
                    <div key={bucket.key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span
                          className={`font-medium truncate pr-2 ${
                            val === 0 ? 'text-slate-400' : 'text-slate-700'
                          }`}
                        >
                          {bucket.label}
                        </span>
                        <span
                          className={`font-mono tabular-nums font-semibold shrink-0 ${
                            val === 0 ? 'text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {valueLabel}
                        </span>
                      </div>
                      <div className="h-2 w-full bg-slate-200/80 rounded-sm overflow-hidden">
                        <div
                          className={`h-full rounded-sm ${
                            barMetric === 'revenue'
                              ? 'bg-slate-900'
                              : barMetric === 'weight'
                              ? 'bg-emerald-600'
                              : 'bg-sky-600'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Search, Date Filter & Action Bar + Slips Ledger */}
      <section
        id="owner-section-ledger"
        className="scroll-mt-16 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 min-w-0"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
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
                className="w-full min-h-[44px] md:min-h-0 pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
              <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                <label htmlFor="owner-date-from" className="text-xs font-medium text-slate-600">
                  From
                </label>
                <input
                  id="owner-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full sm:w-auto min-h-[44px] md:min-h-0 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                <label htmlFor="owner-date-to" className="text-xs font-medium text-slate-600">
                  To
                </label>
                <input
                  id="owner-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full sm:w-auto min-h-[44px] md:min-h-0 px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              {(dateFrom || dateTo || search) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="col-span-2 sm:col-span-1 min-h-[44px] md:min-h-0 px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 underline text-left sm:text-center"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0 w-full lg:w-auto">
            <button
              type="button"
              onClick={handlePrintDailyClosingReport}
              className="hidden md:inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Daily Closing Report</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[44px] md:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="min-h-[44px] md:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white whitespace-nowrap"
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

        {/* Mobile Slips Ledger Card List */}
        <div className="block md:hidden space-y-3">
          {filtered.length === 0 ? (
            <div className="py-8 px-4 text-center text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
              No ledger records match the active filter.
            </div>
          ) : (
            filtered.map((t) => (
              <article
                key={t.id}
                className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-3 shadow-2xs"
              >
                {/* Card Top Row: S.No, Vehicle No, Sync Badge, Fee */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-slate-500 tabular-nums">
                        #{t.serialNo}
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {t.vehicleNumber}
                      </span>
                      {t.syncStatus === 'synced' ? (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                          Synced
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-semibold">
                          Pending
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                      {t.dateStr} · {t.timeStr}
                    </div>
                  </div>
                  <div className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-mono text-xs font-bold tabular-nums shrink-0">
                    {t.fee} Rs
                  </div>
                </div>

                {/* Card Middle Row: Party Name & Commodity */}
                <div className="grid grid-cols-2 gap-2 text-xs border-t border-slate-100 pt-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500 flex items-center gap-1">
                      <span>Party</span>
                      <span className="font-urdu leading-[1.4]" dir="rtl">
                        پارٹی نام
                      </span>
                    </div>
                    <div className="font-semibold text-slate-800 truncate">{t.customerName}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500 flex items-center gap-1">
                      <span>Commodity</span>
                      <span className="font-urdu leading-[1.4]" dir="rtl">
                        جنس
                      </span>
                    </div>
                    <div className="font-semibold text-slate-700 truncate">{t.productName}</div>
                  </div>
                </div>

                {/* Card Weight Strip */}
                <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-500 font-medium">1st Wt</div>
                    <div className="font-mono font-semibold text-slate-800">
                      {t.firstWeight.toLocaleString()} Kg
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {t.firstWeightTime || t.timeStr}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-medium">2nd Wt</div>
                    <div className="font-mono font-semibold text-slate-800">
                      {t.secondWeight.toLocaleString()} Kg
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {t.secondWeightTime || t.timeStr}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-medium">Net Wt</div>
                    <div className="font-mono font-bold text-slate-900">
                      {t.netWeight.toLocaleString()} Kg
                    </div>
                    <div className="text-[10px] font-mono text-slate-600 truncate">
                      {t.firstWeight > 0 && t.secondWeight > 0
                        ? formatManKg(t.netWeight, 40)
                        : '—'}
                    </div>
                  </div>
                </div>

                {/* Card Bottom Touch Actions */}
                <div
                  className={`grid gap-2 ${
                    role === 'super_admin' && onDeleteTicket ? 'grid-cols-2' : 'grid-cols-3'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onReprint(t)}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>View / Print</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSavePdf(t)}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-slate-800"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(t)}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-slate-800"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  {role === 'super_admin' && onDeleteTicket && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(t)}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-red-200 rounded-lg bg-red-50 hover:bg-red-100 text-red-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </div>

        {/* Desktop High-Density Ledger Table */}
        <div className="hidden md:block w-full overflow-x-auto border border-slate-200 rounded-lg">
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
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {t.firstWeight > 0 && t.secondWeight > 0
                        ? formatManKg(t.netWeight, 40)
                        : '—'}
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
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editor.isNew ? `Add Manual Entry (S.No #${editor.serialNo})` : `Edit Entry (S.No #${editor.serialNo})`}
              </h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setEditor(null)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditor} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-lg uppercase"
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
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-customer" className="block text-xs font-semibold text-slate-700 mb-1">
                    Customer
                  </label>
                  <input
                    id="edit-customer"
                    type="text"
                    value={editor.customerName}
                    onChange={(e) => setEditor({ ...editor, customerName: e.target.value })}
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-lg"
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
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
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
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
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
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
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

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditor(null)}
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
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
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              Delete Slip #{deleteTarget.serialNo}?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will permanently remove vehicle{' '}
              <span className="font-semibold text-slate-900">{deleteTarget.vehicleNumber}</span>{' '}
              ({deleteTarget.customerName} · Net {deleteTarget.netWeight.toLocaleString()} Kg) from
              the local ledger and queue deletion in Cloud Firestore.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isDeletingTicket}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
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
                className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg"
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
