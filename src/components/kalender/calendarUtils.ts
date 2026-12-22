import {
  AccountProfile,
  CalendarAssignScope,
  CalendarAssignStatus,
  CalendarEvent,
  CalendarRecurrenceFreq,
  DayAdjustmentType,
  LeaveRequest,
  LeaveRequestType,
  OperationalRoleId,
  OutletStoreState,
  PersonalReminder,
  RoleConfig,
  WorkingDayAdjustment,
} from '../../types/outlet';
import {
  canAccountManageCalendarAssigns,
  canUserViewCalendarEvent,
  getAccountPicUpper,
  getEffectiveAssignResponse,
  getOrderedRoleIds,
  getRoleDisplayLabel,
  getVisitEntries,
  isValidRoleId,
  parseUtcDate,
  resolveAccountPic,
  shiftIsoDays,
} from '../../utils/outletLogic';

export type CalendarViewMode = 'month' | 'week' | 'day';
export type CalendarFormMode = 'assign' | 'personal';

export interface CalendarEventFormPayload {
  title: string;
  date: string;
  startTime: string;
  assignScope?: CalendarAssignScope;
  assignedDivision?: OperationalRoleId | '';
  assignedPic: string;
  assignedRole: OperationalRoleId;
  assignedEmail?: string;
  assignedOutlet?: string;
  notes: string;
  assignStatus?: CalendarAssignStatus;
  returnTime?: string;
  cancelReason?: string;
  resetDismissedBy?: boolean;
  visibleTo?: OperationalRoleId[];
  repeatFreq?: CalendarRecurrenceFreq;
  repeatInterval?: number;
  repeatUntil?: string;
  repeatWeekdays?: number[];
  excludedDates?: string[];
}

export const ASSIGN_TITLE_PRESETS = ['STOCK OPNAME', 'CEK ASSET', 'MEETING'] as const;
export type AssignTitlePreset = (typeof ASSIGN_TITLE_PRESETS)[number];
export type AssignTitleDropdownValue = AssignTitlePreset | 'custom';

export const LEAVE_SHORT_LABELS: Record<LeaveRequestType, string> = {
  cuti: 'CUTI',
  off_day: 'OFF',
  izin: 'IZIN',
  sakit: 'SAKIT',
};

export const DAY_ADJUSTMENT_SHORT_LABELS: Record<DayAdjustmentType, string> = {
  off_day: 'OFF',
  cuti_izin: 'CUTI',
  cuti_bersama: 'CUTI BERSAMA',
  libur_nasional: 'LIBUR',
};

export function formatAdjustmentTargetShort(
  adjustment: WorkingDayAdjustment,
  roleIds: OperationalRoleId[],
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): string {
  if (adjustment.scope === 'person') {
    return (adjustment.pic || '').trim().toUpperCase();
  }
  if (adjustment.scope === 'all') {
    return 'SEMUA DIVISI';
  }
  if (roleIds.length === 0) return 'DIVISI';
  return roleIds.map((r) => getRoleDisplayLabel(r, roleConfigs).toUpperCase()).join(', ');
}

export function formatTimeAmPm(timeHm: string): string {
  const trimmed = (timeHm || '').trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return trimmed;
  const hour24 = Number(match[1]);
  const minutes = match[2];
  if (!Number.isFinite(hour24) || hour24 < 0 || hour24 > 23) return trimmed;
  const period = hour24 >= 12 ? 'pm' : 'am';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return minutes === '00' ? `${hour12} ${period}` : `${hour12}:${minutes} ${period}`;
}

export function isAllDivisions(
  divisions: OperationalRoleId[],
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): boolean {
  const allRoles = getOrderedRoleIds(roleConfigs);
  return allRoles.length > 0 && allRoles.every((d) => divisions.includes(d));
}

