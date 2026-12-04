import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AccountProfile, OutletAssignment, OutletStoreState, SavedRecord, TaskDefinition } from '../src/types/outlet';
import {
  DEFAULT_ROLE_CONFIGS,
  buildOutletsByPicMap,
  canAccountEditPic,
  canEditOutletDay,
  createDefaultCustomRoleConfig,
  filterAndSortSavedRecords,
  formatReferenceCode,
  formatYymmFromIsoDate,
  getAssignableRolesForAccount,
  getOrderedOperationalRoles,
  getRoleDisplayLabel,
  getRoleRefPrefix,
  getSelectableMonths,
  getVisitEntries,
  isBuiltInRoleId,
  isPeriodOpen,
  isValidRecordPrefix,
  isValidRoleId,
  mergeWorkspaceStates,
  normalizeRecordPrefix,
  resolveAccountPic,
  resolveAuthorizedRecordPrefix,
  slugifyRoleId,
  suggestPrefixFromRoleLabel,
} from '../src/utils/outletLogic';

const OUTLETS: OutletAssignment[] = [
  { person: 'PETER', code: 'NKPM' },
  { person: 'PETER', code: 'DELICA' },
  { person: 'MELVIN', code: 'J2MRLN' },
];

const TASKS: TaskDefinition[] = [
  {
    key: 'ham',
    label: 'HAM SPC',
    shortLabel: 'HAM SPC',
    defaultDate: '',
    inputType: 'date',
    formulaType: 'daily_plus_1',
    toleranceOffset: 1,
    formulaNote: '',
  },
];

