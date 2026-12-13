import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  writeBatch,
} from 'firebase/firestore';
import { app, db, firebaseConfig, OperationType, testFirestoreConnection } from '../firebaseConfig';
import type {
  AuditLogEntry,
  PendingVehicle,
  StationSettings,
  TicketRecord,
} from '../types/kanta';
import {
  compareSerialDesc,
  reconcileOfflineSerials,
  sanitizeAuditLogForFirestore,
  sanitizeFirestoreId,
  sanitizePendingForFirestore,
  sanitizeSettingsForFirestore,
  sanitizeTicketForFirestore,
  type SerialReconciliationEvent,
} from '../utils/weighingMath';

export type CloudSyncStatus = 'checking' | 'connected' | 'rules_required' | 'offline';

export interface SyncPayload {
  tickets: TicketRecord[];
  pendingVehicles: PendingVehicle[];
  auditLogs: AuditLogEntry[];
  settings: StationSettings;
  settingsPending?: boolean;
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
  reconciledTickets?: TicketRecord[];
  reconciledPendingVehicles?: PendingVehicle[];
  reconciliations?: SerialReconciliationEvent[];
  generatedAuditLogs?: AuditLogEntry[];
  counts?: {
    tickets: number;
    pendingVehicles: number;
    auditLogs: number;
  };
}

export interface DiagnosticCheckItem {
  ok: boolean;
  status: 'pass' | 'warn' | 'fail';
  label: string;
  detail: string;
}