export function formatAssignDivisionTargetShort(
  divisions: OperationalRoleId[],
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): string {
  if (divisions.length === 0) return '';
  if (isAllDivisions(divisions, roleConfigs)) return 'SEMUA DIVISI';
  const allRoles = getOrderedRoleIds(roleConfigs);
  const ordered = [
    ...allRoles.filter((d) => divisions.includes(d)),
    ...divisions.filter((d) => !allRoles.includes(d)),
  ];
  return ordered.map((d) => getRoleDisplayLabel(d, roleConfigs).toUpperCase()).join(', ');
}

export function formatAssignDivisionTargetDetail(
  divisions: OperationalRoleId[],
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): string {
  if (divisions.length === 0) return '—';
  const allRoles = getOrderedRoleIds(roleConfigs);
  if (isAllDivisions(divisions, roleConfigs)) {
    return `Semua Divisi (${allRoles.map((d) => getRoleDisplayLabel(d, roleConfigs)).join(', ')})`;
  }
  const ordered = [
    ...allRoles.filter((d) => divisions.includes(d)),
    ...divisions.filter((d) => !allRoles.includes(d)),
  ];
  return ordered.map((d) => getRoleDisplayLabel(d, roleConfigs)).join(', ');
}

export function formatGridItemTitle(
  item: CalendarGridItem,
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): string {
  if (item.kind === 'leave') {
    const tag = LEAVE_SHORT_LABELS[item.leave.leaveType] || 'CUTI';
    const pic = (item.leave.requesterPic || item.leave.requesterName || '').trim().toUpperCase();
    return pic ? `${tag} - ${pic}` : tag;
  }
  if (item.kind === 'adjustment') {
    const tag = DAY_ADJUSTMENT_SHORT_LABELS[item.adjustment.type] || 'ADJUSTMENT';
    const target = formatAdjustmentTargetShort(item.adjustment, item.roleIds, roleConfigs);
    return target ? `${tag} - ${target}` : tag;
  }
  if (item.kind === 'personal') return item.title;
  if (item.kind === 'visit') {
    const outlet = (item.visit.outlet || '').trim().toUpperCase();
    const note = (item.visit.note || '').trim().toUpperCase();
    return outlet ? `${outlet}-${note || 'KUNJUNGAN'}` : note || 'KUNJUNGAN';
  }
  const outlet = (item.event.assignedOutlet || '').trim();
  const baseTitle = outlet ? `${outlet}-${item.title}` : item.title;
  if (item.groupedDivisions && item.groupedDivisions.length > 1) {
    const targetShort = formatAssignDivisionTargetShort(item.groupedDivisions, roleConfigs);
    if (targetShort) {
      return `${baseTitle} (${targetShort})`;
    }
  }
  if (item.groupedPics && item.groupedPics.length > 1) {
    return `${baseTitle} (${item.groupedPics.join(', ')})`;
  }
  return baseTitle;
}

export function formatGridItemChipLabel(
  item: CalendarGridItem,
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): string {
  if (item.kind === 'leave' || item.kind === 'adjustment') {
    return formatGridItemTitle(item, roleConfigs);
  }
  return `${formatTimeAmPm(item.startTime)} ${formatGridItemTitle(item, roleConfigs)}`;
}

export function getAssignItemEffectiveStatus(
  item: Extract<CalendarGridItem, { kind: 'assign' }>,
  isAdmin: boolean,
  viewerPicUpper: string
): CalendarAssignStatus {
  if (
    isAdmin &&
    item.groupedEvents &&
    item.groupedEvents.length > 1 &&
    item.event.assignScope !== 'division'
  ) {
    const statuses = item.groupedEvents.map(
      (ev) =>
        getEffectiveAssignResponse(
          ev,
          ev.assignedPicUpper || ev.assignedPic,
          item.occurrenceDate
        ).status
    );
    if (statuses.every((s) => s === 'completed')) return 'completed';
    if (statuses.every((s) => s === 'cancelled')) return 'cancelled';
    return 'assigned';
  }
  if (
    !isAdmin &&
    item.groupedEvents &&
    item.groupedEvents.length > 1 &&
    item.event.assignScope !== 'division' &&
    viewerPicUpper
  ) {
    const viewerEvt =
      item.groupedEvents.find(
        (ev) =>
          (ev.assignedPicUpper || (ev.assignedPic || '').trim().toUpperCase()).trim() ===
          viewerPicUpper
      ) || item.event;
    return getEffectiveAssignResponse(viewerEvt, viewerPicUpper, item.occurrenceDate).status;
  }
  return getEffectiveAssignResponse(
    item.event,
    isAdmin ? undefined : viewerPicUpper,
    item.occurrenceDate
  ).status;
}

