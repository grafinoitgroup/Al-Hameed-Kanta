import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudOff,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import type {
  AppTab,
  AuditActionType,
  AuditLogEntry,
  AuthSession,
  PaperSizeOption,
  PendingVehicle,
  PrinterInfo,
  StationSettings,
  TicketRecord,
  UserRole,
} from './types/kanta';
import {
  DEFAULT_SETTINGS,
  generateTicketSerial,
  loadInitialKantaState,
  loadPrinterPrefs,
  loadSavedSession,
  saveAuditLogs,
  savePendingVehicles,
  savePrinterPrefs,
  saveSession,
  saveSettings,
  saveTickets,
} from './services/storage';
import {
  countPendingItems,
  mergeCloudState,
  pullStateFromFirestore,
  pushPendingToServer,
  safeTestFirestoreConnection,
  subscribeToFirestoreUpdates,
  type CloudSyncStatus,
} from './services/syncService';
import { LoginScreen } from './components/LoginScreen';
import { type RecalledSlipPayload, WeighingTerminal } from './components/WeighingTerminal';
import { RecentSlipsView } from './components/RecentSlipsView';
import { OwnerDashboard } from './components/OwnerDashboard';
import { type BulkDeleteScope, DeveloperBackend } from './components/DeveloperBackend';
import {
  printSlipDocument,
  ReceiptSlip,
  type ReceiptSlipData,
} from './components/ReceiptSlip';
import { buildReceiptPdfFilename } from './utils/weighingMath';
import { exportReceiptElementToPdf } from './utils/pdfExport';

