import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateNetWeight,
  calculateMaunds40,
  calculateMaunds37324,
  formatManKg,
  parseSerialWeight,
  computeLedgerStats,
  filterTickets,
  ticketsToCsv,
  validateBackupJson,
  formatTicketDate,
  formatTicketTime,
  formatTime12Hour,
  buildReceiptPdfFilename,
  computeDailyClosingSummary,
  generateTicketSerial,
  normalizePaperSize,
  parseSerialNumeric,
  reconcileOfflineSerials,
  resolveRoleByPin,
  sanitizeAuditLogForFirestore,
  sanitizeSettingsForFirestore,
  sanitizeTicketForFirestore,
} from './weighingMath';
import type { TicketRecord } from '../types/kanta';

function makeTicket(overrides: Partial<TicketRecord> = {}): TicketRecord {
  const firstWeight = overrides.firstWeight ?? 24500;
  const secondWeight = overrides.secondWeight ?? 12500;
  const netWeight = calculateNetWeight(firstWeight, secondWeight);
  return {
    id: overrides.id ?? 't-1',
    serialNo: overrides.serialNo ?? 1,
    vehicleNumber: overrides.vehicleNumber ?? 'AHK1234',
    customerName: overrides.customerName ?? 'Al-Madina Mills',
    productName: overrides.productName ?? 'Wheat',
    firstWeight,
    secondWeight,
    netWeight,
    maunds40: calculateMaunds40(netWeight),
    maunds37324: calculateMaunds37324(netWeight),
    fee: overrides.fee ?? 400,
    dateStr: overrides.dateStr ?? '04/28/2026',
    timeStr: overrides.timeStr ?? '19:45',
    firstWeightTime: overrides.firstWeightTime,
    secondWeightTime: overrides.secondWeightTime,
    isoDate: overrides.isoDate ?? '2026-04-28',
    createdAt: overrides.createdAt ?? '2026-04-28T14:45:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-04-28T14:45:00.000Z',
    createdByRole: overrides.createdByRole ?? 'operator',
    syncStatus: overrides.syncStatus ?? 'synced',
    reprintCount: overrides.reprintCount ?? 0,
  };
}

test('net weight uses absolute subtraction regardless of tare/gross order', () => {
  assert.equal(calculateNetWeight(24500, 12500), 12000);
  assert.equal(calculateNetWeight(12500, 24500), 12000);
  assert.equal(calculateNetWeight(10000, 10000), 0);
});

test('maund calculations format whole Man + remaining Kg at 40kg and 37.324kg', () => {
  assert.equal(formatManKg(8630, 40), '215 Man 30 Kg');
  assert.equal(formatManKg(8630, 37.324), '231 Man 8 Kg');
  assert.equal(formatManKg(15, 40), '0 Man 15 Kg');
  assert.equal(formatManKg(0, 40), '0 Man 0 Kg');

  assert.equal(calculateMaunds40(12000), '300 Man 0 Kg');
  assert.equal(calculateMaunds37324(12000), '321 Man 19 Kg');
  assert.equal(calculateMaunds40(0), '0 Man 0 Kg');
  assert.equal(calculateMaunds37324(3732.4), '100 Man 0 Kg');
});

test('serial weight parser extracts valid weights from weighbridge streams', () => {
  assert.equal(parseSerialWeight('ST,GS,+ 24580 kg\r\n'), 24580);
  assert.equal(parseSerialWeight('WT: 012450'), 12450);
  assert.equal(parseSerialWeight('34,120 kg'), 34120);
  assert.equal(parseSerialWeight('NOISE_ONLY'), null);
  assert.equal(parseSerialWeight('999999'), null);
});

