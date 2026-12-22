import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Download,
  Upload,
  UserCheck,
} from 'lucide-react';
import { FormEvent, MouseEvent, useEffect, useMemo, useState } from 'react';
import { formatFriendlyFirestoreError } from '../firebase';
import {
  AccountProfile,
  CalendarAssignScope,
  CalendarAssignStatus,
  CalendarBannerMedia,
  CalendarEvent,
  CalendarRecurrenceFreq,
  LeaveRequest,
  OperationalRoleId,
  OutletStoreState,
  PersonalReminder,
  RoleConfig,
} from '../types/outlet';
import {
  ParsedAssignImportRow,
  exportAssignsToXlsx,
} from '../utils/assignImportExport';
import {
  CALENDAR_TIME_SLOTS,
  DAY_ADJUSTMENT_TYPE_LABELS,
  LEAVE_TYPE_LABELS,
  canAccountCreateCalendarAssigns,
  canAccountEditPic,
  canAccountManageAssignEvent,
  canAccountManageCalendarAssigns,
  canUserViewCalendarEvent,
  expandApprovedLeavesForRange,
  expandCalendarEventsForRange,
  expandDayAdjustmentsForRange,
  expandPersonalRemindersForRange,
  fmtDateSlash,
  fmtDateWeekdayLong,
  getAccountPicUpper,
  getAssignableRolesForAccount,
  getEffectiveAssignResponse,
  getMasterOutletOptions,
  getOrderedRoleIds,
  getRoleDisplayLabel,
  isAssignUiHiddenForRole,
  normalizeCalendarInterval,
  normalizeCalendarRecurrenceFreq,
  normalizeCalendarWeekdays,
  parseUtcDate,
  resolveAllAssignablePics,
  shiftIsoDays,
  toIsoUtc,
  todayIso,
} from '../utils/outletLogic';
import { KalenderAssignUploadModal } from './kalender/KalenderAssignUploadModal';
import { KalenderBannerImage } from './kalender/KalenderBannerImage';
import { KalenderDayPopup } from './kalender/KalenderDayPopup';
import { KalenderDetailModal } from './kalender/KalenderDetailModal';
import { KalenderFormModal } from './kalender/KalenderFormModal';
import { KalenderGridViews } from './kalender/KalenderGridViews';
import {
  ASSIGN_TITLE_PRESETS,
  AssignTitleDropdownValue,
  AssignTitlePreset,
  CalendarEventFormPayload,
  CalendarFormMode,
  CalendarGridItem,
  CalendarViewMode,
  PersonalReminderFormPayload,
  buildMonthGridDays,
  countGroupedAssignEvents,
  expandManualVisitsForRange,
  filterGroupedAssignItemsForAccount,
  formatAdjustmentTargetShort,
  formatAssignDivisionTargetDetail,
  formatMonthTitle,
  formatWeekTitle,
  getMondayOfWeek,
  groupCalendarAssignOccurrences,
} from './kalender/calendarUtils';

export type { CalendarEventFormPayload, PersonalReminderFormPayload };

function resolveTitlePreset(title: string): AssignTitleDropdownValue {
  const upper = (title || '').trim().toUpperCase();
  if ((ASSIGN_TITLE_PRESETS as readonly string[]).includes(upper)) {
    return upper as AssignTitlePreset;
  }
  return 'custom';
}

interface KalenderViewProps {
  account: AccountProfile;
  events: CalendarEvent[];
  personalReminders: PersonalReminder[];
  leaveRequests?: LeaveRequest[];
  visitWorkspaces?: Partial<Record<OperationalRoleId, OutletStoreState>>;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  managedAccounts: AccountProfile[];
  bannerImages: CalendarBannerMedia[];
  focusAssign?: { eventId: string; date: string; seq: number } | null;
  focusVisit?: {
    roleId: OperationalRoleId;
    person: string;
    date: string;
    entryId: string;
    seq: number;
  } | null;
  onCreateEvent: (input: CalendarEventFormPayload) => Promise<string>;
  onUpdateEvent: (eventId: string, input: CalendarEventFormPayload) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onBulkCreateAssigns: (rows: ParsedAssignImportRow[]) => Promise<number>;
  onUpdateAssignResponse: (
    eventId: string,
    input: {
      assignStatus: CalendarAssignStatus;
      returnTime?: string;
      cancelReason?: string;
      targetPic?: string;
      forceGlobal?: boolean;
      occurrenceDate?: string;
    }
  ) => Promise<void>;
  onSaveManualVisitReturnTime?: (input: {
    roleId: OperationalRoleId;
    person: string;
    day: string;
    entryId: string;
    returnTime: string;
  }) => Promise<void>;
  onCreatePersonalReminder: (input: PersonalReminderFormPayload) => Promise<string>;
  onUpdatePersonalReminder: (
    reminderId: string,
    input: PersonalReminderFormPayload
  ) => Promise<void>;
  onDeletePersonalReminder: (reminderId: string) => Promise<void>;
  onAddBannerImage: (input: {
    imageDataUrl: string;
    caption?: string;
    fileName?: string;
    sortOrder?: number;
    visibleTo?: OperationalRoleId[];
  }) => Promise<string>;
  onUpdateBannerImage: (
    mediaId: string,
    input: {
      imageDataUrl: string;
      caption?: string;
      fileName?: string;
      sortOrder?: number;
      visibleTo?: OperationalRoleId[];
    }
  ) => Promise<void>;
  onDeleteBannerImage: (mediaId: string) => Promise<void>;
}

