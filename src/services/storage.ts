import type {
  AuditLogEntry,
  AuthSession,
  OrientationOption,
  PaperSizeOption,
  PendingVehicle,
  StationSettings,
  TicketRecord,
} from '../types/kanta';
import {
  calculateMaunds37324,
  calculateMaunds40,
  calculateNetWeight,
  formatIsoDate,
  formatTicketDate,
  generateTicketSerial,
  parseSerialNumeric,
} from '../utils/weighingMath';

const DB_NAME = 'al_hameed_kanta_db';
const DB_VERSION = 1;
const STORE_NAME = 'kanta_state';

const LS_KEYS = {
  TICKETS: 'alhameed_tickets_v1',
  PENDING: 'alhameed_pending_v1',
  AUDIT: 'alhameed_audit_v1',
  SETTINGS: 'alhameed_settings_v1',
  PRINTER_PREFS: 'alhameed_printer_prefs_v1',
  RECEIPT_LAYOUT: 'alhameed_receipt_layout_v1',
  SESSION: 'alhameed_session_v1',
  SEEDED: 'alhameed_seeded_v1',
};

export interface LocalPrinterPrefs {
  printerName: string;
  paperSize: PaperSizeOption;
}

export interface ReceiptLayoutPrefs {
  paperSize: PaperSizeOption;
  orientation: OrientationOption;
  receiptFontScale: number;
  receiptWidthMm: number;
  receiptHeightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
}

export const DEFAULT_RECEIPT_LAYOUT: ReceiptLayoutPrefs = {
  paperSize: 'A4',
  orientation: 'portrait',
  receiptFontScale: 120,
  receiptWidthMm: 210,
  receiptHeightMm: 148,
  marginTopMm: 5,
  marginBottomMm: 5,
  marginLeftMm: 5,
  marginRightMm: 5,
};

export function normalizeReceiptPaperSize(value: unknown): PaperSizeOption {
  if (
    value === 'A4' ||
    value === 'A5' ||
    value === 'Thermal80mm' ||
    value === 'Custom' ||
    value === 'Half-A4' ||
    value === 'Letter'
  ) {
    return value;
  }
  return 'A4';
}

export function normalizeOrientation(value: unknown): OrientationOption {
  return value === 'landscape' ? 'landscape' : 'portrait';
}

function clampLayoutValue(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(Math.min(max, Math.max(min, num)));
}

export function normalizeReceiptLayoutPrefs(
  prefs?: (Partial<ReceiptLayoutPrefs> & { receiptMarginMm?: number }) | null
): ReceiptLayoutPrefs {
  const legacyMargin =
    prefs?.receiptMarginMm !== undefined
      ? clampLayoutValue(prefs.receiptMarginMm, 0, 40, DEFAULT_RECEIPT_LAYOUT.marginTopMm)
      : undefined;

  return {
    paperSize: normalizeReceiptPaperSize(prefs?.paperSize),
    orientation: normalizeOrientation(prefs?.orientation),
    receiptFontScale: clampLayoutValue(
      prefs?.receiptFontScale,
      70,
      180,
      DEFAULT_RECEIPT_LAYOUT.receiptFontScale
    ),
    receiptWidthMm: clampLayoutValue(
      prefs?.receiptWidthMm,
      40,
      400,
      DEFAULT_RECEIPT_LAYOUT.receiptWidthMm
    ),
    receiptHeightMm: clampLayoutValue(
      prefs?.receiptHeightMm,
      40,
      400,
      DEFAULT_RECEIPT_LAYOUT.receiptHeightMm
    ),
    marginTopMm: clampLayoutValue(
      prefs?.marginTopMm,
      0,
      40,
      legacyMargin ?? DEFAULT_RECEIPT_LAYOUT.marginTopMm
    ),
    marginBottomMm: clampLayoutValue(
      prefs?.marginBottomMm,
      0,
      40,
      legacyMargin ?? DEFAULT_RECEIPT_LAYOUT.marginBottomMm
    ),
    marginLeftMm: clampLayoutValue(
      prefs?.marginLeftMm,
      0,
      40,
      legacyMargin ?? DEFAULT_RECEIPT_LAYOUT.marginLeftMm
    ),
    marginRightMm: clampLayoutValue(
      prefs?.marginRightMm,
      0,
      40,
      legacyMargin ?? DEFAULT_RECEIPT_LAYOUT.marginRightMm
    ),
  };
}

export function loadReceiptLayoutPrefs(): ReceiptLayoutPrefs {
  const saved = readLocalJson<Partial<ReceiptLayoutPrefs> & { receiptMarginMm?: number }>(
    LS_KEYS.RECEIPT_LAYOUT
  );
  return normalizeReceiptLayoutPrefs(saved);
}

