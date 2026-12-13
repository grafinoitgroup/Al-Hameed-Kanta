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
import {
  printSlipDocument,
  ReceiptSlip,
  type ReceiptSlipData,
} from './components/ReceiptSlip';
import { buildReceiptPdfFilename } from './utils/weighingMath';
import { exportReceiptElementToPdf } from './utils/pdfExport';

const ROLE_LABELS: Record<'operator' | 'admin', { en: string; ur: string }> = {
  operator: { en: 'Operator', ur: 'آپریٹر' },
  admin: { en: 'Owner', ur: 'مالک' },
};

function getRoleLabel(role: UserRole): { en: string; ur: string } {
  return role === 'admin' ? ROLE_LABELS.admin : ROLE_LABELS.operator;
}

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [session, setSession] = useState<AuthSession | null>(() => {
    const saved = loadSavedSession();
    if (saved && saved.role !== 'operator' && saved.role !== 'admin') {
      saveSession(null);
      return null;
    }
    return saved;
  });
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
  const [deletedPendingIds, setDeletedPendingIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('alhameed_deleted_pending_v1');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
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
  });

  useEffect(() => {
    stateRef.current = {
      tickets,
      pendingVehicles,
      auditLogs,
      settings,
      deletedPendingIds,
    };
  }, [
    tickets,
    pendingVehicles,
    auditLogs,
    settings,
    deletedPendingIds,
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
          } else {
            setCloudStatus('offline');
          }
          return;
        }

        setCloudStatus('connected');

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
      },
      (status) => {
        setCloudStatus(status);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [hydrated, isOnline, cloudStatus]);

  // Hybrid Auto-Sync every 30s or when coming online
  const runSync = useCallback(
    async () => {
      if (!hydrated) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setCloudStatus('offline');
        return;
      }
      const pendingCount = countPendingItems(tickets, pendingVehicles, auditLogs);
      if (pendingCount === 0 && deletedPendingIds.length === 0) {
        return;
      }

      setIsSyncing(true);
      try {
        const res = await pushPendingToServer({
          tickets,
          pendingVehicles,
          auditLogs,
          settings,
          deletedPendingIds,
        });

        setCloudStatus(res.cloudStatus);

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
          setDeletedPendingIds([]);
          try {
            localStorage.setItem('alhameed_last_sync_v1', res.syncedAt);
            localStorage.removeItem('alhameed_deleted_pending_v1');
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
      deletedPendingIds,
    ]
  );

  useEffect(() => {
    if (!hydrated || !isOnline) return;
    runSync().catch(() => undefined);
    const interval = window.setInterval(() => {
      runSync().catch(() => undefined);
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
    const allowedRole: 'operator' | 'admin' = role === 'admin' ? 'admin' : 'operator';
    const label = getRoleLabel(allowedRole);
    const newSession: AuthSession = {
      role: allowedRole,
      displayName: label.en,
      urduRoleTitle: label.ur,
      loggedInAt: new Date().toISOString(),
    };
    setSession(newSession);
    saveSession(newSession);
    setActiveTab('terminal');

    const log = appendAudit('LOGIN', allowedRole, `${label.en} signed into terminal`);
    const nextLogs = [...auditLogs, log];
    setAuditLogs(nextLogs);
    saveAuditLogs(nextLogs).catch(() => undefined);
  };

  const handleLogout = () => {
    if (session) {
      const label = getRoleLabel(session.role);
      const log = appendAudit(
        'LOGOUT',
        session.role,
        `${label.en} signed out`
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
  if (session.role === 'admin') {
    availableTabs.push({ id: 'owner', label: 'Owner Dashboard' });
  }

  const resolvedTab: AppTab = availableTabs.some((t) => t.id === activeTab)
    ? activeTab
    : 'terminal';

  return (
    <>
      <div className="no-print min-h-screen bg-slate-50 flex flex-col">
        {/* Clean 3-Zone Top Bar */}
        <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            {/* Zone 1: Brand Title */}
            <div className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              Al-Hameed Kanta
            </div>

            {/* Zone 2: Role-Restricted Navigation Tabs */}
            <nav aria-label="Primary Navigation" className="flex items-center gap-1 sm:gap-2 overflow-x-auto">
              {availableTabs.map((tab) => {
                const isActive = resolvedTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md whitespace-nowrap shrink-0 ${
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

            {/* Zone 3: Live Sync Status + Role Logout Action */}
            <div className="flex items-center gap-3 shrink-0">
              <div
                data-testid="sync-status-badge"
                className={`hidden md:inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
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
                    <CloudOff className="w-3.5 h-3.5" />
                    <span>Offline — {pendingSyncCount} Pending</span>
                  </>
                ) : isSyncing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Syncing...</span>
                  </>
                ) : cloudStatus === 'rules_required' ? (
                  <>
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Cloud Rules Pending</span>
                  </>
                ) : pendingSyncCount > 0 ? (
                  <>
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Online — {pendingSyncCount} Pending</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-3.5 h-3.5" />
                    <span>{cloudStatus === 'connected' ? 'Cloud Synced' : 'Online — Synced'}</span>
                  </>
                )}
              </div>

              <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
                {getRoleLabel(session.role).en}
              </span>

              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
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

          {resolvedTab === 'owner' && session.role === 'admin' && (
            <OwnerDashboard
              role={session.role}
              tickets={tickets}
              nextSerialNo={nextSerialNo}
              isOnline={isOnline}
              settings={settings}
              printers={printers}
              onSaveTicket={handleOwnerSaveTicket}
              onReprint={handleReprintTicket}
              onSavePdf={handleSavePdfTicket}
              onChangePrinterSettings={handleChangePrinterSettings}
              onRefreshPrinters={refreshPrinters}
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