test('date and time formatting produce Pakistan GMT+5 hh:mm:ss AM/PM strings', () => {
  const dLocal = new Date(2026, 3, 28, 19, 45);
  assert.equal(formatTicketDate(dLocal), '04/28/2026');

  // 12:52:12 UTC -> 05:52:12 PM PKT (GMT+5)
  assert.equal(formatTicketTime(new Date('2026-04-28T12:52:12Z')), '05:52:12 PM');
  // 23:32:45 UTC -> 04:32:45 AM PKT (GMT+5)
  assert.equal(formatTicketTime(new Date('2026-04-28T23:32:45Z')), '04:32:45 AM');
  // 07:05:09 UTC -> 12:05:09 PM PKT (GMT+5)
  assert.equal(formatTicketTime(new Date('2026-04-28T07:05:09Z')), '12:05:09 PM');
  // 19:00:00 UTC -> 12:00:00 AM PKT (GMT+5)
  assert.equal(formatTicketTime(new Date('2026-04-28T19:00:00Z')), '12:00:00 AM');

  // Legacy 24-hour string normalization to 12-hour hh:mm:ss AM/PM
  assert.equal(formatTime12Hour('14:32:45'), '02:32:45 PM');
  assert.equal(formatTime12Hour('19:45'), '07:45:00 PM');
  assert.equal(formatTime12Hour('04:32:45'), '04:32:45 AM');
  assert.equal(formatTime12Hour('05:52:12 pm'), '05:52:12 PM');
});

test('ledger stats aggregate daily, monthly, and total weights accurately', () => {
  const ref = new Date(2026, 3, 28, 12, 0);
  const tickets = [
    makeTicket({ id: '1', isoDate: '2026-04-28', fee: 400, firstWeight: 20000, secondWeight: 10000 }),
    makeTicket({ id: '2', isoDate: '2026-04-12', fee: 500, firstWeight: 30000, secondWeight: 10000 }),
    makeTicket({ id: '3', isoDate: '2026-03-15', fee: 400, firstWeight: 15000, secondWeight: 10000 }),
  ];

  const stats = computeLedgerStats(tickets, ref);
  assert.equal(stats.dailyCash, 400);
  assert.equal(stats.dailyTickets, 1);
  assert.equal(stats.monthlyCash, 900);
  assert.equal(stats.monthlyTickets, 2);
  assert.equal(stats.totalCash, 1300);
  assert.equal(stats.totalNetKg, 35000);
  assert.equal(stats.totalMaunds40, 875);
});

test('filterTickets supports search query and date range', () => {
  const tickets = [
    makeTicket({ id: '1', serialNo: 3, vehicleNumber: 'AHK1234', customerName: 'Bismillah Traders', isoDate: '2026-04-28' }),
    makeTicket({ id: '2', serialNo: 4, vehicleNumber: 'LHR9921', customerName: 'Haroon Cotton', isoDate: '2026-04-20' }),
  ];

  assert.equal(filterTickets(tickets, 'AHK').length, 1);
  assert.equal(filterTickets(tickets, 'cotton').length, 1);
  assert.equal(filterTickets(tickets, '', '2026-04-25', '2026-04-30').length, 1);
});

test('CSV export and JSON backup validation work cleanly', () => {
  const ticket = makeTicket({ vehicleNumber: 'AHK1234', firstWeight: 20000, secondWeight: 12000 });
  const csv = ticketsToCsv([ticket]);
  assert.ok(csv.includes('AHK1234'));
  assert.ok(csv.includes('200 Man 0 Kg'));

  const backup = validateBackupJson(JSON.stringify({ tickets: [ticket] }));
  assert.ok(backup);
  assert.equal(backup.tickets.length, 1);
  assert.equal(backup.tickets[0].netWeight, 8000);
  assert.equal(validateBackupJson('invalid json'), null);
});

test('PDF receipt filename builder sanitizes vehicle numbers cleanly', () => {
  assert.equal(buildReceiptPdfFilename(5, 'ahk 1234'), 'AlHameed-Kanta-Slip-5-AHK-1234.pdf');
  assert.equal(buildReceiptPdfFilename(12, 'LHR-8842'), 'AlHameed-Kanta-Slip-12-LHR-8842.pdf');
});

test('resolveRoleByPin automatically maps PIN keys to operator, admin, and super_admin', () => {
  const pins = { operator: '1234', admin: '7676', super_admin: '8585' };
  assert.equal(resolveRoleByPin('1234', pins), 'operator');
  assert.equal(resolveRoleByPin(' 7676 ', pins), 'admin');
  assert.equal(resolveRoleByPin('8585', pins), 'super_admin');
  assert.equal(resolveRoleByPin('0000', pins), null);
  assert.equal(resolveRoleByPin('', pins), null);
});

