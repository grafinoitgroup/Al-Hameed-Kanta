import React, { useEffect, useRef, useState } from 'react';
import type { SilentPrintOptions, StationSettings } from '../types/kanta';
import {
  calculateNetWeight,
  formatManKg,
  formatTime12Hour,
} from '../utils/weighingMath';
import { loadReceiptLayoutPrefs, normalizeReceiptLayoutPrefs } from '../services/storage';

export interface ReceiptSlipData {
  serialNo: number | string;
  vehicleNumber: string;
  customerName: string;
  productName: string;
  firstWeight: number;
  secondWeight: number;
  fee: number;
  dateStr: string;
  timeStr: string;
  firstWeightTime?: string;
  secondWeightTime?: string;
}

export async function printSlipDocument(options?: SilentPrintOptions): Promise<void> {
  if (window.electronAPI?.silentPrint) {
    const savedLayout = loadReceiptLayoutPrefs();
    const resolvedDevice = options?.deviceName ?? options?.printerName ?? '';
    const resolvedLandscape =
      options?.landscape !== undefined
        ? Boolean(options.landscape)
        : savedLayout.orientation === 'landscape';
    await window.electronAPI.silentPrint({
      printerName: resolvedDevice,
      deviceName: resolvedDevice,
      paperSize: options?.paperSize ?? savedLayout.paperSize ?? 'A4',
      landscape: resolvedLandscape,
      receiptWidthMm: options?.receiptWidthMm ?? savedLayout.receiptWidthMm,
      receiptHeightMm: options?.receiptHeightMm ?? savedLayout.receiptHeightMm,
    });
  } else {
    window.print();
  }
}

interface ReceiptSlipProps {
  data: ReceiptSlipData;
  settings: StationSettings;
  className?: string;
}

const scaledFont = (basePx: number): React.CSSProperties => ({
  fontSize: `calc(${basePx}px * var(--receipt-font-scale, 1.2))`,
});