export interface PersonalReminderFormPayload {
  title: string;
  date: string;
  startTime: string;
  notes: string;
  repeatFreq?: CalendarRecurrenceFreq;
  repeatInterval?: number;
  repeatUntil?: string;
  repeatWeekdays?: number[];
  excludedDates?: string[];
}

export interface CalendarVisitItemData {
  roleId: OperationalRoleId;
  person: string;
  outlet: string;
  fromTime: string;
  toTime: string;
  note: string;
  entryId: string;
}

export type CalendarGridItem =
  | {
      kind: 'assign';
      key: string;
      occurrenceDate: string;
      startTime: string;
      title: string;
      isRecurring: boolean;
      event: CalendarEvent;
      groupedEvents?: CalendarEvent[];
      groupedDivisions?: OperationalRoleId[];
      groupedPics?: string[];
    }
  | {
      kind: 'visit';
      key: string;
      occurrenceDate: string;
      startTime: string;
      title: string;
      isRecurring: false;
      visit: CalendarVisitItemData;
    }
  | {
      kind: 'personal';
      key: string;
      occurrenceDate: string;
      startTime: string;
      title: string;
      isRecurring: boolean;
      reminder: PersonalReminder;
    }
  | {
      kind: 'leave';
      key: string;
      occurrenceDate: string;
      startTime: string;
      title: string;
      isRecurring: false;
      leave: LeaveRequest;
    }
  | {
      kind: 'adjustment';
      key: string;
      occurrenceDate: string;
      startTime: string;
      title: string;
      isRecurring: false;
      adjustment: WorkingDayAdjustment;
      roleIds: OperationalRoleId[];
    };

export const WEEKDAY_SHORT = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

export const WEEKDAY_DOW_MAP: Array<{ label: string; dow: number }> = [
  { label: 'Sen', dow: 1 },
  { label: 'Sel', dow: 2 },
  { label: 'Rab', dow: 3 },
  { label: 'Kam', dow: 4 },
  { label: 'Jum', dow: 5 },
  { label: 'Sab', dow: 6 },
  { label: 'Min', dow: 0 },
];

export const WEEKDAY_UPPER = ['MIN', 'SEN', 'SEL', 'RAB', 'KAM', 'JUM', 'SAB'];

export const ALL_DEPARTMENTS: OperationalRoleId[] = ['stock_accounting', 'gl', 'accounting'];

function getDivisionAssignGroupSignature(event: CalendarEvent, occurrenceDate: string): string {
  return [
    occurrenceDate,
    (event.startTime || '').trim(),
    (event.title || '').trim().toUpperCase(),
    (event.assignedOutlet || '').trim().toUpperCase(),
    (event.notes || '').trim().toUpperCase(),
    event.assignStatus || 'assigned',
    event.repeatFreq || 'none',
    String(event.repeatInterval || 1),
    event.repeatUntil || '',
    (event.repeatWeekdays || []).join(','),
  ].join('|');
}

function getPicAssignGroupSignature(event: CalendarEvent, occurrenceDate: string): string {
  return [
    occurrenceDate,
    (event.startTime || '').trim(),
    (event.title || '').trim().toUpperCase(),
    (event.assignedOutlet || '').trim().toUpperCase(),
    (event.notes || '').trim().toUpperCase(),
    event.repeatFreq || 'none',
    String(event.repeatInterval || 1),
    event.repeatUntil || '',
    (event.repeatWeekdays || []).join(','),
  ].join('|');
}