test('Firestore sanitizers enforce exact schema keys, bounds, and omit undefined targetId', () => {
  const dirtyTicket = makeTicket({
    id: 'bad id!@#',
    serialNo: 0,
    vehicleNumber: '  AHK-999  ',
    firstWeight: 250000,
    secondWeight: -50,
    fee: 999999,
    syncStatus: 'pending',
  });
  const cleanTicket = sanitizeTicketForFirestore(dirtyTicket);
  assert.equal(cleanTicket.id, 'bad-id---');
  assert.equal(cleanTicket.serialNo, 1);
  assert.equal(cleanTicket.vehicleNumber, 'AHK-999');
  assert.equal(cleanTicket.firstWeight, 200000);
  assert.equal(cleanTicket.secondWeight, 0);
  assert.equal(cleanTicket.netWeight, 200000);
  assert.equal(cleanTicket.fee, 100000);
  assert.equal(cleanTicket.syncStatus, 'synced');

  const logNoTarget = sanitizeAuditLogForFirestore({
    id: 'audit-1',
    timestamp: '2026-04-28T10:00:00.000Z',
    action: 'LOGIN',
    actorRole: 'super_admin',
    summary: 'Signed in',
    targetId: undefined,
    syncStatus: 'pending',
  });
  assert.equal('targetId' in logNoTarget, false);
  assert.equal(logNoTarget.syncStatus, 'synced');
});

test('computeDailyClosingSummary totals today vehicles, net weight, maunds, and cash', () => {
  const tickets = [
    makeTicket({
      id: 't-today-1',
      serialNo: 10,
      isoDate: '2026-04-28',
      firstWeight: 20000,
      secondWeight: 10000,
      fee: 400,
      firstWeightTime: '09:15',
      secondWeightTime: '11:30',
    }),
    makeTicket({
      id: 't-today-2',
      serialNo: 11,
      isoDate: '2026-04-28',
      firstWeight: 32000,
      secondWeight: 12000,
      fee: 500,
    }),
    makeTicket({
      id: 't-old',
      serialNo: 9,
      isoDate: '2026-04-27',
      firstWeight: 15000,
      secondWeight: 5000,
      fee: 400,
    }),
  ];

  const summary = computeDailyClosingSummary(tickets, '2026-04-28');
  assert.equal(summary.totalVehicles, 2);
  assert.equal(summary.totalNetKg, 30000);
  assert.equal(summary.maunds40, '750 Man 0 Kg');
  assert.equal(summary.maunds37324, '803 Man 29 Kg');
  assert.equal(summary.totalCash, 900);

  const sanitized = sanitizeTicketForFirestore(tickets[0]);
  assert.equal(sanitized.firstWeightTime, '09:15');
  assert.equal(sanitized.secondWeightTime, '11:30');
});

test('paperSize defaults to A4 and sanitizeSettingsForFirestore excludes local printer prefs', () => {
  assert.equal(normalizePaperSize(undefined), 'A4');
  assert.equal(normalizePaperSize('invalid'), 'A4');
  assert.equal(normalizePaperSize('Half-A4'), 'Half-A4');
  assert.equal(normalizePaperSize('A5'), 'A5');
  assert.equal(normalizePaperSize('Letter'), 'Letter');

  const clean = sanitizeSettingsForFirestore({
    titleUrdu: 'Test',
    addressUrdu: 'Addr',
    operatorName: 'Op',
    operatorPhone1: '0300',
    operatorPhoneLabel: 'Num',
    operatorPhone2: '0311',
    capacityLabel: '80T',
    serviceBanner: '24h',
    sloganUrdu: 'Slogan',
    guaranteeUrdu: 'Guarantee',
    defaultFee: 400,
    licenseActive: true,
    licenseHolder: 'Grafino',
    pins: { operator: '1234', admin: '7676', super_admin: '8585' },
    printerName: '  HP LaserJet Pro  ',
    paperSize: 'Half-A4',
    updatedAt: '2026-04-28T10:00:00.000Z',
  });
  assert.equal('printerName' in clean, false);
  assert.equal('paperSize' in clean, false);
  assert.equal(clean.defaultFee, 400);
});