const ROLE_LABELS: Record<UserRole, { en: string; ur: string }> = {
  operator: { en: 'Operator', ur: 'آپریٹر' },
  admin: { en: 'Admin / Owner', ur: 'ایڈمن / مالک' },
  super_admin: { en: 'Super Admin', ur: 'سپرایڈمن' },
};

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [session, setSession] = useState<AuthSession | null>(() => loadSavedSession());
  const [activeTab, setActiveTab] = useState<AppTab>('terminal');
  const [recalledSlip, setRecalledSlip] = useState<RecalledSlipPayload | null>(null);

  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [pendingVehicles, setPendingVehicles] = useState<PendingVehicle[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [settings, setSettings] = useState<StationSettings>(DEFAULT_SETTINGS);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'checking'
  );
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [deletedTicketIds, setDeletedTicketIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('alhameed_deleted_tickets_v1');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [deletedPendingIds, setDeletedPendingIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('alhameed_deleted_pending_v1');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [deletedAuditLogIds, setDeletedAuditLogIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('alhameed_deleted_logs_v1');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem('alhameed_last_sync_v1');
    } catch {
      return null;
    }
  });
  const [settingsPending, setSettingsPending] = useState<boolean>(() => {
    try {
      return localStorage.getItem('alhameed_settings_dirty_v1') === '1';
    } catch {
      return false;
    }
  });
  const [activePrintSlip, setActivePrintSlip] = useState<ReceiptSlipData | null>(null);
  const [activePdfSlip, setActivePdfSlip] = useState<ReceiptSlipData | null>(null);
  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const pdfCaptureRef = useRef<HTMLDivElement | null>(null);
  const initialCloudPulledRef = useRef(false);
  const stateRef = useRef({
    tickets,
    pendingVehicles,
    auditLogs,
    settings,
    deletedPendingIds,
    deletedTicketIds,
    deletedAuditLogIds,
  });

  useEffect(() => {
    stateRef.current = {
      tickets,
      pendingVehicles,
      auditLogs,
      settings,
      deletedPendingIds,
      deletedTicketIds,
      deletedAuditLogIds,
    };
  }, [
    tickets,
    pendingVehicles,
    auditLogs,
    settings,
    deletedPendingIds,
    deletedTicketIds,
    deletedAuditLogIds,
  ]);

  const refreshPrinters = useCallback(() => {
    if (window.electronAPI?.getPrinters) {
      window.electronAPI
        .getPrinters()
        .then((list) => {
          if (Array.isArray(list)) {
            setPrinters(list);
          }
        })
        .catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    refreshPrinters();
  }, [refreshPrinters]);

  // Inject dynamic @page paper size rules (default A4)
  useEffect(() => {
    const paperSize: PaperSizeOption = settings.paperSize ?? 'A4';
    const styleId = 'kanta-page-size-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }

    if (paperSize === 'Half-A4') {
      styleEl.textContent = `@media print { @page { size: 210mm 95mm; margin: 0; } #print-only-portal .receipt-paper { zoom: 1; } }`;
    } else if (paperSize === 'A5') {
      styleEl.textContent = `@media print { @page { size: A5 landscape; margin: 5mm; } #print-only-portal .receipt-paper { zoom: 0.94; } }`;
    } else if (paperSize === 'Letter') {
      styleEl.textContent = `@media print { @page { size: Letter portrait; margin: 6mm; } #print-only-portal .receipt-paper { zoom: 0.96; } }`;
    } else {
      styleEl.textContent = `@media print { @page { size: A4 portrait; margin: 6mm; } #print-only-portal .receipt-paper { zoom: 0.94; } }`;
    }
  }, [settings.paperSize]);

  // Hydrate offline-first state from IndexedDB / localStorage
  useEffect(() => {
    let active = true;
    loadInitialKantaState().then((state) => {
      if (!active) return;
      setTickets(state.tickets);
      setPendingVehicles(state.pendingVehicles);
      setAuditLogs(state.auditLogs);
      setSettings(state.settings);
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Online / Offline network listeners
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const appendAudit = useCallback(
    (
      action: AuditActionType,
      actorRole: UserRole,
      summary: string,
      targetId?: string
    ): AuditLogEntry => {
      return {
        id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        action,
        actorRole,
        summary,
        targetId,
        syncStatus: 'pending',
      };
    },
    []
  );

  // Verify Firestore connectivity & pull remote updates once online
  useEffect(() => {
    if (!hydrated) return;
    if (!isOnline) {
      setCloudStatus('offline');
      return;
    }
    let active = true;
    safeTestFirestoreConnection()
      .then(async (probe) => {
        if (!active) return;
        if (!probe.connected) {
          if (probe.error?.toLowerCase().includes('permission')) {
            setCloudStatus('rules_required');
            setCloudError(probe.error);
          } else {
            setCloudStatus('offline');
            setCloudError(probe.error ?? null);
          }
          return;
        }

        setCloudStatus('connected');
        setCloudError(null);

        if (!initialCloudPulledRef.current) {
          initialCloudPulledRef.current = true;
          const pulled = await pullStateFromFirestore();
          if (!active) return;
          if (pulled.ok) {
            const merged = mergeCloudState(stateRef.current, pulled);
            const localPrefs = loadPrinterPrefs();
            const mergedWithLocalPrinter: StationSettings = {
              ...merged.settings,
              printerName: localPrefs.printerName,
              paperSize: localPrefs.paperSize,
            };
            setTickets(merged.tickets);
            setPendingVehicles(merged.pendingVehicles);
            setAuditLogs(merged.auditLogs);
            setSettings(mergedWithLocalPrinter);
            await Promise.all([
              saveTickets(merged.tickets),
              savePendingVehicles(merged.pendingVehicles),
              saveAuditLogs(merged.auditLogs),
              saveSettings(mergedWithLocalPrinter),
            ]);
          }
        }
      })
      .catch(() => {
        if (active) setCloudStatus('offline');
      });
    return () => {
      active = false;
    };
  }, [hydrated, isOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  // Real-time multi-device Firestore listeners (pushes & receives updates across devices)
  useEffect(() => {
    if (!hydrated || !isOnline || cloudStatus === 'rules_required') return;

    const unsubscribe = subscribeToFirestoreUpdates(
      (snapshot) => {
        const current = stateRef.current;
        const merged = mergeCloudState(current, snapshot);
        const localPrefs = loadPrinterPrefs();
        const mergedWithLocalPrinter: StationSettings = {
          ...merged.settings,
          printerName: localPrefs.printerName,
          paperSize: localPrefs.paperSize,
        };

        if (snapshot.tickets !== undefined) {
          setTickets(merged.tickets);
          saveTickets(merged.tickets).catch(() => undefined);
        }
        if (snapshot.pendingVehicles !== undefined) {
          setPendingVehicles(merged.pendingVehicles);
          savePendingVehicles(merged.pendingVehicles).catch(() => undefined);
        }
        if (snapshot.auditLogs !== undefined) {
          setAuditLogs(merged.auditLogs);
          saveAuditLogs(merged.auditLogs).catch(() => undefined);
        }
        if (snapshot.settings !== undefined) {
          setSettings(mergedWithLocalPrinter);
          saveSettings(mergedWithLocalPrinter).catch(() => undefined);
        }
        setCloudStatus('connected');
        setCloudError(null);
      },
      (status, message) => {
        setCloudStatus(status);
        setCloudError(message || null);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [hydrated, isOnline, cloudStatus]);

  // Hybrid Auto-Sync every 30s or when coming online
  const runSync = useCallback(
    async (force = false) => {
      if (!hydrated) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setCloudStatus('offline');
        return;
      }
      const pendingCount = countPendingItems(tickets, pendingVehicles, auditLogs);
      if (
        pendingCount === 0 &&
        !settingsPending &&
        deletedPendingIds.length === 0 &&
        deletedTicketIds.length === 0 &&
        deletedAuditLogIds.length === 0 &&
        !force
      ) {
        return;
      }

      setIsSyncing(true);
      try {
        const res = await pushPendingToServer({
          tickets,
          pendingVehicles,
          auditLogs,
          settings,
          settingsPending,
          deletedTicketIds,
          deletedPendingIds,
          deletedAuditLogIds,
          force,
        });

        setCloudStatus(res.cloudStatus);
        setCloudError(res.cloudError ?? null);

        if (res.ok && res.cloudSynced) {
          const reconciledTicketMap = new Map(
            (res.reconciledTickets ?? []).map((rt) => [rt.id, rt])
          );
          const reconciledPendingMap = new Map(
            (res.reconciledPendingVehicles ?? []).map((rp) => [rp.id, rp])
          );

          const syncedTickets = tickets.map((t) => {
            const updated = reconciledTicketMap.get(t.id);
            return {
              ...(updated ?? t),
              isOfflineSerial: false,
              syncStatus: 'synced' as const,
            };
          });
          const syncedPending = pendingVehicles.map((p) => {
            const updated = reconciledPendingMap.get(p.id);
            return {
              ...(updated ?? p),
              isOfflineSerial: false,
              syncStatus: 'synced' as const,
            };
          });
          const syncedLogs = [
            ...auditLogs.map((l) => ({ ...l, syncStatus: 'synced' as const })),
            ...(res.generatedAuditLogs ?? []).map((l) => ({
              ...l,
              syncStatus: 'synced' as const,
            })),
          ];

          setTickets(syncedTickets);
          setPendingVehicles(syncedPending);
          setAuditLogs(syncedLogs);
          setSettingsPending(false);
          setDeletedTicketIds([]);
          setDeletedPendingIds([]);
          setDeletedAuditLogIds([]);
          setLastSyncedAt(res.syncedAt);
          try {
            localStorage.setItem('alhameed_last_sync_v1', res.syncedAt);
            localStorage.removeItem('alhameed_settings_dirty_v1');
            localStorage.removeItem('alhameed_deleted_tickets_v1');
            localStorage.removeItem('alhameed_deleted_pending_v1');
            localStorage.removeItem('alhameed_deleted_logs_v1');
          } catch {
            // ignore
          }

          await Promise.all([
            saveTickets(syncedTickets),
            savePendingVehicles(syncedPending),
            saveAuditLogs(syncedLogs),
          ]);
        }
      } catch {
        // Keep pending status offline safely without disrupting operator workflow
      } finally {
        setIsSyncing(false);
      }
    },
    [
      hydrated,
      tickets,
      pendingVehicles,
      auditLogs,
      settings,
      settingsPending,
      deletedTicketIds,
      deletedPendingIds,
      deletedAuditLogIds,
    ]
  );

  useEffect(() => {
    if (!hydrated || !isOnline) return;
    runSync(false).catch(() => undefined);
    const interval = window.setInterval(() => {
      runSync(false).catch(() => undefined);
    }, 30000);
    return () => window.clearInterval(interval);
  }, [hydrated, isOnline, runSync]);

  // Trigger print (Electron silentPrint if present, otherwise window.print)
  const triggerPrint = useCallback(
    (slip: ReceiptSlipData, customPrintRunner?: () => Promise<void> | void) => {
      setActivePrintSlip(slip);
      const prevTitle = document.title;
      document.title = buildReceiptPdfFilename(slip.serialNo, slip.vehicleNumber).replace(/\.pdf$/i, '');
      window.requestAnimationFrame(() => {
        window.setTimeout(() => {
          const runner =
            customPrintRunner ??
            (() =>
              printSlipDocument({
                printerName: settings.printerName ?? '',
                paperSize: settings.paperSize ?? 'A4',
              }));
          Promise.resolve(runner())
            .catch(() => {
              window.print();
            })
            .finally(() => {
              document.title = prevTitle;
            });
        }, 60);
      });
    },
    [settings.printerName, settings.paperSize]
  );

  // Trigger 1-click Save as PDF respecting selected paper size (default A4)
  const triggerSavePdf = useCallback(
    (slip: ReceiptSlipData) => {
      setActivePdfSlip(slip);
      const filename = buildReceiptPdfFilename(slip.serialNo, slip.vehicleNumber);
      const selectedPaperSize: PaperSizeOption = settings.paperSize ?? 'A4';
      window.requestAnimationFrame(() => {
        window.setTimeout(async () => {
          try {
            if (window.electronAPI?.saveAsPdf) {
              await window.electronAPI.saveAsPdf(filename);
            } else if (pdfCaptureRef.current) {
              await exportReceiptElementToPdf(pdfCaptureRef.current, slip, selectedPaperSize);
            }
          } catch {
            // Fallback to native print dialog if canvas export is blocked
            window.print();
          }
        }, 80);
      });
    },
    [settings.paperSize]
  );

  const handleLogin = (role: UserRole) => {
    const newSession: AuthSession = {
      role,
      displayName: ROLE_LABELS[role].en,
      urduRoleTitle: ROLE_LABELS[role].ur,
      loggedInAt: new Date().toISOString(),
    };
    setSession(newSession);
    saveSession(newSession);
    setActiveTab('terminal');

    const log = appendAudit('LOGIN', role, `${ROLE_LABELS[role].en} signed into terminal`);
    const nextLogs = [...auditLogs, log];
    setAuditLogs(nextLogs);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  const handleLogout = () => {
    if (session) {
      const log = appendAudit(
        'LOGOUT',
        session.role,
        `${ROLE_LABELS[session.role].en} signed out`
      );
      const nextLogs = [...auditLogs, log];
      setAuditLogs(nextLogs);
      saveAuditLogs(nextLogs).catch(() => undefined);
    }
    setSession(null);
    saveSession(null);
  };

  const handleSavePending = (pending: PendingVehicle) => {
    const existsIdx = pendingVehicles.findIndex((p) => p.id === pending.id);
    const nextPending =
      existsIdx >= 0
        ? pendingVehicles.map((p) => (p.id === pending.id ? pending : p))
        : [pending, ...pendingVehicles];

    const log = appendAudit(
      'FIRST_WEIGHT_SAVED',
      session?.role ?? 'operator',
      `Saved 1st weight for ${pending.vehicleNumber} (${pending.firstWeight.toLocaleString()} Kg)`,
      pending.id
    );
    const nextLogs = [...auditLogs, log];

    setPendingVehicles(nextPending);
    setAuditLogs(nextLogs);
    savePendingVehicles(nextPending).catch(() => undefined);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  const handleCompleteTicket = (ticket: TicketRecord, pendingIdToRemove?: string) => {
    const existingIndex = tickets.findIndex((t) => t.id === ticket.id);
    const isUpdate = existingIndex >= 0;
    const nextTickets = isUpdate
      ? tickets.map((t) => (t.id === ticket.id ? ticket : t))
      : [ticket, ...tickets];
    const nextPending = pendingIdToRemove
      ? pendingVehicles.filter((p) => p.id !== pendingIdToRemove)
      : pendingVehicles;

    if (pendingIdToRemove) {
      const nextDeleted = Array.from(new Set([...deletedPendingIds, pendingIdToRemove]));
      setDeletedPendingIds(nextDeleted);
      try {
        localStorage.setItem('alhameed_deleted_pending_v1', JSON.stringify(nextDeleted));
      } catch {
        // ignore
      }
    }

    const log = appendAudit(
      isUpdate ? 'TICKET_EDITED' : 'TICKET_COMPLETED',
      session?.role ?? 'operator',
      `${isUpdate ? 'Updated' : 'Completed'} S.No #${ticket.serialNo} for ${ticket.vehicleNumber} (Net: ${ticket.netWeight.toLocaleString()} Kg, Fee: ${ticket.fee} Rs)`,
      ticket.id
    );
    const nextLogs = [...auditLogs, log];

    setTickets(nextTickets);
    setPendingVehicles(nextPending);
    setAuditLogs(nextLogs);

    saveTickets(nextTickets).catch(() => undefined);
    savePendingVehicles(nextPending).catch(() => undefined);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  const handleRecallSlipToTerminal = (payload: RecalledSlipPayload) => {
    setRecalledSlip(payload);
    setActiveTab('terminal');
  };

  const handleClearRecalledSlip = useCallback(() => {
    setRecalledSlip(null);
  }, []);

  const handleReprintTicket = (ticket: TicketRecord) => {
    const updatedTickets = tickets.map((t) =>
      t.id === ticket.id
        ? { ...t, reprintCount: (t.reprintCount || 0) + 1, syncStatus: 'pending' as const }
        : t
    );
    const log = appendAudit(
      'TICKET_REPRINTED',
      session?.role ?? 'operator',
      `Reprinted S.No #${ticket.serialNo} (${ticket.vehicleNumber})`,
      ticket.id
    );
    const nextLogs = [...auditLogs, log];

    setTickets(updatedTickets);
    setAuditLogs(nextLogs);
    saveTickets(updatedTickets).catch(() => undefined);
    saveAuditLogs(nextLogs).catch(() => undefined);

    triggerPrint({
      serialNo: ticket.serialNo,
      vehicleNumber: ticket.vehicleNumber,
      customerName: ticket.customerName,
      productName: ticket.productName,
      firstWeight: ticket.firstWeight,
      secondWeight: ticket.secondWeight,
      fee: ticket.fee,
      dateStr: ticket.dateStr,
      timeStr: ticket.timeStr,
      firstWeightTime: ticket.firstWeight > 0 ? ticket.firstWeightTime ?? ticket.timeStr : '',
      secondWeightTime: ticket.secondWeight > 0 ? ticket.secondWeightTime ?? ticket.timeStr : '',
    });
  };

  const handleSavePdfTicket = (ticket: TicketRecord) => {
    const log = appendAudit(
      'TICKET_PDF_SAVED',
      session?.role ?? 'operator',
      `Saved PDF slip for S.No #${ticket.serialNo} (${ticket.vehicleNumber})`,
      ticket.id
    );
    const nextLogs = [...auditLogs, log];
    setAuditLogs(nextLogs);
    saveAuditLogs(nextLogs).catch(() => undefined);

    triggerSavePdf({
      serialNo: ticket.serialNo,
      vehicleNumber: ticket.vehicleNumber,
      customerName: ticket.customerName,
      productName: ticket.productName,
      firstWeight: ticket.firstWeight,
      secondWeight: ticket.secondWeight,
      fee: ticket.fee,
      dateStr: ticket.dateStr,
      timeStr: ticket.timeStr,
      firstWeightTime: ticket.firstWeight > 0 ? ticket.firstWeightTime ?? ticket.timeStr : '',
      secondWeightTime: ticket.secondWeight > 0 ? ticket.secondWeightTime ?? ticket.timeStr : '',
    });
  };

  const handleReprintPending = (pending: PendingVehicle) => {
    const log = appendAudit(
      'TICKET_REPRINTED',
      session?.role ?? 'operator',
      `Reprinted 1st-weight slip S.No #${pending.serialNo} (${pending.vehicleNumber})`,
      pending.id
    );
    const nextLogs = [...auditLogs, log];
    setAuditLogs(nextLogs);
    saveAuditLogs(nextLogs).catch(() => undefined);

    triggerPrint({
      serialNo: pending.serialNo,
      vehicleNumber: pending.vehicleNumber,
      customerName: pending.customerName,
      productName: pending.productName,
      firstWeight: pending.firstWeight,
      secondWeight: 0,
      fee: pending.fee,
      dateStr: pending.dateStr,
      timeStr: pending.timeStr,
      firstWeightTime: pending.firstWeightTime ?? pending.timeStr,
      secondWeightTime: '',
    });
  };

  const handleSavePdfPending = (pending: PendingVehicle) => {
    const log = appendAudit(
      'TICKET_PDF_SAVED',
      session?.role ?? 'operator',
      `Saved PDF 1st-weight slip S.No #${pending.serialNo} (${pending.vehicleNumber})`,
      pending.id
    );
    const nextLogs = [...auditLogs, log];
    setAuditLogs(nextLogs);
    saveAuditLogs(nextLogs).catch(() => undefined);

    triggerSavePdf({
      serialNo: pending.serialNo,
      vehicleNumber: pending.vehicleNumber,
      customerName: pending.customerName,
      productName: pending.productName,
      firstWeight: pending.firstWeight,
      secondWeight: 0,
      fee: pending.fee,
      dateStr: pending.dateStr,
      timeStr: pending.timeStr,
      firstWeightTime: pending.firstWeightTime ?? pending.timeStr,
      secondWeightTime: '',
    });
  };

  const handleOwnerSaveTicket = (ticket: TicketRecord, isNew: boolean) => {
    const nextTickets = isNew
      ? [ticket, ...tickets]
      : tickets.map((t) => (t.id === ticket.id ? ticket : t));

    const log = appendAudit(
      isNew ? 'TICKET_ADDED' : 'TICKET_EDITED',
      session?.role ?? 'admin',
      `${isNew ? 'Added' : 'Edited'} S.No #${ticket.serialNo} (${ticket.vehicleNumber}, Net: ${ticket.netWeight.toLocaleString()} Kg, Fee: ${ticket.fee} Rs)`,
      ticket.id
    );
    const nextLogs = [...auditLogs, log];

    setTickets(nextTickets);
    setAuditLogs(nextLogs);
    saveTickets(nextTickets).catch(() => undefined);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  const handleUpdateSettings = (nextSettings: StationSettings) => {
    const log = appendAudit(
      'SETTINGS_UPDATED',
      session?.role ?? 'super_admin',
      'Updated station header, capacity, fee, or role PIN settings'
    );
    const nextLogs = [...auditLogs, log];

    setSettings(nextSettings);
    setSettingsPending(true);
    setAuditLogs(nextLogs);
    try {
      localStorage.setItem('alhameed_settings_dirty_v1', '1');
    } catch {
      // ignore
    }
    saveSettings(nextSettings).catch(() => undefined);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  const handleChangePrinterSettings = (patch: {
    printerName?: string;
    paperSize?: PaperSizeOption;
  }) => {
    const savedPrefs = savePrinterPrefs(patch);
    const nextSettings: StationSettings = {
      ...settings,
      printerName: savedPrefs.printerName,
      paperSize: savedPrefs.paperSize,
    };
    setSettings(nextSettings);
    saveSettings(nextSettings).catch(() => undefined);
  };

  const handleToggleLicense = (active: boolean) => {
    const nextSettings: StationSettings = {
      ...settings,
      licenseActive: active,
      updatedAt: new Date().toISOString(),
    };
    const log = appendAudit(
      'LICENSE_TOGGLED',
      session?.role ?? 'super_admin',
      `Set terminal software license to ${active ? 'ACTIVE' : 'LOCKED'}`
    );
    const nextLogs = [...auditLogs, log];

    setSettings(nextSettings);
    setSettingsPending(true);
    setAuditLogs(nextLogs);
    try {
      localStorage.setItem('alhameed_settings_dirty_v1', '1');
    } catch {
      // ignore
    }
    saveSettings(nextSettings).catch(() => undefined);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  const handleForceSync = async () => {
    const log = appendAudit(
      'FORCE_SYNC',
      session?.role ?? 'super_admin',
      'Manual force sync triggered from Developer Backend'
    );
    const nextLogs = [...auditLogs, log];
    setAuditLogs(nextLogs);
    await saveAuditLogs(nextLogs);
    await runSync(true);
  };

  const handlePullFromCloud = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setCloudStatus('offline');
      return;
    }
    setIsSyncing(true);
    try {
      const pulled = await pullStateFromFirestore();
      setCloudStatus(pulled.cloudStatus);
      setCloudError(pulled.error ?? null);
      if (pulled.ok) {
        const merged = mergeCloudState(
          {
            tickets,
            pendingVehicles,
            auditLogs,
            settings,
            deletedPendingIds,
            deletedTicketIds,
            deletedAuditLogIds,
          },
          pulled
        );
        const localPrefs = loadPrinterPrefs();
        const mergedWithLocalPrinter: StationSettings = {
          ...merged.settings,
          printerName: localPrefs.printerName,
          paperSize: localPrefs.paperSize,
        };
        const nowStr = new Date().toISOString();
        setTickets(merged.tickets);
        setPendingVehicles(merged.pendingVehicles);
        setAuditLogs(merged.auditLogs);
        setSettings(mergedWithLocalPrinter);
        setLastSyncedAt(nowStr);
        try {
          localStorage.setItem('alhameed_last_sync_v1', nowStr);
        } catch {
          // ignore
        }
        await Promise.all([
          saveTickets(merged.tickets),
          savePendingVehicles(merged.pendingVehicles),
          saveAuditLogs(merged.auditLogs),
          saveSettings(mergedWithLocalPrinter),
        ]);
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const syncDeletedImmediately = async (params: {
    nextTickets: TicketRecord[];
    nextPending: PendingVehicle[];
    nextLogs: AuditLogEntry[];
    nextDeletedTickets: string[];
    nextDeletedPending: string[];
    nextDeletedLogs: string[];
  }) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    setIsSyncing(true);
    try {
      const res = await pushPendingToServer({
        tickets: params.nextTickets,
        pendingVehicles: params.nextPending,
        auditLogs: params.nextLogs,
        settings,
        deletedTicketIds: params.nextDeletedTickets,
        deletedPendingIds: params.nextDeletedPending,
        deletedAuditLogIds: params.nextDeletedLogs,
        force: false,
      });
      setCloudStatus(res.cloudStatus);
      setCloudError(res.cloudError ?? null);
      if (res.ok && res.cloudSynced) {
        setDeletedTicketIds([]);
        setDeletedPendingIds([]);
        setDeletedAuditLogIds([]);
        setLastSyncedAt(res.syncedAt);
        try {
          localStorage.setItem('alhameed_last_sync_v1', res.syncedAt);
          localStorage.removeItem('alhameed_deleted_tickets_v1');
          localStorage.removeItem('alhameed_deleted_pending_v1');
          localStorage.removeItem('alhameed_deleted_logs_v1');
        } catch {
          // ignore
        }
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDeleteTicket = async (ticket: TicketRecord) => {
    if (session?.role !== 'super_admin') return;
    const nextTickets = tickets.filter((t) => t.id !== ticket.id);
    const nextDeletedTickets = Array.from(new Set([...deletedTicketIds, ticket.id]));
    const log = appendAudit(
      'TICKET_DELETED',
      'super_admin',
      `Deleted slip S.No #${ticket.serialNo} (${ticket.vehicleNumber})`,
      ticket.id
    );
    const nextLogs = [...auditLogs, log];

    setTickets(nextTickets);
    setDeletedTicketIds(nextDeletedTickets);
    setAuditLogs(nextLogs);
    try {
      localStorage.setItem('alhameed_seeded_v1', '1');
      localStorage.setItem('alhameed_deleted_tickets_v1', JSON.stringify(nextDeletedTickets));
    } catch {
      // ignore
    }
    await Promise.all([saveTickets(nextTickets), saveAuditLogs(nextLogs)]);
    await syncDeletedImmediately({
      nextTickets,
      nextPending: pendingVehicles,
      nextLogs,
      nextDeletedTickets,
      nextDeletedPending: deletedPendingIds,
      nextDeletedLogs: deletedAuditLogIds,
    });
  };

  const handleDeletePending = async (pending: PendingVehicle) => {
    if (session?.role !== 'super_admin') return;
    const nextPending = pendingVehicles.filter((p) => p.id !== pending.id);
    const nextDeletedPending = Array.from(new Set([...deletedPendingIds, pending.id]));
    const log = appendAudit(
      'PENDING_DELETED',
      'super_admin',
      `Deleted pending vehicle S.No #${pending.serialNo} (${pending.vehicleNumber})`,
      pending.id
    );
    const nextLogs = [...auditLogs, log];

    setPendingVehicles(nextPending);
    setDeletedPendingIds(nextDeletedPending);
    setAuditLogs(nextLogs);
    try {
      localStorage.setItem('alhameed_seeded_v1', '1');
      localStorage.setItem('alhameed_deleted_pending_v1', JSON.stringify(nextDeletedPending));
    } catch {
      // ignore
    }
    await Promise.all([savePendingVehicles(nextPending), saveAuditLogs(nextLogs)]);
    await syncDeletedImmediately({
      nextTickets: tickets,
      nextPending,
      nextLogs,
      nextDeletedTickets: deletedTicketIds,
      nextDeletedPending,
      nextDeletedLogs: deletedAuditLogIds,
    });
  };

  const handleBulkDeleteData = async (scope: BulkDeleteScope) => {
    if (session?.role !== 'super_admin') return;

    const deleteTicketsFlag = scope === 'tickets' || scope === 'all';
    const deletePendingFlag = scope === 'pending' || scope === 'all';
    const deleteLogsFlag = scope === 'audit_logs' || scope === 'all';

    const nextTickets = deleteTicketsFlag ? [] : tickets;
    const nextPending = deletePendingFlag ? [] : pendingVehicles;

    const nextDeletedTickets = deleteTicketsFlag
      ? Array.from(new Set([...deletedTicketIds, ...tickets.map((t) => t.id)]))
      : deletedTicketIds;
    const nextDeletedPending = deletePendingFlag
      ? Array.from(new Set([...deletedPendingIds, ...pendingVehicles.map((p) => p.id)]))
      : deletedPendingIds;
    const nextDeletedLogs = deleteLogsFlag
      ? Array.from(new Set([...deletedAuditLogIds, ...auditLogs.map((l) => l.id)]))
      : deletedAuditLogIds;

    let nextLogs: AuditLogEntry[];
    if (deleteLogsFlag) {
      nextLogs = [];
    } else {
      const summary =
        scope === 'tickets'
          ? `Deleted all ${tickets.length} completed tickets`
          : `Deleted all ${pendingVehicles.length} pending vehicles`;
      nextLogs = [...auditLogs, appendAudit('DATA_CLEARED', 'super_admin', summary)];
    }

    setTickets(nextTickets);
    setPendingVehicles(nextPending);
    setAuditLogs(nextLogs);
    setDeletedTicketIds(nextDeletedTickets);
    setDeletedPendingIds(nextDeletedPending);
    setDeletedAuditLogIds(nextDeletedLogs);

    try {
      localStorage.setItem('alhameed_seeded_v1', '1');
      localStorage.setItem('alhameed_deleted_tickets_v1', JSON.stringify(nextDeletedTickets));
      localStorage.setItem('alhameed_deleted_pending_v1', JSON.stringify(nextDeletedPending));
      localStorage.setItem('alhameed_deleted_logs_v1', JSON.stringify(nextDeletedLogs));
    } catch {
      // ignore
    }

    await Promise.all([
      saveTickets(nextTickets),
      savePendingVehicles(nextPending),
      saveAuditLogs(nextLogs),
    ]);

    await syncDeletedImmediately({
      nextTickets,
      nextPending,
      nextLogs,
      nextDeletedTickets,
      nextDeletedPending,
      nextDeletedLogs,
    });
  };

  const handleRestoreBackup = (payload: {
    tickets: TicketRecord[];
    auditLogs?: AuditLogEntry[];
    settings?: StationSettings;
  }) => {
    const restoredTickets = payload.tickets.map((t) => ({
      ...t,
      syncStatus: 'pending' as const,
    }));
    const log = appendAudit(
      'BACKUP_RESTORED',
      session?.role ?? 'super_admin',
      `Restored ${restoredTickets.length} tickets from JSON backup`
    );
    const nextLogs = [...(payload.auditLogs ?? auditLogs), log];

    setTickets(restoredTickets);
    setAuditLogs(nextLogs);
    if (payload.settings) {
      setSettings(payload.settings);
      saveSettings(payload.settings).catch(() => undefined);
    }
    saveTickets(restoredTickets).catch(() => undefined);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  if (!hydrated) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm font-medium text-slate-600">
        Loading Al-Hameed Computerized Kanta...
      </div>
    );
  }

  if (!session) {
    return <LoginScreen settings={settings} onLogin={handleLogin} />;
  }

  const nextSerialInfo = generateTicketSerial(tickets, pendingVehicles, isOnline);
  const nextSerialNo = nextSerialInfo.serialNo;
  const pendingSyncCount = countPendingItems(tickets, pendingVehicles, auditLogs);

  const availableTabs: Array<{ id: AppTab; label: string }> = [
    { id: 'terminal', label: 'Weighing Terminal' },
    { id: 'slips', label: 'Recent Slips' },
  ];
  if (session.role === 'admin' || session.role === 'super_admin') {
    availableTabs.push({ id: 'owner', label: 'Owner Dashboard' });
  }
  if (session.role === 'super_admin') {
    availableTabs.push({ id: 'developer', label: 'Developer Backend' });
  }

  const resolvedTab: AppTab = availableTabs.some((t) => t.id === activeTab)
    ? activeTab
    : 'terminal';

  return (
    <>
      <div className="no-print min-h-screen bg-slate-50 flex flex-col overflow-x-hidden">
        {/* Clean 3-Zone Responsive Top Bar */}
        <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
          <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-2.5 lg:py-0 lg:h-16 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 sm:gap-4 lg:gap-8">
            {/* Zone 1: Brand Title */}
            <div className="order-1 text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              Al-Hameed Kanta
            </div>

            {/* Zone 3 (appears top-right on mobile alongside brand, far-right on desktop): Live Sync Status + Role Logout Action */}
            <div className="order-2 lg:order-3 flex items-center gap-2 sm:gap-3 shrink-0">
              <div
                data-testid="sync-status-badge"
                className={`inline-flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap ${
                  !isOnline
                    ? 'text-amber-700'
                    : isSyncing
                    ? 'text-slate-700'
                    : cloudStatus === 'rules_required' || pendingSyncCount > 0
                    ? 'text-amber-700'
                    : 'text-emerald-700'
                }`}
              >
                {!isOnline ? (
                  <>
                    <CloudOff className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">Offline ({pendingSyncCount})</span>
                    <span className="hidden sm:inline">Offline — {pendingSyncCount} Pending</span>
                  </>
                ) : isSyncing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Syncing...</span>
                  </>
                ) : cloudStatus === 'rules_required' ? (
                  <>
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">Rules Pending</span>
                    <span className="hidden sm:inline">Cloud Rules Pending</span>
                  </>
                ) : pendingSyncCount > 0 ? (
                  <>
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">{pendingSyncCount} Pending</span>
                    <span className="hidden sm:inline">Online — {pendingSyncCount} Pending</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">Synced</span>
                    <span className="hidden sm:inline">
                      {cloudStatus === 'connected' ? 'Cloud Synced' : 'Online — Synced'}
                    </span>
                  </>
                )}
              </div>

              <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
                {ROLE_LABELS[session.role].en}
              </span>

              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[40px] lg:min-h-0 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>

            {/* Zone 2: Role-Restricted Navigation Tabs (scrollable full-width row on mobile, centered on desktop) */}
            <nav
              aria-label="Primary Navigation"
              className="order-3 lg:order-2 w-full lg:w-auto flex items-center gap-1 sm:gap-2 overflow-x-auto pt-1.5 lg:pt-0 border-t border-slate-100 lg:border-t-0"
            >
              {availableTabs.map((tab) => {
                const isActive = resolvedTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3 py-2 lg:py-1.5 min-h-[40px] lg:min-h-0 text-xs sm:text-sm font-medium rounded-md whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 min-w-0">
          {resolvedTab === 'terminal' && (
            <WeighingTerminal
              role={session.role}
              settings={settings}
              printers={printers}
              nextSerialNo={nextSerialNo}
              isOnline={isOnline}
              pendingVehicles={pendingVehicles}
              recalledSlip={recalledSlip}
              onClearRecalledSlip={handleClearRecalledSlip}
              onSavePending={handleSavePending}
              onCompleteTicket={handleCompleteTicket}
              onPrintSlip={(slip, _id, executePrint) => triggerPrint(slip, executePrint)}
              onSavePdf={(slip) => triggerSavePdf(slip)}
              onChangePrinterSettings={handleChangePrinterSettings}
              onRefreshPrinters={refreshPrinters}
            />
          )}

          {resolvedTab === 'slips' && (
            <RecentSlipsView
              tickets={tickets}
              pendingVehicles={pendingVehicles}
              settings={settings}
              printers={printers}
              onRecallSlip={handleRecallSlipToTerminal}
              onReprint={handleReprintTicket}
              onSavePdf={handleSavePdfTicket}
              onReprintPending={handleReprintPending}
              onSavePdfPending={handleSavePdfPending}
              onChangePrinterSettings={handleChangePrinterSettings}
              onRefreshPrinters={refreshPrinters}
            />
          )}

          {resolvedTab === 'owner' &&
            (session.role === 'admin' || session.role === 'super_admin') && (
              <OwnerDashboard
                role={session.role}
                tickets={tickets}
                nextSerialNo={nextSerialNo}
                isOnline={isOnline}
                settings={settings}
                printers={printers}
                onSaveTicket={handleOwnerSaveTicket}
                onDeleteTicket={session.role === 'super_admin' ? handleDeleteTicket : undefined}
                onReprint={handleReprintTicket}
                onSavePdf={handleSavePdfTicket}
                onChangePrinterSettings={handleChangePrinterSettings}
                onRefreshPrinters={refreshPrinters}
              />
            )}

          {resolvedTab === 'developer' && session.role === 'super_admin' && (
            <DeveloperBackend
              settings={settings}
              tickets={tickets}
              pendingVehicles={pendingVehicles}
              auditLogs={auditLogs}
              isOnline={isOnline}
              isSyncing={isSyncing}
              pendingSyncCount={pendingSyncCount}
              pendingDeleteCount={
                deletedTicketIds.length + deletedPendingIds.length + deletedAuditLogIds.length
              }
              lastSyncedAt={lastSyncedAt}
              cloudStatus={cloudStatus}
              cloudError={cloudError}
              onUpdateSettings={handleUpdateSettings}
              onToggleLicense={handleToggleLicense}
              onForceSync={handleForceSync}
              onPullFromCloud={handlePullFromCloud}
              onRestoreBackup={handleRestoreBackup}
              onDeleteTicket={handleDeleteTicket}
              onDeletePending={handleDeletePending}
              onBulkDeleteData={handleBulkDeleteData}
            />
          )}
        </main>

        {/* Clean Footer */}
        <footer className="border-t border-slate-200 bg-white py-3 px-6 text-center text-xs text-slate-500">
          <div className="flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-3">
            <span className="font-medium text-slate-700">
              Software Powered By: Grafino IT Group 03336305066
            </span>
            <span className="hidden sm:inline text-slate-300" aria-hidden="true">|</span>
            <span className="text-slate-500">
              © {new Date().getFullYear()} Copyright Grafino IT Group
            </span>
          </div>
        </footer>
      </div>

      {/* Off-screen PDF Capture Portal */}
      <div
        id="pdf-capture-root"
        aria-hidden="true"
        className="no-print fixed -left-[9999px] top-0 pointer-events-none bg-white"
      >
        {activePdfSlip && (
          <div ref={pdfCaptureRef} className="bg-white inline-block">
            <ReceiptSlip data={activePdfSlip} settings={settings} />
          </div>
        )}
      </div>

      {/* Print-Only Portal: Renders ONLY <ReceiptSlip /> at exact 210mm x 95mm when printing */}
      <div id="print-only-portal" className="hidden">
        {activePrintSlip && <ReceiptSlip data={activePrintSlip} settings={settings} />}
      </div>
    </>
  );
}