export function groupCalendarAssignOccurrences(
  occurrences: Array<{
    event: CalendarEvent;
    occurrenceDate: string;
    isRecurring: boolean;
  }>,
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): Array<Extract<CalendarGridItem, { kind: 'assign' }>> {
  const orderedRoles = getOrderedRoleIds(roleConfigs);
  const roleRank = (r: OperationalRoleId) => {
    const idx = orderedRoles.indexOf(r);
    return idx >= 0 ? idx : orderedRoles.length + 10;
  };
  type DivisionBucket = {
    occurrenceDate: string;
    isRecurring: boolean;
    events: CalendarEvent[];
    divisions: Set<OperationalRoleId>;
  };
  type PicBucket = {
    occurrenceDate: string;
    isRecurring: boolean;
    events: CalendarEvent[];
    picIdentities: Set<string>;
    pics: string[];
  };

  const orderedEntries: Array<
    | { kind: 'single'; item: Extract<CalendarGridItem, { kind: 'assign' }> }
    | { kind: 'div_bucket'; bucket: DivisionBucket }
    | { kind: 'pic_bucket'; bucket: PicBucket }
  > = [];
  const divBucketsBySig = new Map<string, DivisionBucket[]>();
  const picBucketsBySig = new Map<string, PicBucket[]>();

  for (const occ of occurrences) {
    const isAssign = occ.event.eventType === 'assign';
    const isDivAssign = isAssign && occ.event.assignScope === 'division';
    const divRole = (occ.event.assignedDivision || occ.event.assignedRole) as
      | OperationalRoleId
      | undefined;

    if (isDivAssign && divRole && isValidRoleId(divRole)) {
      const sig = getDivisionAssignGroupSignature(occ.event, occ.occurrenceDate);
      const sigBuckets = divBucketsBySig.get(sig) || [];
      let targetBucket = sigBuckets.find((b) => !b.divisions.has(divRole));
      if (!targetBucket) {
        targetBucket = {
          occurrenceDate: occ.occurrenceDate,
          isRecurring: occ.isRecurring,
          events: [],
          divisions: new Set<OperationalRoleId>(),
        };
        sigBuckets.push(targetBucket);
        divBucketsBySig.set(sig, sigBuckets);
        orderedEntries.push({ kind: 'div_bucket', bucket: targetBucket });
      }
      targetBucket.events.push(occ.event);
      targetBucket.divisions.add(divRole);
      continue;
    }

    const picDisplay = (
      (occ.event.assignedPic || '').trim() ||
      (occ.event.assignedPicUpper || '').trim()
    ).toUpperCase();
    if (isAssign && !isDivAssign && picDisplay) {
      const picRole = (occ.event.assignedRole || 'stock_accounting') as OperationalRoleId;
      const picIdentity = `${picRole}|${picDisplay}`;
      const sig = getPicAssignGroupSignature(occ.event, occ.occurrenceDate);
      const sigBuckets = picBucketsBySig.get(sig) || [];
      let targetBucket = sigBuckets.find((b) => !b.picIdentities.has(picIdentity));
      if (!targetBucket) {
        targetBucket = {
          occurrenceDate: occ.occurrenceDate,
          isRecurring: occ.isRecurring,
          events: [],
          picIdentities: new Set<string>(),
          pics: [],
        };
        sigBuckets.push(targetBucket);
        picBucketsBySig.set(sig, sigBuckets);
        orderedEntries.push({ kind: 'pic_bucket', bucket: targetBucket });
      }
      targetBucket.events.push(occ.event);
      targetBucket.picIdentities.add(picIdentity);
      if (!targetBucket.pics.includes(picDisplay)) {
        targetBucket.pics.push(picDisplay);
      }
      continue;
    }

    orderedEntries.push({
      kind: 'single',
      item: {
        kind: 'assign',
        key: `assign_${occ.event.id}_${occ.occurrenceDate}`,
        occurrenceDate: occ.occurrenceDate,
        startTime: occ.event.startTime,
        title: occ.event.title,
        isRecurring: occ.isRecurring,
        event: occ.event,
      },
    });
  }

  return orderedEntries.map((entry) => {
    if (entry.kind === 'single') return entry.item;
    if (entry.kind === 'pic_bucket') {
      const { bucket } = entry;
      const events = bucket.events;
      const primary = events[0];
      const isGrouped = events.length > 1;
      return {
        kind: 'assign',
        key: isGrouped
          ? `assign_pic_group_${events.map((e) => e.id).sort().join('_')}_${bucket.occurrenceDate}`
          : `assign_${primary.id}_${bucket.occurrenceDate}`,
        occurrenceDate: bucket.occurrenceDate,
        startTime: primary.startTime,
        title: primary.title,
        isRecurring: bucket.isRecurring,
        event: primary,
        ...(isGrouped ? { groupedEvents: events, groupedPics: bucket.pics } : {}),
      };
    }
    const { bucket } = entry;
    const sortedEvents = [...bucket.events].sort((a, b) => {
      const aRole = (a.assignedDivision || a.assignedRole || 'stock_accounting') as OperationalRoleId;
      const bRole = (b.assignedDivision || b.assignedRole || 'stock_accounting') as OperationalRoleId;
      return roleRank(aRole) - roleRank(bRole) || aRole.localeCompare(bRole);
    });
    const groupedDivisions = [
      ...orderedRoles.filter((d) => bucket.divisions.has(d)),
      ...Array.from(bucket.divisions)
        .filter((d) => !orderedRoles.includes(d))
        .sort(),
    ];
    const primary = sortedEvents[0];
    const isGrouped = sortedEvents.length > 1;
    return {
      kind: 'assign',
      key: isGrouped
        ? `assign_group_${sortedEvents.map((e) => e.id).sort().join('_')}_${bucket.occurrenceDate}`
        : `assign_${primary.id}_${bucket.occurrenceDate}`,
      occurrenceDate: bucket.occurrenceDate,
      startTime: primary.startTime,
      title: primary.title,
      isRecurring: bucket.isRecurring,
      event: primary,
      ...(isGrouped ? { groupedEvents: sortedEvents, groupedDivisions } : {}),
    };
  });
}

