import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AccountProfile,
  CalendarEvent,
  OutletStoreState,
} from '../src/types/outlet';
import {
  parseAssignImportRows,
  parseCsvRows,
  parseXlsxRows,
} from '../src/utils/assignImportExport';
import { buildXlsxWorkbook } from '../src/utils/exportXlsx';
import {
  countGroupedAssignEvents,
  expandManualVisitsForRange,
  filterGroupedAssignItemsForAccount,
  formatAssignDivisionTargetDetail,
  formatGridItemChipLabel,
  formatGridItemTitle,
  getAssignItemEffectiveStatus,
  groupCalendarAssignOccurrences,
} from '../src/components/kalender/calendarUtils';
import {
  doVisitIntervalsConflict,
  findConflictingVisitRowIds,
  isVisitFromSlotLocked,
  isVisitToSlotLocked,
} from '../src/components/kunjungan/kunjunganUtils';
import {
  CALENDAR_TIME_SLOTS,
  DEFAULT_ROLE_CONFIGS,
  calcVisitLeaderboard,
  canAccountCreateCalendarAssigns,
  canAccountManageAssignEvent,
  canAccountManageCalendarAssigns,
  canUserViewCalendarEvent,
  getAdminOverdueReturnTimeNotifications,
  getAssignableRolesForAccount,
  getEffectiveAssignResponse,
  getPendingAssignNotificationItems,
  getPendingAssignNotifications,
  getPendingManualVisitReturnNotifications,
  isAssignUiHiddenForRole,
  mergeAssignsIntoVisitMap,
  resolveAllAssignablePics,
  sortAssignNotificationItems,
  validateAssignReturnTimeTiming,
} from '../src/utils/outletLogic';

function makeAssign(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'evt_1',
    title: 'Stock Opname Outlet DLS',
    date: '2026-11-26',
    startTime: '09:00',
    visibleTo: ['stock_accounting'],
    notes: 'Bawa dokumen SO',
    eventType: 'assign',
    assignedPic: 'Peter',
    assignedPicUpper: 'PETER',
    assignedEmail: 'peter@company.com',
    assignedRole: 'stock_accounting',
    assignedOutlet: 'DLS',
    assignStatus: 'assigned',
    returnTime: '',
    cancelReason: '',
    createdBy: 'admin_uid',
    updatedBy: 'admin_uid',
    createdByEmail: 'admin@company.com',
    createdByName: 'Admin',
    createdAtIso: '2026-11-26T01:00:00.000Z',
    ...overrides,
  };
}