export const ReceiptSlip: React.FC<ReceiptSlipProps> = ({ data, settings, className = '' }) => {
  const hasFirstWeight = Number.isFinite(data.firstWeight) && data.firstWeight > 0;
  const hasSecondWeight = Number.isFinite(data.secondWeight) && data.secondWeight > 0;
  const hasBothWeights = hasFirstWeight && hasSecondWeight;
  const netWeight = hasBothWeights ? calculateNetWeight(data.firstWeight, data.secondWeight) : 0;
  const maunds40 = hasBothWeights ? formatManKg(netWeight, 40) : '—';

  const fallbackLayout = loadReceiptLayoutPrefs();
  const layout = normalizeReceiptLayoutPrefs({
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
  });
  const fontScale = layout.receiptFontScale / 100;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const styleId = 'receipt-dynamic-print-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
    }
    const cssPageSize =
      layout.paperSize === 'Custom' ||
      layout.paperSize === 'Thermal80mm' ||
      layout.paperSize === 'Half-A4'
        ? `${layout.receiptWidthMm}mm ${layout.receiptHeightMm}mm`
        : `${layout.paperSize} ${layout.orientation}`;

    styleEl.textContent = `@media print {
  @page {
    size: ${cssPageSize} !important;
    margin: 0 !important;
  }
  #print-only-portal .receipt-paper,
  #test-print-only-portal .receipt-paper {
    width: ${layout.receiptWidthMm}mm !important;
    min-height: ${layout.receiptHeightMm}mm !important;
    height: ${layout.receiptHeightMm}mm !important;
    padding: ${layout.marginTopMm}mm ${layout.marginRightMm}mm ${layout.marginBottomMm}mm ${layout.marginLeftMm}mm !important;
    margin: 0 !important;
    top: 0 !important;
    left: 0 !important;
    font-size: ${layout.receiptFontScale}% !important;
    zoom: 1 !important;
    page-break-after: avoid !important;
    break-after: avoid !important;
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }
}`;
    // Always ensure our dynamic print style sits last in <head> to override static page defaults
    document.head.appendChild(styleEl);
  }, [
    layout.paperSize,
    layout.orientation,
    layout.receiptWidthMm,
    layout.receiptHeightMm,
    layout.marginTopMm,
    layout.marginRightMm,
    layout.marginBottomMm,
    layout.marginLeftMm,
    layout.receiptFontScale,
  ]);

  const receiptStyle = {
    '--receipt-width-mm': `${layout.receiptWidthMm}mm`,
    '--receipt-height-mm': `${layout.receiptHeightMm}mm`,
    '--receipt-margin-top-mm': `${layout.marginTopMm}mm`,
    '--receipt-margin-right-mm': `${layout.marginRightMm}mm`,
    '--receipt-margin-bottom-mm': `${layout.marginBottomMm}mm`,
    '--receipt-margin-left-mm': `${layout.marginLeftMm}mm`,
    '--receipt-font-scale': String(fontScale),
    width: `${layout.receiptWidthMm}mm`,
    minHeight: `${layout.receiptHeightMm}mm`,
    height: `${layout.receiptHeightMm}mm`,
    padding: `${layout.marginTopMm}mm ${layout.marginRightMm}mm ${layout.marginBottomMm}mm ${layout.marginLeftMm}mm`,
    fontSize: `${layout.receiptFontScale}%`,
    margin: 0,
    boxSizing: 'border-box',
  } as React.CSSProperties;

  return (
    <div
      dir="ltr"
      data-testid="receipt-slip"
      style={receiptStyle}
      className={`receipt-paper bg-white text-black flex flex-col justify-between select-none print:m-0 print:top-0 print:left-0 print:break-after-avoid ${className}`}
    >
      {/* 1. Top Header Row (3-Column Borderless Header) */}
      <div className="grid grid-cols-[0.9fr_1.15fr_1.85fr] items-center gap-2 pb-1.5">
        {/* Left Column: Operator Details */}
        <div className="flex flex-col items-start text-left leading-tight">
          <div
            className="font-urdu font-bold leading-[1.95] text-black"
            style={scaledFont(11)}
            dir="rtl"
          >
            {settings.operatorName}
          </div>
          <div
            className="font-receipt-sans font-bold tracking-tight tabular-nums text-black mb-0.5"
            style={scaledFont(11)}
          >
            {settings.operatorPhone1}
          </div>
          <div
            className="font-urdu font-bold leading-[2.0] text-black"
            style={scaledFont(10)}
            dir="rtl"
          >
            {settings.operatorPhoneLabel}
          </div>
          <div
            className="font-receipt-sans font-bold tracking-tight tabular-nums text-black"
            style={scaledFont(11)}
          >
            {settings.operatorPhone2}
          </div>
        </div>

        {/* Center Column: Heavy Freight Truck Facing Right (Ink-Saver Outline) */}
        <div className="flex flex-col items-center justify-center">
          <div className="relative w-full max-w-[250px] flex items-center justify-center">
            <svg
              viewBox="0 0 280 86"
              className="w-full"
              style={{ height: `calc(64px * (0.75 + 0.25 * var(--receipt-font-scale, 1.2)))` }}
              role="img"
              aria-label="Heavy Freight Truck Capacity 80 Ton"
            >
              {/* Chassis frame */}
              <rect x="8" y="59" width="232" height="5" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />
              {/* Ink-Saver Outlined Trailer Cargo Box */}
              <rect x="10" y="6" width="166" height="52" rx="2" fill="#ffffff" stroke="#000000" strokeWidth="2.5" />
              {/* Trailer vertical ribs subtle highlight */}
              <line x1="16" y1="10" x2="16" y2="54" stroke="#000000" strokeWidth="1" strokeOpacity="0.35" />
              <line x1="170" y1="10" x2="170" y2="54" stroke="#000000" strokeWidth="1" strokeOpacity="0.35" />

              {/* Urdu Capacity Text Inside Outlined Trailer */}
              <text
                x="93"
                y="39"
                textAnchor="middle"
                fill="#000000"
                fontSize="15.5"
                fontWeight="700"
                fontFamily="'Noto Nastaliq Urdu', serif"
                direction="rtl"
              >
                {settings.capacityLabel}
              </text>

              {/* Cab-to-trailer gap & exhaust pipe */}
              <rect x="179" y="14" width="4" height="45" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />
              <rect x="178" y="9" width="6" height="5" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />

              {/* Heavy Truck Cab Facing Right */}
              <path
                d="M186 20 L226 20 L246 38 L266 42 L268 62 L186 62 Z"
                fill="#ffffff"
                stroke="#000000"
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
              {/* Cab Windshield */}
              <path
                d="M196 24 L224 24 L240 38 L196 38 Z"
                fill="#ffffff"
                stroke="#000000"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              {/* Cab side grille & bumper */}
              <rect x="248" y="45" width="16" height="10" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />
              <rect x="262" y="57" width="10" height="6" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />
              {/* Fuel tank */}
              <rect x="148" y="58" width="28" height="10" rx="2" fill="#ffffff" stroke="#000000" strokeWidth="2" />

              {/* Rear Tandem Wheels */}
              <circle cx="36" cy="70" r="12" fill="#ffffff" stroke="#000000" strokeWidth="2.5" />
              <circle cx="36" cy="70" r="4.5" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />
              <circle cx="65" cy="70" r="12" fill="#ffffff" stroke="#000000" strokeWidth="2.5" />
              <circle cx="65" cy="70" r="4.5" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />

              {/* Mid Axle Wheel */}
              <circle cx="122" cy="70" r="12" fill="#ffffff" stroke="#000000" strokeWidth="2.5" />
              <circle cx="122" cy="70" r="4.5" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />

              {/* Front Steer Wheel */}
              <circle cx="222" cy="70" r="12" fill="#ffffff" stroke="#000000" strokeWidth="2.5" />
              <circle cx="222" cy="70" r="4.5" fill="#ffffff" stroke="#000000" strokeWidth="1.75" />

              {/* Ground baseline */}
              <line x1="2" y1="83" x2="276" y2="83" stroke="#000000" strokeWidth="1.5" />
            </svg>
          </div>
        </div>

        {/* Right Column: Title & Address */}
        <div className="flex flex-col items-end text-right">
          <div
            className="font-urdu font-bold leading-[1.85] text-black whitespace-nowrap"
            style={scaledFont(24)}
            dir="rtl"
          >
            {settings.titleUrdu}
          </div>
          <div
            className="font-urdu font-bold leading-[1.95] text-black whitespace-nowrap"
            style={scaledFont(11.5)}
            dir="rtl"
          >
            {settings.addressUrdu}
          </div>
        </div>
      </div>

      {/* Unified Boxed Slip Body (expands cleanly to fill A5 height without broken borders) */}
      <div className="flex flex-col flex-1 my-1.5">
        {/* 2. Party & Product Bar (Full-Width Boxed Row) */}
        <div className="grid grid-cols-2 border-[1.5px] border-black">
          {/* Left Half: Product | dynamic | :جنس */}
          <div className="flex items-center justify-between px-2.5 py-1.5 border-r-[1.5px] border-black min-h-[34px]">
            <span className="font-receipt-sans font-bold shrink-0" style={scaledFont(11)}>
              Product
            </span>
            <span
              className="font-receipt-sans font-bold text-center px-2 truncate"
              style={scaledFont(12)}
              dir="auto"
            >
              {data.productName || '—'}
            </span>
            <span className="font-urdu font-bold shrink-0 leading-[1.8]" style={scaledFont(11)} dir="rtl">
              :جنس
            </span>
          </div>

          {/* Right Half: Customer | dynamic | :پارٹی نام */}
          <div className="flex items-center justify-between px-2.5 py-1.5 min-h-[34px]">
            <span className="font-receipt-sans font-bold shrink-0" style={scaledFont(11)}>
              Customer
            </span>
            <span
              className="font-receipt-sans font-bold text-center px-2 truncate"
              style={scaledFont(12)}
              dir="auto"
            >
              {data.customerName || '—'}
            </span>
            <span className="font-urdu font-bold shrink-0 leading-[1.8]" style={scaledFont(11)} dir="rtl">
              :پارٹی نام
            </span>
          </div>
        </div>

        {/* 3. Main Weighing & Ticket Grid (4 Sections Left to Right, expands to fill A5 body) */}
        <div className="grid grid-cols-[1.08fr_2.22fr_1.2fr_0.75fr] flex-1 border-x-[1.5px] border-b-[1.5px] border-black">
          {/* Far-Left Box: Centered Multi-Line Urdu Notice */}
          <div className="border-r-[1.5px] border-black px-2 py-2 flex flex-col items-center justify-center text-center">
            <p className="font-urdu font-bold leading-[2.0] text-black" style={scaledFont(10.5)} dir="rtl">
              درخواست ہے کہ کانٹا چھوڑنے سے
              <br />
              پہلے وزن گاڑی نمبر ضرور چیک کرلیں
            </p>
          </div>

          {/* Center-Left 4-Column Sub-Table (Header Row + Data Row) */}
          <div className="border-r-[1.5px] border-black grid grid-rows-[auto_1fr]">
            {/* Header Row */}
            <div className="grid grid-cols-[1fr_0.72fr_1.03fr_1.25fr] border-b-[1.5px] border-black text-center">
              <div className="border-r-[1.5px] border-black px-1 py-1.5 flex flex-col items-center justify-center">
                <span className="font-urdu font-bold leading-[1.7]" style={scaledFont(10)} dir="rtl">
                  گاڑی نمبر
                </span>
                <span className="font-receipt-sans font-bold leading-tight" style={scaledFont(10)}>
                  Vehicle
                </span>
              </div>
              <div className="border-r-[1.5px] border-black px-1 py-1.5 flex flex-col items-center justify-center">
                <span className="font-urdu font-bold leading-[1.7]" style={scaledFont(10)} dir="rtl">
                  نمبر شمار
                </span>
                <span className="font-receipt-sans font-bold leading-tight" style={scaledFont(10)}>
                  S.No
                </span>
              </div>
              <div className="border-r-[1.5px] border-black px-1 py-1.5 flex flex-col items-center justify-center">
                <span className="font-urdu font-bold leading-[1.7]" style={scaledFont(10)} dir="rtl">
                  تاریخ
                </span>
                <span className="font-receipt-sans font-bold leading-tight" style={scaledFont(10)}>
                  Date
                </span>
              </div>
              <div className="px-1 py-1.5 flex flex-col items-center justify-center">
                <span className="font-urdu font-bold leading-[1.7]" style={scaledFont(10)} dir="rtl">
                  وقت
                </span>
                <span className="font-receipt-sans font-bold leading-tight" style={scaledFont(10)}>
                  Time
                </span>
              </div>
            </div>

            {/* Data Row */}
            <div className="grid grid-cols-[1fr_0.72fr_1.03fr_1.25fr] text-center items-center min-h-[54px]">
              <div
                className="border-r-[1.5px] border-black h-full flex items-center justify-center px-1 font-receipt-sans font-bold uppercase tracking-wide"
                style={scaledFont(12.5)}
              >
                {data.vehicleNumber || '—'}
              </div>
              <div
                className="border-r-[1.5px] border-black h-full flex items-center justify-center px-1 font-receipt-sans font-bold tabular-nums"
                style={scaledFont(12.5)}
              >
                {data.serialNo}
              </div>
              <div
                className="border-r-[1.5px] border-black h-full flex items-center justify-center px-1 font-receipt-sans font-bold tabular-nums whitespace-nowrap"
                style={scaledFont(11)}
              >
                {data.dateStr}
              </div>
              <div
                className="h-full flex items-center justify-center px-1 font-receipt-sans font-bold tabular-nums whitespace-nowrap"
                style={scaledFont(10.5)}
              >
                {formatTime12Hour(data.timeStr)}
              </div>
            </div>
          </div>

          {/* Center-Right Weights Values Column */}
          <div className="border-r-[1.5px] border-black grid grid-rows-3 text-right">
            <div
              className="border-b border-black/40 px-2 flex items-center justify-between gap-1 font-receipt-sans font-bold tabular-nums"
              style={scaledFont(12.5)}
            >
              <span
                className="font-semibold text-black/75 whitespace-nowrap"
                style={scaledFont(8.5)}
              >
                {hasFirstWeight ? formatTime12Hour(data.firstWeightTime || data.timeStr) : ''}
              </span>
              <span>{hasFirstWeight ? data.firstWeight : '—'}</span>
            </div>
            <div
              className="border-b border-black/40 px-2 flex items-center justify-between gap-1 font-receipt-sans font-bold tabular-nums"
              style={scaledFont(12.5)}
            >
              <span
                className="font-semibold text-black/75 whitespace-nowrap"
                style={scaledFont(8.5)}
              >
                {hasSecondWeight ? formatTime12Hour(data.secondWeightTime || data.timeStr) : ''}
              </span>
              <span>{hasSecondWeight ? data.secondWeight : '—'}</span>
            </div>
            <div
              className="px-2 flex items-center justify-end font-receipt-sans font-bold tabular-nums"
              style={scaledFont(13.5)}
            >
              {hasBothWeights ? netWeight : '—'}
            </div>
          </div>

          {/* Far-Right Weights Labels Column */}
          <div className="grid grid-rows-3 text-right">
            <div
              className="border-b border-black/40 px-2 flex items-center justify-end font-urdu font-bold leading-[1.8]"
              style={scaledFont(11)}
              dir="rtl"
            >
              پہلا وزن
            </div>
            <div
              className="border-b border-black/40 px-2 flex items-center justify-end font-urdu font-bold leading-[1.8]"
              style={scaledFont(11)}
              dir="rtl"
            >
              دوسرا وزن
            </div>
            <div
              className="px-2 flex items-center justify-end font-urdu font-bold leading-[1.8]"
              style={scaledFont(11)}
              dir="rtl"
            >
              صافی وزن
            </div>
          </div>
        </div>

        {/* 4. Bottom Maund & Fee Box (Full-Width Boxed Row) */}
        <div className="grid grid-cols-[1.3fr_1.25fr_1.45fr] items-center border-x-[1.5px] border-b-[1.5px] border-black px-2.5 py-2 min-h-[52px]">
          {/* Left Side: Underlined Fee Amount + Urdu Receipt Confirmation */}
          <div className="flex items-center justify-start gap-2">
            <span
              className="font-receipt-sans font-bold border-b-[1.5px] border-black px-2 pb-0.5 tabular-nums whitespace-nowrap"
              style={scaledFont(12)}
            >
              {data.fee} rs
            </span>
            <span
              className="font-urdu font-bold leading-[1.8] whitespace-nowrap"
              style={scaledFont(11)}
              dir="rtl"
            >
              بصد شکریہ وصول پائے
            </span>
          </div>

          {/* Center: Ink-Saver Bordered Rectangular Banner with Black Nastaliq Text */}
          <div className="flex items-center justify-center">
            <div className="bg-white border-2 border-black text-black px-5 py-1 flex items-center justify-center">
              <span
                className="font-urdu font-bold leading-[2.05] whitespace-nowrap"
                style={scaledFont(14)}
                dir="rtl"
              >
                {settings.serviceBanner}
              </span>
            </div>
          </div>

          {/* Right Side: Two-Row @40 Kg Maunds */}
          <div className="flex flex-col justify-center items-end text-right space-y-1">
            <div
              className="flex items-center gap-2 font-receipt-sans font-bold tabular-nums whitespace-nowrap"
              style={scaledFont(11)}
            >
              <span className="min-w-[4.5em] text-left whitespace-nowrap">@40 Kg</span>
              <span>{maunds40}</span>
            </div>
            <div
              className="flex items-center gap-2 font-receipt-sans font-bold tabular-nums whitespace-nowrap"
              style={scaledFont(11)}
            >
              <span className="min-w-[4.5em] text-left whitespace-nowrap">@40 Kg</span>
              <span>{maunds40}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 5. Footer Below Box */}
      <div className="pt-1 flex flex-col">
        <div
          className="text-center font-urdu font-bold leading-[1.9]"
          style={scaledFont(11)}
          dir="rtl"
        >
          {settings.sloganUrdu}
        </div>
        <div className="flex items-center justify-between pt-0.5 text-black">
          <span className="font-urdu font-bold leading-[1.8]" style={scaledFont(10.5)} dir="rtl">
            {settings.guaranteeUrdu}
          </span>
          <span className="font-urdu font-bold leading-[1.8]" style={scaledFont(10.5)} dir="rtl">
            __________ :دستخط
          </span>
        </div>
        <div
          className="text-center font-receipt-sans font-semibold tracking-wide text-black/80 border-t border-black/20 pt-0.5 mt-0.5 leading-tight"
          style={scaledFont(8.5)}
        >
          <div className="whitespace-nowrap">
            Software Powered By: Grafino IT Group - 0333-6305066
          </div>
          <div
            className="inline-flex items-center justify-center gap-1.5 font-urdu font-bold leading-[1.8] tracking-normal whitespace-nowrap"
            style={scaledFont(9.5)}
            dir="rtl"
          >
            <span>سافٹ ویئر تیار کردہ: گرافینو آئی ٹی گروپ</span>
            <span
              className="font-receipt-sans font-bold tabular-nums"
              style={scaledFont(8.5)}
              dir="ltr"
            >
              03336305066
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

