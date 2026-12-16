import type {
  AuditLogEntry,
  PendingVehicle,
  RolePins,
  StationSettings,
  TicketRecord,
  UserRole,
} from '../types/kanta';

export function parseSerialNumeric(serialNo: number | string | undefined | null): number {
  if (typeof serialNo === 'number') {
    return Number.isFinite(serialNo) && serialNo > 0 ? Math.round(serialNo) : 0;
  }
  if (typeof serialNo === 'string') {
    const match = serialNo.trim().match(/(\d+)/);
    if (!match) return 0;
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

export function compareSerialAsc(a: number | string, b: number | string): number {
  return parseSerialNumeric(a) - parseSerialNumeric(b);
}

export function compareSerialDesc(a: number | string, b: number | string): number {
  return parseSerialNumeric(b) - parseSerialNumeric(a);
}

export interface GeneratedSerialResult {
  serialNo: number | string;
  numericSerial: number;
  isOfflineSerial: boolean;
  clientId: string;
}

export function generateTicketSerial(
  tickets: Array<{ serialNo: number | string }>,
  pendingVehicles: Array<{ serialNo: number | string }>,
  isOnline: boolean,
  clientIdPrefix = 'client'
): GeneratedSerialResult {
  let maxLocal = 0;
  for (const t of tickets) {
    const num = parseSerialNumeric(t.serialNo);
    if (num > maxLocal) maxLocal = num;
  }
  for (const p of pendingVehicles) {
    const num = parseSerialNumeric(p.serialNo);
    if (num > maxLocal) maxLocal = num;
  }
  const nextNumber = maxLocal + 1;
  const clientId = `${clientIdPrefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  if (!isOnline) {
    return {
      serialNo: `OFF-${nextNumber}`,
      numericSerial: nextNumber,
      isOfflineSerial: true,
      clientId,
    };
  }

  return {
    serialNo: nextNumber,
    numericSerial: nextNumber,
    isOfflineSerial: false,
    clientId,
  };
}

export interface SerialReconciliationEvent {
  kind: 'ticket' | 'pending';
  id: string;
  vehicleNumber: string;
  previousSerial: number | string;
  assignedSerial: number;
  hadCollision: boolean;
}

export function reconcileOfflineSerials(params: {
  pendingTickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  remoteTickets: Array<{ id: string; serialNo: number | string }>;
  remotePendingVehicles: Array<{ id: string; serialNo: number | string }>;
  allLocalTickets?: TicketRecord[];
  allLocalPending?: PendingVehicle[];
}): {
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  reconciliations: SerialReconciliationEvent[];
} {
  const occupiedByDoc = new Map<number, string>();
  let maxSerial = 0;

  const registerOccupied = (id: string, rawSerial: number | string) => {
    const num = parseSerialNumeric(rawSerial);
    if (num <= 0) return;
    if (!occupiedByDoc.has(num)) {
      occupiedByDoc.set(num, id);
    }
    if (num > maxSerial) {
      maxSerial = num;
    }
  };

  for (const rt of params.remoteTickets) {
    registerOccupied(rt.id, rt.serialNo);
  }
  for (const rp of params.remotePendingVehicles) {
    registerOccupied(rp.id, rp.serialNo);
  }
  for (const lt of params.allLocalTickets ?? []) {
    if (lt.syncStatus === 'synced' && !lt.isOfflineSerial && typeof lt.serialNo === 'number') {
      registerOccupied(lt.id, lt.serialNo);
    }
  }
  for (const lp of params.allLocalPending ?? []) {
    if (lp.syncStatus === 'synced' && !lp.isOfflineSerial && typeof lp.serialNo === 'number') {
      registerOccupied(lp.id, lp.serialNo);
    }
  }

  const reconciliations: SerialReconciliationEvent[] = [];

  const sortedTickets = [...params.pendingTickets].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  const reconciledTicketMap = new Map<string, TicketRecord>();

  for (const ticket of sortedTickets) {
    const candidate = parseSerialNumeric(ticket.serialNo);
    const occupierId = candidate > 0 ? occupiedByDoc.get(candidate) : undefined;
    const hasCollision = candidate <= 0 || (Boolean(occupierId) && occupierId !== ticket.id);
    const wasOfflineFormat =
      Boolean(ticket.isOfflineSerial) || typeof ticket.serialNo === 'string';

    let assignedSerial: number;
    if (hasCollision) {
      assignedSerial = maxSerial + 1;
      while (occupiedByDoc.has(assignedSerial)) {
        assignedSerial += 1;
      }
    } else {
      assignedSerial = candidate;
    }

    occupiedByDoc.set(assignedSerial, ticket.id);
    if (assignedSerial > maxSerial) {
      maxSerial = assignedSerial;
    }

    if (hasCollision || wasOfflineFormat) {
      reconciliations.push({
        kind: 'ticket',
        id: ticket.id,
        vehicleNumber: ticket.vehicleNumber,
        previousSerial: ticket.serialNo,
        assignedSerial,
        hadCollision: hasCollision,
      });
    }

    reconciledTicketMap.set(ticket.id, {
      ...ticket,
      serialNo: assignedSerial,
      isOfflineSerial: false,
    });
  }

  const sortedPending = [...params.pendingVehicles].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  const reconciledPendingMap = new Map<string, PendingVehicle>();

  for (const pending of sortedPending) {
    const candidate = parseSerialNumeric(pending.serialNo);
    const occupierId = candidate > 0 ? occupiedByDoc.get(candidate) : undefined;
    const hasCollision = candidate <= 0 || (Boolean(occupierId) && occupierId !== pending.id);
    const wasOfflineFormat =
      Boolean(pending.isOfflineSerial) || typeof pending.serialNo === 'string';

    let assignedSerial: number;
    if (hasCollision) {
      assignedSerial = maxSerial + 1;
      while (occupiedByDoc.has(assignedSerial)) {
        assignedSerial += 1;
      }
    } else {
      assignedSerial = candidate;
    }

    occupiedByDoc.set(assignedSerial, pending.id);
    if (assignedSerial > maxSerial) {
      maxSerial = assignedSerial;
    }

    if (hasCollision || wasOfflineFormat) {
      reconciliations.push({
        kind: 'pending',
        id: pending.id,
        vehicleNumber: pending.vehicleNumber,
        previousSerial: pending.serialNo,
        assignedSerial,
        hadCollision: hasCollision,
      });
    }

    reconciledPendingMap.set(pending.id, {
      ...pending,
      serialNo: assignedSerial,
      isOfflineSerial: false,
    });
  }

  return {
    tickets: params.pendingTickets.map((t) => reconciledTicketMap.get(t.id) ?? t),
    pendingVehicles: params.pendingVehicles.map((p) => reconciledPendingMap.get(p.id) ?? p),
    reconciliations,
  };
}

export function calculateNetWeight(firstWeight: number, secondWeight: number): number {
  const w1 = Number.isFinite(firstWeight) ? Math.max(0, firstWeight) : 0;
  const w2 = Number.isFinite(secondWeight) ? Math.max(0, secondWeight) : 0;
  return Math.round(Math.abs(w1 - w2));
}

export function formatManKg(netWeightKg: number, unitKg: number): string {
  if (
    !Number.isFinite(netWeightKg) ||
    netWeightKg <= 0 ||
    !Number.isFinite(unitKg) ||
    unitKg <= 0
  ) {
    return '0 Man 0 Kg';
  }
  let man = Math.floor(netWeightKg / unitKg);
  let remKg = Math.round(netWeightKg - man * unitKg);
  if (remKg >= unitKg) {
    man += 1;
    remKg = 0;
  }
  return `${man} Man ${remKg} Kg`;
}

export function calculateMaunds40(netWeight: number): string {
  const safeNet = Number.isFinite(netWeight) ? Math.max(0, netWeight) : 0;
  return formatManKg(safeNet, 40);
}

export function calculateMaunds37324(netWeight: number): string {
  const safeNet = Number.isFinite(netWeight) ? Math.max(0, netWeight) : 0;
  return formatManKg(safeNet, 37.324);
}

export function formatTicketDate(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${mm}/${dd}/${yyyy}`;
}

export function formatTicketTime(date: Date): string {
  const pktMs = date.getTime() + 5 * 60 * 60 * 1000;
  const pkt = new Date(pktMs);
  const hours24 = pkt.getUTCHours();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  const hh = String(hours12).padStart(2, '0');
  const min = String(pkt.getUTCMinutes()).padStart(2, '0');
  const sec = String(pkt.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${min}:${sec} ${period}`;
}

export function formatTime12Hour(timeStr?: string): string {
  const raw = (timeStr ?? '').trim();
  if (!raw) return '';

  const already12h = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (already12h) {
    const h = Number.parseInt(already12h[1], 10);
    const hours12 = h % 12 || 12;
    const hh = String(hours12).padStart(2, '0');
    const mm = already12h[2];
    const ss = already12h[3] ?? '00';
    return `${hh}:${mm}:${ss} ${already12h[4].toUpperCase()}`;
  }

  const match24h = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (match24h) {
    const h24 = Number.parseInt(match24h[1], 10);
    if (h24 >= 0 && h24 <= 23) {
      const period = h24 >= 12 ? 'PM' : 'AM';
      const hours12 = h24 % 12 || 12;
      const hh = String(hours12).padStart(2, '0');
      const mm = match24h[2];
      const ss = match24h[3] ?? '00';
      return `${hh}:${mm}:${ss} ${period}`;
    }
  }

  return raw;
}

export function formatIsoDate(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Parses raw ASCII chunks emitted by RS-232/USB weighbridge indicators
 * (e.g. "ST,GS,+ 24580 kg", "WT:012450", "24500\r\n").
 */
export function parseSerialWeight(rawChunk: string): number | null {
  if (!rawChunk || typeof rawChunk !== 'string') return null;
  const cleaned = rawChunk.replace(/,/g, '').trim();
  const match = cleaned.match(/[-+]?\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const parsed = Number.parseFloat(match[1]);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 200000) {
    return null;
  }
  return Math.round(parsed);
}

export interface LedgerStats {
  dailyCash: number;
  dailyTickets: number;
  monthlyCash: number;
  monthlyTickets: number;
  totalCash: number;
  totalNetKg: number;
  totalMaunds40: number;
  totalSlips: number;
}

export function computeLedgerStats(
  tickets: TicketRecord[],
  referenceDate: Date = new Date()
): LedgerStats {
  const todayIso = formatIsoDate(referenceDate);
  const monthPrefix = todayIso.slice(0, 7); // YYYY-MM

  let dailyCash = 0;
  let dailyTickets = 0;
  let monthlyCash = 0;
  let monthlyTickets = 0;
  let totalCash = 0;
  let totalNetKg = 0;

  for (const t of tickets) {
    const fee = Number.isFinite(t.fee) ? t.fee : 0;
    const net = Number.isFinite(t.netWeight) ? t.netWeight : 0;
    totalCash += fee;
    totalNetKg += net;

    if (t.isoDate === todayIso) {
      dailyCash += fee;
      dailyTickets += 1;
    }
    if (t.isoDate.startsWith(monthPrefix)) {
      monthlyCash += fee;
      monthlyTickets += 1;
    }
  }

  return {
    dailyCash,
    dailyTickets,
    monthlyCash,
    monthlyTickets,
    totalCash,
    totalNetKg,
    totalMaunds40: Number((totalNetKg / 40).toFixed(2)),
    totalSlips: tickets.length,
  };
}

export function filterTickets(
  tickets: TicketRecord[],
  searchQuery: string,
  dateFrom: string = '',
  dateTo: string = ''
): TicketRecord[] {
  const q = searchQuery.trim().toLowerCase();
  return tickets.filter((t) => {
    if (dateFrom && t.isoDate < dateFrom) return false;
    if (dateTo && t.isoDate > dateTo) return false;
    if (!q) return true;
    return (
      t.vehicleNumber.toLowerCase().includes(q) ||
      t.customerName.toLowerCase().includes(q) ||
      t.productName.toLowerCase().includes(q) ||
      String(t.serialNo).includes(q) ||
      t.dateStr.toLowerCase().includes(q)
    );
  });
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function ticketsToCsv(tickets: TicketRecord[]): string {
  const headers = [
    'S.No',
    'Date',
    'Time',
    '1st Weight Time',
    '2nd Weight Time',
    'Vehicle Number',
    'Customer',
    'Product',
    '1st Weight (Kg)',
    '2nd Weight (Kg)',
    'Net Weight (Kg)',
    'Maunds @40Kg',
    'Maunds @37.324Kg',
    'Fee (Rs)',
    'Sync Status',
  ];

  const rows = tickets.map((t) =>
    [
      t.serialNo,
      t.dateStr,
      t.timeStr,
      t.firstWeightTime || t.timeStr,
      t.secondWeightTime || t.timeStr,
      t.vehicleNumber,
      t.customerName,
      t.productName,
      t.firstWeight,
      t.secondWeight,
      t.netWeight,
      t.maunds40,
      t.maunds37324,
      t.fee,
      t.syncStatus,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}

export interface BackupPayload {
  tickets: TicketRecord[];
  auditLogs?: AuditLogEntry[];
  settings?: StationSettings;
}

export function validateBackupJson(rawText: string): BackupPayload | null {
  try {
    const parsed = JSON.parse(rawText) as Partial<BackupPayload>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tickets)) {
      return null;
    }
    const validTickets = parsed.tickets.filter(
      (t): t is TicketRecord =>
        Boolean(t) &&
        typeof t.id === 'string' &&
        (typeof t.serialNo === 'number' || typeof t.serialNo === 'string') &&
        typeof t.vehicleNumber === 'string' &&
        typeof t.firstWeight === 'number' &&
        typeof t.secondWeight === 'number'
    );
    return {
      tickets: validTickets.map((t) => {
        const netWeight = calculateNetWeight(t.firstWeight, t.secondWeight);
        return {
          ...t,
          netWeight,
          maunds40: calculateMaunds40(netWeight),
          maunds37324: calculateMaunds37324(netWeight),
        };
      }),
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : undefined,
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : undefined,
    };
  } catch {
    return null;
  }
}

export function buildReceiptPdfFilename(serialNo: number | string, vehicleNumber: string): string {
  const safeVehicle = (vehicleNumber || 'VEHICLE')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '-');
  return `AlHameed-Kanta-Slip-${serialNo}-${safeVehicle}.pdf`;
}

export function resolveRoleByPin(pin: string, pins: RolePins): UserRole | null {
  const normalized = pin.trim();
  if (!normalized) return null;
  if (normalized === pins.super_admin) return 'super_admin';
  if (normalized === pins.admin) return 'admin';
  if (normalized === pins.operator) return 'operator';
  return null;
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const str = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  const resolved = str || fallback;
  return resolved.slice(0, maxLen);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function sanitizeFirestoreId(id: string): string {
  const cleaned = String(id || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return cleaned || `doc-${Date.now()}`;
}

export function sanitizeTicketForFirestore(t: TicketRecord): TicketRecord {
  const firstWeight = Math.round(clampNumber(t.firstWeight, 0, 200000, 0));
  const secondWeight = Math.round(clampNumber(t.secondWeight, 0, 200000, 0));
  const netWeight = calculateNetWeight(firstWeight, secondWeight);
  const nowIso = new Date().toISOString();

  const resolvedTime = clampString(t.timeStr, 20, formatTicketTime(new Date()));

  return {
    id: sanitizeFirestoreId(t.id),
    serialNo: Math.round(clampNumber(parseSerialNumeric(t.serialNo), 1, 10000000, 1)),
    vehicleNumber: clampString(t.vehicleNumber, 32, 'UNKNOWN'),
    customerName: clampString(t.customerName, 120, 'Walk-in Customer'),
    productName: clampString(t.productName, 120, 'General Goods'),
    firstWeight,
    secondWeight,
    netWeight,
    maunds40: calculateMaunds40(netWeight).slice(0, 24),
    maunds37324: calculateMaunds37324(netWeight).slice(0, 24),
    fee: Math.round(clampNumber(t.fee, 0, 100000, 0)),
    dateStr: clampString(t.dateStr, 20, formatTicketDate(new Date())),
    timeStr: resolvedTime,
    firstWeightTime: clampString(t.firstWeightTime || resolvedTime, 20, resolvedTime),
    secondWeightTime: clampString(t.secondWeightTime || resolvedTime, 20, resolvedTime),
    isoDate: clampString(t.isoDate, 16, formatIsoDate(new Date())),
    createdAt: clampString(t.createdAt, 40, nowIso),
    updatedAt: clampString(t.updatedAt, 40, nowIso),
    createdByRole: t.createdByRole === 'admin' || t.createdByRole === 'super_admin' ? t.createdByRole : 'operator',
    syncStatus: 'synced',
    reprintCount: Math.round(clampNumber(t.reprintCount, 0, 10000, 0)),
  };
}

export function sanitizePendingForFirestore(
  p: PendingVehicle
): PendingVehicle {
  const nowIso = new Date().toISOString();
  const resolvedTime = clampString(p.timeStr, 20, formatTicketTime(new Date()));
  return {
    id: sanitizeFirestoreId(p.id),
    serialNo: Math.round(clampNumber(parseSerialNumeric(p.serialNo), 1, 10000000, 1)),
    vehicleNumber: clampString(p.vehicleNumber, 32, 'UNKNOWN'),
    customerName: clampString(p.customerName, 120, 'Walk-in Customer'),
    productName: clampString(p.productName, 120, 'General Goods'),
    firstWeight: Math.round(clampNumber(p.firstWeight, 0, 200000, 0)),
    fee: Math.round(clampNumber(p.fee, 0, 100000, 0)),
    dateStr: clampString(p.dateStr, 20, formatTicketDate(new Date())),
    timeStr: resolvedTime,
    firstWeightTime: clampString(p.firstWeightTime || resolvedTime, 20, resolvedTime),
    isoDate: clampString(p.isoDate, 16, formatIsoDate(new Date())),
    createdAt: clampString(p.createdAt, 40, nowIso),
    createdByRole: p.createdByRole === 'admin' || p.createdByRole === 'super_admin' ? p.createdByRole : 'operator',
    syncStatus: 'synced',
  };
}

export function sanitizeAuditLogForFirestore(l: AuditLogEntry): AuditLogEntry {
  const base: AuditLogEntry = {
    id: sanitizeFirestoreId(l.id),
    timestamp: clampString(l.timestamp, 40, new Date().toISOString()),
    action: clampString(l.action, 40, 'LOGIN') as AuditLogEntry['action'],
    actorRole: l.actorRole === 'admin' || l.actorRole === 'super_admin' ? l.actorRole : 'operator',
    summary: clampString(l.summary, 500, 'System event'),
    syncStatus: 'synced',
  };
  if (l.targetId && String(l.targetId).trim().length > 0) {
    base.targetId = sanitizeFirestoreId(String(l.targetId));
  }
  return base;
}

export function normalizePaperSize(value: unknown): import('../types/kanta').PaperSizeOption {
  if (value === 'Half-A4' || value === 'A5' || value === 'Letter' || value === 'A4') {
    return value;
  }
  return 'A4';
}

export function sanitizeSettingsForFirestore(s: StationSettings): StationSettings {
  const pinStr = (val: string, fallback: string) => {
    const trimmed = clampString(val, 20, fallback);
    return trimmed.length >= 3 ? trimmed : fallback;
  };

  return {
    titleUrdu: clampString(s.titleUrdu, 120, 'الحمید کمپیوٹرئزڈ کانٹا'),
    addressUrdu: clampString(s.addressUrdu, 160, 'بنگلہ روڈ 76/4r ہارون آباد'),
    operatorName: clampString(s.operatorName, 80, 'محمد آصف علی'),
    operatorPhone1: clampString(s.operatorPhone1, 32, '0333-6303476'),
    operatorPhoneLabel: clampString(s.operatorPhoneLabel, 60, 'آپریٹر نمبر'),
    operatorPhone2: clampString(s.operatorPhone2, 32, '0319-4355900'),
    capacityLabel: clampString(s.capacityLabel, 60, 'گنجائش 80 ٹن'),
    serviceBanner: clampString(s.serviceBanner, 60, '24 گھنٹے سروس'),
    sloganUrdu: clampString(s.sloganUrdu, 160, 'ہمارا نصب العین تجارت نہیں خدمت ہے۔'),
    guaranteeUrdu: clampString(s.guaranteeUrdu, 120, 'معیار اور مقدار کے ضامن'),
    defaultFee: Math.round(clampNumber(s.defaultFee, 0, 100000, 400)),
    licenseActive: Boolean(s.licenseActive),
    licenseHolder: clampString(s.licenseHolder, 160, 'Al-Hameed Computerized Kanta · Grafino IT Group'),
    pins: {
      operator: pinStr(s.pins?.operator, '1234'),
      admin: pinStr(s.pins?.admin, '7676'),
      super_admin: pinStr(s.pins?.super_admin, '8585'),
    },
    updatedAt: clampString(s.updatedAt, 40, new Date().toISOString()),
  };
}

export interface DailyClosingSummary {
  isoDate: string;
  totalVehicles: number;
  totalNetKg: number;
  maunds40: string;
  maunds37324: string;
  totalCash: number;
  tickets: TicketRecord[];
}

export function computeDailyClosingSummary(
  tickets: TicketRecord[],
  isoDate: string = formatIsoDate(new Date())
): DailyClosingSummary {
  const todaysTickets = tickets
    .filter((t) => t.isoDate === isoDate)
    .sort((a, b) => compareSerialAsc(a.serialNo, b.serialNo));

  let totalNetKg = 0;
  let totalCash = 0;
  for (const t of todaysTickets) {
    totalNetKg += Number.isFinite(t.netWeight) ? t.netWeight : 0;
    totalCash += Number.isFinite(t.fee) ? t.fee : 0;
  }

  return {
    isoDate,
    totalVehicles: todaysTickets.length,
    totalNetKg,
    maunds40: calculateMaunds40(totalNetKg),
    maunds37324: calculateMaunds37324(totalNetKg),
    totalCash,
    tickets: todaysTickets,
  };
}