export function KalenderView({
  account,
  events,
  personalReminders,
  leaveRequests = [],
  visitWorkspaces = {},
  roleConfigs,
  managedAccounts,
  bannerImages,
  focusAssign,
  focusVisit,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  onBulkCreateAssigns,
  onUpdateAssignResponse,
  onSaveManualVisitReturnTime,
  onCreatePersonalReminder,
  onUpdatePersonalReminder,
  onDeletePersonalReminder,
  onAddBannerImage,
  onUpdateBannerImage,
  onDeleteBannerImage,
}: KalenderViewProps) {
  const today = todayIso();
  const isAdmin = account.role === 'admin';
  const canCreateAssigns = canAccountCreateCalendarAssigns(account);
  const hideAssignToolbarButtons = isAssignUiHiddenForRole(account);
  const canManageAssigns = canCreateAssigns && !hideAssignToolbarButtons && canAccountManageCalendarAssigns(account);
  const assignableRoles = useMemo(
    () => getAssignableRolesForAccount(account, roleConfigs),
    [account, roleConfigs]
  );
  const viewerPicUpper = getAccountPicUpper(account);

  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [hasSwitchedViewMode, setHasSwitchedViewMode] = useState(false);
  const [cursorDate, setCursorDate] = useState<string>(today);
  const [adminPicFilter, setAdminPicFilter] = useState<string>('ALL');
  const [showAssigned, setShowAssigned] = useState<boolean>(true);
  const [showVisits, setShowVisits] = useState<boolean>(true);
  const [showPersonal, setShowPersonal] = useState<boolean>(true);
  const [showLeave, setShowLeave] = useState<boolean>(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);

  const [selectedItem, setSelectedItem] = useState<CalendarGridItem | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  const [dayPopup, setDayPopup] = useState<{
    date: string;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    if (!dayPopup) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setDayPopup(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dayPopup]);

  const assignablePics = useMemo(
    () => resolveAllAssignablePics(roleConfigs, managedAccounts, assignableRoles),
    [roleConfigs, managedAccounts, assignableRoles]
  );

  const masterUploadPics = useMemo(
    () =>
      resolveAllAssignablePics(roleConfigs, managedAccounts, assignableRoles, {
        registeredUsersOnlyWhenAvailable: true,
      }),
    [roleConfigs, managedAccounts, assignableRoles]
  );

  const allMasterOutlets = useMemo(
    () => getMasterOutletOptions(roleConfigs).map((o) => o.code),
    [roleConfigs]
  );

  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<CalendarFormMode>(
    canManageAssigns ? 'assign' : 'personal'
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingGroupEvents, setEditingGroupEvents] = useState<CalendarEvent[]>([]);
  const [formTitle, setFormTitle] = useState('STOCK OPNAME');
  const [formTitlePreset, setFormTitlePreset] = useState<AssignTitleDropdownValue>('STOCK OPNAME');
  const [formDate, setFormDate] = useState(today);
  const [formStartTime, setFormStartTime] = useState('09:00');
  const [formNotes, setFormNotes] = useState('');
  const [formAssignScope, setFormAssignScope] = useState<CalendarAssignScope>('pic');
  const [formAssignedDivisions, setFormAssignedDivisions] = useState<OperationalRoleId[]>([
    'stock_accounting',
  ]);
  const [formAssignedPicKeys, setFormAssignedPicKeys] = useState<string[]>([]);
  const [formAssignedOutlet, setFormAssignedOutlet] = useState('');
  const [formRepeatFreq, setFormRepeatFreq] = useState<CalendarRecurrenceFreq>('none');
  const [formRepeatInterval, setFormRepeatInterval] = useState(1);
  const [formRepeatWeekdays, setFormRepeatWeekdays] = useState<number[]>([]);
  const [formRepeatEndMode, setFormRepeatEndMode] = useState<'never' | 'until'>('never');
  const [formRepeatUntil, setFormRepeatUntil] = useState('');
  const [formExcludedDates, setFormExcludedDates] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [prevFocusSeq, setPrevFocusSeq] = useState<number>(0);
  const [prevFocusVisitSeq, setPrevFocusVisitSeq] = useState<number>(0);

  // Jump to focused assign when opened from top notification banner
  if (focusAssign && focusAssign.seq !== prevFocusSeq) {
    setPrevFocusSeq(focusAssign.seq);
    const target = events.find((e) => e.id === focusAssign.eventId);
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(focusAssign.date)
      ? focusAssign.date
      : target?.date || '';
    if (targetDate) {
      setCursorDate(targetDate);
    }
    if (target) {
      const effectiveDate = targetDate || target.date;
      const dayAssignOccs = expandCalendarEventsForRange(
        events.filter((e) => e.eventType === 'assign'),
        effectiveDate,
        effectiveDate
      );
      const groupedForDay = groupCalendarAssignOccurrences(dayAssignOccs, roleConfigs);
      const matchedGroup = groupedForDay.find(
        (item) =>
          item.event.id === target.id ||
          Boolean(item.groupedEvents?.some((ev) => ev.id === target.id))
      );
      if (matchedGroup) {
        setSelectedItem(
          canManageAssigns ? matchedGroup : { ...matchedGroup, event: target }
        );
      } else {
        setSelectedItem({
          kind: 'assign',
          key: `assign_${target.id}_${effectiveDate}`,
          occurrenceDate: effectiveDate,
          startTime: target.startTime,
          title: target.title,
          isRecurring: normalizeCalendarRecurrenceFreq(target.repeatFreq) !== 'none',
          event: target,
        });
      }
    }
  }

  // Jump to focused manual visit when opened from top notification banner
  if (focusVisit && focusVisit.seq !== prevFocusVisitSeq) {
    setPrevFocusVisitSeq(focusVisit.seq);
    if (/^\d{4}-\d{2}-\d{2}$/.test(focusVisit.date)) {
      setCursorDate(focusVisit.date);
      const dayVisits = expandManualVisitsForRange(
        visitWorkspaces,
        roleConfigs,
        focusVisit.date,
        focusVisit.date,
        account,
        'ALL'
      );
      const personUpper = focusVisit.person.trim().toUpperCase();
      const matchedVisit = dayVisits.find(
        (v) =>
          v.visit.roleId === focusVisit.roleId &&
          v.visit.person.trim().toUpperCase() === personUpper &&
          v.visit.entryId === focusVisit.entryId
      );
      if (matchedVisit) {
        setSelectedItem(matchedVisit);
      }
    }
  }

  const visibleAssignEvents = useMemo(() => {
    return events.filter((evt) => {
      if (evt.eventType !== 'assign') return false;
      if (!canUserViewCalendarEvent(evt, account)) return false;
      if (canManageAssigns && adminPicFilter !== 'ALL') {
        if (adminPicFilter.startsWith('DIV|')) {
          const divRole = adminPicFilter.slice(4);
          return (
            evt.assignScope === 'division' &&
            (evt.assignedDivision || evt.assignedRole) === divRole
          );
        }
        if (evt.assignScope === 'division') {
          const [filterRole] = adminPicFilter.split('|');
          return (evt.assignedDivision || evt.assignedRole) === filterRole;
        }
        const key = `${evt.assignedRole || 'stock_accounting'}|${(
          evt.assignedPicUpper ||
          (evt.assignedPic || '').trim().toUpperCase()
        ).trim()}`;
        return key === adminPicFilter;
      }
      return true;
    });
  }, [events, account, canManageAssigns, adminPicFilter]);

  const monthGridDays = useMemo(() => buildMonthGridDays(cursorDate), [cursorDate]);
  const weekMonday = useMemo(() => getMondayOfWeek(cursorDate), [cursorDate]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => shiftIsoDays(weekMonday, i)),
    [weekMonday]
  );

  const visibleRange = useMemo(() => {
    if (viewMode === 'month') {
      return {
        start: monthGridDays[0] || cursorDate,
        end: monthGridDays[monthGridDays.length - 1] || cursorDate,
      };
    }
    if (viewMode === 'week') {
      return {
        start: weekDays[0] || cursorDate,
        end: weekDays[weekDays.length - 1] || cursorDate,
      };
    }
    return { start: cursorDate, end: cursorDate };
  }, [viewMode, monthGridDays, weekDays, cursorDate]);

  const approvedLeaves = useMemo(
    () => leaveRequests.filter((l) => l.status === 'approved'),
    [leaveRequests]
  );

  const itemsByDate = useMemo(() => {
    const map = new Map<string, CalendarGridItem[]>();
    const pushItem = (item: CalendarGridItem) => {
      const list = map.get(item.occurrenceDate) || [];
      list.push(item);
      map.set(item.occurrenceDate, list);
    };

    if (showLeave && approvedLeaves.length > 0) {
      const expandedLeaves = expandApprovedLeavesForRange(
        approvedLeaves,
        visibleRange.start,
        visibleRange.end
      );
      for (const occ of expandedLeaves) {
        const leaveLabel = (LEAVE_TYPE_LABELS[occ.leave.leaveType] || 'CUTI / OFF').toUpperCase();
        const picLabel = (occ.leave.requesterPic || occ.leave.requesterName || '').toUpperCase();
        pushItem({
          kind: 'leave',
          key: `leave_${occ.leave.id}_${occ.occurrenceDate}`,
          occurrenceDate: occ.occurrenceDate,
          startTime: '00:00',
          title: picLabel ? `${leaveLabel} — ${picLabel}` : leaveLabel,
          isRecurring: false,
          leave: occ.leave,
        });
      }
    }

    if (showLeave) {
      const expandedAdjustments = expandDayAdjustmentsForRange(
        roleConfigs,
        visibleRange.start,
        visibleRange.end,
        account
      );
      for (const occ of expandedAdjustments) {
        if (canManageAssigns && adminPicFilter !== 'ALL') {
          if (adminPicFilter.startsWith('DIV|')) {
            const divRole = adminPicFilter.slice(4) as OperationalRoleId;
            if (occ.adjustment.scope !== 'all' && !occ.roleIds.includes(divRole)) {
              continue;
            }
          } else {
            const [filterRole, filterPic] = adminPicFilter.split('|');
            const matchesFilter =
              occ.adjustment.scope === 'all' ||
              (occ.adjustment.scope === 'role' &&
                occ.roleIds.includes(filterRole as OperationalRoleId)) ||
              (occ.adjustment.scope === 'person' &&
                (occ.adjustment.pic || '').trim().toUpperCase() === filterPic);
            if (!matchesFilter) continue;
          }
        }
        const typeLabel = (
          DAY_ADJUSTMENT_TYPE_LABELS[occ.adjustment.type] || 'ADJUSTMENT HARI KERJA'
        ).toUpperCase();
        const targetLabel = formatAdjustmentTargetShort(occ.adjustment, occ.roleIds, roleConfigs);
        pushItem({
          kind: 'adjustment',
          key: `adj_${occ.adjustment.id}_${occ.occurrenceDate}`,
          occurrenceDate: occ.occurrenceDate,
          startTime: '00:00',
          title: targetLabel ? `${typeLabel} — ${targetLabel}` : typeLabel,
          isRecurring: false,
          adjustment: occ.adjustment,
          roleIds: occ.roleIds,
        });
      }
    }

    if (showAssigned) {
      const expandedAllAssigns = expandCalendarEventsForRange(
        events.filter((e) => e.eventType === 'assign'),
        visibleRange.start,
        visibleRange.end
      );
      const groupedAllItems = groupCalendarAssignOccurrences(expandedAllAssigns, roleConfigs);
      if (canManageAssigns) {
        if (adminPicFilter === 'ALL') {
          for (const item of groupedAllItems) {
            pushItem(item);
          }
        } else {
          const allowedIds = new Set(visibleAssignEvents.map((ev) => ev.id));
          for (const item of groupedAllItems) {
            const members =
              item.groupedEvents && item.groupedEvents.length > 0
                ? item.groupedEvents
                : [item.event];
            const matched = members.find((ev) => allowedIds.has(ev.id));
            if (!matched) continue;
            pushItem(matched.id === item.event.id ? item : { ...item, event: matched });
          }
        }
      } else {
        const groupedItems = filterGroupedAssignItemsForAccount(groupedAllItems, account);
        for (const item of groupedItems) {
          pushItem(item);
        }
      }
    }

    if (showVisits) {
      const expandedVisits = expandManualVisitsForRange(
        visitWorkspaces,
        roleConfigs,
        visibleRange.start,
        visibleRange.end,
        account,
        isAdmin ? adminPicFilter : 'ALL'
      );
      for (const visitItem of expandedVisits) {
        pushItem(visitItem);
      }
    }

    if (showPersonal) {
      const expandedReminders = expandPersonalRemindersForRange(
        personalReminders,
        visibleRange.start,
        visibleRange.end
      );
      for (const occ of expandedReminders) {
        pushItem({
          kind: 'personal',
          key: `personal_${occ.reminder.id}_${occ.occurrenceDate}`,
          occurrenceDate: occ.occurrenceDate,
          startTime: occ.reminder.startTime,
          title: occ.reminder.title,
          isRecurring: occ.isRecurring,
          reminder: occ.reminder,
        });
      }
    }

    const isAllDayKind = (kind: CalendarGridItem['kind']) =>
      kind === 'adjustment' || kind === 'leave';
    const kindRank = (kind: CalendarGridItem['kind']) =>
      kind === 'adjustment'
        ? 0
        : kind === 'leave'
          ? 1
          : kind === 'assign'
            ? 2
            : kind === 'visit'
              ? 3
              : 4;

    for (const [d, list] of map.entries()) {
      list.sort(
        (a, b) =>
          (isAllDayKind(a.kind) || isAllDayKind(b.kind)
            ? kindRank(a.kind) - kindRank(b.kind)
            : 0) ||
          a.startTime.localeCompare(b.startTime) ||
          kindRank(a.kind) - kindRank(b.kind) ||
          a.title.localeCompare(b.title)
      );
      map.set(d, list);
    }

    return map;
  }, [
    events,
    visibleAssignEvents,
    personalReminders,
    approvedLeaves,
    visitWorkspaces,
    roleConfigs,
    account,
    isAdmin,
    canManageAssigns,
    adminPicFilter,
    visibleRange,
    showAssigned,
    showVisits,
    showPersonal,
    showLeave,
  ]);

  // Keep selectedItem live-synced with Firestore snapshot updates
  const liveSelectedItem = useMemo<CalendarGridItem | null>(() => {
    if (!selectedItem) return null;
    if (selectedItem.kind === 'adjustment') {
      const roleOrder = getOrderedRoleIds(roleConfigs);
      let latestAdj = null;
      const latestRoles: OperationalRoleId[] = [];
      for (const rId of roleOrder) {
        const match = (roleConfigs[rId]?.dayAdjustments || []).find(
          (a) => a.id === selectedItem.adjustment.id && !a.id.startsWith('leave_')
        );
        if (match) {
          if (!latestAdj) latestAdj = match;
          latestRoles.push(rId);
        }
      }
      if (!latestAdj) return null;
      const typeLabel = (
        DAY_ADJUSTMENT_TYPE_LABELS[latestAdj.type] || 'ADJUSTMENT HARI KERJA'
      ).toUpperCase();
      const targetLabel = formatAdjustmentTargetShort(latestAdj, latestRoles, roleConfigs);
      return {
        ...selectedItem,
        title: targetLabel ? `${typeLabel} — ${targetLabel}` : typeLabel,
        adjustment: latestAdj,
        roleIds: latestRoles,
      };
    }
    if (selectedItem.kind === 'leave') {
      const latestLeave = leaveRequests.find(
        (l) => l.id === selectedItem.leave.id && l.status === 'approved'
      );
      if (!latestLeave) return null;
      const leaveLabel = (LEAVE_TYPE_LABELS[latestLeave.leaveType] || 'CUTI / OFF').toUpperCase();
      const picLabel = (latestLeave.requesterPic || latestLeave.requesterName || '').toUpperCase();
      return {
        ...selectedItem,
        title: picLabel ? `${leaveLabel} — ${picLabel}` : leaveLabel,
        leave: latestLeave,
      };
    }
    if (selectedItem.kind === 'assign') {
      const targetIds = new Set<string>(
        selectedItem.groupedEvents && selectedItem.groupedEvents.length > 0
          ? selectedItem.groupedEvents.map((ge) => ge.id)
          : [selectedItem.event.id]
      );
      const latestAnchor =
        events.find((e) => e.id === selectedItem.event.id) ||
        events.find((e) => targetIds.has(e.id));
      if (!latestAnchor) return null;
      const isRecAnchor = normalizeCalendarRecurrenceFreq(latestAnchor.repeatFreq) !== 'none';
      const occDate = isRecAnchor ? selectedItem.occurrenceDate : latestAnchor.date;
      const dayAssignOccs = expandCalendarEventsForRange(
        events.filter((e) => e.eventType === 'assign'),
        occDate,
        occDate
      );
      const groupedForDay = groupCalendarAssignOccurrences(dayAssignOccs, roleConfigs);
      const matchedGroup = groupedForDay.find(
        (item) =>
          targetIds.has(item.event.id) ||
          Boolean(item.groupedEvents?.some((ev) => targetIds.has(ev.id)))
      );
      if (matchedGroup) {
        const members =
          matchedGroup.groupedEvents && matchedGroup.groupedEvents.length > 0
            ? matchedGroup.groupedEvents
            : [matchedGroup.event];
        const primary = canManageAssigns
          ? members.find((e) => e.id === latestAnchor.id) || matchedGroup.event
          : members.find((e) => canUserViewCalendarEvent(e, account)) || latestAnchor;
        return {
          ...matchedGroup,
          event: primary,
        };
      }
      return {
        ...selectedItem,
        occurrenceDate: occDate,
        startTime: latestAnchor.startTime,
        title: latestAnchor.title,
        isRecurring: isRecAnchor,
        event: latestAnchor,
        groupedEvents: undefined,
        groupedDivisions: undefined,
        groupedPics: undefined,
      };
    }
    if (selectedItem.kind === 'visit') {
      const latestVisits = expandManualVisitsForRange(
        visitWorkspaces,
        roleConfigs,
        selectedItem.occurrenceDate,
        selectedItem.occurrenceDate,
        account,
        'ALL'
      );
      const match = latestVisits.find((v) => v.key === selectedItem.key);
      return match || null;
    }
    const latestRem = personalReminders.find((r) => r.id === selectedItem.reminder.id);
    if (!latestRem) return null;
    return {
      ...selectedItem,
      startTime: latestRem.startTime,
      title: latestRem.title,
      reminder: latestRem,
    };
  }, [
    selectedItem,
    events,
    personalReminders,
    leaveRequests,
    visitWorkspaces,
    roleConfigs,
    account,
    canManageAssigns,
  ]);

  const handleStep = (direction: -1 | 1) => {
    if (viewMode === 'month') {
      const d = parseUtcDate(cursorDate);
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + direction);
      setCursorDate(toIsoUtc(d));
    } else if (viewMode === 'week') {
      setCursorDate(shiftIsoDays(cursorDate, direction * 7));
    } else {
      setCursorDate(shiftIsoDays(cursorDate, direction));
    }
  };

  const resetRecurrenceState = (targetDate: string) => {
    setFormRepeatFreq('none');
    setFormRepeatInterval(1);
    setFormRepeatWeekdays(
      /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? [parseUtcDate(targetDate).getUTCDay()] : [1]
    );
    setFormRepeatEndMode('never');
    setFormRepeatUntil('');
    setFormExcludedDates([]);
  };

  const openCreateModal = (
    prefillDate?: string,
    prefillTime?: string,
    forcedMode?: CalendarFormMode
  ) => {
    const modeToOpen: CalendarFormMode =
      forcedMode || (canManageAssigns ? 'assign' : 'personal');
    if (modeToOpen === 'assign' && !canManageAssigns) return;

    const targetDate = prefillDate || cursorDate || today;
    setDayPopup(null);
    setFormMode(modeToOpen);
    setEditingId(null);
    setEditingGroupEvents([]);
    setFormDate(targetDate);
    setFormStartTime(
      prefillTime && CALENDAR_TIME_SLOTS.includes(prefillTime) ? prefillTime : '09:00'
    );
    setFormNotes('');
    resetRecurrenceState(targetDate);

    if (modeToOpen === 'assign') {
      setFormTitlePreset('STOCK OPNAME');
      setFormTitle('STOCK OPNAME');
      if (adminPicFilter.startsWith('DIV|')) {
        const divRole = adminPicFilter.slice(4) as OperationalRoleId;
        setFormAssignScope('division');
        setFormAssignedDivisions(
          assignableRoles.includes(divRole) ? [divRole] : [assignableRoles[0] || 'stock_accounting']
        );
        setFormAssignedPicKeys(
          assignablePics[0] ? [`${assignablePics[0].roleId}|${assignablePics[0].picUpper}`] : []
        );
        setFormAssignedOutlet('');
      } else {
        setFormAssignScope('pic');
        setFormAssignedDivisions([assignableRoles[0] || 'stock_accounting']);
        const preselected =
          adminPicFilter !== 'ALL'
            ? assignablePics.find((p) => `${p.roleId}|${p.picUpper}` === adminPicFilter)
            : assignablePics[0];
        setFormAssignedPicKeys(
          preselected ? [`${preselected.roleId}|${preselected.picUpper}`] : []
        );
        setFormAssignedOutlet(preselected?.outlets[0] || '');
      }
    } else {
      setFormTitlePreset('custom');
      setFormTitle('');
    }
    setFormError(null);
    setFormOpen(true);
  };

  const openEditAssignModal = (evt: CalendarEvent, groupedEvents?: CalendarEvent[]) => {
    const sourceGroup =
      groupedEvents && groupedEvents.length > 1 ? groupedEvents : [evt];
    if (!sourceGroup.every((ev) => canAccountManageAssignEvent(account, ev))) return;
    setSelectedItem(null);
    setFormMode('assign');
    setEditingId(evt.id);
    setEditingGroupEvents(sourceGroup);
    const preset = resolveTitlePreset(evt.title);
    setFormTitlePreset(preset);
    setFormTitle(evt.title);
    setFormDate(evt.date);
    setFormStartTime(CALENDAR_TIME_SLOTS.includes(evt.startTime) ? evt.startTime : '09:00');
    setFormNotes(evt.notes || '');
    const isDiv = evt.assignScope === 'division';
    const roleId: OperationalRoleId =
      evt.assignedDivision || evt.assignedRole || 'stock_accounting';
    setFormAssignScope(isDiv ? 'division' : 'pic');
    const groupDivisions = isDiv
      ? getOrderedRoleIds(roleConfigs).filter((d) =>
          sourceGroup.some((ev) => (ev.assignedDivision || ev.assignedRole) === d)
        )
      : [roleId];
    setFormAssignedDivisions(groupDivisions.length > 0 ? groupDivisions : [roleId]);
    const picKeys = isDiv
      ? []
      : Array.from(
          new Set(
            sourceGroup
              .map((ev) => {
                const rId: OperationalRoleId = ev.assignedRole || 'stock_accounting';
                const pUpper = (
                  ev.assignedPicUpper ||
                  (ev.assignedPic || '').trim().toUpperCase()
                ).trim();
                return pUpper ? `${rId}|${pUpper}` : '';
              })
              .filter(Boolean)
          )
        );
    setFormAssignedPicKeys(picKeys);
    setFormAssignedOutlet(evt.assignedOutlet || '');

    const freq = normalizeCalendarRecurrenceFreq(evt.repeatFreq);
    setFormRepeatFreq(freq);
    setFormRepeatInterval(normalizeCalendarInterval(evt.repeatInterval));
    const existingDays = normalizeCalendarWeekdays(evt.repeatWeekdays);
    setFormRepeatWeekdays(
      existingDays.length > 0 ? existingDays : [parseUtcDate(evt.date).getUTCDay()]
    );
    if (evt.repeatUntil && /^\d{4}-\d{2}-\d{2}$/.test(evt.repeatUntil)) {
      setFormRepeatEndMode('until');
      setFormRepeatUntil(evt.repeatUntil);
    } else {
      setFormRepeatEndMode('never');
      setFormRepeatUntil('');
    }
    setFormExcludedDates(evt.excludedDates || []);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditPersonalModal = (rem: PersonalReminder) => {
    setSelectedItem(null);
    setFormMode('personal');
    setEditingId(rem.id);
    setEditingGroupEvents([]);
    setFormTitlePreset('custom');
    setFormTitle(rem.title);
    setFormDate(rem.date);
    setFormStartTime(CALENDAR_TIME_SLOTS.includes(rem.startTime) ? rem.startTime : '09:00');
    setFormNotes(rem.notes || '');
    const freq = normalizeCalendarRecurrenceFreq(rem.repeatFreq);
    setFormRepeatFreq(freq);
    setFormRepeatInterval(normalizeCalendarInterval(rem.repeatInterval));
    const existingDays = normalizeCalendarWeekdays(rem.repeatWeekdays);
    setFormRepeatWeekdays(
      existingDays.length > 0 ? existingDays : [parseUtcDate(rem.date).getUTCDay()]
    );
    if (rem.repeatUntil && /^\d{4}-\d{2}-\d{2}$/.test(rem.repeatUntil)) {
      setFormRepeatEndMode('until');
      setFormRepeatUntil(rem.repeatUntil);
    } else {
      setFormRepeatEndMode('never');
      setFormRepeatUntil('');
    }
    setFormExcludedDates(rem.excludedDates || []);
    setFormError(null);
    setFormOpen(true);
  };

  const openDayOverflowPopup = (dayIso: string, e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const cellEl = e.currentTarget.closest('[data-day-cell]') || e.currentTarget;
    const rect = cellEl.getBoundingClientRect();
    const popupWidth = Math.min(300, window.innerWidth - 24);
    const count = (itemsByDate.get(dayIso) || []).length;
    const estHeight = Math.min(420, 130 + count * 34);
    const rawLeft = rect.left + rect.width / 2 - popupWidth / 2;
    const left = Math.max(12, Math.min(rawLeft, window.innerWidth - popupWidth - 12));
    const rawTop = rect.top - 12;
    const top = Math.max(12, Math.min(rawTop, window.innerHeight - estHeight - 12));
    setDayPopup({ date: dayIso, top, left });
  };

  const toggleRepeatWeekday = (dow: number) => {
    setFormRepeatWeekdays((prev) => {
      if (prev.includes(dow)) {
        if (prev.length === 1) return prev;
        return prev.filter((d) => d !== dow);
      }
      return normalizeCalendarWeekdays([...prev, dow]);
    });
  };

  const handleToggleAssignedPicKey = (picKey: string) => {
    setFormAssignedPicKeys((prev) => {
      const next = prev.includes(picKey)
        ? prev.filter((k) => k !== picKey)
        : [...prev, picKey];
      if (next.length === 1) {
        const singleOpt = assignablePics.find(
          (p) => `${p.roleId}|${p.picUpper}` === next[0]
        );
        if (singleOpt && !formAssignedOutlet) {
          setFormAssignedOutlet(singleOpt.outlets[0] || '');
        }
      }
      return next;
    });
  };

  const handleSelectAllAssignedPics = () => {
    setFormAssignedPicKeys(assignablePics.map((p) => `${p.roleId}|${p.picUpper}`));
  };

  const handleClearAssignedPics = () => {
    setFormAssignedPicKeys([]);
  };

  const handleToggleAssignedDivision = (roleId: OperationalRoleId) => {
    if (!assignableRoles.includes(roleId)) return;
    setFormAssignedDivisions((prev) => {
      if (prev.includes(roleId)) {
        if (prev.length === 1) return prev;
        return prev.filter((r) => r !== roleId);
      }
      return assignableRoles.filter((r) => prev.includes(r) || r === roleId);
    });
  };

  const handleToggleAllAssignedDivisions = () => {
    setFormAssignedDivisions((prev) => {
      const isAll = assignableRoles.every((r) => prev.includes(r));
      return isAll ? [assignableRoles[0] || 'stock_accounting'] : [...assignableRoles];
    });
  };

  const handleChangeTitlePreset = (preset: AssignTitleDropdownValue) => {
    setFormTitlePreset(preset);
    if (preset !== 'custom') {
      setFormTitle(preset);
    } else if ((ASSIGN_TITLE_PRESETS as readonly string[]).includes(formTitle)) {
      setFormTitle('');
    }
  };

  const handleSubmitForm = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const effectiveTitle = (
      formMode === 'assign' && formTitlePreset !== 'custom'
        ? formTitlePreset
        : formTitle.trim()
    ).toUpperCase();
    if (!effectiveTitle) {
      setFormError(
        formMode === 'assign' ? 'Judul penugasan wajib diisi.' : 'Judul reminder wajib diisi.'
      );
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formDate)) {
      setFormError('Tanggal wajib diisi.');
      return;
    }
    if (!CALENDAR_TIME_SLOTS.includes(formStartTime)) {
      setFormError('Jam harus antara 08:00 sampai 19:00 (interval 30 menit).');
      return;
    }

    const usesRecurrence =
      formMode === 'personal' || (formMode === 'assign' && formAssignScope === 'division');
    const activeRepeatFreq: CalendarRecurrenceFreq = usesRecurrence ? formRepeatFreq : 'none';
    const repeatUntilVal =
      activeRepeatFreq !== 'none' && formRepeatEndMode === 'until'
        ? formRepeatUntil.trim()
        : '';

    if (
      activeRepeatFreq !== 'none' &&
      formRepeatEndMode === 'until' &&
      !/^\d{4}-\d{2}-\d{2}$/.test(repeatUntilVal)
    ) {
      setFormError('Pilih tanggal berakhir pengulangan.');
      return;
    }
    if (repeatUntilVal && repeatUntilVal < formDate) {
      setFormError('Tanggal akhir pengulangan harus sama atau setelah tanggal mulai.');
      return;
    }

    const recurrenceFields = {
      repeatFreq: activeRepeatFreq,
      repeatInterval: normalizeCalendarInterval(formRepeatInterval),
      repeatUntil: repeatUntilVal,
      repeatWeekdays:
        activeRepeatFreq === 'weekly'
          ? formRepeatWeekdays.length > 0
            ? formRepeatWeekdays
            : [parseUtcDate(formDate).getUTCDay()]
          : [],
      excludedDates: activeRepeatFreq === 'none' ? [] : formExcludedDates,
    };

    setBusy(true);
    try {
      if (formMode === 'assign') {
        const existingEvt = editingId ? events.find((ev) => ev.id === editingId) : undefined;
        const sourceGroup: CalendarEvent[] = editingId
          ? editingGroupEvents.length > 0
            ? editingGroupEvents
                .map((ge) => events.find((ev) => ev.id === ge.id) || ge)
            : existingEvt
              ? [existingEvt]
              : []
          : [];

        if (formAssignScope === 'division') {
          if (formAssignedDivisions.length === 0) {
            setFormError('Pilih minimal 1 divisi tujuan penugasan.');
            setBusy(false);
            return;
          }

          const buildDivPayload = (
            divRole: OperationalRoleId,
            forUpdate: boolean,
            baseEvt?: CalendarEvent
          ): CalendarEventFormPayload => {
            const refEvt = baseEvt || existingEvt;
            const targetChanged =
              forUpdate &&
              refEvt &&
              (refEvt.assignScope !== 'division' ||
                (refEvt.assignedDivision || refEvt.assignedRole) !== divRole);
            return {
              title: effectiveTitle,
              date: formDate,
              startTime: formStartTime,
              assignScope: 'division',
              assignedDivision: divRole,
              assignedPic: '',
              assignedRole: divRole,
              assignedEmail: '',
              assignedOutlet: formAssignedOutlet.trim(),
              notes: formNotes.trim(),
              visibleTo: formAssignedDivisions,
              ...recurrenceFields,
              ...(forUpdate && refEvt
                ? {
                    assignStatus: refEvt.assignStatus,
                    returnTime: refEvt.returnTime,
                    cancelReason: refEvt.cancelReason,
                    resetDismissedBy: Boolean(targetChanged),
                  }
                : {}),
            };
          };

          const divLabels = formatAssignDivisionTargetDetail(formAssignedDivisions, roleConfigs);

          if (editingId) {
            const consumedIds = new Set<string>();
            const desiredDivSet = new Set<OperationalRoleId>(formAssignedDivisions);

            // First pass: update existing docs that already match a selected division
            const remainingDivs: OperationalRoleId[] = [];
            for (const divRole of formAssignedDivisions) {
              const exactMatch = sourceGroup.find(
                (ev) =>
                  !consumedIds.has(ev.id) &&
                  ev.assignScope === 'division' &&
                  (ev.assignedDivision || ev.assignedRole) === divRole
              );
              if (exactMatch) {
                await onUpdateEvent(exactMatch.id, buildDivPayload(divRole, true, exactMatch));
                consumedIds.add(exactMatch.id);
              } else {
                remainingDivs.push(divRole);
              }
            }

            // Second pass: reuse any leftover source docs (e.g., division switched or scope changed from PIC) or create new docs
            const reusableDocs = sourceGroup.filter(
              (ev) =>
                !consumedIds.has(ev.id) &&
                (ev.assignScope !== 'division' ||
                  !desiredDivSet.has(
                    (ev.assignedDivision || ev.assignedRole) as OperationalRoleId
                  ))
            );
            for (const divRole of remainingDivs) {
              const reusable = reusableDocs.shift();
              if (reusable) {
                await onUpdateEvent(reusable.id, buildDivPayload(divRole, true, reusable));
                consumedIds.add(reusable.id);
              } else {
                await onCreateEvent(buildDivPayload(divRole, false));
              }
            }

            // Third pass: delete any unchecked division docs from the original group
            for (const leftover of sourceGroup) {
              if (!consumedIds.has(leftover.id)) {
                await onDeleteEvent(leftover.id);
              }
            }

            setFeedback({
              type: 'ok',
              message: `Assign Divisi "${effectiveTitle}" (${divLabels}) berhasil diperbarui.`,
            });
          } else {
            for (const divRole of formAssignedDivisions) {
              await onCreateEvent(buildDivPayload(divRole, false));
            }
            setFeedback({
              type: 'ok',
              message: `Assign Divisi "${effectiveTitle}" untuk ${divLabels} berhasil dibuat.`,
            });
          }
        } else {
          const selectedPics = assignablePics.filter((p) =>
            formAssignedPicKeys.includes(`${p.roleId}|${p.picUpper}`)
          );
          if (selectedPics.length === 0) {
            setFormError('Pilih minimal 1 PIC tujuan penugasan terlebih dahulu.');
            setBusy(false);
            return;
          }

          const groupVisibleTo = Array.from(new Set(selectedPics.map((p) => p.roleId)));

          const buildPicPayload = (
            picOpt: (typeof selectedPics)[number],
            baseOldEvt?: CalendarEvent
          ): CalendarEventFormPayload => {
            const targetChanged =
              baseOldEvt &&
              (baseOldEvt.assignScope === 'division' ||
                (baseOldEvt.assignedPicUpper || (baseOldEvt.assignedPic || '').trim().toUpperCase()) !==
                  picOpt.picUpper ||
                baseOldEvt.assignedRole !== picOpt.roleId);
            return {
              title: effectiveTitle,
              date: formDate,
              startTime: formStartTime,
              assignScope: 'pic',
              assignedDivision: '',
              assignedPic: picOpt.pic,
              assignedRole: picOpt.roleId,
              assignedEmail: picOpt.email,
              assignedOutlet: formAssignedOutlet.trim(),
              notes: formNotes.trim(),
              visibleTo: groupVisibleTo,
              repeatFreq: 'none',
              repeatInterval: 1,
              repeatUntil: '',
              repeatWeekdays: [],
              excludedDates: [],
              ...(baseOldEvt
                ? {
                    assignStatus: baseOldEvt.assignStatus,
                    returnTime: baseOldEvt.returnTime,
                    cancelReason: baseOldEvt.cancelReason,
                    resetDismissedBy: Boolean(targetChanged),
                  }
                : {}),
            };
          };

          const picNamesLabel = selectedPics.map((p) => p.pic).join(', ');
          if (editingId) {
            const oldPicEvents = sourceGroup.filter((ev) => ev.assignScope !== 'division');
            const usedOldIds = new Set<string>();

            for (const picOpt of selectedPics) {
              const exactOld = oldPicEvents.find(
                (ev) =>
                  !usedOldIds.has(ev.id) &&
                  (ev.assignedRole || 'stock_accounting') === picOpt.roleId &&
                  (ev.assignedPicUpper || (ev.assignedPic || '').trim().toUpperCase()).trim() ===
                    picOpt.picUpper
              );
              const targetOld =
                exactOld ||
                (usedOldIds.size === 0 && existingEvt && !usedOldIds.has(existingEvt.id)
                  ? existingEvt
                  : undefined);
              if (targetOld) {
                usedOldIds.add(targetOld.id);
                await onUpdateEvent(targetOld.id, buildPicPayload(picOpt, targetOld));
              } else {
                await onCreateEvent(buildPicPayload(picOpt));
              }
            }

            for (const extraOld of sourceGroup) {
              if (!usedOldIds.has(extraOld.id)) {
                await onDeleteEvent(extraOld.id);
              }
            }
            setFeedback({
              type: 'ok',
              message: `Assign "${effectiveTitle}" untuk ${picNamesLabel} berhasil diperbarui.`,
            });
          } else {
            for (const picOpt of selectedPics) {
              await onCreateEvent(buildPicPayload(picOpt));
            }
            setFeedback({
              type: 'ok',
              message: `Assign "${effectiveTitle}" untuk ${picNamesLabel} berhasil dibuat.`,
            });
          }
        }
      } else {
        const payload: PersonalReminderFormPayload = {
          title: effectiveTitle,
          date: formDate,
          startTime: formStartTime,
          notes: formNotes.trim(),
          ...recurrenceFields,
        };

        if (editingId) {
          await onUpdatePersonalReminder(editingId, payload);
          setFeedback({
            type: 'ok',
            message: `Reminder personal "${effectiveTitle}" berhasil diperbarui.`,
          });
        } else {
          await onCreatePersonalReminder(payload);
          setFeedback({
            type: 'ok',
            message: `Reminder personal "${effectiveTitle}" berhasil ditambahkan.`,
          });
        }
      }

      setCursorDate(formDate);
      setEditingGroupEvents([]);
      setFormOpen(false);
    } catch (err) {
      setFormError(formatFriendlyFirestoreError(err, 'Gagal menyimpan jadwal.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSingleOccurrence = async () => {
    if (
      !liveSelectedItem ||
      liveSelectedItem.kind === 'leave' ||
      liveSelectedItem.kind === 'adjustment' ||
      liveSelectedItem.kind === 'visit'
    ) {
      return;
    }
    setDeleteBusy(true);
    try {
      if (liveSelectedItem.kind === 'personal') {
        const { reminder, occurrenceDate } = liveSelectedItem;
        const nextExcluded = Array.from(
          new Set([...(reminder.excludedDates || []), occurrenceDate])
        ).sort();
        await onUpdatePersonalReminder(reminder.id, {
          title: reminder.title,
          date: reminder.date,
          startTime: reminder.startTime,
          notes: reminder.notes,
          repeatFreq: reminder.repeatFreq,
          repeatInterval: reminder.repeatInterval,
          repeatUntil: reminder.repeatUntil,
          repeatWeekdays: reminder.repeatWeekdays,
          excludedDates: nextExcluded,
        });
        setFeedback({
          type: 'ok',
          message: `Reminder "${reminder.title}" pada ${fmtDateSlash(occurrenceDate)} dihapus.`,
        });
      } else {
        const { event, occurrenceDate, groupedEvents } = liveSelectedItem;
        const targetEvents =
          groupedEvents && groupedEvents.length > 0 ? groupedEvents : [event];
        for (const ev of targetEvents) {
          const nextExcluded = Array.from(
            new Set([...(ev.excludedDates || []), occurrenceDate])
          ).sort();
          await onUpdateEvent(ev.id, {
            title: ev.title,
            date: ev.date,
            startTime: ev.startTime,
            assignScope: ev.assignScope,
            assignedDivision: ev.assignedDivision,
            assignedPic: ev.assignedPic || '',
            assignedRole: ev.assignedRole || 'stock_accounting',
            assignedEmail: ev.assignedEmail,
            assignedOutlet: ev.assignedOutlet,
            notes: ev.notes,
            assignStatus: ev.assignStatus,
            returnTime: ev.returnTime,
            cancelReason: ev.cancelReason,
            visibleTo: ev.visibleTo,
            repeatFreq: ev.repeatFreq,
            repeatInterval: ev.repeatInterval,
            repeatUntil: ev.repeatUntil,
            repeatWeekdays: ev.repeatWeekdays,
            excludedDates: nextExcluded,
          });
        }
        setFeedback({
          type: 'ok',
          message: `Assign "${event.title}" pada ${fmtDateSlash(occurrenceDate)} dihapus.`,
        });
      }
      setConfirmDeleteOpen(false);
      setSelectedItem(null);
    } catch (err) {
      setFeedback({
        type: 'err',
        message: formatFriendlyFirestoreError(err, 'Gagal menghapus tanggal jadwal.'),
      });
      setConfirmDeleteOpen(false);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleDeleteSeries = async () => {
    if (
      !liveSelectedItem ||
      liveSelectedItem.kind === 'leave' ||
      liveSelectedItem.kind === 'adjustment' ||
      liveSelectedItem.kind === 'visit'
    ) {
      return;
    }
    setDeleteBusy(true);
    try {
      if (liveSelectedItem.kind === 'assign') {
        const targetEvents =
          liveSelectedItem.groupedEvents && liveSelectedItem.groupedEvents.length > 0
            ? liveSelectedItem.groupedEvents
            : [liveSelectedItem.event];
        for (const ev of targetEvents) {
          await onDeleteEvent(ev.id);
        }
        setFeedback({
          type: 'ok',
          message: `Assign "${liveSelectedItem.title}" berhasil dihapus.`,
        });
      } else {
        await onDeletePersonalReminder(liveSelectedItem.reminder.id);
        setFeedback({
          type: 'ok',
          message: `Reminder personal "${liveSelectedItem.title}" berhasil dihapus.`,
        });
      }
      setConfirmDeleteOpen(false);
      setSelectedItem(null);
    } catch (err) {
      setFeedback({
        type: 'err',
        message: formatFriendlyFirestoreError(err, 'Gagal menghapus jadwal.'),
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleUpdateAssignStatus = async (
    eventId: string,
    input: {
      assignStatus: CalendarAssignStatus;
      returnTime?: string;
      cancelReason?: string;
      notificationDismissed?: boolean;
      targetPic?: string;
      forceGlobal?: boolean;
      occurrenceDate?: string;
    }
  ) => {
    await onUpdateAssignResponse(eventId, input);
    if (input.assignStatus === 'completed') {
      setFeedback({
        type: 'ok',
        message: `Jam pulang (${input.returnTime} WIB) berhasil disimpan dan tercatat di Kunjungan.`,
      });
    } else if (input.assignStatus === 'cancelled') {
      setFeedback({
        type: 'ok',
        message: 'Assign ditandai Tidak Jadi Pergi. Kunjungan dari assign ini menjadi 0.',
      });
    } else {
      setFeedback({
        type: 'ok',
        message: 'Assign diaktifkan kembali dan kunjungan otomatis dikembalikan.',
      });
    }
  };

  const handleBulkImportAssigns = async (rows: ParsedAssignImportRow[]): Promise<number> => {
    const created = await onBulkCreateAssigns(rows);
    setFeedback({
      type: 'ok',
      message: `${created} assign PIC berhasil diimport ke kalender, notifikasi, dan Kunjungan.`,
    });
    return created;
  };

  const handleExportAssigns = () => {
    const exportedCount = visibleAssignEvents.length;
    exportAssignsToXlsx(visibleAssignEvents);
    setFeedback({
      type: 'ok',
      message:
        exportedCount > 0
          ? `Berhasil mengekspor ${exportedCount} assign PIC ke file XLSX.`
          : 'File XLSX kosong berhasil diekspor (belum ada data assign).',
    });
  };

  const periodHeading =
    viewMode === 'month'
      ? formatMonthTitle(cursorDate)
      : viewMode === 'week'
        ? formatWeekTitle(weekMonday)
        : fmtDateWeekdayLong(cursorDate);

  const handleSaveManualVisitReturn = async (input: {
    roleId: OperationalRoleId;
    person: string;
    day: string;
    entryId: string;
    returnTime: string;
  }) => {
    if (!onSaveManualVisitReturnTime) return;
    await onSaveManualVisitReturnTime(input);
    setFeedback({
      type: 'ok',
      message: `Jam pulang kunjungan (${input.returnTime} WIB) berhasil disimpan dan tercatat di Kunjungan.`,
    });
  };

  const canManageSelectedAssign =
    liveSelectedItem?.kind === 'assign'
      ? liveSelectedItem.groupedEvents && liveSelectedItem.groupedEvents.length > 1
        ? liveSelectedItem.groupedEvents.every((ev) => canAccountManageAssignEvent(account, ev))
        : canAccountManageAssignEvent(account, liveSelectedItem.event)
      : isAdmin;

  const canRespondToSelectedAssign =
    liveSelectedItem?.kind === 'assign'
      ? canManageSelectedAssign ||
        (liveSelectedItem.groupedEvents && liveSelectedItem.groupedEvents.length > 1
          ? liveSelectedItem.groupedEvents.some((ev) => canUserViewCalendarEvent(ev, account))
          : canUserViewCalendarEvent(liveSelectedItem.event, account))
      : false;

  const canRespondToSelectedVisit =
    liveSelectedItem?.kind === 'visit'
      ? isAdmin ||
        (account.role === liveSelectedItem.visit.roleId &&
          canAccountEditPic(
            account,
            roleConfigs[liveSelectedItem.visit.roleId]?.outlets || [],
            liveSelectedItem.visit.person
          ))
      : false;

  const sameDayOtherVisitsForSelected = useMemo<Array<{ f: string; t: string }>>(() => {
    if (liveSelectedItem?.kind !== 'visit') return [];
    const { visit, occurrenceDate } = liveSelectedItem;
    const targetPicUpper = visit.person.trim().toUpperCase();
    const others: Array<{ f: string; t: string }> = [];

    const dayManual = expandManualVisitsForRange(
      visitWorkspaces,
      roleConfigs,
      occurrenceDate,
      occurrenceDate,
      account,
      'ALL'
    );
    for (const item of dayManual) {
      if (
        item.visit.roleId === visit.roleId &&
        item.visit.person.trim().toUpperCase() === targetPicUpper &&
        item.visit.entryId !== visit.entryId
      ) {
        others.push({ f: item.visit.fromTime, t: item.visit.toTime });
      }
    }

    const dayAssignOccs = expandCalendarEventsForRange(
      events.filter((e) => e.eventType === 'assign' && e.assignStatus !== 'cancelled'),
      occurrenceDate,
      occurrenceDate
    );
    for (const occ of dayAssignOccs) {
      const ev = occ.event;
      const matchesPerson =
        ev.assignScope === 'division'
          ? (ev.assignedDivision || ev.assignedRole) === visit.roleId
          : ev.assignedRole === visit.roleId &&
            (ev.assignedPicUpper || (ev.assignedPic || '').trim().toUpperCase()) === targetPicUpper;
      if (!matchesPerson) continue;
      const eff = getEffectiveAssignResponse(ev, targetPicUpper, occurrenceDate);
      if (eff.status === 'cancelled') continue;
      others.push({ f: ev.startTime, t: eff.returnTime });
    }

    return others;
  }, [liveSelectedItem, visitWorkspaces, roleConfigs, account, events]);

  const displayedAssignCount = useMemo(
    () =>
      canManageAssigns
        ? countGroupedAssignEvents(visibleAssignEvents, roleConfigs)
        : visibleAssignEvents.length,
    [canManageAssigns, visibleAssignEvents, roleConfigs]
  );

  return (
    <div className="flex min-h-[calc(100vh-5.5rem)] flex-1 flex-col gap-3">
      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 overflow-hidden rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300'
          }`}
        >
          <span className="min-w-0 break-words">{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 text-xs font-medium underline"
          >
            Tutup
          </button>
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setCursorDate(today)}
              className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              Hari Ini
            </button>

            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => handleStep(-1)}
                aria-label="Periode sebelumnya"
                className="flex h-[36px] w-9 items-center justify-center rounded-l-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => handleStep(1)}
                aria-label="Periode berikutnya"
                className="flex h-[36px] w-9 items-center justify-center rounded-r-lg border-l border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <h2 className="text-base font-bold capitalize tracking-tight text-slate-900 sm:text-lg dark:text-slate-100">
              {periodHeading}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Checkboxes to toggle Assigned, Kunjungan, Personal, and Cuti visibility on Calendar */}
            <div className="inline-flex min-h-[38px] flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
              <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                <input
                  type="checkbox"
                  checked={showAssigned}
                  onChange={(e) => setShowAssigned(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600 dark:border-slate-600"
                />
                <span>Assigned</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                <input
                  type="checkbox"
                  checked={showVisits}
                  onChange={(e) => setShowVisits(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-600 dark:border-slate-600"
                />
                <span>Kunjungan</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                <input
                  type="checkbox"
                  checked={showPersonal}
                  onChange={(e) => setShowPersonal(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-violet-700 focus:ring-violet-600 dark:border-slate-600"
                />
                <span>Personal</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
                <input
                  type="checkbox"
                  checked={showLeave}
                  onChange={(e) => setShowLeave(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600 focus:ring-amber-600 dark:border-slate-600"
                />
                <span>Cuti / Libur</span>
              </label>
            </div>

            {canManageAssigns && (
              <select
                aria-label="Filter PIC atau Divisi kalender"
                value={adminPicFilter}
                onChange={(e) => setAdminPicFilter(e.target.value)}
                className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="ALL">Semua PIC & Divisi ({assignablePics.length})</option>
                <optgroup label="Assign Divisi">
                  {assignableRoles.map((rId) => (
                    <option key={`DIV|${rId}`} value={`DIV|${rId}`}>
                      Divisi: {getRoleDisplayLabel(rId, roleConfigs)}
                    </option>
                  ))}
                </optgroup>
                {assignableRoles.map((rId) => {
                  const group = assignablePics.filter((p) => p.roleId === rId);
                  if (group.length === 0) return null;
                  return (
                    <optgroup key={rId} label={`PIC · ${getRoleDisplayLabel(rId, roleConfigs)}`}>
                      {group.map((opt) => (
                        <option
                          key={`${opt.roleId}|${opt.picUpper}`}
                          value={`${opt.roleId}|${opt.picUpper}`}
                        >
                          {opt.pic}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            )}

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800">
              {(['month', 'week', 'day'] as CalendarViewMode[]).map((mode) => {
                const active = viewMode === mode;
                const label = mode === 'month' ? 'Bulan' : mode === 'week' ? 'Minggu' : 'Hari';
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      if (mode !== viewMode) {
                        setHasSwitchedViewMode(true);
                      }
                      setViewMode(mode);
                    }}
                    className={`min-h-[30px] rounded-md px-3 py-1 text-xs font-semibold transition-all duration-200 ease-out ${
                      active
                        ? 'bg-blue-700 text-white dark:bg-blue-600'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => openCreateModal(cursorDate, undefined, 'personal')}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-800 transition-colors hover:bg-violet-100 dark:border-violet-800/80 dark:bg-violet-950/60 dark:text-violet-200 dark:hover:bg-violet-900/60"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" />
              <span>Reminder Personal</span>
            </button>

            {canCreateAssigns && !hideAssignToolbarButtons && (
              <>
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0" />
                  <span>Upload Assign</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportAssigns}
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span>Ekspor Assign</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateModal(cursorDate, undefined, 'assign')}
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <UserCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>Buat Assign</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" />
              <span>Assign Ditugaskan (Menunggu Pulang)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" />
              <span>Selesai (Jam Pulang Diisi · +1 Kunjungan)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
              <span>Tidak Jadi Pergi (0 Kunjungan)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-teal-600" />
              <span>Kunjungan</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-violet-600" />
              <span>Reminder Personal</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
              <span>Cuti / Off (Disetujui)</span>
            </span>
          </div>
          <span className="font-mono tabular-nums">
            {displayedAssignCount} assign · {personalReminders.length} reminder ·{' '}
            {approvedLeaves.length} cuti
          </span>
        </div>
      </section>

      <div
        key={viewMode}
        className={`flex min-h-0 flex-1 flex-col ${hasSwitchedViewMode ? 'page-transition-fade' : ''}`}
      >
        <KalenderGridViews
          viewMode={viewMode}
          today={today}
          cursorDate={cursorDate}
          isAdmin={canManageAssigns}
          viewerPicUpper={viewerPicUpper}
          roleConfigs={roleConfigs}
          monthGridDays={monthGridDays}
          weekDays={weekDays}
          itemsByDate={itemsByDate}
          onSelectItem={setSelectedItem}
          onOpenCreateModal={(d, t) => openCreateModal(d, t)}
          onOpenDayOverflowPopup={openDayOverflowPopup}
          onSelectDayView={(dayIso) => {
            setCursorDate(dayIso);
            setHasSwitchedViewMode(true);
            setViewMode('day');
          }}
        />
      </div>

      <KalenderBannerImage
        isAdmin={isAdmin}
        banners={bannerImages}
        roleConfigs={roleConfigs}
        onAddBanner={onAddBannerImage}
        onUpdateBanner={onUpdateBannerImage}
        onDeleteBanner={onDeleteBannerImage}
      />

      {dayPopup && (
        <KalenderDayPopup
          dayPopup={dayPopup}
          today={today}
          isAdmin={canManageAssigns}
          viewerPicUpper={viewerPicUpper}
          roleConfigs={roleConfigs}
          popupItems={itemsByDate.get(dayPopup.date) || []}
          onClose={() => setDayPopup(null)}
          onJumpToDayView={(date) => {
            setDayPopup(null);
            setCursorDate(date);
            setViewMode('day');
          }}
          onSelectItem={(item) => {
            setDayPopup(null);
            setSelectedItem(item);
          }}
          onOpenCreateModal={(date) => openCreateModal(date)}
        />
      )}

      <KalenderDetailModal
        selectedItem={liveSelectedItem}
        isAdmin={canManageSelectedAssign}
        isStrictAdmin={isAdmin}
        viewerPicUpper={viewerPicUpper}
        viewerEmail={(account.email || '').trim().toLowerCase()}
        viewerRole={account.role !== 'admin' ? account.role : undefined}
        roleConfigs={roleConfigs}
        canRespondToAssign={canRespondToSelectedAssign}
        canRespondToVisit={canRespondToSelectedVisit}
        sameDayOtherVisits={sameDayOtherVisitsForSelected}
        confirmDeleteOpen={confirmDeleteOpen}
        deleteBusy={deleteBusy}
        onClose={() => setSelectedItem(null)}
        onEditAssign={openEditAssignModal}
        onEditPersonal={openEditPersonalModal}
        onUpdateAssignResponse={handleUpdateAssignStatus}
        onSaveManualVisitReturnTime={handleSaveManualVisitReturn}
        onOpenConfirmDelete={() => setConfirmDeleteOpen(true)}
        onCancelConfirmDelete={() => setConfirmDeleteOpen(false)}
        onDeleteSingleOccurrence={handleDeleteSingleOccurrence}
        onDeleteSeries={handleDeleteSeries}
      />

      <KalenderFormModal
        open={formOpen}
        isAdmin={canManageAssigns}
        assignableRoles={assignableRoles}
        roleConfigs={roleConfigs}
        mode={formMode}
        editingId={editingId}
        busy={busy}
        formError={formError}
        formTitle={formTitle}
        formTitlePreset={formTitlePreset}
        formDate={formDate}
        formStartTime={formStartTime}
        formNotes={formNotes}
        assignablePics={assignablePics}
        allMasterOutlets={allMasterOutlets}
        formAssignScope={formAssignScope}
        formAssignedDivisions={formAssignedDivisions}
        formAssignedPicKeys={formAssignedPicKeys}
        formAssignedOutlet={formAssignedOutlet}
        formRepeatFreq={formRepeatFreq}
        formRepeatInterval={formRepeatInterval}
        formRepeatWeekdays={formRepeatWeekdays}
        formRepeatEndMode={formRepeatEndMode}
        formRepeatUntil={formRepeatUntil}
        formExcludedDates={formExcludedDates}
        onClose={() => setFormOpen(false)}
        onChangeMode={(nextMode) => {
          setFormMode(nextMode);
          setFormError(null);
          resetRecurrenceState(formDate);
          if (nextMode === 'assign') {
            if (!formTitle.trim()) {
              setFormTitlePreset('STOCK OPNAME');
              setFormTitle('STOCK OPNAME');
            } else {
              setFormTitlePreset(resolveTitlePreset(formTitle));
            }
          }
        }}
        onSubmit={handleSubmitForm}
        onChangeTitle={setFormTitle}
        onChangeTitlePreset={handleChangeTitlePreset}
        onChangeDate={(nextDate) => {
          setFormDate(nextDate);
          if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate) && formRepeatWeekdays.length <= 1) {
            setFormRepeatWeekdays([parseUtcDate(nextDate).getUTCDay()]);
          }
        }}
        onChangeStartTime={setFormStartTime}
        onChangeNotes={setFormNotes}
        onChangeAssignScope={(nextScope) => {
          setFormAssignScope(nextScope);
          setFormError(null);
          if (nextScope === 'pic' && formAssignedPicKeys.length === 0 && assignablePics[0]) {
            setFormAssignedPicKeys([
              `${assignablePics[0].roleId}|${assignablePics[0].picUpper}`,
            ]);
            setFormAssignedOutlet(assignablePics[0].outlets[0] || '');
          }
        }}
        onToggleAssignedDivision={handleToggleAssignedDivision}
        onToggleAllAssignedDivisions={handleToggleAllAssignedDivisions}
        onToggleAssignedPicKey={handleToggleAssignedPicKey}
        onSelectAllAssignedPics={handleSelectAllAssignedPics}
        onClearAssignedPics={handleClearAssignedPics}
        onChangeAssignedOutlet={setFormAssignedOutlet}
        onChangeRepeatFreq={(nextFreq) => {
          setFormRepeatFreq(nextFreq);
          if (
            nextFreq === 'weekly' &&
            formRepeatWeekdays.length === 0 &&
            /^\d{4}-\d{2}-\d{2}$/.test(formDate)
          ) {
            setFormRepeatWeekdays([parseUtcDate(formDate).getUTCDay()]);
          }
        }}
        onChangeRepeatInterval={setFormRepeatInterval}
        onChangeRepeatEndMode={(mode) => {
          setFormRepeatEndMode(mode);
          if (mode === 'until' && !formRepeatUntil) {
            setFormRepeatUntil(formDate);
          }
        }}
        onChangeRepeatUntil={setFormRepeatUntil}
        onToggleRepeatWeekday={toggleRepeatWeekday}
        onRestoreExcludedDates={() => setFormExcludedDates([])}
      />

      {canManageAssigns && (
        <KalenderAssignUploadModal
          open={uploadModalOpen}
          assignablePics={masterUploadPics}
          roleConfigs={roleConfigs}
          allowedRoleIds={assignableRoles}
          onClose={() => setUploadModalOpen(false)}
          onBulkImport={handleBulkImportAssigns}
        />
      )}
    </div>
  );
}