export interface SyncDiagnosticReport {
  checkedAt: string;
  localStorageCheck: DiagnosticCheckItem;
  fontCacheCheck: DiagnosticCheckItem;
  firebaseCheck: DiagnosticCheckItem;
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

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

export async function safeTestFirestoreConnection(): Promise<{
  connected: boolean;
  error?: string;
}> {
  if (isOffline()) {
    return { connected: false };
  }
  try {
    return await testFirestoreConnection();
  } catch {
    return { connected: false };
  }
}

function logFirestoreIssue(err: unknown, operationType: OperationType, path: string): void {
  if (isOffline()) return;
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
  if (isOffline()) {
    return {
      ok: false,
      syncedAt: '',
      cloudSynced: false,
      cloudStatus: 'offline',
    };
  }

  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    const ticketsToSyncRaw = payload.force
      ? payload.tickets
      : payload.tickets.filter((t) => t.syncStatus === 'pending');

    const pendingToSyncRaw = payload.force
      ? payload.pendingVehicles
      : payload.pendingVehicles.filter((p) => p.syncStatus === 'pending');

    let ticketsToSync = ticketsToSyncRaw;
    let pendingToSync = pendingToSyncRaw;
    let reconciliations: SerialReconciliationEvent[] = [];

    // Reconcile offline serials (e.g., OFF-7) or colliding numeric serials before writing to Firestore
    if (ticketsToSyncRaw.length > 0 || pendingToSyncRaw.length > 0) {
      const [remoteTicketsSnap, remotePendingSnap] = await Promise.all([
        getDocs(query(collection(db, 'tickets'), limit(500))),
        getDocs(query(collection(db, 'pending_vehicles'), limit(200))),
      ]);

      const remoteTickets = remoteTicketsSnap.docs.map((d) => ({
        id: d.id,
        serialNo: (d.data() as { serialNo?: number | string }).serialNo ?? 0,
      }));
      const remotePendingVehicles = remotePendingSnap.docs.map((d) => ({
        id: d.id,
        serialNo: (d.data() as { serialNo?: number | string }).serialNo ?? 0,
      }));

      const reconciled = reconcileOfflineSerials({
        pendingTickets: ticketsToSyncRaw,
        pendingVehicles: pendingToSyncRaw,
        remoteTickets,
        remotePendingVehicles,
        allLocalTickets: payload.tickets,
        allLocalPending: payload.pendingVehicles,
      });

      ticketsToSync = reconciled.tickets;
      pendingToSync = reconciled.pendingVehicles;
      reconciliations = reconciled.reconciliations;
    }

    for (const ticket of ticketsToSync) {
      const clean = sanitizeTicketForFirestore(ticket);
      const ref = doc(db, 'tickets', clean.id);
      ops.push((batch) => batch.set(ref, clean));
    }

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

    // Push station_config/default only when explicitly dirty or forced
    if (payload.force || payload.settingsPending) {
      const cleanSettings = sanitizeSettingsForFirestore(payload.settings);
      ops.push((batch) => batch.set(doc(db, 'station_config', 'default'), cleanSettings));
    }

    const generatedAuditLogs: AuditLogEntry[] = reconciliations.map((rec, index) => ({
      id: `audit-reconcile-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toISOString(),
      action: 'TICKET_SERIAL_RECONCILED',
      actorRole: 'operator',
      summary: rec.hadCollision
        ? `Reconciled offline ${rec.kind} ${rec.vehicleNumber} serial ${rec.previousSerial} -> #${rec.assignedSerial} (ID ${rec.id} preserved)`
        : `Assigned sequential serial #${rec.assignedSerial} from offline ${rec.previousSerial} (${rec.vehicleNumber})`,
      targetId: rec.id,
      syncStatus: 'synced',
    }));

    if (reconciliations.length > 0) {
      console.info('Offline Serial Reconciliation:', JSON.stringify(reconciliations));
    }

    const pendingLogs = payload.force
      ? [...payload.auditLogs, ...generatedAuditLogs]
      : [...payload.auditLogs.filter((l) => l.syncStatus === 'pending'), ...generatedAuditLogs];

    for (const entry of pendingLogs) {
      const cleanLog = sanitizeAuditLogForFirestore(entry);
      const logRef = doc(db, 'audit_logs', cleanLog.id);
      ops.push((batch) => batch.set(logRef, cleanLog));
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
      reconciledTickets: ticketsToSync,
      reconciledPendingVehicles: pendingToSync,
      reconciliations,
      generatedAuditLogs,
      counts: {
        tickets: ticketsToSync.length,
        pendingVehicles: pendingToSync.length,
        auditLogs: pendingLogs.length,
      },
    };
  } catch (err) {
    if (isOffline()) {
      return {
        ok: false,
        syncedAt: '',
        cloudSynced: false,
        cloudStatus: 'offline',
      };
    }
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
  if (isOffline()) {
    return {
      ok: false,
      cloudStatus: 'offline',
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
    if (isOffline()) {
      return {
        ok: false,
        cloudStatus: 'offline',
      };
    }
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

  const hasRemoteTickets = Array.isArray(remote.tickets);
  const ticketMap = new Map<string, TicketRecord>();
  for (const rt of remote.tickets ?? []) {
    if (!deletedTicketSet.has(rt.id)) {
      ticketMap.set(rt.id, { ...rt, syncStatus: 'synced' });
    }
  }
  for (const lt of local.tickets) {
    if (deletedTicketSet.has(lt.id)) continue;
    const existing = ticketMap.get(lt.id);
    if (lt.syncStatus === 'pending') {
      if (!existing || lt.updatedAt >= existing.updatedAt) {
        ticketMap.set(lt.id, lt);
      }
    } else if (!hasRemoteTickets) {
      ticketMap.set(lt.id, lt);
    } else if (existing && lt.updatedAt > existing.updatedAt) {
      ticketMap.set(lt.id, lt);
    }
  }
  const mergedTickets = Array.from(ticketMap.values()).sort((a, b) =>
    compareSerialDesc(a.serialNo, b.serialNo)
  );

  const hasRemotePending = Array.isArray(remote.pendingVehicles);
  const pendingMap = new Map<string, PendingVehicle>();
  for (const rp of remote.pendingVehicles ?? []) {
    if (!deletedPendingSet.has(rp.id)) {
      pendingMap.set(rp.id, { ...rp, syncStatus: 'synced' });
    }
  }
  for (const lp of local.pendingVehicles) {
    if (deletedPendingSet.has(lp.id)) continue;
    if (lp.syncStatus === 'pending' || !hasRemotePending) {
      pendingMap.set(lp.id, lp);
    }
  }
  const mergedPending = Array.from(pendingMap.values()).sort((a, b) =>
    compareSerialDesc(a.serialNo, b.serialNo)
  );

  const hasRemoteLogs = Array.isArray(remote.auditLogs);
  const logMap = new Map<string, AuditLogEntry>();
  for (const rl of remote.auditLogs ?? []) {
    if (!deletedLogSet.has(rl.id)) {
      logMap.set(rl.id, { ...rl, syncStatus: 'synced' });
    }
  }
  for (const ll of local.auditLogs) {
    if (deletedLogSet.has(ll.id)) continue;
    if (ll.syncStatus === 'pending' || !hasRemoteLogs) {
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

export interface LiveFirestoreSnapshot {
  tickets?: TicketRecord[];
  pendingVehicles?: PendingVehicle[];
  auditLogs?: AuditLogEntry[];
  settings?: StationSettings;
}

export function subscribeToFirestoreUpdates(
  onUpdate: (snapshot: LiveFirestoreSnapshot) => void,
  onError?: (status: CloudSyncStatus, message: string) => void
): () => void {
  if (isOffline()) {
    return () => {};
  }

  const handleErr = (err: unknown, op: OperationType, path: string) => {
    if (isOffline()) {
      onError?.('offline', '');
      return;
    }
    logFirestoreIssue(err, op, path);
    const classified = classifyFirestoreError(err);
    onError?.(classified.status, classified.message);
  };

  try {
    const unsubTickets = onSnapshot(
      query(collection(db, 'tickets'), limit(500)),
      (snap) => {
        const tickets: TicketRecord[] = snap.docs.map((d) => ({
          ...(d.data() as TicketRecord),
          syncStatus: 'synced',
        }));
        onUpdate({ tickets });
      },
      (err) => handleErr(err, OperationType.LIST, 'tickets')
    );

    const unsubPending = onSnapshot(
      query(collection(db, 'pending_vehicles'), limit(200)),
      (snap) => {
        const pendingVehicles: PendingVehicle[] = snap.docs.map((d) => ({
          ...(d.data() as PendingVehicle),
          syncStatus: 'synced',
        }));
        onUpdate({ pendingVehicles });
      },
      (err) => handleErr(err, OperationType.LIST, 'pending_vehicles')
    );

    const unsubLogs = onSnapshot(
      query(collection(db, 'audit_logs'), limit(300)),
      (snap) => {
        const auditLogs: AuditLogEntry[] = snap.docs.map((d) => ({
          ...(d.data() as AuditLogEntry),
          syncStatus: 'synced',
        }));
        onUpdate({ auditLogs });
      },
      (err) => handleErr(err, OperationType.LIST, 'audit_logs')
    );

    const unsubConfig = onSnapshot(
      doc(db, 'station_config', 'default'),
      (snap) => {
        if (snap.exists()) {
          onUpdate({ settings: snap.data() as StationSettings });
        }
      },
      (err) => handleErr(err, OperationType.GET, 'station_config/default')
    );

    return () => {
      unsubTickets();
      unsubPending();
      unsubLogs();
      unsubConfig();
    };
  } catch {
    return () => {};
  }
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

export async function runSyncDiagnostics(): Promise<SyncDiagnosticReport> {
  const checkedAt = new Date().toISOString();

  // (a) Local Storage & IndexedDB Write/Read check
  let localStorageCheck: DiagnosticCheckItem;
  try {
    const testKey = 'alhameed_diag_rw_test';
    const testVal = `ok-${Date.now()}`;
    localStorage.setItem(testKey, testVal);
    const readBack = localStorage.getItem(testKey);
    localStorage.removeItem(testKey);
    const hasIdb = typeof indexedDB !== 'undefined';

    if (readBack === testVal) {
      localStorageCheck = {
        ok: true,
        status: 'pass',
        label: 'Local Storage Read/Write',
        detail: hasIdb
          ? 'localStorage R/W passed & IndexedDB available.'
          : 'localStorage R/W passed (IndexedDB unavailable).',
      };
    } else {
      localStorageCheck = {
        ok: false,
        status: 'fail',
        label: 'Local Storage Read/Write',
        detail: 'localStorage read-back mismatch.',
      };
    }
  } catch (err) {
    localStorageCheck = {
      ok: false,
      status: 'fail',
      label: 'Local Storage Read/Write',
      detail: err instanceof Error ? err.message : 'Storage write blocked.',
    };
  }

  // (b) Service Worker & Offline Font Cache Status check
  let fontCacheCheck: DiagnosticCheckItem;
  try {
    const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
    const swReg = swSupported ? await navigator.serviceWorker.getRegistration() : undefined;
    const swActive = Boolean(swReg?.active);

    const cacheSupported = typeof caches !== 'undefined';
    let fontUrlHits = 0;
    let totalCachedEntries = 0;
    const cacheNames: string[] = [];

    if (cacheSupported) {
      const keys = await caches.keys();
      cacheNames.push(...keys);
      for (const name of keys) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        totalCachedEntries += requests.length;
        for (const req of requests) {
          const u = req.url.toLowerCase();
          if (
            u.includes('fonts.googleapis.com') ||
            u.includes('fonts.gstatic.com') ||
            u.includes('notonastaliqurdu') ||
            u.includes('.ttf') ||
            u.includes('.woff2')
          ) {
            fontUrlHits += 1;
          }
        }
      }
    }

    if (swActive && fontUrlHits > 0) {
      fontCacheCheck = {
        ok: true,
        status: 'pass',
        label: 'Service Worker & Font Cache',
        detail: `SW active · ${fontUrlHits} font asset(s) cached across ${cacheNames.length} cache(s) (${totalCachedEntries} total assets).`,
      };
    } else if (swActive) {
      fontCacheCheck = {
        ok: true,
        status: 'warn',
        label: 'Service Worker & Font Cache',
        detail: `SW active (${cacheNames.length} cache(s), ${totalCachedEntries} entries). Reload online once to populate Google Fonts cache.`,
      };
    } else {
      fontCacheCheck = {
        ok: false,
        status: 'warn',
        label: 'Service Worker & Font Cache',
        detail: swSupported
          ? 'SW not registered yet (normal in vite dev mode; active in production build). Local @font-face fallback active.'
          : 'Service Worker unsupported in this browser; local @font-face fallback active.',
      };
    }
  } catch (err) {
    fontCacheCheck = {
      ok: false,
      status: 'fail',
      label: 'Service Worker & Font Cache',
      detail: err instanceof Error ? err.message : 'Unable to inspect Cache Storage.',
    };
  }

  // (c) Firebase Connection & Auth Status check
  let firebaseCheck: DiagnosticCheckItem;
  try {
    const projectId = firebaseConfig.projectId;
    const appInitialized = Boolean(app?.name) && Boolean(firebaseConfig.appId);
    const isNavigatorOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

    if (!isNavigatorOnline) {
      firebaseCheck = {
        ok: false,
        status: 'warn',
        label: 'Firebase Connection & Auth',
        detail: `Project ${projectId} initialized (${appInitialized ? 'ready' : 'uninit'}), device is currently offline. Pending queue will auto-sync on reconnect.`,
      };
    } else {
      const probe = await testFirestoreConnection();
      if (probe.connected) {
        firebaseCheck = {
          ok: true,
          status: 'pass',
          label: 'Firebase Connection & Auth',
          detail: `Connected to Firestore project "${projectId}" (App ID verified, rules allow read/write).`,
        };
      } else if (probe.error?.toLowerCase().includes('permission')) {
        firebaseCheck = {
          ok: false,
          status: 'fail',
          label: 'Firebase Connection & Auth',
          detail: `Project "${projectId}" reachable but Firestore returned PERMISSION_DENIED. Publish firestore.rules in Firebase Console.`,
        };
      } else {
        firebaseCheck = {
          ok: false,
          status: 'warn',
          label: 'Firebase Connection & Auth',
          detail: `Project "${projectId}" unreachable (${probe.error ?? 'offline'}). Pending writes stay queued safely.`,
        };
      }
    }
  } catch (err) {
    firebaseCheck = {
      ok: false,
      status: 'fail',
      label: 'Firebase Connection & Auth',
      detail: err instanceof Error ? err.message : 'Firebase diagnostic failed.',
    };
  }

  return {
    checkedAt,
    localStorageCheck,
    fontCacheCheck,
    firebaseCheck,
  };
}