describe('PIC-specific calendar assigns & Kunjungan synchronization', () => {
  const peterAcc: AccountProfile = {
    id: 'peter',
    email: 'peter@company.com',
    name: 'Peter',
    role: 'stock_accounting',
    picName: 'Peter',
    active: true,
  };
  const habelAcc: AccountProfile = {
    id: 'habel',
    email: 'habel@company.com',
    name: 'Habel',
    role: 'stock_accounting',
    picName: 'Habel',
    active: true,
  };
  const adminAcc: AccountProfile = {
    id: 'admin',
    email: 'admin@company.com',
    name: 'Admin',
    role: 'admin',
    picName: '',
    active: true,
  };

  it('isolates calendar assigns strictly to the target PIC and Admin', () => {
    const evt = makeAssign();
    assert.equal(canUserViewCalendarEvent(evt, peterAcc), true);
    assert.equal(canUserViewCalendarEvent(evt, habelAcc), false);
    assert.equal(canUserViewCalendarEvent(evt, adminAcc), true);

    // Non-assign general events are hidden from regular users
    const legacyGeneral = makeAssign({
      eventType: 'general',
      assignedPic: '',
      assignedPicUpper: '',
      assignedEmail: '',
    });
    assert.equal(canUserViewCalendarEvent(legacyGeneral, peterAcc), false);
    assert.equal(canUserViewCalendarEvent(legacyGeneral, adminAcc), true);
  });

  it('auto-adds active assign to Kunjungan, updates returnTime on completion, and zeroes out cancelled assign', () => {
    const outlets = [
      { code: 'DLS', person: 'Peter' },
      { code: 'RESTO', person: 'Peter' },
      { code: 'DELICA', person: 'Habel' },
    ];
    const days = ['2026-11-25', '2026-11-26'];
    const baseState: OutletStoreState = {
      start: '2026-11-01',
      ent: {},
      visit: {
        'Peter|2026-11-25': {
          ok: true,
          outlet: 'RESTO',
          f: '10:00',
          t: '12:00',
          n: 'Kunjungan manual',
          entries: [
            { id: 'v_manual_1', outlet: 'RESTO', f: '10:00', t: '12:00', n: 'Kunjungan manual' },
          ],
        },
      },
    };

    // 1. Active assign (before jam pulang is recorded) is present in entries for UI response
    //    but does NOT count as +1 visit yet (ok: false, totalVisits remains 1 from manual visit)
    const activeAssign = makeAssign({ id: 'evt_a', date: '2026-11-26', assignStatus: 'assigned' });
    const mergedActive = mergeAssignsIntoVisitMap(baseState.visit, [activeAssign], 'stock_accounting', outlets);
    assert.equal(mergedActive['Peter|2026-11-26']?.ok, false);
    assert.equal(mergedActive['Peter|2026-11-26']?.entries?.length, 1);
    assert.equal(mergedActive['Peter|2026-11-26']?.entries?.[0].t, '');

    const lbActive = calcVisitLeaderboard(
      { ...baseState, visit: mergedActive },
      days,
      ['Peter', 'Habel'],
      '2026-11-26'
    );
    const peterActive = lbActive.rows.find((r) => r.person === 'Peter');
    assert.equal(peterActive?.totalVisits, 1);

    // 2. Completed assign (after jam pulang is recorded) increments visit count by +1
    const completedAssign = makeAssign({
      id: 'evt_a',
      date: '2026-11-26',
      assignStatus: 'completed',
      returnTime: '15:30',
    });
    const mergedCompleted = mergeAssignsIntoVisitMap(baseState.visit, [completedAssign], 'stock_accounting', outlets);
    assert.equal(mergedCompleted['Peter|2026-11-26']?.ok, true);
    assert.equal(mergedCompleted['Peter|2026-11-26']?.entries?.[0].t, '15:30');

    const lbCompleted = calcVisitLeaderboard(
      { ...baseState, visit: mergedCompleted },
      days,
      ['Peter', 'Habel'],
      '2026-11-26'
    );
    const peterCompleted = lbCompleted.rows.find((r) => r.person === 'Peter');
    assert.equal(peterCompleted?.totalVisits, 2);

    // 3. Cancelled assign results in 0 visits for that day
    const cancelledAssign = makeAssign({
      id: 'evt_a',
      date: '2026-11-26',
      assignStatus: 'cancelled',
      cancelReason: 'Outlet tutup',
    });
    const mergedCancelled = mergeAssignsIntoVisitMap(baseState.visit, [cancelledAssign], 'stock_accounting', outlets);
    assert.equal(mergedCancelled['Peter|2026-11-26'], undefined);

    const lbCancelled = calcVisitLeaderboard(
      { ...baseState, visit: mergedCancelled },
      days,
      ['Peter', 'Habel'],
      '2026-11-26'
    );
    const peterCancelled = lbCancelled.rows.find((r) => r.person === 'Peter');
    assert.equal(peterCancelled?.totalVisits, 1); // Only the manual 2026-11-25 visit remains
  });

  it('re-shows all active assign notifications on fresh login sorted newest to oldest while filtering cancelled/completed', () => {
    const events: CalendarEvent[] = [
      makeAssign({ id: 'old', createdAtIso: '2026-11-25T08:00:00.000Z' }),
      makeAssign({ id: 'newest', createdAtIso: '2026-11-26T10:30:00.000Z' }),
      makeAssign({ id: 'mid', createdAtIso: '2026-11-26T07:00:00.000Z' }),
      makeAssign({ id: 'prev_closed', createdAtIso: '2026-11-26T11:00:00.000Z', dismissedBy: ['uid_peter'] }),
      makeAssign({ id: 'completed', createdAtIso: '2026-11-26T11:30:00.000Z', assignStatus: 'completed', returnTime: '17:00' }),
      makeAssign({ id: 'cancelled', createdAtIso: '2026-11-26T12:00:00.000Z', assignStatus: 'cancelled' }),
      makeAssign({ id: 'other_pic', assignedPic: 'Habel', assignedPicUpper: 'HABEL', assignedEmail: 'habel@company.com' }),
    ];

    const pending = getPendingAssignNotifications(events, peterAcc, 'uid_peter', '2026-11-26');
    assert.deepEqual(
      pending.map((e) => e.id),
      ['prev_closed', 'newest', 'mid', 'old']
    );
  });

  it('parses uploaded XLSX and CSV assign files accurately', async () => {
    const assignablePics = resolveAllAssignablePics(DEFAULT_ROLE_CONFIGS, [peterAcc, habelAcc]);
    const xlsxBytes = buildXlsxWorkbook([
      {
        name: 'Assign',
        columns: ['Tanggal', 'Jam', 'PIC', 'Divisi', 'Outlet', 'Judul Tugas', 'Catatan'],
        rows: [
          ['2026-11-27', '09:30', 'Peter', 'stock_accounting', 'DLS', 'Audit Stok', 'Cek gudang'],
          ['28/11/2026', '13:00', 'Habel', '', 'DELICA', 'Review Persediaan', ''],
        ],
      },
    ]);

    const xlsxRows = await parseXlsxRows(xlsxBytes);
    const parsedXlsx = parseAssignImportRows(xlsxRows, assignablePics);
    assert.equal(parsedXlsx.errors.length, 0);
    assert.equal(parsedXlsx.validRows.length, 2);
    assert.equal(parsedXlsx.validRows[0].date, '2026-11-27');
    assert.equal(parsedXlsx.validRows[0].assignedPicUpper, 'PETER');
    assert.equal(parsedXlsx.validRows[0].assignedEmail, 'peter@company.com');
    assert.equal(parsedXlsx.validRows[1].date, '2026-11-28');
    assert.equal(parsedXlsx.validRows[1].assignedPicUpper, 'HABEL');

    const csvText = 'Tanggal,Jam,PIC,Outlet,Judul Tugas,Catatan\n2026-11-29,10:00,Peter,RESTO,"Cek SO, Harian",Prioritas';
    const parsedCsv = parseAssignImportRows(parseCsvRows(csvText), assignablePics);
    assert.equal(parsedCsv.errors.length, 0);
    assert.equal(parsedCsv.validRows.length, 1);
    assert.equal(parsedCsv.validRows[0].assignScope, 'pic');
    assert.equal(parsedCsv.validRows[0].title, 'CEK SO, HARIAN');
    assert.equal(parsedCsv.validRows[0].notes, 'PRIORITAS');

    // Division assign row in CSV (PIC = SEMUA or blank + Divisi filled)
    const divCsv =
      'Tanggal,Jam,PIC,Divisi,Outlet,Judul Tugas,Catatan\n2026-11-30,09:00,SEMUA,Stock Accounting,DLS,Briefing Tim SA,Semua anggota wajib hadir\n2026-11-30,10:30,,GL,,Closing Bulanan,';
    const parsedDivCsv = parseAssignImportRows(parseCsvRows(divCsv), assignablePics);
    assert.equal(parsedDivCsv.errors.length, 0);
    assert.equal(parsedDivCsv.validRows.length, 2);
    assert.equal(parsedDivCsv.validRows[0].assignScope, 'division');
    assert.equal(parsedDivCsv.validRows[0].assignedDivision, 'stock_accounting');
    assert.equal(parsedDivCsv.validRows[0].assignedPic, '');
    assert.equal(parsedDivCsv.validRows[1].assignScope, 'division');
    assert.equal(parsedDivCsv.validRows[1].assignedDivision, 'gl');

    // Test large deflate-compressed XLSX (>16KB uncompressed XML that previously deadlocked DecompressionStream)
    const zlib = await import('node:zlib');
    const { buildZip } = await import('../src/utils/exportDataset');
    const longNotes = 'Catatan panjang Excel '.repeat(40);
    const largeRows: string[][] = [];
    for (let i = 0; i < 60; i++) {
      largeRows.push([
        '2026-11-28',
        '10:00',
        'Peter',
        'Stock Accounting',
        'DLS',
        `Inventory Audit #${i + 1}`,
        longNotes,
      ]);
    }
    const baseUncompressedZip = buildXlsxWorkbook([
      {
        name: 'Assign',
        columns: ['Tanggal', 'Jam', 'PIC', 'Divisi', 'Outlet', 'Judul Tugas', 'Catatan'],
        rows: largeRows,
      },
    ]);
    // Extract sheet1.xml from baseUncompressedZip, compress it with deflateRawSync, and build a method=8 ZIP
    const baseParsed = await parseXlsxRows(baseUncompressedZip);
    assert.equal(baseParsed.length, 61);
    const sampleXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>Tanggal</t></is></c>' +
      '<c r="B1" t="inlineStr"><is><t>Jam</t></is></c>' +
      '<c r="C1" t="inlineStr"><is><t>PIC</t></is></c>' +
      '<c r="D1" t="inlineStr"><is><t>Divisi</t></is></c>' +
      '<c r="E1" t="inlineStr"><is><t>Outlet</t></is></c>' +
      '<c r="F1" t="inlineStr"><is><t>Judul Tugas</t></is></c>' +
      '<c r="G1" t="inlineStr"><is><t>Catatan</t></is></c>' +
      '</row>' +
      Array.from({ length: 80 }, (_, idx) => {
        const r = idx + 2;
        return (
          `<row r="${r}">` +
          `<c r="A${r}" t="inlineStr"><is><t>2026-11-28</t></is></c>` +
          `<c r="B${r}" t="inlineStr"><is><t>10:30</t></is></c>` +
          `<c r="C${r}" t="inlineStr"><is><t>Peter</t></is></c>` +
          `<c r="D${r}" s="0"/>` + // self-closing blank cell saved by Excel!
          `<c r="E${r}" t="inlineStr"><is><t>DLS</t></is></c>` +
          `<c r="F${r}" t="inlineStr"><is><t>Inventory ${r}</t></is></c>` +
          `<c r="G${r}" t="inlineStr"><is><t>${longNotes}</t></is></c>` +
          `</row>`
        );
      }).join('') +
      '</sheetData></worksheet>';
    const rawXmlBytes = new TextEncoder().encode(sampleXml);
    assert.ok(rawXmlBytes.byteLength > 20000, 'Expected XML > 20KB to test buffer threshold');
    const compressedXml = new Uint8Array(zlib.deflateRawSync(rawXmlBytes));
    const { inflateRawBytesSync } = await import('../src/utils/assignImportExport');
    const decompressedXml = inflateRawBytesSync(compressedXml);
    assert.equal(decompressedXml.byteLength, rawXmlBytes.byteLength);
    // Also verify buildZip + parseXlsxRows handles self-closing cells cleanly
    const selfClosingZip = buildZip([
      { name: 'xl/worksheets/sheet1.xml', content: sampleXml },
    ]);
    const parsedSelfClosing = parseAssignImportRows(
      await parseXlsxRows(selfClosingZip),
      assignablePics
    );
    assert.equal(parsedSelfClosing.errors.length, 0);
    assert.equal(parsedSelfClosing.validRows.length, 80);
    assert.equal(parsedSelfClosing.validRows[0].assignedOutlet, 'DLS');
    assert.equal(parsedSelfClosing.validRows[0].title, 'INVENTORY 2');
  });

  it('supports Division assigns with per-PIC visits, per-PIC returnTime/cancel, and per-UID notifications', () => {
    const glAcc: AccountProfile = {
      id: 'gl_user',
      email: 'gl@company.com',
      name: 'Rina',
      role: 'gl',
      picName: 'Rina',
      active: true,
    };
    const emailOnlyPicAcc: AccountProfile = {
      id: 'peter_alt',
      email: 'peter@company.com',
      name: 'Peter Alternate',
      role: 'stock_accounting',
      picName: '',
      active: true,
    };

    // PIC assign matches immediately on login even via email fallback
    const picEvt = makeAssign({ id: 'pic_email_match', assignedEmail: 'peter@company.com' });
    assert.equal(canUserViewCalendarEvent(picEvt, emailOnlyPicAcc), true);
    assert.equal(getPendingAssignNotifications([picEvt], emailOnlyPicAcc, 'uid_peter').length, 1);

    // Division assign is visible to all division members and Admin, hidden from other divisions
    const divAssign = makeAssign({
      id: 'div_1',
      title: 'Briefing Stock Accounting',
      assignScope: 'division',
      assignedDivision: 'stock_accounting',
      assignedRole: 'stock_accounting',
      assignedPic: '',
      assignedPicUpper: '',
      assignedEmail: '',
      assignedOutlet: 'DLS',
      dismissedBy: ['uid_peter'],
      picResponses: {
        PETER: { status: 'completed', returnTime: '14:30', cancelReason: '' },
        HABEL: { status: 'cancelled', returnTime: '', cancelReason: 'Sakit' },
      },
    });

    assert.equal(canUserViewCalendarEvent(divAssign, peterAcc), true);
    assert.equal(canUserViewCalendarEvent(divAssign, habelAcc), true);
    assert.equal(canUserViewCalendarEvent(divAssign, adminAcc), true);
    assert.equal(canUserViewCalendarEvent(divAssign, glAcc), false);

    // Active division assign reappears on fresh login for every PIC in the division who hasn't completed/cancelled,
    // while remaining hidden from other divisions.
    const activeDivAssign = makeAssign({
      id: 'div_2',
      assignScope: 'division',
      assignedDivision: 'stock_accounting',
      assignedRole: 'stock_accounting',
      assignedPic: '',
      assignedPicUpper: '',
      assignedEmail: '',
      dismissedBy: ['uid_peter'],
      picResponses: {},
    });
    assert.equal(
      getPendingAssignNotifications([activeDivAssign], peterAcc, 'uid_peter', '2026-11-26').length,
      1
    );
    assert.equal(
      getPendingAssignNotifications([activeDivAssign], habelAcc, 'uid_habel', '2026-11-26').length,
      1
    );
    assert.equal(
      getPendingAssignNotifications([activeDivAssign], glAcc, 'uid_gl', '2026-11-26').length,
      0
    );

    // Visit map expands division assign across all PICs in division respecting per-PIC responses
    const outlets = [
      { code: 'DLS', person: 'Peter' },
      { code: 'DELICA', person: 'Habel' },
      { code: 'SKCP', person: 'Charles' },
    ];
    const merged = mergeAssignsIntoVisitMap({}, [divAssign], 'stock_accounting', outlets);
    assert.equal(merged['Peter|2026-11-26']?.ok, true);
    assert.equal(merged['Peter|2026-11-26']?.entries?.[0].t, '14:30');
    assert.equal(merged['Charles|2026-11-26']?.ok, false);
    assert.equal(merged['Charles|2026-11-26']?.entries?.[0].t, '');
    assert.equal(merged['Habel|2026-11-26'], undefined); // Cancelled by Habel => 0 visits
  });

  it('provides 30-minute calendar time slots from 08:00 through 19:00', () => {
    assert.equal(CALENDAR_TIME_SLOTS.length, 23);
    assert.equal(CALENDAR_TIME_SLOTS[0], '08:00');
    assert.equal(CALENDAR_TIME_SLOTS[1], '08:30');
    assert.equal(CALENDAR_TIME_SLOTS[CALENDAR_TIME_SLOTS.length - 1], '19:00');
    assert.ok(CALENDAR_TIME_SLOTS.includes('14:00'));
    assert.ok(!CALENDAR_TIME_SLOTS.includes('07:30'));
    assert.ok(!CALENDAR_TIME_SLOTS.includes('19:30'));
  });

  it('blocks non-admin users from submitting future returnTime or returnTime before startTime', () => {
    const nowAt2Pm = { dateIso: '2026-12-01', timeHm: '14:00' };

    // Assign on 1st at 09:00: cannot input 15:00 when current web time is still 14:00
    const errFutureTime = validateAssignReturnTimeTiming({
      assignDate: '2026-12-01',
      startTime: '09:00',
      returnTime: '15:00',
      isAdmin: false,
      nowWib: nowAt2Pm,
    });
    assert.ok(errFutureTime && errFutureTime.includes('masa depan'));

    // Can input 14:00 or 13:30 when current web time is 14:00
    assert.equal(
      validateAssignReturnTimeTiming({
        assignDate: '2026-12-01',
        startTime: '09:00',
        returnTime: '14:00',
        isAdmin: false,
        nowWib: nowAt2Pm,
      }),
      null
    );

    // Cannot input 08:30 when startTime is 09:00
    const errBeforeStart = validateAssignReturnTimeTiming({
      assignDate: '2026-12-01',
      startTime: '09:00',
      returnTime: '08:30',
      isAdmin: false,
      nowWib: nowAt2Pm,
    });
    assert.ok(errBeforeStart && errBeforeStart.includes('lebih awal dari jam berangkat'));

    // Cannot input returnTime on a future date (e.g. 2026-12-02 when today is 2026-12-01)
    const errFutureDate = validateAssignReturnTimeTiming({
      assignDate: '2026-12-02',
      startTime: '09:00',
      returnTime: '11:00',
      isAdmin: false,
      nowWib: nowAt2Pm,
    });
    assert.ok(errFutureDate && errFutureDate.includes('tanggal masa depan'));

    // Past assign date (2026-11-30) allows 15:00 even when current time today is 14:00
    assert.equal(
      validateAssignReturnTimeTiming({
        assignDate: '2026-11-30',
        startTime: '09:00',
        returnTime: '15:00',
        isAdmin: false,
        nowWib: nowAt2Pm,
      }),
      null
    );
  });

  it('allows all roles to create calendar assigns while hiding assign toolbar buttons for stock_accounting and gl', () => {
    const accountingAcc: AccountProfile = {
      id: 'acc_user',
      email: 'accounting@company.com',
      name: 'Sari Accounting',
      role: 'accounting',
      picName: 'Sari',
      active: true,
    };
    const glAcc: AccountProfile = {
      id: 'gl_user',
      email: 'gl@company.com',
      name: 'Rina GL',
      role: 'gl',
      picName: 'Rina',
      active: true,
    };
    const customRoleAcc: AccountProfile = {
      id: 'tax_user',
      email: 'tax@company.com',
      name: 'Budi Tax',
      role: 'tax_audit',
      picName: 'Budi',
      active: true,
    };

    // Assign creation is allowed for all roles
    assert.equal(canAccountCreateCalendarAssigns(adminAcc), true);
    assert.equal(canAccountCreateCalendarAssigns(accountingAcc), true);
    assert.equal(canAccountCreateCalendarAssigns(peterAcc), true);
    assert.equal(canAccountCreateCalendarAssigns(glAcc), true);
    assert.equal(canAccountCreateCalendarAssigns(customRoleAcc), true);

    // UI toolbar buttons (Buat Assign, Upload Assign, Ekspor Assign) are hidden only for stock_accounting and gl
    assert.equal(isAssignUiHiddenForRole(adminAcc), false);
    assert.equal(isAssignUiHiddenForRole(accountingAcc), false);
    assert.equal(isAssignUiHiddenForRole(customRoleAcc), false);
    assert.equal(isAssignUiHiddenForRole(peterAcc), true);
    assert.equal(isAssignUiHiddenForRole(glAcc), true);

    assert.equal(canAccountManageCalendarAssigns(adminAcc), true);
    assert.equal(canAccountManageCalendarAssigns(accountingAcc), true);
    assert.equal(canAccountManageCalendarAssigns(customRoleAcc), true);
    assert.equal(canAccountManageCalendarAssigns(peterAcc), false);
    assert.equal(canAccountManageCalendarAssigns(glAcc), false);

    assert.deepEqual(getAssignableRolesForAccount(adminAcc), [
      'stock_accounting',
      'gl',
      'accounting',
    ]);
    assert.deepEqual(getAssignableRolesForAccount(accountingAcc), [
      'stock_accounting',
      'gl',
      'accounting',
    ]);
    assert.deepEqual(getAssignableRolesForAccount(peterAcc), [
      'stock_accounting',
      'gl',
      'accounting',
    ]);
    assert.deepEqual(getAssignableRolesForAccount(glAcc), [
      'stock_accounting',
      'gl',
      'accounting',
    ]);
    assert.deepEqual(getAssignableRolesForAccount(customRoleAcc), [
      'stock_accounting',
      'gl',
      'accounting',
    ]);

    const saPicAssign = makeAssign({
      id: 'sa_pic',
      assignScope: 'pic',
      assignedRole: 'stock_accounting',
      assignedPic: 'PETER',
      assignedPicUpper: 'PETER',
    });
    const glDivAssign = makeAssign({
      id: 'gl_div',
      assignScope: 'division',
      assignedDivision: 'gl',
      assignedRole: 'gl',
      assignedPic: '',
      assignedPicUpper: '',
    });
    const accDivAssign = makeAssign({
      id: 'acc_div',
      assignScope: 'division',
      assignedDivision: 'accounting',
      assignedRole: 'accounting',
      assignedPic: '',
      assignedPicUpper: '',
    });

    assert.equal(canAccountManageAssignEvent(adminAcc, saPicAssign), true);
    assert.equal(canAccountManageAssignEvent(adminAcc, glDivAssign), true);
    assert.equal(canAccountManageAssignEvent(adminAcc, accDivAssign), true);
    assert.equal(canAccountManageAssignEvent(accountingAcc, saPicAssign), true);
    assert.equal(canAccountManageAssignEvent(accountingAcc, glDivAssign), true);
    assert.equal(canAccountManageAssignEvent(accountingAcc, accDivAssign), true);
    assert.equal(canAccountManageAssignEvent(customRoleAcc, saPicAssign), true);
    assert.equal(canAccountManageAssignEvent(peterAcc, saPicAssign), false);
    assert.equal(canAccountManageAssignEvent(glAcc, glDivAssign), false);

    assert.equal(canUserViewCalendarEvent(saPicAssign, accountingAcc), true);
    assert.equal(canUserViewCalendarEvent(glDivAssign, accountingAcc), true);
    assert.equal(canUserViewCalendarEvent(accDivAssign, accountingAcc), true);
    assert.equal(canUserViewCalendarEvent(saPicAssign, customRoleAcc), true);
    assert.equal(canUserViewCalendarEvent(saPicAssign, adminAcc), true);

    const roleConfigsWithAll = {
      ...DEFAULT_ROLE_CONFIGS,
      gl: {
        ...DEFAULT_ROLE_CONFIGS.gl,
        outlets: [{ person: 'RINA', code: 'DLS' }],
      },
      accounting: {
        ...DEFAULT_ROLE_CONFIGS.accounting,
        outlets: [{ person: 'SARI', code: 'DLS' }],
      },
    };
    const assignableForAccounting = resolveAllAssignablePics(
      roleConfigsWithAll,
      [],
      getAssignableRolesForAccount(accountingAcc)
    );
    assert.ok(assignableForAccounting.some((p) => p.roleId === 'stock_accounting'));
    assert.ok(assignableForAccounting.some((p) => p.roleId === 'gl'));
    assert.ok(assignableForAccounting.some((p) => p.roleId === 'accounting'));
  });

  it('tracks recurring assign status, returnTime, and visit map independently per occurrenceDate', () => {
    const recurringPicAssign = makeAssign({
      id: 'rec_pic_1',
      title: 'STOCK OPNAME MINGGUAN',
      date: '2026-11-06',
      startTime: '09:00',
      assignScope: 'pic',
      assignedRole: 'stock_accounting',
      assignedPic: 'PETER',
      assignedPicUpper: 'PETER',
      assignedOutlet: 'DLS',
      repeatFreq: 'weekly',
      repeatInterval: 1,
      repeatUntil: '2026-11-20',
      repeatWeekdays: [5],
      picResponses: {
        'PETER|2026-11-06': { status: 'completed', returnTime: '14:30', cancelReason: '' },
        'PETER|2026-11-13': { status: 'cancelled', returnTime: '', cancelReason: 'IZIN' },
      },
    });

    // Occurrence 1 (2026-11-06) is completed with 14:30 for both PIC and Admin viewers
    const occ1Pic = getEffectiveAssignResponse(recurringPicAssign, 'PETER', '2026-11-06');
    const occ1Admin = getEffectiveAssignResponse(recurringPicAssign, undefined, '2026-11-06');
    assert.equal(occ1Pic.status, 'completed');
    assert.equal(occ1Pic.returnTime, '14:30');
    assert.equal(occ1Admin.status, 'completed');
    assert.equal(occ1Admin.returnTime, '14:30');

    // Occurrence 2 (2026-11-13) is cancelled
    const occ2 = getEffectiveAssignResponse(recurringPicAssign, 'PETER', '2026-11-13');
    assert.equal(occ2.status, 'cancelled');
    assert.equal(occ2.cancelReason, 'IZIN');

    // Occurrence 3 (2026-11-20) remains 'assigned' (not completed by week 1!)
    const occ3 = getEffectiveAssignResponse(recurringPicAssign, 'PETER', '2026-11-20');
    assert.equal(occ3.status, 'assigned');
    assert.equal(occ3.returnTime, '');

    // Visit map expands occurrences independently (2026-11-06 has returnTime 14:30, 2026-11-13 is omitted because cancelled, 2026-11-20 is active with empty returnTime)
    const outlets = [{ code: 'DLS', person: 'PETER' }];
    const visitMap = mergeAssignsIntoVisitMap({}, [recurringPicAssign], 'stock_accounting', outlets);
    assert.equal(visitMap['PETER|2026-11-06']?.entries?.[0]?.t, '14:30');
    assert.equal(visitMap['PETER|2026-11-13'], undefined);
    assert.equal(visitMap['PETER|2026-11-20']?.entries?.[0]?.t, '');
  });

  it('collapses all-division assigns into 1 consolidated SEMUA DIVISI calendar item for Admin without merging PIC or same-division duplicates', () => {
    const saMeeting = makeAssign({
      id: 'div_sa',
      title: 'MEETING',
      date: '2026-11-30',
      startTime: '09:00',
      assignScope: 'division',
      assignedDivision: 'stock_accounting',
      assignedRole: 'stock_accounting',
      assignedPic: '',
      assignedPicUpper: '',
      assignedEmail: '',
      assignedOutlet: 'NCBC',
      notes: 'EVALUASI BULANAN',
    });
    const glMeeting = makeAssign({
      ...saMeeting,
      id: 'div_gl',
      assignedDivision: 'gl',
      assignedRole: 'gl',
    });
    const accMeeting = makeAssign({
      ...saMeeting,
      id: 'div_acc',
      assignedDivision: 'accounting',
      assignedRole: 'accounting',
    });
    // Another separate meeting for stock_accounting at the same slot must not be dropped
    const saSecondMeeting = makeAssign({
      ...saMeeting,
      id: 'div_sa_2',
    });
    // PIC assigns at the same slot must remain separate
    const picA = makeAssign({
      id: 'pic_a',
      title: 'CEK ASSET',
      date: '2026-11-30',
      startTime: '09:00',
      assignScope: 'pic',
      assignedRole: 'stock_accounting',
      assignedPic: 'PETER',
      assignedPicUpper: 'PETER',
      assignedOutlet: 'NCBC',
    });
    const picB = makeAssign({
      ...picA,
      id: 'pic_b',
      assignedPic: 'HABEL',
      assignedPicUpper: 'HABEL',
    });

    const groupedAll = groupCalendarAssignOccurrences([
      { event: glMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: accMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: saMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
    ]);
    assert.equal(groupedAll.length, 1);
    assert.deepEqual(groupedAll[0].groupedDivisions, ['stock_accounting', 'gl', 'accounting']);
    assert.equal(groupedAll[0].groupedEvents?.length, 3);
    assert.equal(formatGridItemTitle(groupedAll[0]), 'NCBC-MEETING (SEMUA DIVISI)');
    assert.equal(formatGridItemChipLabel(groupedAll[0]), '9 am NCBC-MEETING (SEMUA DIVISI)');
    assert.equal(
      formatAssignDivisionTargetDetail(groupedAll[0].groupedDivisions || []),
      'Semua Divisi (Stock Accounting, GL, Accounting)'
    );
    assert.equal(countGroupedAssignEvents([saMeeting, glMeeting, accMeeting]), 1);

    // 2 divisions (Stock Accounting + GL) collapse into 1 item with explicit division names
    const groupedTwo = groupCalendarAssignOccurrences([
      { event: saMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: glMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
    ]);
    assert.equal(groupedTwo.length, 1);
    assert.equal(formatGridItemTitle(groupedTwo[0]), 'NCBC-MEETING (STOCK ACCOUNTING, GL)');

    // Same-division duplicate stays in a separate bucket, and multi-PIC assigns at the same slot
    // collapse into 1 item listing all PIC names going to that outlet
    const mixed = groupCalendarAssignOccurrences([
      { event: saMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: glMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: accMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: saSecondMeeting, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: picA, occurrenceDate: '2026-11-30', isRecurring: false },
      { event: picB, occurrenceDate: '2026-11-30', isRecurring: false },
    ]);
    assert.equal(mixed.length, 3);
    assert.equal(mixed[0].groupedEvents?.length, 3);
    assert.equal(mixed[1].groupedEvents, undefined);
    assert.equal(mixed[1].event.id, 'div_sa_2');
    assert.equal(mixed[2].groupedEvents?.length, 2);
    assert.deepEqual(mixed[2].groupedPics, ['PETER', 'HABEL']);
    assert.equal(formatGridItemTitle(mixed[2]), 'NCBC-CEK ASSET (PETER, HABEL)');
  });

  it('allows Tutup while assign date >= today and locks with Isi Jam Pulang warning once date has passed even if dismissed earlier', () => {
    const nov30Assign = makeAssign({
      id: 'asg_nov30',
      title: 'STOCK OPNAME',
      date: '2026-11-30',
      startTime: '09:00',
      assignedPic: 'Peter',
      assignedPicUpper: 'PETER',
      assignedOutlet: 'NCBC',
      assignStatus: 'assigned',
    });

    // Day 25 (future assign): canDismiss = true, category = new_assign
    const day25 = getPendingAssignNotificationItems([nov30Assign], peterAcc, 'uid_peter', '2026-11-25');
    assert.equal(day25.length, 1);
    assert.equal(day25[0].category, 'new_assign');
    assert.equal(day25[0].canDismiss, true);

    // Same day (Nov 30): still dismissible
    const day30 = getPendingAssignNotificationItems([nov30Assign], peterAcc, 'uid_peter', '2026-11-30');
    assert.equal(day30.length, 1);
    assert.equal(day30[0].category, 'new_assign');
    assert.equal(day30[0].canDismiss, true);

    // Even if previously dismissed in an earlier session, active future/same-day assign reappears on fresh login (dismissible for current session)
    const dismissedAssign = { ...nov30Assign, dismissedBy: ['uid_peter'] };
    const day25Reenter = getPendingAssignNotificationItems([dismissedAssign], peterAcc, 'uid_peter', '2026-11-25');
    assert.equal(day25Reenter.length, 1);
    assert.equal(day25Reenter[0].category, 'new_assign');
    assert.equal(day25Reenter[0].canDismiss, true);
    const day30Reenter = getPendingAssignNotificationItems([dismissedAssign], peterAcc, 'uid_peter', '2026-11-30');
    assert.equal(day30Reenter.length, 1);
    assert.equal(day30Reenter[0].category, 'new_assign');
    assert.equal(day30Reenter[0].canDismiss, true);

    // Day after (Dec 1): escalates to mandatory "isi_jam_pulang" with canDismiss = false
    const dec1 = getPendingAssignNotificationItems([dismissedAssign], peterAcc, 'uid_peter', '2026-12-01');
    assert.equal(dec1.length, 1);
    assert.equal(dec1[0].category, 'isi_jam_pulang');
    assert.equal(dec1[0].canDismiss, false);
    assert.equal(dec1[0].occurrenceDate, '2026-11-30');

    // Once user submits Jam Pulang (completed) or cancels, warning clears completely
    const completedAssign = { ...dismissedAssign, assignStatus: 'completed' as const, returnTime: '15:00' };
    const cancelledAssign = { ...dismissedAssign, assignStatus: 'cancelled' as const, cancelReason: 'IZIN' };
    assert.equal(
      getPendingAssignNotificationItems([completedAssign], peterAcc, 'uid_peter', '2026-12-01').length,
      0
    );
    assert.equal(
      getPendingAssignNotificationItems([cancelledAssign], peterAcc, 'uid_peter', '2026-12-01').length,
      0
    );
  });

  it('surfaces overdue Isi Jam Pulang warnings to Admin and consolidates all-division assigns into 1 reminder row', () => {
    const overduePic = makeAssign({
      id: 'pic_past',
      title: 'STOCK OPNAME',
      date: '2026-11-20',
      startTime: '09:00',
      assignedPic: 'PETER',
      assignedPicUpper: 'PETER',
      assignedOutlet: 'NCBC',
      assignStatus: 'assigned',
    });
    const completedPic = makeAssign({
      id: 'pic_done',
      title: 'AUDIT',
      date: '2026-11-20',
      startTime: '10:00',
      assignedPic: 'HABEL',
      assignedPicUpper: 'HABEL',
      assignStatus: 'completed',
      returnTime: '14:00',
    });
    const todayPic = makeAssign({
      id: 'pic_today',
      title: 'KUNJUNGAN HARI INI',
      date: '2026-11-25',
      startTime: '09:00',
      assignedPic: 'PETER',
      assignedPicUpper: 'PETER',
      assignStatus: 'assigned',
    });
    const saDiv = makeAssign({
      id: 'div_sa_past',
      title: 'MEETING',
      date: '2026-11-22',
      startTime: '09:00',
      assignScope: 'division',
      assignedDivision: 'stock_accounting',
      assignedRole: 'stock_accounting',
      assignedPic: '',
      assignedPicUpper: '',
      assignedOutlet: 'NCBC',
      picResponses: {
        PETER: { status: 'completed', returnTime: '12:00', cancelReason: '' },
      },
    });
    const glDiv = makeAssign({
      ...saDiv,
      id: 'div_gl_past',
      assignedDivision: 'gl',
      assignedRole: 'gl',
      picResponses: {},
    });
    const accDiv = makeAssign({
      ...saDiv,
      id: 'div_acc_past',
      assignedDivision: 'accounting',
      assignedRole: 'accounting',
      picResponses: {},
    });

    const roleConfigsWithPics = {
      ...DEFAULT_ROLE_CONFIGS,
      stock_accounting: {
        ...DEFAULT_ROLE_CONFIGS.stock_accounting,
        outlets: [
          { person: 'PETER', code: 'NCBC' },
          { person: 'HABEL', code: 'DLS' },
        ],
      },
      gl: {
        ...DEFAULT_ROLE_CONFIGS.gl,
        outlets: [{ person: 'RINA', code: 'NCBC' }],
      },
      accounting: {
        ...DEFAULT_ROLE_CONFIGS.accounting,
        outlets: [{ person: 'SARI', code: 'NCBC' }],
      },
    };

    const adminWarnings = getAdminOverdueReturnTimeNotifications(
      [overduePic, completedPic, todayPic, saDiv, glDiv, accDiv],
      roleConfigsWithPics,
      [],
      '2026-11-25'
    );

    // Only 2 overdue items: consolidated all-division meeting (Nov 22) + overdue PIC (Nov 20)
    assert.equal(adminWarnings.length, 2);
    assert.equal(adminWarnings[0].occurrenceDate, '2026-11-22');
    assert.deepEqual(adminWarnings[0].groupedDivisions, ['stock_accounting', 'gl', 'accounting']);
    // PETER already submitted jam pulang on saDiv, so pendingPics lists HABEL, RINA, SARI only
    assert.deepEqual(adminWarnings[0].pendingPics, ['HABEL', 'RINA', 'SARI']);
    assert.equal(adminWarnings[0].canDismiss, false);

    assert.equal(adminWarnings[1].occurrenceDate, '2026-11-20');
    assert.deepEqual(adminWarnings[1].pendingPics, ['PETER']);
    assert.equal(adminWarnings[1].canDismiss, false);
  });

  it('locks overlapping/duplicate Kunjungan time slots per PIC while allowing back-to-back hours', () => {
    const visit1 = { id: 'v1', outlet: 'DLS', f: '09:00', t: '10:00', n: 'STOCK OPNAME' };

    // Charles visit 1 at 09:00-10:00 locks 09:00 and 09:30, but allows 10:00 for visit 2
    assert.equal(isVisitFromSlotLocked('09:00', [visit1]), true);
    assert.equal(isVisitFromSlotLocked('09:30', [visit1]), true);
    assert.equal(isVisitFromSlotLocked('10:00', [visit1]), false);
    assert.equal(isVisitFromSlotLocked('08:30', [visit1]), false);

    // Visit starting at 08:30 cannot extend past 09:00 (09:00 is allowed back-to-back, 09:30 conflicts)
    assert.equal(isVisitToSlotLocked('09:00', '08:30', [visit1]), false);
    assert.equal(isVisitToSlotLocked('09:30', '08:30', [visit1]), true);
    assert.equal(isVisitToSlotLocked('10:30', '08:30', [visit1]), true);

    // Back-to-back 09:00-10:00 + 10:00-11:00 has no conflict
    const visit2Ok = { id: 'v2', outlet: 'RESTO', f: '10:00', t: '11:00', n: 'MEETING' };
    assert.equal(doVisitIntervalsConflict(visit1, visit2Ok), false);
    assert.equal(findConflictingVisitRowIds([visit1, visit2Ok]).size, 0);

    // Duplicate start time 09:00 or overlapping 09:30-10:30 flags both rows
    const visit2Dup = { id: 'v2_dup', outlet: 'RESTO', f: '09:00', t: '10:30', n: 'MEETING' };
    assert.deepEqual([...findConflictingVisitRowIds([visit1, visit2Dup])].sort(), ['v1', 'v2_dup']);

    // Conflict against an external assign visit at 13:00 (no returnTime yet) locks 13:00
    const assignExt = {
      id: 'asg_1',
      outlet: 'NCBC',
      f: '13:00',
      t: '',
      n: 'STOCK OPNAME',
      assignEventId: 'evt_1',
    };
    const manualConflict = { id: 'v3', outlet: 'DLS', f: '13:00', t: '14:00', n: 'AUDIT' };
    const manualSafe = { id: 'v4', outlet: 'DLS', f: '14:00', t: '15:00', n: 'AUDIT' };
    assert.deepEqual(
      [...findConflictingVisitRowIds([manualConflict, manualSafe], [assignExt])],
      ['v3']
    );
  });

  it('expands manual Kunjungan entries onto each user calendar without duplicating assign visits', () => {
    const saStore: OutletStoreState = {
      start: '2026-11-01',
      ent: {},
      visit: {
        'PETER|2026-11-26': {
          ok: true,
          outlet: 'DLS',
          f: '09:00',
          t: '10:00',
          n: 'STOCK OPNAME',
          entries: [
            { id: 'v_man_1', outlet: 'DLS', f: '09:00', t: '10:00', n: 'STOCK OPNAME' },
            {
              id: 'v_asg_1',
              outlet: 'NCBC',
              f: '13:00',
              t: '',
              n: 'ASSIGN MEETING',
              assignEventId: 'evt_1',
            },
          ],
        },
        'HABEL|2026-11-26': {
          ok: true,
          outlet: 'DELICA',
          f: '11:00',
          t: '12:00',
          n: 'CEK ASSET',
          entries: [{ id: 'v_man_2', outlet: 'DELICA', f: '11:00', t: '12:00', n: 'CEK ASSET' }],
        },
      },
    };

    const roleConfigsWithOutlets = {
      ...DEFAULT_ROLE_CONFIGS,
      stock_accounting: {
        ...DEFAULT_ROLE_CONFIGS.stock_accounting,
        outlets: [
          { person: 'PETER', code: 'DLS' },
          { person: 'HABEL', code: 'DELICA' },
        ],
      },
    };

    // Non-admin Peter only sees Peter's manual visit (assign-linked entry excluded)
    const peterVisits = expandManualVisitsForRange(
      { stock_accounting: saStore },
      roleConfigsWithOutlets,
      '2026-11-01',
      '2026-11-30',
      peterAcc
    );
    assert.equal(peterVisits.length, 1);
    assert.equal(peterVisits[0].kind, 'visit');
    assert.equal(peterVisits[0].visit.person, 'PETER');
    assert.equal(peterVisits[0].startTime, '09:00');
    assert.equal(formatGridItemTitle(peterVisits[0]), 'DLS-STOCK OPNAME');

    // Admin sees both Peter's and Habel's manual visits, and can filter by PIC
    const adminAll = expandManualVisitsForRange(
      { stock_accounting: saStore },
      roleConfigsWithOutlets,
      '2026-11-01',
      '2026-11-30',
      adminAcc,
      'ALL'
    );
    assert.equal(adminAll.length, 2);

    const adminHabel = expandManualVisitsForRange(
      { stock_accounting: saStore },
      roleConfigsWithOutlets,
      '2026-11-01',
      '2026-11-30',
      adminAcc,
      'stock_accounting|HABEL'
    );
    assert.equal(adminHabel.length, 1);
    assert.equal(adminHabel[0].visit.person, 'HABEL');
  });

  it('triggers Isi Jam Pulang notifications for manual visits missing Jam Pulang for users and Admin', () => {
    const saStore: OutletStoreState = {
      start: '2026-11-01',
      ent: {},
      visit: {
        'PETER|2026-11-24': {
          ok: true,
          outlet: 'DLS',
          f: '09:00',
          t: '',
          n: 'STOCK OPNAME',
          entries: [
            { id: 'v_past_open', outlet: 'DLS', f: '09:00', t: '', n: 'STOCK OPNAME' },
            { id: 'v_past_done', outlet: 'RESTO', f: '13:00', t: '15:00', n: 'MEETING' },
            {
              id: 'v_past_assign',
              outlet: 'NCBC',
              f: '16:00',
              t: '',
              n: 'ASSIGN',
              assignEventId: 'evt_99',
            },
          ],
        },
        'PETER|2026-11-26': {
          ok: true,
          outlet: 'DLS',
          f: '10:00',
          t: '',
          n: 'PENGECEKKAN ASSET',
          entries: [{ id: 'v_today_open', outlet: 'DLS', f: '10:00', t: '', n: 'PENGECEKKAN ASSET' }],
        },
        'HABEL|2026-11-25': {
          ok: true,
          outlet: 'DELICA',
          f: '08:30',
          t: '',
          n: 'CEK INVENTORY',
          entries: [{ id: 'v_habel_past', outlet: 'DELICA', f: '08:30', t: '', n: 'CEK INVENTORY' }],
        },
      },
    };

    const roleConfigsWithOutlets = {
      ...DEFAULT_ROLE_CONFIGS,
      stock_accounting: {
        ...DEFAULT_ROLE_CONFIGS.stock_accounting,
        outlets: [
          { person: 'PETER', code: 'DLS' },
          { person: 'PETER', code: 'RESTO' },
          { person: 'HABEL', code: 'DELICA' },
        ],
      },
    };

    // Peter sees 2 manual visit notifications on 2026-11-26 sorted closest to today -> oldest:
    // 1) Same-day 2026-11-26 (0 days from today)
    // 2) Overdue 2026-11-24 (2 days from today)
    // Completed entry, assign-linked entry, and Habel's entry are excluded.
    const peterNotifs = getPendingManualVisitReturnNotifications(
      { stock_accounting: saStore },
      roleConfigsWithOutlets,
      peterAcc,
      '2026-11-26'
    );
    assert.equal(peterNotifs.length, 2);
    assert.equal(peterNotifs[0].source, 'manual_visit');
    assert.equal(peterNotifs[0].occurrenceDate, '2026-11-26');
    assert.equal(peterNotifs[0].canDismiss, true);
    assert.equal(peterNotifs[0].manualVisit?.entryId, 'v_today_open');

    assert.equal(peterNotifs[1].source, 'manual_visit');
    assert.equal(peterNotifs[1].occurrenceDate, '2026-11-24');
    assert.equal(peterNotifs[1].canDismiss, false);
    assert.equal(peterNotifs[1].manualVisit?.entryId, 'v_past_open');

    // Admin sees overdue manual visits across PICs (Habel Nov 25 & Peter Nov 24), excluding same-day Nov 26
    const adminNotifs = getPendingManualVisitReturnNotifications(
      { stock_accounting: saStore },
      roleConfigsWithOutlets,
      adminAcc,
      '2026-11-26'
    );
    assert.equal(adminNotifs.length, 2);
    assert.deepEqual(
      adminNotifs.map((n) => ({
        date: n.occurrenceDate,
        pic: n.manualVisit?.person,
        pendingPics: n.pendingPics,
      })),
      [
        { date: '2026-11-25', pic: 'HABEL', pendingPics: ['HABEL'] },
        { date: '2026-11-24', pic: 'PETER', pendingPics: ['PETER'] },
      ]
    );
  });

  it('sorts user notifications with Isi Jam Pulang on top then closest-to-today to furthest/oldest while keeping Admin sorting unchanged', () => {
    const today = '2026-12-04';
    const events: CalendarEvent[] = [
      makeAssign({
        id: 'future_far',
        date: '2026-12-20',
        startTime: '09:00',
        createdAtIso: '2026-12-04T12:00:00.000Z',
      }),
      makeAssign({
        id: 'overdue_oldest',
        date: '2026-11-25',
        startTime: '09:00',
        createdAtIso: '2026-12-04T11:00:00.000Z',
      }),
      makeAssign({
        id: 'today_afternoon',
        date: '2026-12-04',
        startTime: '14:00',
        createdAtIso: '2026-12-04T10:00:00.000Z',
      }),
      makeAssign({
        id: 'today_morning',
        date: '2026-12-04',
        startTime: '09:00',
        createdAtIso: '2026-12-01T08:00:00.000Z',
      }),
      makeAssign({
        id: 'overdue_yesterday',
        date: '2026-12-03',
        startTime: '10:00',
        createdAtIso: '2026-12-01T07:00:00.000Z',
      }),
      makeAssign({
        id: 'future_tomorrow',
        date: '2026-12-05',
        startTime: '09:00',
        createdAtIso: '2026-12-02T09:00:00.000Z',
      }),
    ];

    const saStore: OutletStoreState = {
      start: '2026-12-01',
      ent: {},
      visit: {
        'PETER|2026-12-04': {
          ok: true,
          outlet: 'DLS',
          f: '11:00',
          t: '',
          n: 'KUNJUNGAN HARI INI',
          entries: [{ id: 'v_today', outlet: 'DLS', f: '11:00', t: '', n: 'KUNJUNGAN HARI INI' }],
        },
      },
    };
    const roleConfigsWithOutlets = {
      ...DEFAULT_ROLE_CONFIGS,
      stock_accounting: {
        ...DEFAULT_ROLE_CONFIGS.stock_accounting,
        outlets: [{ person: 'PETER', code: 'DLS' }],
      },
    };

    const userCombined = sortAssignNotificationItems(
      [
        ...getPendingAssignNotificationItems(events, peterAcc, 'uid_peter', today),
        ...getPendingManualVisitReturnNotifications(
          { stock_accounting: saStore },
          roleConfigsWithOutlets,
          peterAcc,
          today
        ),
      ],
      { todayOverride: today, isAdmin: false }
    );

    assert.deepEqual(
      userCombined.map((item) => item.event.id),
      [
        // Group 1: Isi Jam Pulang — closest to today (Dec 4 -> Dec 3 -> Nov 25)
        'manual_visit_stock_accounting_PETER_2026-12-04_v_today',
        'overdue_yesterday',
        'overdue_oldest',
        // Group 2: Penugasan Baru — closest to today (Dec 4 09:00 -> Dec 4 14:00 -> Dec 5 -> Dec 20)
        'today_morning',
        'today_afternoon',
        'future_tomorrow',
        'future_far',
      ]
    );

    // Admin mode preserves existing createdAtIso-based sorting within rank
    const adminSorted = sortAssignNotificationItems(
      getAdminOverdueReturnTimeNotifications(events, roleConfigsWithOutlets, [peterAcc], today),
      { todayOverride: today, isAdmin: true }
    );
    assert.deepEqual(
      adminSorted.map((item) => item.event.id),
      ['overdue_oldest', 'overdue_yesterday']
    );
  });

  it('rejects Upload Assign rows with PIC or Division names not matching Master exactly (no shortened names or fake division slugs)', () => {
    const edbertFullAcc: AccountProfile = {
      id: 'edbert_chandra',
      email: 'edbert@company.com',
      name: 'Edbert Chandra',
      role: 'stock_accounting',
      picName: 'Edbert Chandra',
      active: true,
    };
    const rinaGlAcc: AccountProfile = {
      id: 'rina',
      email: 'rina@company.com',
      name: 'Rina',
      role: 'gl',
      picName: 'Rina',
      active: true,
    };
    const roleConfigsWithLegacyOutlet = {
      ...DEFAULT_ROLE_CONFIGS,
      stock_accounting: {
        ...DEFAULT_ROLE_CONFIGS.stock_accounting,
        outlets: [
          { person: 'EDBERT', code: 'MJ' }, // legacy unlinked short name
          { person: 'EDBERT CHANDRA', code: 'DLS' },
        ],
      },
      gl: {
        ...DEFAULT_ROLE_CONFIGS.gl,
        outlets: [{ person: 'RINA', code: 'NCBC' }],
      },
    };

    const masterUploadPics = resolveAllAssignablePics(
      roleConfigsWithLegacyOutlet,
      [edbertFullAcc, rinaGlAcc],
      ['stock_accounting', 'gl', 'accounting'],
      { registeredUsersOnlyWhenAvailable: true }
    );
    assert.deepEqual(
      masterUploadPics.map((p) => p.picUpper),
      ['EDBERT CHANDRA', 'RINA']
    );

    const rows: string[][] = [
      ['Tanggal', 'Jam', 'PIC', 'Divisi', 'Outlet', 'Judul Tugas', 'Catatan'],
      // Row 2: Valid exact full name with extra whitespace / mixed case
      ['2026-12-05', '09:00', '  edbert   chandra  ', 'Stock Accounting', 'DLS', 'Stock Opname', ''],
      // Row 3: Shortened name "Edbert" must be REJECTED (even though legacy outlet has EDBERT)
      ['2026-12-05', '10:00', 'Edbert', 'Stock Accounting', 'MJ', 'Audit', ''],
      // Row 4: Unregistered multi-word name with BLANK Divisi must be REJECTED (not turned into fake division slug!)
      ['2026-12-05', '11:00', 'Budi Santoso', '', 'DLS', 'Cek Stok', ''],
      // Row 5: Registered PIC paired with WRONG division must be REJECTED
      ['2026-12-05', '13:00', 'Edbert Chandra', 'GL', 'DLS', 'Closing', ''],
      // Row 6: Wildcard PIC with unregistered division must be REJECTED
      ['2026-12-05', '14:00', 'SEMUA', 'Divisi Palsu', '', 'Meeting', ''],
      // Row 7: Valid Division assign
      ['2026-12-05', '15:00', 'SEMUA', 'GL', '', 'Briefing GL', ''],
    ];

    const parsed = parseAssignImportRows(rows, masterUploadPics, {
      roleConfigs: roleConfigsWithLegacyOutlet,
      allowedRoleIds: ['stock_accounting', 'gl', 'accounting'],
    });

    assert.equal(parsed.validRows.length, 2);
    assert.equal(parsed.validRows[0].assignedPicUpper, 'EDBERT CHANDRA');
    assert.equal(parsed.validRows[0].assignedRole, 'stock_accounting');
    assert.equal(parsed.validRows[1].assignScope, 'division');
    assert.equal(parsed.validRows[1].assignedDivision, 'gl');

    assert.deepEqual(
      parsed.errors.map((e) => e.rowNumber),
      [3, 4, 5, 6]
    );
    assert.match(parsed.errors[0].message, /tidak terdaftar di Master/i);
    assert.match(parsed.errors[1].message, /tidak terdaftar di Master/i);
    assert.match(parsed.errors[2].message, /tidak terdaftar pada divisi/i);
    assert.match(parsed.errors[3].message, /tidak terdaftar di Master/i);
  });

  it('lets non-admin users see companions going with them in the same assign without exposing unrelated assigns', () => {
    const rinaGlAcc: AccountProfile = {
      id: 'rina',
      email: 'rina@company.com',
      name: 'Rina',
      role: 'gl',
      picName: 'Rina',
      active: true,
    };

    const sharedHabel = makeAssign({
      id: 'shared_habel',
      title: 'STOCK OPNAME',
      date: '2026-12-10',
      startTime: '09:00',
      assignedPic: 'HABEL',
      assignedPicUpper: 'HABEL',
      assignedEmail: 'habel@company.com',
      assignedRole: 'stock_accounting',
      assignedOutlet: 'NCBC',
      visibleTo: ['stock_accounting', 'gl'],
      notes: 'SO AKHIR BULAN',
      assignStatus: 'assigned',
    });
    const sharedPeter = makeAssign({
      ...sharedHabel,
      id: 'shared_peter',
      assignedPic: 'PETER',
      assignedPicUpper: 'PETER',
      assignedEmail: 'peter@company.com',
      assignStatus: 'completed',
      returnTime: '15:00',
    });
    const sharedRina = makeAssign({
      ...sharedHabel,
      id: 'shared_rina',
      assignedPic: 'RINA',
      assignedPicUpper: 'RINA',
      assignedEmail: 'rina@company.com',
      assignedRole: 'gl',
      assignStatus: 'assigned',
    });
    const habelSoloOther = makeAssign({
      id: 'habel_solo',
      title: 'CEK ASSET',
      date: '2026-12-10',
      startTime: '14:00',
      assignedPic: 'HABEL',
      assignedPicUpper: 'HABEL',
      assignedEmail: 'habel@company.com',
      assignedRole: 'stock_accounting',
      assignedOutlet: 'DELICA',
      visibleTo: ['stock_accounting'],
      notes: '',
    });

    const groupedAll = groupCalendarAssignOccurrences([
      { event: sharedHabel, occurrenceDate: '2026-12-10', isRecurring: false },
      { event: sharedPeter, occurrenceDate: '2026-12-10', isRecurring: false },
      { event: sharedRina, occurrenceDate: '2026-12-10', isRecurring: false },
      { event: habelSoloOther, occurrenceDate: '2026-12-10', isRecurring: false },
    ]);
    assert.equal(groupedAll.length, 2);

    // Peter sees the shared assign with Habel & Rina, with his own event as primary,
    // and does NOT see Habel's unrelated solo assign
    const peterVisible = filterGroupedAssignItemsForAccount(groupedAll, peterAcc);
    assert.equal(peterVisible.length, 1);
    assert.equal(peterVisible[0].event.id, 'shared_peter');
    assert.deepEqual(peterVisible[0].groupedPics, ['HABEL', 'PETER', 'RINA']);
    assert.equal(formatGridItemTitle(peterVisible[0]), 'NCBC-STOCK OPNAME (HABEL, PETER, RINA)');
    assert.equal(getAssignItemEffectiveStatus(peterVisible[0], false, 'PETER'), 'completed');

    // Cross-division teammate Rina (GL) also sees the shared assign with her own status ('assigned')
    const rinaVisible = filterGroupedAssignItemsForAccount(groupedAll, rinaGlAcc);
    assert.equal(rinaVisible.length, 1);
    assert.equal(rinaVisible[0].event.id, 'shared_rina');
    assert.deepEqual(rinaVisible[0].groupedPics, ['HABEL', 'PETER', 'RINA']);
    assert.equal(getAssignItemEffectiveStatus(rinaVisible[0], false, 'RINA'), 'assigned');

    // Notification banner includes companionPics (excluding self & cancelled companions)
    const cancelledCompanion = makeAssign({
      ...sharedHabel,
      id: 'shared_charles',
      assignedPic: 'CHARLES',
      assignedPicUpper: 'CHARLES',
      assignedEmail: 'charles@company.com',
      assignStatus: 'cancelled',
      cancelReason: 'SAKIT',
    });
    const habelNotifs = getPendingAssignNotificationItems(
      [sharedHabel, sharedPeter, sharedRina, cancelledCompanion, habelSoloOther],
      habelAcc,
      'uid_habel',
      '2026-12-10'
    );
    const sharedNotif = habelNotifs.find((n) => n.event.id === 'shared_habel');
    const soloNotif = habelNotifs.find((n) => n.event.id === 'habel_solo');
    assert.ok(sharedNotif);
    assert.deepEqual(sharedNotif.companionPics, ['PETER', 'RINA']);
    assert.ok(soloNotif);
    assert.equal(soloNotif.companionPics, undefined);

    // Kunjungan automatic assign entries also include assignCompanions (cross-division & same-division)
    const mergedVisits = mergeAssignsIntoVisitMap(
      {},
      [sharedHabel, sharedPeter, sharedRina, cancelledCompanion, habelSoloOther],
      'stock_accounting',
      [
        { person: 'HABEL', code: 'NCBC' },
        { person: 'PETER', code: 'NCBC' },
      ]
    );
    const habelVisitEntries = mergedVisits['HABEL|2026-12-10']?.entries || [];
    const habelSharedVisit = habelVisitEntries.find((e) => e.assignEventId === 'shared_habel');
    const habelSoloVisit = habelVisitEntries.find((e) => e.assignEventId === 'habel_solo');
    assert.ok(habelSharedVisit);
    assert.deepEqual(habelSharedVisit.assignCompanions, ['PETER', 'RINA']);
    assert.ok(habelSoloVisit);
    assert.equal(habelSoloVisit.assignCompanions, undefined);
  });
});