const MM_TO_PX = 96 / 25.4;

export const ResponsiveReceiptPreview: React.FC<ReceiptSlipProps> = ({
  data,
  settings,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const slipWrapRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [scaledSize, setScaledSize] = useState<{ width: number; height: number } | null>(null);

  const fallbackLayout = loadReceiptLayoutPrefs();
  const layout = normalizeReceiptLayoutPrefs({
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
  });

  useEffect(() => {
    const updateScale = () => {
      const container = containerRef.current;
      const slipWrap = slipWrapRef.current;
      if (!container || !slipWrap) return;

      const style = window.getComputedStyle(container);
      const padX =
        (Number.parseFloat(style.paddingLeft) || 0) +
        (Number.parseFloat(style.paddingRight) || 0);
      const availableWidth = Math.max(0, container.clientWidth - padX);
      const naturalWidth = slipWrap.offsetWidth || layout.receiptWidthMm * MM_TO_PX;
      const naturalHeight = slipWrap.offsetHeight || layout.receiptHeightMm * MM_TO_PX;

      const nextScale =
        availableWidth > 0 && availableWidth < naturalWidth
          ? Math.max(0.25, availableWidth / naturalWidth)
          : 1;

      setScale(nextScale);
      setScaledSize(
        nextScale < 1
          ? {
              width: Math.floor(naturalWidth * nextScale),
              height: Math.ceil(naturalHeight * nextScale),
            }
          : null
      );
    };

    updateScale();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      updateScale();
    });
    if (containerRef.current) observer.observe(containerRef.current);
    if (slipWrapRef.current) observer.observe(slipWrapRef.current);
    return () => observer.disconnect();
  }, [
    layout.paperSize,
    layout.orientation,
    layout.receiptWidthMm,
    layout.receiptHeightMm,
    layout.marginTopMm,
    layout.marginBottomMm,
    layout.marginLeftMm,
    layout.marginRightMm,
    layout.receiptFontScale,
    data,
  ]);

  return (
    <div
      ref={containerRef}
      className={`w-full overflow-x-auto bg-slate-100 border border-slate-200 rounded-lg p-2 sm:p-3 ${className}`}
    >
      <div
        className="mx-auto relative"
        style={
          scaledSize
            ? { width: `${scaledSize.width}px`, height: `${scaledSize.height}px` }
            : { width: 'fit-content' }
        }
      >
        <div
          ref={slipWrapRef}
          className="shadow-md border border-slate-300 bg-white w-fit"
          style={
            scale < 1
              ? {
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                }
              : undefined
          }
        >
          <ReceiptSlip data={data} settings={settings} />
        </div>
      </div>
    </div>
  );
};