export function saveReceiptLayoutPrefs(
  prefs: Partial<ReceiptLayoutPrefs> & { receiptMarginMm?: number }
): ReceiptLayoutPrefs {
  const current = loadReceiptLayoutPrefs();
  const next = normalizeReceiptLayoutPrefs({
    ...current,
    ...prefs,
  });
  writeLocalJson(LS_KEYS.RECEIPT_LAYOUT, next);
  return next;
}

export function loadPrinterPrefs(): LocalPrinterPrefs {
  const saved = readLocalJson<Partial<LocalPrinterPrefs>>(LS_KEYS.PRINTER_PREFS);
  return {
    printerName: typeof saved?.printerName === 'string' ? saved.printerName : '',
    paperSize: normalizeReceiptPaperSize(saved?.paperSize),
  };
}

export function savePrinterPrefs(prefs: Partial<LocalPrinterPrefs>): LocalPrinterPrefs {
  const current = loadPrinterPrefs();
  const next: LocalPrinterPrefs = {
    printerName:
      typeof prefs.printerName === 'string' ? prefs.printerName : current.printerName,
    paperSize:
      prefs.paperSize !== undefined
        ? normalizeReceiptPaperSize(prefs.paperSize)
        : current.paperSize,
  };
  writeLocalJson(LS_KEYS.PRINTER_PREFS, next);
  return next;
}

export const DEFAULT_SETTINGS: StationSettings = {
  titleUrdu: 'الحمید کمپیوٹرئزڈ کانٹا',
  addressUrdu: 'بنگلہ روڈ 76/4r ہارون آباد',
  operatorName: 'محمد آصف علی',
  operatorPhone1: '0333-6303476',
  operatorPhoneLabel: 'آپریٹر نمبر',
  operatorPhone2: '0319-4355900',
  capacityLabel: 'گنجائش 80 ٹن',
  serviceBanner: '24 گھنٹے سروس',
  sloganUrdu: 'ہمارا نصب العین تجارت نہیں خدمت ہے۔',
  guaranteeUrdu: 'معیار اور مقدار کے ضامن',
  defaultFee: 400,
  licenseActive: true,
  licenseHolder: 'Al-Hameed Computerized Kanta · Grafino IT Group',
  pins: {
    operator: '1234',
    admin: '7676',
    super_admin: '8585',
  },
  printerName: '',
  paperSize: DEFAULT_RECEIPT_LAYOUT.paperSize,
  orientation: DEFAULT_RECEIPT_LAYOUT.orientation,
  receiptFontScale: DEFAULT_RECEIPT_LAYOUT.receiptFontScale,
  receiptWidthMm: DEFAULT_RECEIPT_LAYOUT.receiptWidthMm,
  receiptHeightMm: DEFAULT_RECEIPT_LAYOUT.receiptHeightMm,
  receiptMarginMm: DEFAULT_RECEIPT_LAYOUT.marginTopMm,
  marginTopMm: DEFAULT_RECEIPT_LAYOUT.marginTopMm,
  marginBottomMm: DEFAULT_RECEIPT_LAYOUT.marginBottomMm,
  marginLeftMm: DEFAULT_RECEIPT_LAYOUT.marginLeftMm,
  marginRightMm: DEFAULT_RECEIPT_LAYOUT.marginRightMm,
  updatedAt: new Date().toISOString(),
};

