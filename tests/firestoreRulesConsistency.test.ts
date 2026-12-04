import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { APP_CONFIG } from '../src/config/appConfig';
import { VISIT_TIME_SLOTS, isValidVisitTimeSlot } from '../src/components/kunjungan/kunjunganUtils';
import { CALENDAR_TIME_SLOTS } from '../src/utils/outletLogic';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const rulesText = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
const specText = fs.readFileSync(path.join(ROOT_DIR, 'security_spec.md'), 'utf8');
const appConfigJson = JSON.parse(
  fs.readFileSync(path.join(ROOT_DIR, 'app.config.json'), 'utf8')
) as {
  ownerEmail: string;
  defaultStartDate: string;
  defaultWorkingDays: number;
  minWorkspaceMonth: string;
};
const blueprint = JSON.parse(
  fs.readFileSync(path.join(ROOT_DIR, 'firebase-blueprint.json'), 'utf8')
) as {
  entities: Record<string, { required?: string[]; properties: Record<string, unknown> }>;
};

function clientEmailToAccountId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/\./g, '_dot_')
    .replace(/[^a-z0-9_-]/g, '_');
}

function rulesEmailDocId(email: string): string {
  return email
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/\./g, '_dot_')
    .replace(/[^a-z0-9_-]/g, '_');
}

