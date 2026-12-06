import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  writeBatch,
} from 'firebase/firestore';
import { db, firebaseConfig, OperationType } from '../firebaseConfig';
import type {
  AuditLogEntry,
  PendingVehicle,
  StationSettings,
  TicketRecord,
} from '../types/kanta';
import {
  sanitizeAuditLogForFirestore,
  sanitizeFirestoreId,
  sanitizePendingForFirestore,
  sanitizeSettingsForFirestore,
  sanitizeTicketForFirestore,
} from '../utils/weighingMath';

export type CloudSyncStatus = 'checking' | 'connected' | 'rules_required' | 'offline';

export interface SyncPayload {
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  auditLogs: AuditLogEntry[];
  settings: StationSettings;
  deletedTicketIds?: string[];
  deletedPendingIds?: string[];
  deletedAuditLogIds?: string[];
  force?: boolean;
  replaceAll?: boolean;
}

export interface SyncResponse {
  ok: boolean;
  syncedAt: string;
  cloudSynced: boolean;
  cloudStatus: CloudSyncStatus;
  cloudError?: string;
  counts?: {
    tickets: number;
    pendingVehicles: number;
    auditLogs: number;
  };
}

export interface CloudPullResult {
  ok: boolean;
  cloudStatus: CloudSyncStatus;
  error?: string;
  tickets?: TicketRecord[];
  pendingVehicles?: PendingVehicle[];
  auditLogs?: AuditLogEntry[];
  settings?: StationSettings;
}

export function classifyFirestoreError(err: unknown): {
  status: 'rules_required' | 'offline';
  message: string;
} {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const msg = err instanceof Error ? err.message : String(err);
  const lower = `${code} ${msg}`.toLowerCase();

  if (lower.includes('permission-denied') || lower.includes('permission') || lower.includes('insufficient')) {
    return {
      status: 'rules_required',
      message:
        'Firestore rejected the request (permission-denied). Paste the provided firestore.rules into Firebase Console -> Firestore Database -> Rules.',
    };
  }

  return {
    status: 'offline',
    message: msg || 'Unable to reach Cloud Firestore right now.',
  };
}

function logFirestoreIssue(err: unknown, operationType: OperationType, path: string): void {
  const info = {
    error: err instanceof Error ? err.message : String(err),
    operationType,
    path,
    projectId: firebaseConfig.projectId,
  };
  console.warn('Firestore Sync Notice:', JSON.stringify(info));
}

async function commitInBatches(
  operations: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const chunk = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      op(batch);
    }
    await batch.commit();
  }
}

export async function pushPendingToServer(payload: SyncPayload): Promise<SyncResponse> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      syncedAt: '',
      cloudSynced: false,
      cloudStatus: 'offline',
      cloudError: 'Device is offline. Changes queued safely in IndexedDB.',
    };
  }

  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    const ticketsToSync = payload.force
      ? payload.tickets
      : payload.tickets.filter((t) => t.syncStatus === 'pending');

    for (const ticket of ticketsToSync) {
      const clean = sanitizeTicketForFirestore(ticket);
      const ref = doc(db, 'tickets', clean.id);
      ops.push((batch) => batch.set(ref, clean));
    }

    const pendingToSync = payload.force
      ? payload.pendingVehicles
      : payload.pendingVehicles.filter((p) => p.syncStatus === 'pending');

    for (const pending of pendingToSync) {
      const clean = sanitizePendingForFirestore(pending);
      const ref = doc(db, 'pending_vehicles', clean.id);
      ops.push((batch) => batch.set(ref, clean));
    }

    for (const deletedTicketId of payload.deletedTicketIds ?? []) {
      const cleanId = sanitizeFirestoreId(deletedTicketId);
      const ref = doc(db, 'tickets', cleanId);
      ops.push((batch) => batch.delete(ref));
    }

    for (const deletedId of payload.deletedPendingIds ?? []) {
      const cleanId = sanitizeFirestoreId(deletedId);
      const ref = doc(db, 'pending_vehicles', cleanId);
      ops.push((batch) => batch.delete(ref));
    }

    for (const deletedLogId of payload.deletedAuditLogIds ?? []) {
      const cleanId = sanitizeFirestoreId(deletedLogId);
      const ref = doc(db, 'audit_logs', cleanId);
      ops.push((batch) => batch.delete(ref));
    }

    // Station config/default
    const cleanSettings = sanitizeSettingsForFirestore(payload.settings);
    ops.push((batch) => batch.set(doc(db, 'station_config', 'default'), cleanSettings));

    // Audit logs are append-only in firestore.rules (allow update: if false)
    const pendingLogs = payload.auditLogs.filter((l) => l.syncStatus === 'pending');
    if (pendingLogs.length > 0 && pendingLogs.length <= 20) {
      for (const entry of pendingLogs) {
        const cleanLog = sanitizeAuditLogForFirestore(entry);
        const logRef = doc(db, 'audit_logs', cleanLog.id);
        const existingSnap = await getDoc(logRef);
        if (!existingSnap.exists()) {
          ops.push((batch) => batch.set(logRef, cleanLog));
        }
      }
    } else {
      for (const entry of pendingLogs) {
        const cleanLog = sanitizeAuditLogForFirestore(entry);
        const logRef = doc(db, 'audit_logs', cleanLog.id);
        ops.push((batch) => batch.set(logRef, cleanLog));
      }
    }

    if (ops.length > 0) {
      await commitInBatches(ops);
    }

    const syncedAt = new Date().toISOString();
    return {
      ok: true,
      syncedAt,
      cloudSynced: true,
      cloudStatus: 'connected',
      counts: {
        tickets: ticketsToSync.length,
        pendingVehicles: pendingToSync.length,
        auditLogs: pendingLogs.length,
      },
    };
  } catch (err) {
    logFirestoreIssue(err, OperationType.WRITE, 'tickets|pending_vehicles|audit_logs|station_config');
    const classified = classifyFirestoreError(err);
    return {
      ok: false,
      syncedAt: '',
      cloudSynced: false,
      cloudStatus: classified.status,
      cloudError: classified.message,
    };
  }
}