function buildSeedData(): {
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  auditLogs: AuditLogEntry[];
} {
  const now = new Date();
  const todayIso = formatIsoDate(now);
  const todayStr = formatTicketDate(now);

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yIso = formatIsoDate(yesterday);
  const yStr = formatTicketDate(yesterday);

  const twoDaysAgo = new Date(now);
  twoDaysAgo.setDate(now.getDate() - 2);
  const t2Iso = formatIsoDate(twoDaysAgo);
  const t2Str = formatTicketDate(twoDaysAgo);

  const seedTicketsRaw: Array<
    Omit<TicketRecord, 'netWeight' | 'maunds40' | 'maunds37324'>
  > = [
    {
      id: 'ticket-seed-3',
      serialNo: 3,
      vehicleNumber: 'AHK1234',
      customerName: 'بسم اللہ رائس ملز',
      productName: 'دھان / Paddy',
      firstWeight: 28450,
      secondWeight: 12150,
      fee: 400,
      dateStr: todayStr,
      timeStr: '15:30',
      firstWeightTime: '14:10',
      secondWeightTime: '15:30',
      isoDate: todayIso,
      createdAt: `${todayIso}T10:30:00.000Z`,
      updatedAt: `${todayIso}T10:30:00.000Z`,
      createdByRole: 'operator',
      syncStatus: 'synced',
      reprintCount: 0,
    },
    {
      id: 'ticket-seed-2',
      serialNo: 2,
      vehicleNumber: 'LHR-8842',
      customerName: 'المدینہ کاٹن فیکٹری',
      productName: 'کپاس / Cotton Seed',
      firstWeight: 34200,
      secondWeight: 14200,
      fee: 500,
      dateStr: yStr,
      timeStr: '16:20',
      firstWeightTime: '15:05',
      secondWeightTime: '16:20',
      isoDate: yIso,
      createdAt: `${yIso}T11:20:00.000Z`,
      updatedAt: `${yIso}T11:20:00.000Z`,
      createdByRole: 'admin',
      syncStatus: 'synced',
      reprintCount: 1,
    },
    {
      id: 'ticket-seed-1',
      serialNo: 1,
      vehicleNumber: 'BWN-4410',
      customerName: 'ہارون ٹریڈرز 76/4R',
      productName: 'گندم / Wheat',
      firstWeight: 22800,
      secondWeight: 9800,
      fee: 400,
      dateStr: t2Str,
      timeStr: '11:05',
      firstWeightTime: '10:20',
      secondWeightTime: '11:05',
      isoDate: t2Iso,
      createdAt: `${t2Iso}T06:05:00.000Z`,
      updatedAt: `${t2Iso}T06:05:00.000Z`,
      createdByRole: 'operator',
      syncStatus: 'synced',
      reprintCount: 0,
    },
  ];

  const tickets: TicketRecord[] = seedTicketsRaw.map((t) => {
    const netWeight = calculateNetWeight(t.firstWeight, t.secondWeight);
    return {
      ...t,
      netWeight,
      maunds40: calculateMaunds40(netWeight),
      maunds37324: calculateMaunds37324(netWeight),
    };
  });

  const pendingVehicles: PendingVehicle[] = [
    {
      id: 'pending-seed-4',
      serialNo: 4,
      vehicleNumber: 'FDL-7190',
      customerName: 'چشتیہ فلور ملز',
      productName: 'مکئی / Maize',
      firstWeight: 26700,
      fee: 400,
      dateStr: todayStr,
      timeStr: '09:15',
      firstWeightTime: '09:15',
      isoDate: todayIso,
      createdAt: `${todayIso}T04:15:00.000Z`,
      createdByRole: 'operator',
      syncStatus: 'synced',
    },
  ];

  const auditLogs: AuditLogEntry[] = [
    {
      id: 'audit-seed-1',
      timestamp: `${t2Iso}T06:05:00.000Z`,
      action: 'TICKET_COMPLETED',
      actorRole: 'operator',
      summary: 'Completed S.No #1 for BWN-4410 (Net: 13,000 Kg, Fee: 400 Rs)',
      targetId: 'ticket-seed-1',
      syncStatus: 'synced',
    },
    {
      id: 'audit-seed-2',
      timestamp: `${yIso}T11:20:00.000Z`,
      action: 'TICKET_COMPLETED',
      actorRole: 'admin',
      summary: 'Completed S.No #2 for LHR-8842 (Net: 20,000 Kg, Fee: 500 Rs)',
      targetId: 'ticket-seed-2',
      syncStatus: 'synced',
    },
    {
      id: 'audit-seed-3',
      timestamp: `${todayIso}T04:15:00.000Z`,
      action: 'FIRST_WEIGHT_SAVED',
      actorRole: 'operator',
      summary: 'Saved 1st weight for FDL-7190 (26,700 Kg) awaiting tare/gross',
      targetId: 'pending-seed-4',
      syncStatus: 'synced',
    },
  ];

  return { tickets, pendingVehicles, auditLogs };
}

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function readLocalJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors in restricted storage environments
  }
}

export interface HydratedKantaState {
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  auditLogs: AuditLogEntry[];
  settings: StationSettings;
}