test('mergeCloudState respects deletedTicketIds, deletedPendingIds, and deletedAuditLogIds', async () => {
  const { mergeCloudState } = await import('../services/syncService');
  const merged = mergeCloudState(
    {
      tickets: [
        makeTicket({ id: 't-keep', serialNo: 2 }),
        makeTicket({ id: 't-del', serialNo: 1 }),
        makeTicket({ id: 't-remote-deleted', serialNo: 9, syncStatus: 'synced' }),
        makeTicket({ id: 't-local-pending', serialNo: 10, syncStatus: 'pending' }),
      ],
      pendingVehicles: [
        {
          id: 'p-remote-completed',
          serialNo: 4,
          vehicleNumber: 'KHI-1',
          customerName: 'Party',
          productName: 'Rice',
          firstWeight: 18000,
          fee: 400,
          dateStr: '04/28/2026',
          timeStr: '10:00',
          isoDate: '2026-04-28',
          createdAt: '2026-04-28T10:00:00.000Z',
          createdByRole: 'operator',
          syncStatus: 'synced',
        },
      ],
      auditLogs: [
        {
          id: 'log-keep',
          timestamp: '2026-04-28T10:00:00.000Z',
          action: 'LOGIN',
          actorRole: 'super_admin',
          summary: 'Signed in',
          syncStatus: 'synced',
        },
      ],
      settings: sanitizeSettingsForFirestore({
        titleUrdu: 'T',
        addressUrdu: 'A',
        operatorName: 'O',
        operatorPhone1: '1',
        operatorPhoneLabel: 'L',
        operatorPhone2: '2',
        capacityLabel: '80T',
        serviceBanner: '24h',
        sloganUrdu: 'S',
        guaranteeUrdu: 'G',
        defaultFee: 400,
        licenseActive: true,
        licenseHolder: 'Grafino',
        pins: { operator: '1234', admin: '7676', super_admin: '8585' },
        updatedAt: '2026-04-28T10:00:00.000Z',
      }),
      deletedPendingIds: ['p-del'],
      deletedTicketIds: ['t-del'],
      deletedAuditLogIds: ['log-del'],
    },
    {
      tickets: [makeTicket({ id: 't-del', serialNo: 1 }), makeTicket({ id: 't-keep', serialNo: 2 })],
      pendingVehicles: [
        {
          id: 'p-del',
          serialNo: 3,
          vehicleNumber: 'FDL-1',
          customerName: 'Party',
          productName: 'Wheat',
          firstWeight: 20000,
          fee: 400,
          dateStr: '04/28/2026',
          timeStr: '10:00',
          isoDate: '2026-04-28',
          createdAt: '2026-04-28T10:00:00.000Z',
          createdByRole: 'operator',
          syncStatus: 'synced',
        },
      ],
      auditLogs: [
        {
          id: 'log-del',
          timestamp: '2026-04-28T09:00:00.000Z',
          action: 'LOGIN',
          actorRole: 'operator',
          summary: 'Deleted log',
          syncStatus: 'synced',
        },
        {
          id: 'log-keep',
          timestamp: '2026-04-28T10:00:00.000Z',
          action: 'LOGIN',
          actorRole: 'super_admin',
          summary: 'Signed in',
          syncStatus: 'synced',
        },
      ],
    }
  );

  assert.deepEqual(
    merged.tickets.map((t) => t.id),
    ['t-local-pending', 't-keep']
  );
  assert.equal(merged.pendingVehicles.length, 0);
  assert.deepEqual(
    merged.auditLogs.map((l) => l.id),
    ['log-keep']
  );
});