export async function pullStateFromFirestore(): Promise<CloudPullResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      cloudStatus: 'offline',
      error: 'Device is offline.',
    };
  }

  try {
    const [ticketsSnap, pendingSnap, auditSnap, configSnap] = await Promise.all([
      getDocs(query(collection(db, 'tickets'), limit(500))),
      getDocs(query(collection(db, 'pending_vehicles'), limit(200))),
      getDocs(query(collection(db, 'audit_logs'), limit(300))),
      getDoc(doc(db, 'station_config', 'default')),
    ]);

    const tickets: TicketRecord[] = ticketsSnap.docs.map((d) => ({
      ...(d.data() as TicketRecord),
      syncStatus: 'synced',
    }));

    const pendingVehicles: PendingVehicle[] = pendingSnap.docs.map((d) => ({
      ...(d.data() as PendingVehicle),
      syncStatus: 'synced',
    }));

    const auditLogs: AuditLogEntry[] = auditSnap.docs.map((d) => ({
      ...(d.data() as AuditLogEntry),
      syncStatus: 'synced',
    }));

    const settings = configSnap.exists() ? (configSnap.data() as StationSettings) : undefined;

    return {
      ok: true,
      cloudStatus: 'connected',
      tickets,
      pendingVehicles,
      auditLogs,
      settings,
    };
  } catch (err) {
    logFirestoreIssue(err, OperationType.LIST, 'tickets|pending_vehicles|audit_logs|station_config');
    const classified = classifyFirestoreError(err);
    return {
      ok: false,
      cloudStatus: classified.status,
      error: classified.message,
    };
  }
}

export function mergeCloudState(
  local: {
    tickets: TicketRecord[];
    pendingVehicles: PendingVehicle[];
    auditLogs: AuditLogEntry[];
    settings: StationSettings;
    deletedPendingIds: string[];
    deletedTicketIds?: string[];
    deletedAuditLogIds?: string[];
  },
  remote: {
    tickets?: TicketRecord[];
    pendingVehicles?: PendingVehicle[];
    auditLogs?: AuditLogEntry[];
    settings?: StationSettings;
  }
): {
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  auditLogs: AuditLogEntry[];
  settings: StationSettings;
} {
  const deletedPendingSet = new Set(local.deletedPendingIds);
  const deletedTicketSet = new Set(local.deletedTicketIds ?? []);
  const deletedLogSet = new Set(local.deletedAuditLogIds ?? []);

  const ticketMap = new Map<string, TicketRecord>();
  for (const rt of remote.tickets ?? []) {
    if (!deletedTicketSet.has(rt.id)) {
      ticketMap.set(rt.id, { ...rt, syncStatus: 'synced' });
    }
  }
  for (const lt of local.tickets) {
    if (deletedTicketSet.has(lt.id)) continue;
    const existing = ticketMap.get(lt.id);
    if (!existing || lt.syncStatus === 'pending' || lt.updatedAt > existing.updatedAt) {
      ticketMap.set(lt.id, lt);
    }
  }
  const mergedTickets = Array.from(ticketMap.values()).sort((a, b) => b.serialNo - a.serialNo);

  const pendingMap = new Map<string, PendingVehicle>();
  for (const rp of remote.pendingVehicles ?? []) {
    if (!deletedPendingSet.has(rp.id)) {
      pendingMap.set(rp.id, { ...rp, syncStatus: 'synced' });
    }
  }
  for (const lp of local.pendingVehicles) {
    if (!deletedPendingSet.has(lp.id)) {
      pendingMap.set(lp.id, lp);
    }
  }
  const mergedPending = Array.from(pendingMap.values()).sort((a, b) => b.serialNo - a.serialNo);

  const logMap = new Map<string, AuditLogEntry>();
  for (const rl of remote.auditLogs ?? []) {
    if (!deletedLogSet.has(rl.id)) {
      logMap.set(rl.id, { ...rl, syncStatus: 'synced' });
    }
  }
  for (const ll of local.auditLogs) {
    if (deletedLogSet.has(ll.id)) continue;
    if (!logMap.has(ll.id) || ll.syncStatus === 'pending') {
      logMap.set(ll.id, ll);
    }
  }
  const mergedLogs = Array.from(logMap.values()).sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  );

  const mergedSettings =
    remote.settings && remote.settings.updatedAt > local.settings.updatedAt
      ? remote.settings
      : local.settings;

  return {
    tickets: mergedTickets,
    pendingVehicles: mergedPending,
    auditLogs: mergedLogs,
    settings: mergedSettings,
  };
}

export function countPendingItems(
  tickets: TicketRecord[],
  pendingVehicles: PendingVehicle[],
  auditLogs: AuditLogEntry[]
): number {
  const pendingTickets = tickets.filter((t) => t.syncStatus === 'pending').length;
  const pendingQueued = pendingVehicles.filter((p) => p.syncStatus === 'pending').length;
  const pendingLogs = auditLogs.filter((l) => l.syncStatus === 'pending').length;
  return pendingTickets + pendingQueued + pendingLogs;
}
