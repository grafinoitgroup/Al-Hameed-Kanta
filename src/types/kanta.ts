export type UserRole = 'super_admin' | 'admin' | 'operator';

export type SyncStatus = 'pending' | 'synced';

export type AppTab = 'terminal' | 'slips' | 'owner' | 'developer';

export interface AuthSession {
  role: UserRole;
  displayName: string;
  urduRoleTitle: string;
  loggedInAt: string;
}

export interface TicketRecord {
  id: string;
  serialNo: number | string;
  isOfflineSerial?: boolean;
  clientId?: string;
  vehicleNumber: string;
  customerName: string;
  productName: string;
  firstWeight: number;
  secondWeight: number;
  netWeight: number;
  maunds40: string;
  maunds37324: string;
  fee: number;
  dateStr: string; // MM/DD/YYYY e.g. 04/28/2026
  timeStr: string; // HH:mm e.g. 19:45
  firstWeightTime?: string; // HH:mm when 1st weight was recorded
  secondWeightTime?: string; // HH:mm when 2nd weight was recorded
  isoDate: string; // YYYY-MM-DD for filtering
  createdAt: string;
  updatedAt: string;
  createdByRole: UserRole;
  syncStatus: SyncStatus;
  reprintCount: number;
}

export interface PendingVehicle {
  id: string;
  serialNo: number | string;
  isOfflineSerial?: boolean;
  clientId?: string;
  vehicleNumber: string;
  customerName: string;
  productName: string;
  firstWeight: number;
  fee: number;
  dateStr: string;
  timeStr: string;
  firstWeightTime?: string;
  isoDate: string;
  createdAt: string;
  createdByRole: UserRole;
  syncStatus: SyncStatus;
}

export type AuditActionType =
  | 'FIRST_WEIGHT_SAVED'
  | 'TICKET_COMPLETED'
  | 'TICKET_REPRINTED'
  | 'TICKET_PDF_SAVED'
  | 'TICKET_EDITED'
  | 'TICKET_ADDED'
  | 'TICKET_DELETED'
  | 'PENDING_DELETED'
  | 'TICKET_SERIAL_RECONCILED'
  | 'DATA_CLEARED'
  | 'SETTINGS_UPDATED'
  | 'LICENSE_TOGGLED'
  | 'BACKUP_RESTORED'
  | 'FORCE_SYNC'
  | 'LOGIN'
  | 'LOGOUT';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action: AuditActionType;
  actorRole: UserRole;
  summary: string;
  targetId?: string;
  syncStatus: SyncStatus;
}

export interface RolePins {
  operator: string;
  admin: string;
  super_admin: string;
}

export type PaperSizeOption =
  | 'A4'
  | 'A5'
  | 'Thermal80mm'
  | 'Custom'
  | 'Half-A4'
  | 'Letter';

export type OrientationOption = 'portrait' | 'landscape';

export interface PrinterInfo {
  name: string;
  displayName: string;
  isDefault?: boolean;
}

export interface SilentPrintOptions {
  printerName?: string;
  deviceName?: string;
  paperSize?: PaperSizeOption;
  landscape?: boolean;
  receiptWidthMm?: number;
  receiptHeightMm?: number;
}

export interface StationSettings {
  titleUrdu: string;
  addressUrdu: string;
  operatorName: string;
  operatorPhone1: string;
  operatorPhoneLabel: string;
  operatorPhone2: string;
  capacityLabel: string;
  serviceBanner: string;
  sloganUrdu: string;
  guaranteeUrdu: string;
  defaultFee: number;
  licenseActive: boolean;
  licenseHolder: string;
  pins: RolePins;
  printerName?: string;
  paperSize?: PaperSizeOption;
  orientation?: OrientationOption;
  receiptFontScale?: number;
  receiptWidthMm?: number;
  receiptHeightMm?: number;
  receiptMarginMm?: number;
  marginTopMm?: number;
  marginBottomMm?: number;
  marginLeftMm?: number;
  marginRightMm?: number;
  updatedAt: string;
}

export interface ElectronPrintAPI {
  silentPrint?: (options?: SilentPrintOptions) => Promise<boolean | void> | void;
  getPrinters?: () => Promise<PrinterInfo[]>;
  saveAsPdf?: (filename?: string) => Promise<void> | void;
}

declare global {
  interface Window {
    electronAPI?: ElectronPrintAPI;
  }
}