export function filterGroupedAssignItemsForAccount(
  items: Array<Extract<CalendarGridItem, { kind: 'assign' }>>,
  account: Pick<AccountProfile, 'role' | 'picName' | 'name' | 'email'>
): Array<Extract<CalendarGridItem, { kind: 'assign' }>> {
  if (canAccountManageCalendarAssigns(account)) return items;
  const filtered: Array<Extract<CalendarGridItem, { kind: 'assign' }>> = [];
  for (const item of items) {
    const groupEvents =
      item.groupedEvents && item.groupedEvents.length > 0 ? item.groupedEvents : [item.event];
    const matchedEvent = groupEvents.find((ev) => canUserViewCalendarEvent(ev, account));
    if (!matchedEvent) continue;
    filtered.push(matchedEvent.id === item.event.id ? item : { ...item, event: matchedEvent });
  }
  return filtered;
}

export function countGroupedAssignEvents(
  events: CalendarEvent[],
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): number {
  return groupCalendarAssignOccurrences(
    events.map((event) => ({
      event,
      occurrenceDate: event.date,
      isRecurring: false,
    })),
    roleConfigs
  ).length;
}

export function expandManualVisitsForRange(
  visitWorkspaces: Partial<Record<OperationalRoleId, OutletStoreState>>,
  roleConfigs: Record<OperationalRoleId, RoleConfig>,
  rangeStart: string,
  rangeEnd: string,
  account: Pick<AccountProfile, 'role' | 'picName' | 'name' | 'email'>,
  adminPicFilter: string = 'ALL'
): Array<Extract<CalendarGridItem, { kind: 'visit' }>> {
  if (!rangeStart || !rangeEnd || rangeStart > rangeEnd) return [];
  const isAdmin = account.role === 'admin';
  const items: Array<Extract<CalendarGridItem, { kind: 'visit' }>> = [];
  const seenKeys = new Set<string>();

  for (const rId of getOrderedRoleIds(roleConfigs)) {
    const ws = visitWorkspaces[rId];
    if (!ws?.visit) continue;
    const outlets = roleConfigs[rId]?.outlets || [];
    const ownPicResolved = !isAdmin
      ? (resolveAccountPic(account, outlets) || getAccountPicUpper(account)).trim().toUpperCase()
      : '';

    for (const [visitKey, visitItem] of Object.entries(ws.visit)) {
      if (!visitItem?.ok) continue;
      const sepIdx = visitKey.lastIndexOf('|');
      if (sepIdx <= 0) continue;
      const person = visitKey.slice(0, sepIdx).trim();
      const date = visitKey.slice(sepIdx + 1).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      if (date < rangeStart || date > rangeEnd) continue;

      const personUpper = person.toUpperCase();
      if (!isAdmin) {
        if (!ownPicResolved || personUpper !== ownPicResolved) continue;
      } else if (adminPicFilter !== 'ALL') {
        if (adminPicFilter.startsWith('DIV|')) {
          const divRole = adminPicFilter.slice(4);
          if (rId !== divRole) continue;
        } else {
          if (`${rId}|${personUpper}` !== adminPicFilter) continue;
        }
      }

      const entries = getVisitEntries(visitItem).filter((e) => !e.assignEventId);
      entries.forEach((entry, idx) => {
        const startTime = (entry.f || '').trim() || '08:00';
        const endTime = (entry.t || '').trim();
        const outlet = (entry.outlet || '').trim().toUpperCase();
        const note = (entry.n || '').trim().toUpperCase();
        const itemKey = `visit_${rId}_${personUpper}_${date}_${entry.id || idx}`;
        if (seenKeys.has(itemKey)) return;
        seenKeys.add(itemKey);
        items.push({
          kind: 'visit',
          key: itemKey,
          occurrenceDate: date,
          startTime,
          title: note || (outlet ? `KUNJUNGAN ${outlet}` : 'KUNJUNGAN'),
          isRecurring: false,
          visit: {
            roleId: rId,
            person,
            outlet,
            fromTime: startTime,
            toTime: endTime,
            note,
            entryId: entry.id || `v_${idx + 1}`,
          },
        });
      });
    }
  }

  return items.sort(
    (a, b) =>
      a.occurrenceDate.localeCompare(b.occurrenceDate) ||
      a.startTime.localeCompare(b.startTime) ||
      a.visit.person.localeCompare(b.visit.person) ||
      a.key.localeCompare(b.key)
  );
}