export async function loadInitialKantaState(): Promise<HydratedKantaState> {
  const seededFlag = localStorage.getItem(LS_KEYS.SEEDED);

  const [idbTickets, idbPending, idbAudit, idbSettings] = await Promise.all([
    idbGet<TicketRecord[]>(LS_KEYS.TICKETS),
    idbGet<PendingVehicle[]>(LS_KEYS.PENDING),
    idbGet<AuditLogEntry[]>(LS_KEYS.AUDIT),
    idbGet<StationSettings>(LS_KEYS.SETTINGS),
  ]);

  const lsTickets = readLocalJson<TicketRecord[]>(LS_KEYS.TICKETS);
  const lsPending = readLocalJson<PendingVehicle[]>(LS_KEYS.PENDING);
  const lsAudit = readLocalJson<AuditLogEntry[]>(LS_KEYS.AUDIT);
  const lsSettings = readLocalJson<StationSettings>(LS_KEYS.SETTINGS);

  if (!seededFlag && !idbTickets && !lsTickets) {
    const seed = buildSeedData();
    const printerPrefs = loadPrinterPrefs();
    const initialSettings: StationSettings = {
      ...DEFAULT_SETTINGS,
      printerName: printerPrefs.printerName,
      paperSize: printerPrefs.paperSize,
    };
    await Promise.all([
      saveTickets(seed.tickets),
      savePendingVehicles(seed.pendingVehicles),
      saveAuditLogs(seed.auditLogs),
      saveSettings(initialSettings),
    ]);
    localStorage.setItem(LS_KEYS.SEEDED, '1');
    return {
      tickets: seed.tickets,
      pendingVehicles: seed.pendingVehicles,
      auditLogs: seed.auditLogs,
      settings: initialSettings,
    };
  }

  const existingSettings = idbSettings ?? lsSettings;
  const loadedPins = existingSettings?.pins;
  const isLegacyDefaults =
    loadedPins &&
    loadedPins.operator === '1111' &&
    loadedPins.admin === '2222' &&
    loadedPins.super_admin === '9999';

  const printerPrefs = loadPrinterPrefs();
  const hasSavedLayoutPrefs = Boolean(localStorage.getItem(LS_KEYS.RECEIPT_LAYOUT));
  const savedLayoutPrefs = loadReceiptLayoutPrefs();
  const resolvedLayout = hasSavedLayoutPrefs
    ? savedLayoutPrefs
    : normalizeReceiptLayoutPrefs(existingSettings);

  const resolvedSettings: StationSettings = {
    ...DEFAULT_SETTINGS,
    ...(existingSettings ?? {}),
    ...resolvedLayout,
    printerName: printerPrefs.printerName || existingSettings?.printerName || '',
    paperSize: normalizeReceiptPaperSize(
      localStorage.getItem(LS_KEYS.PRINTER_PREFS)
        ? printerPrefs.paperSize
        : resolvedLayout.paperSize
    ),
    pins: isLegacyDefaults
      ? DEFAULT_SETTINGS.pins
      : {
          ...DEFAULT_SETTINGS.pins,
          ...(loadedPins ?? {}),
        },
  };

  if (isLegacyDefaults) {
    await saveSettings(resolvedSettings);
  }

  return {
    tickets: idbTickets ?? lsTickets ?? [],
    pendingVehicles: idbPending ?? lsPending ?? [],
    auditLogs: idbAudit ?? lsAudit ?? [],
    settings: resolvedSettings,
  };
}

export async function saveTickets(tickets: TicketRecord[]): Promise<void> {
  writeLocalJson(LS_KEYS.TICKETS, tickets);
  await idbSet(LS_KEYS.TICKETS, tickets);
}

export async function savePendingVehicles(pending: PendingVehicle[]): Promise<void> {
  writeLocalJson(LS_KEYS.PENDING, pending);
  await idbSet(LS_KEYS.PENDING, pending);
}

export async function saveAuditLogs(logs: AuditLogEntry[]): Promise<void> {
  writeLocalJson(LS_KEYS.AUDIT, logs);
  await idbSet(LS_KEYS.AUDIT, logs);
}

export async function saveSettings(settings: StationSettings): Promise<void> {
  saveReceiptLayoutPrefs({
    paperSize: settings.paperSize,
    orientation: settings.orientation,
    receiptFontScale: settings.receiptFontScale,
    receiptWidthMm: settings.receiptWidthMm,
    receiptHeightMm: settings.receiptHeightMm,
    receiptMarginMm: settings.receiptMarginMm,
    marginTopMm: settings.marginTopMm,
    marginBottomMm: settings.marginBottomMm,
    marginLeftMm: settings.marginLeftMm,
    marginRightMm: settings.marginRightMm,
  });
  if (settings.paperSize !== undefined || settings.printerName !== undefined) {
    savePrinterPrefs({
      printerName: settings.printerName,
      paperSize: settings.paperSize,
    });
  }
  writeLocalJson(LS_KEYS.SETTINGS, settings);
  await idbSet(LS_KEYS.SETTINGS, settings);
}

export function loadSavedSession(): AuthSession | null {
  return readLocalJson<AuthSession>(LS_KEYS.SESSION);
}

export function saveSession(session: AuthSession | null): void {
  if (!session) {
    localStorage.removeItem(LS_KEYS.SESSION);
    return;
  }
  writeLocalJson(LS_KEYS.SESSION, session);
}

export { generateTicketSerial };

export function getNextSerialNumber(
  tickets: TicketRecord[],
  pendingVehicles: PendingVehicle[]
): number {
  let max = 0;
  for (const t of tickets) {
    const n = parseSerialNumeric(t.serialNo);
    if (n > max) max = n;
  }
  for (const p of pendingVehicles) {
    const n = parseSerialNumeric(p.serialNo);
    if (n > max) max = n;
  }
  return max + 1;
}