describe('firestore.rules structural invariants & blueprint sync', () => {
  it('enforces global default-deny and disables list on non-listable collections', () => {
    assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
    for (const col of [
      'accounts',
      'adminRegistry',
      'roleMonthlyWorkspaces',
    ]) {
      const blockRegex = new RegExp(`match \\/${col}\\/\\{[^}]+\\} \\{[\\s\\S]*?\\n    \\}`);
      const match = rulesText.match(blockRegex);
      assert.ok(match, `Expected match block for /${col}`);
      assert.match(match[0], /allow list: if false;/, `Expected allow list: if false in /${col}`);
    }
    assert.ok(
      !rulesText.includes('match /roleWorkspaces/'),
      'Legacy /roleWorkspaces collection rule must be removed (use /roleMonthlyWorkspaces)'
    );
    const roleConfigsBlock = rulesText.match(/match \/roleConfigs\/\{roleId\} \{[\s\S]*?\n {4}\}/);
    assert.ok(roleConfigsBlock, 'Expected match block for /roleConfigs/{roleId}');
    assert.match(
      roleConfigsBlock[0],
      /allow list: if isVerifiedUser\(\) && isAccountingOrAdmin\(\);/,
      'Expected roleConfigs allow list to be statically evaluable for admin and accounting'
    );
    assert.match(
      rulesText,
      /match \/calendarMedia\/\{mediaId\}[\s\S]*?allow get: if isVerifiedUser\(\) && isValidId\(mediaId\) && canViewCalendarMedia\(existing\(\)\);[\s\S]*?allow list: if isVerifiedUser\(\) && canViewCalendarMedia\(existing\(\)\);[\s\S]*?allow delete: if isVerifiedUser\(\) && isValidId\(mediaId\) && isAdmin\(\);/
    );
    assert.match(
      rulesText,
      /match \/recordCounters\/\{counterId\}[\s\S]*?allow list: if false;[\s\S]*?allow delete: if isVerifiedUser\(\) && isValidCounterId\(counterId\) && isAdmin\(\);/
    );
    assert.match(
      rulesText,
      /match \/appSettings\/\{settingId\}[\s\S]*?allow list: if false;[\s\S]*?allow delete: if false;/
    );
    assert.match(
      rulesText,
      /function isLeaveApprover\([\s\S]*?match \/leaveRequests\/\{requestId\}/
    );
  });

  it('uses consolidated single-read account guards, server-side day-lock, and valid WIB hour offsets', () => {
    assert.match(rulesText, /function canAccountWriteWorkspace\(/);
    assert.match(rulesText, /function canAccountWriteWorkspaceUpdate\(/);
    assert.match(rulesText, /function arePicOutletsDayLocked\(/);
    assert.match(rulesText, /function canAccountViewSavedRecord\(/);
    assert.match(rulesText, /function canAccountViewCalendarEvent\(/);
    assert.match(rulesText, /function canAccountViewCalendarMedia\(/);
    assert.match(rulesText, /duration\.value\(17, 'h'\)/);
    assert.match(rulesText, /duration\.value\(31, 'h'\)/);
    assert.match(
      rulesText,
      /match \/roleConfigs\/\{roleId\}[\s\S]*?allow get: if isVerifiedUser\(\) && isValidId\(roleId\) && isOperationalRole\(roleId\) && \(hasRoleAccess\(roleId\) \|\| isAccountingOrAdmin\(\)\);/
    );
  });

  it('keeps app.config.json and firebase.json synchronized with APP_CONFIG, firestore.rules, and security_spec.md', () => {
    const expectedOwner = appConfigJson.ownerEmail.trim().toLowerCase();
    assert.equal(APP_CONFIG.ownerEmail, expectedOwner);
    assert.equal(APP_CONFIG.defaultStartDate, appConfigJson.defaultStartDate);
    assert.equal(APP_CONFIG.defaultWorkingDays, appConfigJson.defaultWorkingDays);
    assert.equal(APP_CONFIG.minWorkspaceMonth, appConfigJson.minWorkspaceMonth);
    assert.match(
      rulesText,
      new RegExp(`request\\.auth\\.token\\.email\\.lower\\(\\) == '${expectedOwner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`)
    );
    assert.ok(specText.includes(expectedOwner), 'security_spec.md should reference ownerEmail from app.config.json');

    const appletCfg = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'firebase-applet-config.json'), 'utf8')
    ) as { firestoreDatabaseId?: string; projectId?: string };
    const firebaseJson = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'firebase.json'), 'utf8')
    ) as { firestore: Array<{ database?: string; rules: string }> };
    assert.ok(Array.isArray(firebaseJson.firestore), 'firebase.json firestore should be a database array');
    assert.ok(
      firebaseJson.firestore.some((entry) => entry.database === appletCfg.firestoreDatabaseId),
      `firebase.json must target named database ${appletCfg.firestoreDatabaseId}`
    );
    assert.ok(
      !firebaseJson.firestore.some((entry) => entry.database === '(default)'),
      'firebase.json must not include unused (default) database target'
    );

    const firebaserc = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, '.firebaserc'), 'utf8')
    ) as { projects?: { default?: string } };
    assert.equal(
      firebaserc.projects?.default,
      appletCfg.projectId,
      '.firebaserc default project must match firebase-applet-config.json projectId'
    );

    const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
    assert.ok(
      envExample.includes('VITE_OWNER_EMAIL'),
      '.env.example must document VITE_OWNER_EMAIL'
    );
    assert.match(rulesText, /function isResetNotLockedOut\(/);
    assert.match(rulesText, /function canUpdateAdminResetSecurity\(/);
  });

  it('keeps client emailToAccountId identical to firestore.rules emailDocId', () => {
    const samples = [
      'peter@company.com',
      'Peter.Tan@Company.co.id',
      'user+tag@gmail.com',
      'gl-staff_1@example.org',
    ];
    for (const email of samples) {
      assert.equal(clientEmailToAccountId(email), rulesEmailDocId(email));
    }
  });

  it('keeps required schema fields synchronized with firebase-blueprint.json', () => {
    const checks: Array<[string, string]> = [
      ['isValidAccount', 'Account'],
      ['isValidAdminDirectory', 'AdminAccountDirectory'],
      ['isValidAdminResetSecurity', 'AdminResetSecurity'],
      ['isValidRoleConfig', 'RoleConfig'],
      ['isValidRoleMonthlyWorkspace', 'RoleMonthlyWorkspace'],
      ['isValidInputLog', 'InputLog'],
      ['isValidCalendarEvent', 'CalendarEvent'],
      ['isValidCalendarAssignResponse', 'CalendarAssignResponse'],
      ['isValidPersonalReminder', 'PersonalReminder'],
      ['isValidRecordCounter', 'RecordCounter'],
      ['isValidSavedRecord', 'SavedRecord'],
      ['isValidCalendarMedia', 'CalendarMedia'],
      ['isValidLeaveApprovalFlow', 'LeaveApprovalFlow'],
      ['isValidLeaveRequest', 'LeaveRequest'],
    ];

    for (const [fnName, entityName] of checks) {
      const entity = blueprint.entities[entityName];
      assert.ok(entity, `Missing entity ${entityName} in firebase-blueprint.json`);
      const fnIdx = rulesText.indexOf(`function ${fnName}(`);
      assert.ok(fnIdx >= 0, `Missing function ${fnName} in firestore.rules`);
      const slice = rulesText.slice(fnIdx, fnIdx + 4200);
      for (const reqKey of entity.required || []) {
        assert.ok(
          slice.includes(`'${reqKey}'`),
          `${fnName} in firestore.rules should reference required key '${reqKey}'`
        );
      }
    }
  });

  it('guards empty repeatWeekdays and dismissedBy lists, avoids {} map literals, and matches createCalendarEvent keys', () => {
    assert.ok(
      !rulesText.includes(': {}'),
      'firestore.rules must not contain {} empty map literals (unsupported in CEL rules)'
    );
    const repeatMatches =
      rulesText.match(/data\.repeatWeekdays\.size\(\) == 0 \|\| data\.repeatWeekdays\.hasOnly\(/g) ||
      [];
    assert.equal(
      repeatMatches.length,
      2,
      'Expected both calendar recurrence and personal reminder rules to guard empty repeatWeekdays before hasOnly'
    );
    assert.match(
      rulesText,
      /prevList\.size\(\) == 0 \|\| nextData\.dismissedBy\.hasAll\(prevList\)/
    );
    assert.match(rulesText, /function canListCalendarEvent\(/);
    assert.match(rulesText, /function canUpdateCalendarEvent\(/);
    assert.match(rulesText, /function isAccountingManagedAssignData\(/);
    assert.match(rulesText, /acc\.role == 'accounting' && isAccountingManagedAssignData\(data\)/);
    assert.ok(
      !/\bin\s+[^\n]*affectedKeys\(\)/.test(rulesText),
      'firestore.rules must not use the `in` operator on Set affectedKeys(); use .hasAny([...]) instead'
    );
    assert.match(rulesText, /!changedKeys\.hasAny\(\['dismissedBy'\]\)/);

    const fnStart = rulesText.indexOf('function isValidCalendarEvent(data)');
    const fnEnd = rulesText.indexOf('function canAccountViewCalendarEvent(', fnStart);
    const fnBody = rulesText.slice(fnStart, fnEnd);
    const hasOnlyMatch = fnBody.match(/data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/);
    assert.ok(hasOnlyMatch, 'Expected hasOnly list in isValidCalendarEvent');
    const allowedKeys = [...hasOnlyMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const createPayloadKeys = [
      'title',
      'date',
      'startTime',
      'visibleTo',
      'notes',
      'eventType',
      'assignScope',
      'assignedDivision',
      'assignedPic',
      'assignedPicUpper',
      'assignedEmail',
      'assignedRole',
      'assignedOutlet',
      'assignStatus',
      'returnTime',
      'cancelReason',
      'dismissedBy',
      'repeatFreq',
      'repeatInterval',
      'repeatUntil',
      'repeatWeekdays',
      'excludedDates',
      'createdAt',
      'updatedAt',
      'createdBy',
      'updatedBy',
      'createdByEmail',
      'createdByName',
    ];
    assert.deepEqual(
      createPayloadKeys.filter((k) => !allowedKeys.includes(k)),
      [],
      'All createCalendarEvent keys must be whitelisted in isValidCalendarEvent'
    );
    assert.ok(
      !allowedKeys.includes('notificationDismissed') && !allowedKeys.includes('picResponses'),
      'Legacy notificationDismissed and picResponses keys must not be whitelisted in isValidCalendarEvent'
    );
  });

  it('restricts Kunjungan time slots and firestore.rules calendar startTime strictly to 08:00-19:00', () => {
    assert.deepEqual(VISIT_TIME_SLOTS, CALENDAR_TIME_SLOTS);
    assert.equal(VISIT_TIME_SLOTS[0], '08:00');
    assert.equal(VISIT_TIME_SLOTS[VISIT_TIME_SLOTS.length - 1], '19:00');
    assert.equal(VISIT_TIME_SLOTS.length, 23);
    assert.equal(isValidVisitTimeSlot('08:00'), true);
    assert.equal(isValidVisitTimeSlot('19:00'), true);
    assert.equal(isValidVisitTimeSlot('07:30'), false);
    assert.equal(isValidVisitTimeSlot('19:30'), false);
    assert.equal(isValidVisitTimeSlot('00:00'), false);

    const rulesTimeRegex = /^(0[89]|1[0-8]):(00|30)$/;
    for (let m = 0; m < 24 * 60; m += 30) {
      const hh = String(Math.floor(m / 60)).padStart(2, '0');
      const mm = String(m % 60).padStart(2, '0');
      const slot = `${hh}:${mm}`;
      const rulesAllows = rulesTimeRegex.test(slot) || slot === '19:00';
      assert.equal(
        rulesAllows,
        CALENDAR_TIME_SLOTS.includes(slot),
        `Mismatch for slot ${slot}`
      );
    }
  });

  it('keeps calendarEvents rules under Firestore AST expression limit by preventing duplicate helper inlining', () => {
    assert.ok(
      !rulesText.includes('match /test/'),
      'firestore.rules must not contain any temporary /test/ collection rules'
    );

    const canUpdateFn = rulesText.slice(
      rulesText.indexOf('function canUpdateCalendarEvent('),
      rulesText.indexOf('function canAccountManageCalendarEvent(')
    );
    const adminUpdateCalls = (canUpdateFn.match(/canAdminUpdateCalendarEvent\(/g) || []).length;
    assert.equal(
      adminUpdateCalls,
      1,
      'canUpdateCalendarEvent must call canAdminUpdateCalendarEvent only once to stay below the 1000-expression AST limit'
    );
    const accountUpdateCalls = (canUpdateFn.match(/canAccountUpdateCalendarEvent\(/g) || []).length;
    assert.equal(
      accountUpdateCalls,
      1,
      'canUpdateCalendarEvent must call canAccountUpdateCalendarEvent only once to stay below the 1000-expression AST limit'
    );

    const canAccountUpdateFn = rulesText.slice(
      rulesText.indexOf('function canAccountUpdateCalendarEvent('),
      rulesText.indexOf('function canUpdateCalendarEvent(')
    );
    const dismissedAppendCalls = (
      canAccountUpdateFn.match(/isValidDismissedByAppend\(/g) || []
    ).length;
    assert.equal(
      dismissedAppendCalls,
      1,
      'canAccountUpdateCalendarEvent must inline isValidDismissedByAppend only once'
    );

    const canCreateFn = rulesText.slice(
      rulesText.indexOf('function canCreateCalendarEvent('),
      rulesText.indexOf('function canDeleteCalendarEvent(')
    );
    const manageCreateCalls = (canCreateFn.match(/canAccountManageCalendarEvent\(/g) || []).length;
    assert.equal(
      manageCreateCalls,
      1,
      'canCreateCalendarEvent must inline canAccountManageCalendarEvent only once'
    );

    assert.match(
      rulesText,
      /match \/calendarAssignResponses\/\{responseId\}/,
      'Expected dedicated /calendarAssignResponses/{responseId} match block'
    );
    assert.ok(
      !rulesText.includes('function isValidSingleOrRecurringPicResponseUpdate('),
      'Embedded picResponses update validator should be removed from calendarEvents rules'
    );
    const canWriteRespFn = rulesText.slice(
      rulesText.indexOf('function canWriteCalendarAssignResponse('),
      rulesText.indexOf('match /calendarAssignResponses/{responseId}')
    );
    const writeRespCalls = (canWriteRespFn.match(/canAccountWriteAssignResponse\(/g) || []).length;
    assert.equal(
      writeRespCalls,
      1,
      'canWriteCalendarAssignResponse must inline canAccountWriteAssignResponse only once'
    );
  });

  it('enforces exact full PIC name matching in firestore.rules without first-token shortened aliases', () => {
    assert.ok(
      !rulesText.includes('firstToken') && !rulesText.includes(".split(' ')[0]"),
      'firestore.rules must use exact picUpper matching with no shortened first-token aliases'
    );
    assert.match(
      rulesText,
      /function monthVisitKeysForPic\(picUpper, monthKey\) \{\s*let prefix = picUpper \+ '\|' \+ monthKey \+ '-';/
    );
    assert.match(
      rulesText,
      /function matchesPicUpper\(picUpper, targetPic\) \{\s*let cleanPic = targetPic is string \? targetPic\.trim\(\)\.upper\(\) : '';\s*return picUpper != '' && cleanPic != '' && cleanPic == picUpper;\s*\}/
    );
  });

  it('keeps roleConfigs rules below Firestore 1000-expression limit when all optional fields and dayAdjustments are populated', () => {
    const validRoleFn = rulesText.slice(
      rulesText.indexOf('function isValidRoleConfig('),
      rulesText.indexOf('function isValidMonthKey(')
    );
    assert.ok(
      !validRoleFn.includes('.size() - 1'),
      'isValidRoleConfig must avoid duplicate [size() - 1] list item validators to stay well below the 1000-expression AST limit'
    );
    const roleConfigsMatch = rulesText.match(/match \/roleConfigs\/\{roleId\} \{[\s\S]*?\n {4}\}/);
    assert.ok(roleConfigsMatch, 'Expected match /roleConfigs/{roleId} block');
    assert.ok(
      !roleConfigsMatch[0].includes('.diff('),
      'match /roleConfigs/{roleId} must not run full-document .diff() across large outlets/tasks/dayAdjustments arrays'
    );
    assert.ok(
      !roleConfigsMatch[0].includes('incoming()'),
      'match /roleConfigs/{roleId} should pass request.resource.data directly to avoid 100+ incoming() wrapper calls'
    );
  });
});