describe('workspace helpers: PIC, visits, records, and locking', () => {
  it('builds deduplicated uppercase outletsByPic map and resolves PIC accurately', () => {
    const map = buildOutletsByPicMap([
      { person: 'peter', code: 'NKPM' },
      { person: 'PETER ', code: 'NKPM' },
      { person: 'PETER', code: 'DELICA' },
      { person: 'melvin', code: 'J2MRLN' },
    ]);
    assert.deepEqual(map, {
      PETER: ['NKPM', 'DELICA'],
      MELVIN: ['J2MRLN'],
    });

    const accByPic: Pick<AccountProfile, 'role' | 'picName' | 'name'> = {
      role: 'stock_accounting',
      picName: 'peter',
      name: 'Other Name',
    };
    assert.equal(resolveAccountPic(accByPic, OUTLETS), 'PETER');
    assert.equal(canAccountEditPic(accByPic, OUTLETS, 'PETER'), true);
    assert.equal(canAccountEditPic(accByPic, OUTLETS, 'MELVIN'), false);

    const accByNameFallback: Pick<AccountProfile, 'role' | 'picName' | 'name'> = {
      role: 'stock_accounting',
      picName: '',
      name: 'Melvin',
    };
    assert.equal(resolveAccountPic(accByNameFallback, OUTLETS), 'MELVIN');
  });

  it('enforces exact full PIC names without creating shortened first-token aliases', () => {
    const multiWordOutlets: OutletAssignment[] = [
      { person: 'Edbert   Chandra', code: 'MJ' },
      { person: 'EDBERT CHANDRA', code: 'DLS' },
    ];
    const map = buildOutletsByPicMap(multiWordOutlets);
    assert.deepEqual(map, {
      'EDBERT CHANDRA': ['MJ', 'DLS'],
    });
    assert.equal('EDBERT' in map, false);

    const fullAcc: Pick<AccountProfile, 'role' | 'picName' | 'name'> = {
      role: 'stock_accounting',
      picName: 'Edbert Chandra',
      name: 'Edbert Chandra',
    };
    const shortAcc: Pick<AccountProfile, 'role' | 'picName' | 'name'> = {
      role: 'stock_accounting',
      picName: 'Edbert',
      name: 'Edbert',
    };

    assert.equal(resolveAccountPic(fullAcc, multiWordOutlets), 'Edbert   Chandra');
    assert.equal(canAccountEditPic(fullAcc, multiWordOutlets, 'EDBERT CHANDRA'), true);
    assert.equal(canAccountEditPic(fullAcc, multiWordOutlets, 'EDBERT'), false);

    assert.equal(canAccountEditPic(shortAcc, multiWordOutlets, 'EDBERT CHANDRA'), false);
    assert.equal(canAccountEditPic(shortAcc, [{ person: 'EDBERT', code: 'MJ' }], 'EDBERT'), true);
  });

  it('normalizes legacy single visit and multi-entry visit arrays', () => {
    const legacy = getVisitEntries({ ok: true, outlet: 'NKPM', f: '08:30', t: '10:00', n: 'SO' });
    assert.equal(legacy.length, 1);
    assert.equal(legacy[0]?.outlet, 'NKPM');

    const multi = getVisitEntries({
      ok: true,
      f: '',
      t: '',
      n: '',
      entries: [
        { id: 'v1', outlet: 'NKPM', f: '08:30', t: '10:00', n: 'SO' },
        { id: 'v2', outlet: 'J2MRLN', f: '11:00', t: '12:30', n: 'Asset' },
      ],
    });
    assert.equal(multi.length, 2);
    assert.equal(multi[1]?.outlet, 'J2MRLN');
  });

  it('resolves SA/GL prefixes and formats reference codes deterministically', () => {
    assert.deepEqual(resolveAuthorizedRecordPrefix({ role: 'stock_accounting' }, 'gl'), {
      prefix: 'SA',
      department: 'stock_accounting',
    });
    assert.deepEqual(resolveAuthorizedRecordPrefix({ role: 'gl' }, 'stock_accounting'), {
      prefix: 'GL',
      department: 'gl',
    });
    assert.deepEqual(
      resolveAuthorizedRecordPrefix({ role: 'accounting', refPrefix: 'GL' }, 'stock_accounting'),
      { prefix: 'GL', department: 'gl' }
    );
    assert.equal(formatYymmFromIsoDate('2026-11-25'), '2611');
    assert.equal(formatReferenceCode('SA', '2611', 7), 'SA26110007');
  });

  it('validates, normalizes, and resolves customizable Master Role labels and reference prefixes', () => {
    assert.equal(isValidRecordPrefix('SA'), true);
    assert.equal(isValidRecordPrefix('ACC'), true);
    assert.equal(isValidRecordPrefix('FIN01'), true);
    assert.equal(isValidRecordPrefix('A'), false);
    assert.equal(isValidRecordPrefix('1AB'), false);
    assert.equal(isValidRecordPrefix('TOOLONG7'), false);
    assert.equal(normalizeRecordPrefix(' fin-01! '), 'FIN01');

    const customRoleConfigs = {
      ...DEFAULT_ROLE_CONFIGS,
      stock_accounting: {
        ...DEFAULT_ROLE_CONFIGS.stock_accounting,
        label: 'Inventory Control',
        refPrefix: 'INV',
      },
      gl: {
        ...DEFAULT_ROLE_CONFIGS.gl,
        label: 'General Ledger',
        refPrefix: 'FIN',
      },
      accounting: {
        ...DEFAULT_ROLE_CONFIGS.accounting,
        label: 'Finance Accounting',
        refPrefix: 'ACT',
      },
    };

    assert.equal(getRoleRefPrefix('stock_accounting', customRoleConfigs), 'INV');
    assert.equal(getRoleRefPrefix('gl', customRoleConfigs), 'FIN');
    assert.equal(getRoleRefPrefix('accounting', customRoleConfigs), 'ACT');
    assert.equal(getRoleDisplayLabel('stock_accounting', customRoleConfigs), 'Inventory Control');
    assert.equal(getRoleDisplayLabel('admin', customRoleConfigs), 'Admin');

    assert.deepEqual(
      resolveAuthorizedRecordPrefix({ role: 'stock_accounting' }, 'gl', customRoleConfigs),
      { prefix: 'INV', department: 'stock_accounting' }
    );
    assert.deepEqual(
      resolveAuthorizedRecordPrefix({ role: 'gl' }, 'stock_accounting', customRoleConfigs),
      { prefix: 'FIN', department: 'gl' }
    );
    assert.deepEqual(
      resolveAuthorizedRecordPrefix({ role: 'accounting' }, 'stock_accounting', customRoleConfigs),
      { prefix: 'ACT', department: 'accounting' }
    );
    assert.deepEqual(
      resolveAuthorizedRecordPrefix(
        { role: 'accounting', refPrefix: 'FIN' },
        'stock_accounting',
        customRoleConfigs
      ),
      { prefix: 'FIN', department: 'gl' }
    );
    assert.deepEqual(
      resolveAuthorizedRecordPrefix(
        { role: 'accounting', refPrefix: 'AUD' },
        'stock_accounting',
        customRoleConfigs
      ),
      { prefix: 'AUD', department: 'accounting' }
    );
    assert.deepEqual(
      resolveAuthorizedRecordPrefix({ role: 'admin' }, 'gl', customRoleConfigs),
      { prefix: 'FIN', department: 'gl' }
    );
    assert.equal(formatReferenceCode('INV', '2611', 12), 'INV26110012');
  });

  it('filters and sorts savedRecords by PIC, outlet, date range, and refCode', () => {
    const records: SavedRecord[] = [
      {
        id: 'SA26110001',
        refCode: 'SA26110001',
        prefix: 'SA',
        yymm: '2611',
        department: 'stock_accounting',
        date: '2026-11-19',
        pic: 'PETER',
        outlet: 'NKPM',
        summary: 'HAM SPC: 18 Nov',
        notes: '',
        createdBy: 'u1',
        updatedBy: 'u1',
        createdByEmail: 'p@test.com',
        createdByName: 'Peter',
      },
      {
        id: 'SA26110002',
        refCode: 'SA26110002',
        prefix: 'SA',
        yymm: '2611',
        department: 'stock_accounting',
        date: '2026-11-25',
        pic: 'MELVIN',
        outlet: 'J2MRLN',
        summary: 'HAM SPC: 24 Nov',
        notes: 'Cek ulang',
        createdBy: 'u2',
        updatedBy: 'u2',
        createdByEmail: 'm@test.com',
        createdByName: 'Melvin',
      },
    ];

    const filtered = filterAndSortSavedRecords(records, {
      pic: 'PETER',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-20',
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]?.refCode, 'SA26110001');
  });

  it('merges monthly workspace slices and enforces backdate-only-unfilled & today-only-edit rules with Open/Close Period', () => {
    const merged = mergeWorkspaceStates(
      { ent: { NKPM: { '2026-11-19|ham': { d: '2026-11-18', n: '', ts: 't1' } } }, visit: {} },
      { ent: { NKPM: { '2026-11-25|ham': { d: '2026-11-24', n: '', ts: 't2' } } }, visit: {} }
    );
    const store: OutletStoreState = { ...merged, start: '2026-11-01' };
    const days = ['2026-11-19', '2026-11-24', '2026-11-25'];

    // Open period:
    // - Already filled past day (2026-11-19) -> locked for non-admin edit
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-19', '2026-11-25', false, true), false);
    // - Unfilled past day (2026-11-24) -> allowed for non-admin backdate input during open period
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-24', '2026-11-25', false, true), true);
    // - Today (2026-11-25) -> allowed even if already filled (same-day edit allowed)
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-25', '2026-11-25', false, true), true);
    // - Future day (2026-11-26) -> locked
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-26', '2026-11-25', false, true), false);

    // Closed period:
    // - Non-admin cannot input or edit even today or unfilled past days
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-25', '2026-11-25', false, false), false);
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-24', '2026-11-25', false, false), false);

    // Admin can edit any past or today date regardless of open/close period
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-19', '2026-11-25', true, false), true);
    assert.equal(canEditOutletDay(store, TASKS, days, 'NKPM', '2026-11-24', '2026-11-25', true, false), true);

    // Open Period & Close Period helpers
    const cfgOpen = {
      ...DEFAULT_ROLE_CONFIGS.stock_accounting,
      unlockedPastMonths: ['2026-10'],
      closedMonths: [] as string[],
    };
    assert.equal(isPeriodOpen(cfgOpen, '2026-11', '2026-11-25'), true);
    assert.equal(isPeriodOpen(cfgOpen, '2026-10', '2026-11-25'), true);
    assert.equal(isPeriodOpen(cfgOpen, '2026-09', '2026-11-25'), false);

    const cfgClosed = {
      ...cfgOpen,
      closedMonths: ['2026-11', '2026-12'],
    };
    assert.equal(isPeriodOpen(cfgClosed, '2026-11', '2026-11-25'), false);
    assert.equal(isPeriodOpen(cfgClosed, '2026-12', '2026-11-25'), false);

    const monthsForUser = getSelectableMonths('2026-12-15', [], undefined, {
      isAdmin: false,
      unlockedPastMonths: ['2026-11'],
      closedMonths: ['2027-01'],
    });
    assert.equal(monthsForUser.includes('2026-11'), true);
    assert.equal(monthsForUser.includes('2026-12'), true);
    assert.equal(monthsForUser.includes('2027-01'), false);
  });

  it('supports adding custom operational roles with custom reference prefixes end-to-end', () => {
    assert.equal(isValidRoleId('tax_audit'), true);
    assert.equal(isValidRoleId('admin'), false);
    assert.equal(isValidRoleId('all'), false);
    assert.equal(isValidRoleId('1invalid'), false);
    assert.equal(isBuiltInRoleId('stock_accounting'), true);
    assert.equal(isBuiltInRoleId('tax_audit'), false);
    assert.equal(slugifyRoleId('Tax & Audit Divisi'), 'tax_audit_divisi');
    assert.equal(suggestPrefixFromRoleLabel('Tax & Audit'), 'TA');
    assert.equal(suggestPrefixFromRoleLabel('Finance'), 'FIN');

    const taxConfig = createDefaultCustomRoleConfig({
      roleId: 'tax_audit',
      label: 'Tax & Audit',
      refPrefix: 'TAX',
      baseConfig: {
        start: '2026-11-01',
        ndays: 25,
        masterOutlets: ['NKPM'],
        openUntilMonth: '2026-11',
      },
    });
    const extendedConfigs = {
      ...DEFAULT_ROLE_CONFIGS,
      tax_audit: taxConfig,
    };

    const ordered = getOrderedOperationalRoles(extendedConfigs);
    assert.deepEqual(
      ordered.map((r) => r.id),
      ['stock_accounting', 'gl', 'accounting', 'tax_audit']
    );
    assert.equal(getRoleDisplayLabel('tax_audit', extendedConfigs), 'Tax & Audit');
    assert.equal(getRoleRefPrefix('tax_audit', extendedConfigs), 'TAX');

    assert.deepEqual(
      resolveAuthorizedRecordPrefix({ role: 'tax_audit' }, 'gl', extendedConfigs),
      { prefix: 'TAX', department: 'tax_audit' }
    );
    assert.deepEqual(
      resolveAuthorizedRecordPrefix(
        { role: 'accounting', refPrefix: 'TAX' },
        'stock_accounting',
        extendedConfigs
      ),
      { prefix: 'TAX', department: 'tax_audit' }
    );
    assert.deepEqual(
      resolveAuthorizedRecordPrefix({ role: 'admin' }, 'tax_audit', extendedConfigs),
      { prefix: 'TAX', department: 'tax_audit' }
    );

    assert.deepEqual(
      getAssignableRolesForAccount({ role: 'admin' }, extendedConfigs),
      ['stock_accounting', 'gl', 'accounting', 'tax_audit']
    );
    assert.deepEqual(
      getAssignableRolesForAccount({ role: 'accounting' }, extendedConfigs),
      ['stock_accounting', 'gl', 'accounting', 'tax_audit']
    );
  });
});