export function getMondayOfWeek(isoDate: string): string {
  const d = parseUtcDate(isoDate);
  const day = d.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMon = day === 0 ? -6 : 1 - day;
  return shiftIsoDays(isoDate, diffToMon);
}

export function buildMonthGridDays(anchorIso: string): string[] {
  const d = parseUtcDate(anchorIso);
  const firstOfMonth = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  const gridStart = getMondayOfWeek(firstOfMonth);
  const days: string[] = [];
  for (let i = 0; i < 42; i++) {
    days.push(shiftIsoDays(gridStart, i));
  }
  const targetMonth = firstOfMonth.slice(0, 7);
  if (days.slice(35).every((dayStr) => dayStr.slice(0, 7) !== targetMonth)) {
    return days.slice(0, 35);
  }
  return days;
}

export function formatMonthTitle(isoDate: string): string {
  const d = parseUtcDate(isoDate);
  return d.toLocaleDateString('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatWeekTitle(mondayIso: string): string {
  const sundayIso = shiftIsoDays(mondayIso, 6);
  const a = parseUtcDate(mondayIso);
  const b = parseUtcDate(sundayIso);
  const sameMonth = a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear();
  if (sameMonth) {
    const monStr = b.toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `${a.getUTCDate()} – ${b.getUTCDate()} ${monStr}`;
  }
  const left = a.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const right = b.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${left} – ${right}`;
}
