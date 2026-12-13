import React from 'react';
import type { SilentPrintOptions, StationSettings } from '../types/kanta';
import {
  calculateMaunds37324,
  calculateMaunds40,
  calculateNetWeight,
  formatTime12Hour,
} from '../utils/weighingMath';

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
    await window.electronAPI.silentPrint({
      printerName: options?.printerName ?? '',
      paperSize: options?.paperSize ?? 'A4',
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

export const ReceiptSlip: React.FC<ReceiptSlipProps> = ({ data, settings, className = '' }) => {
  const hasFirstWeight = Number.isFinite(data.firstWeight) && data.firstWeight > 0;
  const hasSecondWeight = Number.isFinite(data.secondWeight) && data.secondWeight > 0;
  const hasBothWeights = hasFirstWeight && hasSecondWeight;
  const netWeight = hasBothWeights ? calculateNetWeight(data.firstWeight, data.secondWeight) : 0;
  const maunds40 = hasBothWeights ? calculateMaunds40(netWeight) : '—';
  const maunds37324 = hasBothWeights ? calculateMaunds37324(netWeight) : '—';

  return (
    <div
      dir="ltr"
      data-testid="receipt-slip"
      className={`receipt-paper bg-white text-black px-[7mm] py-[3.5mm] flex flex-col justify-between select-none ${className}`}
    >
      {/* 1. Top Header Row (3-Column Borderless Header) */}
      <div className="grid grid-cols-[0.95fr_1.25fr_1.7fr] items-center gap-2 pb-1.5">
        {/* Left Column: Operator Details */}
        <div className="flex flex-col items-start text-left leading-tight">
          <div className="font-urdu text-[11px] font-bold leading-[2.0] text-black" dir="rtl">
            {settings.operatorName}
          </div>
          <div className="font-receipt-sans text-[11px] font-bold tracking-tight tabular-nums text-black mb-0.5">
            {settings.operatorPhone1}
          </div>
          <div className="font-urdu text-[10px] font-bold leading-[2.1] text-black" dir="rtl">
            {settings.operatorPhoneLabel}
          </div>
          <div className="font-receipt-sans text-[11px] font-bold tracking-tight tabular-nums text-black">
            {settings.operatorPhone2}
          </div>
        </div>

        {/* Center Column: Heavy Freight Truck Facing Right + Black Trailer Box */}
        <div className="flex flex-col items-center justify-center">
          <div className="relative w-full max-w-[235px] flex items-center justify-center">
            <svg
              viewBox="0 0 280 86"
              className="w-full h-[64px]"
              role="img"
              aria-label="Heavy Freight Truck Capacity 80 Ton"
            >
              {/* Chassis frame */}
              <rect x="8" y="59" width="232" height="5" fill="#000000" />
              {/* Black Trailer Cargo Box */}
              <rect x="10" y="6" width="166" height="52" rx="2" fill="#000000" />
              {/* Trailer vertical ribs subtle highlight */}
              <line x1="16" y1="10" x2="16" y2="54" stroke="#ffffff" strokeWidth="1" strokeOpacity="0.25" />
              <line x1="170" y1="10" x2="170" y2="54" stroke="#ffffff" strokeWidth="1" strokeOpacity="0.25" />

              {/* Urdu Capacity Text Inside Black Trailer */}
              <text
                x="93"
                y="39"
                textAnchor="middle"
                fill="#ffffff"
                fontSize="15.5"
                fontWeight="700"
                fontFamily="'Noto Nastaliq Urdu', serif"
                direction="rtl"
              >
                {settings.capacityLabel}
              </text>

              {/* Cab-to-trailer gap & exhaust pipe */}
              <rect x="179" y="14" width="4" height="45" fill="#000000" />
              <rect x="178" y="9" width="6" height="5" fill="#000000" />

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
                fill="#000000"
              />
              {/* Cab side grille & bumper */}
              <rect x="248" y="45" width="16" height="10" fill="#000000" />
              <rect x="262" y="57" width="10" height="6" fill="#000000" />
              {/* Fuel tank */}
              <rect x="148" y="58" width="28" height="10" rx="2" fill="#ffffff" stroke="#000000" strokeWidth="2" />

              {/* Rear Tandem Wheels */}
              <circle cx="36" cy="70" r="12" fill="#000000" />
              <circle cx="36" cy="70" r="5" fill="#ffffff" />
              <circle cx="65" cy="70" r="12" fill="#000000" />
              <circle cx="65" cy="70" r="5" fill="#ffffff" />

              {/* Mid Axle Wheel */}
              <circle cx="122" cy="70" r="12" fill="#000000" />
              <circle cx="122" cy="70" r="5" fill="#ffffff" />

              {/* Front Steer Wheel */}
              <circle cx="222" cy="70" r="12" fill="#000000" />
              <circle cx="222" cy="70" r="5" fill="#ffffff" />

              {/* Ground baseline */}
              <line x1="2" y1="83" x2="276" y2="83" stroke="#000000" strokeWidth="1.5" />
            </svg>
          </div>
        </div>

        {/* Right Column: Title & Address */}
        <div className="flex flex-col items-end text-right">
          <div
            className="font-urdu text-[25px] font-bold leading-[1.9] text-black whitespace-nowrap"
            dir="rtl"
          >
            {settings.titleUrdu}
          </div>
          <div
            className="font-urdu text-[11.5px] font-bold leading-[2.0] text-black whitespace-nowrap"
            dir="rtl"
          >
            {settings.addressUrdu}
          </div>
        </div>
      </div>

      {/* 2. Party & Product Bar (Full-Width Boxed Row) */}
      <div className="grid grid-cols-2 border-[1.5px] border-black">
        {/* Left Half: Product | dynamic | :جنس */}
        <div className="flex items-center justify-between px-2.5 py-1 border-r-[1.5px] border-black min-h-[28px]">
          <span className="font-receipt-sans text-[11px] font-bold shrink-0">Product</span>
          <span className="font-receipt-sans text-[12px] font-bold text-center px-2 truncate" dir="auto">
            {data.productName || '—'}
          </span>
          <span className="font-urdu text-[11px] font-bold shrink-0 leading-[1.8]" dir="rtl">
            :جنس
          </span>
        </div>

        {/* Right Half: Customer | dynamic | :پارٹی نام */}
        <div className="flex items-center justify-between px-2.5 py-1 min-h-[28px]">
          <span className="font-receipt-sans text-[11px] font-bold shrink-0">Customer</span>
          <span className="font-receipt-sans text-[12px] font-bold text-center px-2 truncate" dir="auto">
            {data.customerName || '—'}
          </span>
          <span className="font-urdu text-[11px] font-bold shrink-0 leading-[1.8]" dir="rtl">
            :پارٹی نام
          </span>
        </div>
      </div>

      {/* 3. Main Weighing & Ticket Grid (4 Sections Left to Right) */}
      <div className="grid grid-cols-[1.15fr_2.4fr_0.95fr_0.75fr] border-x-[1.5px] border-b-[1.5px] border-black">
        {/* Far-Left Box: Centered Multi-Line Urdu Notice */}
        <div className="border-r-[1.5px] border-black px-2 py-2 flex flex-col items-center justify-center text-center">
          <p className="font-urdu text-[10.5px] font-bold leading-[2.05] text-black" dir="rtl">
            درخواست ہے کہ کانٹا چھوڑنے سے
            <br />
            پہلے وزن گاڑی نمبر ضرور چیک کرلیں
          </p>
        </div>

        {/* Center-Left 4-Column Sub-Table (Header Row + Data Row) */}
        <div className="border-r-[1.5px] border-black grid grid-rows-[auto_1fr]">
          {/* Header Row */}
          <div className="grid grid-cols-[1fr_0.72fr_1.03fr_1.25fr] border-b-[1.5px] border-black text-center">
            <div className="border-r-[1.5px] border-black px-1 py-1 flex flex-col items-center justify-center">
              <span className="font-urdu text-[10px] font-bold leading-[1.7]" dir="rtl">گاڑی نمبر</span>
              <span className="font-receipt-sans text-[10px] font-bold leading-tight">Vehicle</span>
            </div>
            <div className="border-r-[1.5px] border-black px-1 py-1 flex flex-col items-center justify-center">
              <span className="font-urdu text-[10px] font-bold leading-[1.7]" dir="rtl">نمبر شمار</span>
              <span className="font-receipt-sans text-[10px] font-bold leading-tight">S.No</span>
            </div>
            <div className="border-r-[1.5px] border-black px-1 py-1 flex flex-col items-center justify-center">
              <span className="font-urdu text-[10px] font-bold leading-[1.7]" dir="rtl">تاریخ</span>
              <span className="font-receipt-sans text-[10px] font-bold leading-tight">Date</span>
            </div>
            <div className="px-1 py-1 flex flex-col items-center justify-center">
              <span className="font-urdu text-[10px] font-bold leading-[1.7]" dir="rtl">وقت</span>
              <span className="font-receipt-sans text-[10px] font-bold leading-tight">Time</span>
            </div>
          </div>

          {/* Data Row */}
          <div className="grid grid-cols-[1fr_0.72fr_1.03fr_1.25fr] text-center items-center min-h-[44px]">
            <div className="border-r-[1.5px] border-black h-full flex items-center justify-center px-1 font-receipt-sans text-[12px] font-bold uppercase tracking-wide">
              {data.vehicleNumber || '—'}
            </div>
            <div className="border-r-[1.5px] border-black h-full flex items-center justify-center px-1 font-receipt-sans text-[12px] font-bold tabular-nums">
              {data.serialNo}
            </div>
            <div className="border-r-[1.5px] border-black h-full flex items-center justify-center px-1 font-receipt-sans text-[11px] font-bold tabular-nums whitespace-nowrap">
              {data.dateStr}
            </div>
            <div className="h-full flex items-center justify-center px-1 font-receipt-sans text-[10.5px] font-bold tabular-nums whitespace-nowrap">
              {formatTime12Hour(data.timeStr)}
            </div>
          </div>
        </div>

        {/* Center-Right Weights Values Column */}
        <div className="border-r-[1.5px] border-black grid grid-rows-3 text-right">
          <div className="border-b border-black/40 px-1.5 flex items-center justify-between gap-1 font-receipt-sans text-[12.5px] font-bold tabular-nums">
            <span className="text-[8.5px] font-semibold text-black/70 whitespace-nowrap">
              {hasFirstWeight ? formatTime12Hour(data.firstWeightTime || data.timeStr) : ''}
            </span>
            <span>{hasFirstWeight ? data.firstWeight : '—'}</span>
          </div>
          <div className="border-b border-black/40 px-1.5 flex items-center justify-between gap-1 font-receipt-sans text-[12.5px] font-bold tabular-nums">
            <span className="text-[8.5px] font-semibold text-black/70 whitespace-nowrap">
              {hasSecondWeight ? formatTime12Hour(data.secondWeightTime || data.timeStr) : ''}
            </span>
            <span>{hasSecondWeight ? data.secondWeight : '—'}</span>
          </div>
          <div className="px-2 flex items-center justify-end font-receipt-sans text-[13px] font-bold tabular-nums">
            {hasBothWeights ? netWeight : '—'}
          </div>
        </div>

        {/* Far-Right Weights Labels Column */}
        <div className="grid grid-rows-3 text-right">
          <div className="border-b border-black/40 px-2 flex items-center justify-end font-urdu text-[11px] font-bold leading-[1.8]" dir="rtl">
            پہلا وزن
          </div>
          <div className="border-b border-black/40 px-2 flex items-center justify-end font-urdu text-[11px] font-bold leading-[1.8]" dir="rtl">
            دوسرا وزن
          </div>
          <div className="px-2 flex items-center justify-end font-urdu text-[11px] font-bold leading-[1.8]" dir="rtl">
            صافی وزن
          </div>
        </div>
      </div>

      {/* 4. Bottom Maund & Fee Box (Full-Width Boxed Row) */}
      <div className="grid grid-cols-[1.2fr_1.45fr_1.35fr] items-center border-x-[1.5px] border-b-[1.5px] border-black px-2.5 py-1.5 min-h-[44px]">
        {/* Left Side: @40 Kg and @37.324 Kg Maunds */}
        <div className="flex flex-col justify-center text-left space-y-0.5">
          <div className="flex items-center gap-3 font-receipt-sans text-[11px] font-bold tabular-nums">
            <span className="w-[74px] whitespace-nowrap">@40 Kg</span>
            <span>{maunds40}</span>
          </div>
          <div className="flex items-center gap-3 font-receipt-sans text-[11px] font-bold tabular-nums">
            <span className="w-[74px] whitespace-nowrap">@37.324 Kg</span>
            <span>{maunds37324}</span>
          </div>
        </div>

        {/* Center: Solid Black Rectangular Banner with White Nastaliq Text */}
        <div className="flex items-center justify-center">
          <div className="bg-black text-white px-5 py-1 flex items-center justify-center">
            <span className="font-urdu text-[14.5px] font-bold leading-[2.1] whitespace-nowrap" dir="rtl">
              {settings.serviceBanner}
            </span>
          </div>
        </div>

        {/* Right Side: Underlined Fee Amount + Urdu Receipt Confirmation */}
        <div className="flex items-center justify-end gap-2">
          <span className="font-receipt-sans text-[12px] font-bold border-b-[1.5px] border-black px-2 pb-0.5 tabular-nums whitespace-nowrap">
            {data.fee} rs
          </span>
          <span className="font-urdu text-[11px] font-bold leading-[1.8] whitespace-nowrap" dir="rtl">
            بصد شکریہ وصول پائے
          </span>
        </div>
      </div>

      {/* 5. Footer Below Box */}
      <div className="pt-1 flex flex-col">
        <div className="text-center font-urdu text-[11px] font-bold leading-[1.9]" dir="rtl">
          {settings.sloganUrdu}
        </div>
        <div className="flex items-center justify-between pt-0.5 text-black">
          <span className="font-urdu text-[10.5px] font-bold leading-[1.8]" dir="rtl">
            {settings.guaranteeUrdu}
          </span>
          <span className="font-urdu text-[10.5px] font-bold leading-[1.8]" dir="rtl">
            __________ :دستخط
          </span>
        </div>
        <div className="text-center font-receipt-sans text-[8.5px] font-semibold tracking-wide text-black/80 border-t border-black/20 pt-0.5 mt-0.5 leading-tight">
          <div className="whitespace-nowrap">
            Software Powered By: Grafino IT Group - 0333-6305066
          </div>
          <div
            className="inline-flex items-center justify-center gap-1.5 font-urdu text-[9.5px] font-bold leading-[1.8] tracking-normal whitespace-nowrap"
            dir="rtl"
          >
            <span>سافٹ ویئر تیار کردہ: گرافینو آئی ٹی گروپ</span>
            <span className="font-receipt-sans text-[8.5px] font-bold tabular-nums" dir="ltr">
              03336305066
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