test('offline serial generation assigns OFF-<n> sequentially and reconciliation prevents duplicate S.No values', () => {
  const localTickets: TicketRecord[] = [
    makeTicket({ id: 't-1', serialNo: 4, syncStatus: 'synced' }),
  ];

  // Offline ticket 1 -> OFF-5
  const s1 = generateTicketSerial(localTickets, [], false);
  assert.equal(s1.serialNo, 'OFF-5');
  assert.equal(s1.isOfflineSerial, true);
  assert.ok(s1.clientId.length > 6);

  const offTicket1 = makeTicket({
    id: 'ticket-offline-a',
    serialNo: s1.serialNo,
    isOfflineSerial: s1.isOfflineSerial,
    clientId: s1.clientId,
    vehicleNumber: 'LHR-101',
    createdAt: '2026-04-28T10:01:00.000Z',
    syncStatus: 'pending',
  });

  // Offline ticket 2 -> OFF-6
  const s2 = generateTicketSerial([localTickets[0], offTicket1], [], false);
  assert.equal(s2.serialNo, 'OFF-6');
  assert.equal(s2.isOfflineSerial, true);
  assert.notEqual(s2.clientId, s1.clientId);

  const offTicket2 = makeTicket({
    id: 'ticket-offline-b',
    serialNo: s2.serialNo,
    isOfflineSerial: s2.isOfflineSerial,
    clientId: s2.clientId,
    vehicleNumber: 'BWN-202',
    createdAt: '2026-04-28T10:02:00.000Z',
    syncStatus: 'pending',
  });

  // Offline pending vehicle -> OFF-7
  const s3 = generateTicketSerial([localTickets[0], offTicket1, offTicket2], [], false);
  assert.equal(s3.serialNo, 'OFF-7');

  const offPending = {
    id: 'pending-offline-c',
    serialNo: s3.serialNo,
    isOfflineSerial: true,
    clientId: s3.clientId,
    vehicleNumber: 'FDL-303',
    customerName: 'Party C',
    productName: 'Wheat',
    firstWeight: 22000,
    fee: 400,
    dateStr: '04/28/2026',
    timeStr: '10:05',
    isoDate: '2026-04-28',
    createdAt: '2026-04-28T10:05:00.000Z',
    createdByRole: 'operator' as const,
    syncStatus: 'pending' as const,
  };

  // Meanwhile, another online device already created #5, #6, and #7 in Firestore
  const remoteTickets = [
    { id: 't-1', serialNo: 4 },
    { id: 'remote-t-5', serialNo: 5 },
    { id: 'remote-t-6', serialNo: 6 },
  ];
  const remotePendingVehicles = [{ id: 'remote-p-7', serialNo: 7 }];

  const result = reconcileOfflineSerials({
    pendingTickets: [offTicket1, offTicket2],
    pendingVehicles: [offPending],
    remoteTickets,
    remotePendingVehicles,
    allLocalTickets: [localTickets[0], offTicket1, offTicket2],
    allLocalPending: [offPending],
  });

  // Original IDs must be preserved
  assert.deepEqual(
    result.tickets.map((t) => t.id),
    ['ticket-offline-a', 'ticket-offline-b']
  );
  assert.equal(result.pendingVehicles[0].id, 'pending-offline-c');

  // Assigned sequential numbers must not collide with remote #5, #6, #7
  assert.equal(result.tickets[0].serialNo, 8);
  assert.equal(result.tickets[1].serialNo, 9);
  assert.equal(result.pendingVehicles[0].serialNo, 10);
  assert.equal(result.tickets[0].isOfflineSerial, false);
  assert.equal(result.reconciliations.length, 3);
  assert.ok(result.reconciliations.every((r) => r.hadCollision));

  // Verify zero duplicates across all remote + reconciled records
  const allSerials = [
    ...remoteTickets.map((r) => parseSerialNumeric(r.serialNo)),
    ...remotePendingVehicles.map((r) => parseSerialNumeric(r.serialNo)),
    ...result.tickets.map((t) => parseSerialNumeric(t.serialNo)),
    ...result.pendingVehicles.map((p) => parseSerialNumeric(p.serialNo)),
  ];
  assert.equal(new Set(allSerials).size, allSerials.length);

  // Sanitizer converts OFF-n safely to numeric serial and strips local-only metadata
  const sanitized = sanitizeTicketForFirestore(offTicket1);
  assert.equal(sanitized.serialNo, 5);
  assert.equal('isOfflineSerial' in sanitized, false);
  assert.equal('clientId' in sanitized, false);
});




