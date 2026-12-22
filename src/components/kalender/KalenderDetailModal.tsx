import {
  Bell,
  Calendar as CalendarIcon,
  CalendarOff,
  CheckCircle2,
  Clock,
  Edit3,
  MapPin,
  Repeat,
  RotateCcw,
  Trash2,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { formatFriendlyFirestoreError } from '../../firebase';
import {
  CalendarAssignStatus,
  CalendarEvent,
  OperationalRoleId,
  PersonalReminder,
  RoleConfig,
} from '../../types/outlet';
import {
  CALENDAR_TIME_SLOTS,
  DAY_ADJUSTMENT_TYPE_LABELS,
  LEAVE_TYPE_LABELS,
  countWorkingDaysInRange,
  currentWibDateTime,
  fmtDateSlash,
  fmtDateWeekdayLong,
  formatCalendarRecurrenceLabel,
  getEffectiveAssignResponse,
  getPersonList,
  getRoleDisplayLabel,
  validateAssignReturnTimeTiming,
} from '../../utils/outletLogic';
import { ConfirmModal } from '../ConfirmModal';
import { isVisitToSlotLocked } from '../kunjungan/kunjunganUtils';
import {
  CalendarGridItem,
  formatAssignDivisionTargetDetail,
  isAllDivisions,
} from './calendarUtils';

interface KalenderDetailModalProps {
  selectedItem: CalendarGridItem | null;
  isAdmin: boolean;
  isStrictAdmin?: boolean;
  viewerPicUpper: string;
  viewerEmail?: string;
  viewerRole?: OperationalRoleId;
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  canRespondToAssign: boolean;
  canRespondToVisit?: boolean;
  sameDayOtherVisits?: Array<{ f: string; t: string }>;
  confirmDeleteOpen: boolean;
  deleteBusy: boolean;
  onClose: () => void;
  onEditAssign: (event: CalendarEvent, groupedEvents?: CalendarEvent[]) => void;
  onEditPersonal: (reminder: PersonalReminder) => void;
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
  onOpenConfirmDelete: () => void;
  onCancelConfirmDelete: () => void;
  onDeleteSingleOccurrence: () => Promise<void>;
  onDeleteSeries: () => Promise<void>;
}

export function KalenderDetailModal({
  selectedItem,
  isAdmin,
  isStrictAdmin = false,
  viewerPicUpper,
  viewerEmail = '',
  viewerRole,
  roleConfigs,
  canRespondToAssign,
  canRespondToVisit = false,
  sameDayOtherVisits = [],
  confirmDeleteOpen,
  deleteBusy,
  onClose,
  onEditAssign,
  onEditPersonal,
  onUpdateAssignResponse,
  onSaveManualVisitReturnTime,
  onOpenConfirmDelete,
  onCancelConfirmDelete,
  onDeleteSingleOccurrence,
  onDeleteSeries,
}: KalenderDetailModalProps) {
  const [syncedKey, setSyncedKey] = useState('');
  const [selectedAdminEventId, setSelectedAdminEventId] = useState('');
  const [returnTimeInput, setReturnTimeInput] = useState('');
  const [showCancelBox, setShowCancelBox] = useState(false);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [responseBusy, setResponseBusy] = useState(false);
  const [responseError, setResponseError] = useState<string | null>(null);

  const selectedKey = selectedItem?.key || '';
  const groupedAssignEvents: CalendarEvent[] =
    selectedItem?.kind === 'assign'
      ? selectedItem.groupedEvents && selectedItem.groupedEvents.length > 0
        ? selectedItem.groupedEvents
        : [selectedItem.event]
      : [];
  const isMultiPicGroup =
    selectedItem?.kind === 'assign' &&
    selectedItem.event.assignScope !== 'division' &&
    groupedAssignEvents.length > 1;

  const cleanViewerEmail = viewerEmail.trim().toLowerCase();
  const matchesViewerPicEvent = (ev: CalendarEvent): boolean => {
    const evPicUpper = (ev.assignedPicUpper || (ev.assignedPic || '').trim().toUpperCase()).trim();
    const evEmail = (ev.assignedEmail || '').trim().toLowerCase();
    return Boolean(
      (viewerPicUpper && evPicUpper && evPicUpper === viewerPicUpper) ||
      (cleanViewerEmail && evEmail && evEmail === cleanViewerEmail)
    );
  };

  const myAssignedEvent: CalendarEvent | null =
    selectedItem?.kind === 'assign'
      ? selectedItem.event.assignScope === 'division'
        ? viewerRole
          ? groupedAssignEvents.find(
              (ev) => (ev.assignedDivision || ev.assignedRole) === viewerRole
            ) || null
          : null
        : isMultiPicGroup
          ? groupedAssignEvents.find(matchesViewerPicEvent) || null
          : matchesViewerPicEvent(selectedItem.event)
            ? selectedItem.event
            : null
      : null;

  // Non-Admin accounts (including Accounting & custom roles) who are themselves assigned
  // MUST only submit/view their own return time — never overwrite other assigned PICs.
  const isRespondingForSelf = Boolean(!isStrictAdmin && myAssignedEvent);

  const defaultAdminEventId =
    selectedItem?.kind === 'assign' && isAdmin && !isRespondingForSelf && isMultiPicGroup
      ? groupedAssignEvents.find((ev) => {
          const r = getEffectiveAssignResponse(
            ev,
            ev.assignedPicUpper || ev.assignedPic,
            selectedItem.occurrenceDate
          );
          return r.status === 'assigned';
        })?.id || groupedAssignEvents[0]?.id || ''
      : '';

  const effectiveAdminEventId =
    isAdmin && !isRespondingForSelf && isMultiPicGroup
      ? selectedAdminEventId === 'ALL' ||
        groupedAssignEvents.some((ev) => ev.id === selectedAdminEventId)
        ? selectedAdminEventId
        : defaultAdminEventId
      : '';

  const viewerTargetAssignEvent: CalendarEvent | null =
    selectedItem?.kind === 'assign'
      ? isRespondingForSelf && myAssignedEvent
        ? myAssignedEvent
        : isAdmin && isMultiPicGroup && effectiveAdminEventId && effectiveAdminEventId !== 'ALL'
          ? groupedAssignEvents.find((ev) => ev.id === effectiveAdminEventId) || selectedItem.event
          : selectedItem.event
      : null;

  const effectiveResp =
    selectedItem?.kind === 'assign' && viewerTargetAssignEvent
      ? isRespondingForSelf
        ? getEffectiveAssignResponse(
            viewerTargetAssignEvent,
            viewerPicUpper,
            selectedItem.occurrenceDate
          )
        : isAdmin && isMultiPicGroup && effectiveAdminEventId === 'ALL'
          ? (() => {
              const resps = groupedAssignEvents.map((ev) =>
                getEffectiveAssignResponse(
                  ev,
                  ev.assignedPicUpper || ev.assignedPic,
                  selectedItem.occurrenceDate
                )
              );
              if (resps.every((r) => r.status === 'completed')) {
                return resps[0];
              }
              if (resps.every((r) => r.status === 'cancelled')) {
                return resps[0];
              }
              return {
                status: 'assigned' as CalendarAssignStatus,
                returnTime: '',
                cancelReason: '',
              };
            })()
          : getEffectiveAssignResponse(
              viewerTargetAssignEvent,
              isMultiPicGroup
                ? viewerTargetAssignEvent.assignedPicUpper || viewerTargetAssignEvent.assignedPic
                : isAdmin
                  ? undefined
                  : viewerPicUpper,
              selectedItem.occurrenceDate
            )
      : null;
  const initialReturnTime =
    selectedItem?.kind === 'visit'
      ? selectedItem.visit.toTime || ''
      : effectiveResp?.returnTime || '';
  const initialCancelReason = effectiveResp?.cancelReason || '';

  if (syncedKey !== selectedKey) {
    setSyncedKey(selectedKey);
    setSelectedAdminEventId(defaultAdminEventId);
    setReturnTimeInput(initialReturnTime);
    setCancelReasonInput(initialCancelReason);
    setShowCancelBox(false);
    setResponseError(null);
  }

  if (!selectedItem) return null;

  const isLeave = selectedItem.kind === 'leave';
  const leaveItem = isLeave ? selectedItem.leave : null;
  const isAdjustment = selectedItem.kind === 'adjustment';
  const adjustmentItem = isAdjustment ? selectedItem.adjustment : null;
  const adjustmentRoles = isAdjustment ? selectedItem.roleIds : [];
  const adjustmentWorkingDays = adjustmentItem
    ? countWorkingDaysInRange(adjustmentItem.dateFrom, adjustmentItem.dateTo)
    : 0;
  const isHolidayAdjustment =
    isAdjustment &&
    adjustmentItem !== null &&
    (adjustmentItem.type === 'cuti_bersama' || adjustmentItem.type === 'libur_nasional');
  const isAssign = selectedItem.kind === 'assign';
  const assignEvent = isAssign ? selectedItem.event : null;
  const isDivisionAssign = assignEvent?.assignScope === 'division';
  const divisionRoleKey = assignEvent?.assignedDivision || assignEvent?.assignedRole;
  const groupedDivisions: OperationalRoleId[] =
    selectedItem.kind === 'assign' && isDivisionAssign
      ? selectedItem.groupedDivisions && selectedItem.groupedDivisions.length > 0
        ? selectedItem.groupedDivisions
        : divisionRoleKey
          ? [divisionRoleKey]
          : []
      : [];
  const isAllDivisionsGroup =
    isDivisionAssign && isAllDivisions(groupedDivisions, roleConfigs);
  const isVisit = selectedItem.kind === 'visit';
  const visitItem = isVisit ? selectedItem.visit : null;
  const personalReminder = selectedItem.kind === 'personal' ? selectedItem.reminder : null;
  const assignStatus: CalendarAssignStatus = effectiveResp?.status || 'assigned';
  const effectiveReturnTime = effectiveResp?.returnTime || '';
  const effectiveCancelReason = effectiveResp?.cancelReason || '';
  const canEditOrDelete = isLeave || isAdjustment || isVisit ? false : isAssign ? isAdmin : true;
  const divisionResponseEntries = isDivisionAssign
    ? (() => {
        const rows: Array<{
          rowKey: string;
          picName: string;
          divisionLabel: string;
          resp: NonNullable<CalendarEvent['picResponses']>[string];
        }> = [];
        const seen = new Set<string>();
        for (const ev of groupedAssignEvents) {
          const evRole = (ev.assignedDivision || ev.assignedRole) as
            | OperationalRoleId
            | undefined;
          const divLabel = evRole ? getRoleDisplayLabel(evRole, roleConfigs) : '';
          for (const [key, resp] of Object.entries(ev.picResponses || {})) {
            const matchesOcc = !selectedItem.isRecurring
              ? !key.includes('|')
              : key.endsWith(`|${selectedItem.occurrenceDate}`) ||
                (selectedItem.occurrenceDate === ev.date && !key.includes('|'));
            if (!matchesOcc) continue;
            const picName = key.split('|')[0] || key;
            const dedupeKey = `${evRole || ''}|${picName}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);
            rows.push({
              rowKey: dedupeKey,
              picName,
              divisionLabel: divLabel,
              resp,
            });
          }
        }
        return rows.sort((a, b) => a.picName.localeCompare(b.picName));
      })()
    : [];

  const divisionCompanionEntries =
    isDivisionAssign && !isAdmin
      ? (() => {
          const rows: Array<{
            rowKey: string;
            picName: string;
            divisionLabel: string;
            resp: NonNullable<CalendarEvent['picResponses']>[string];
          }> = [];
          const seen = new Set<string>();
          for (const row of divisionResponseEntries) {
            seen.add(row.rowKey);
            rows.push(row);
          }
          for (const ev of groupedAssignEvents) {
            const evRole = (ev.assignedDivision || ev.assignedRole) as
              | OperationalRoleId
              | undefined;
            if (!evRole) continue;
            const divLabel = getRoleDisplayLabel(evRole, roleConfigs);
            const divPics = getPersonList(roleConfigs?.[evRole]?.outlets || []);
            for (const pic of divPics) {
              const picUpper = pic.trim().toUpperCase();
              if (!picUpper) continue;
              const dedupeKey = `${evRole}|${picUpper}`;
              if (seen.has(dedupeKey)) continue;
              seen.add(dedupeKey);
              rows.push({
                rowKey: dedupeKey,
                picName: picUpper,
                divisionLabel: divLabel,
                resp: getEffectiveAssignResponse(ev, picUpper, selectedItem.occurrenceDate),
              });
            }
          }
          return rows.sort((a, b) => a.picName.localeCompare(b.picName));
        })()
      : [];

  const multiPicResponseEntries = isMultiPicGroup
    ? groupedAssignEvents.map((ev) => {
        const picName = (
          (ev.assignedPic || '').trim() ||
          (ev.assignedPicUpper || '').trim()
        ).toUpperCase();
        const evRole = (ev.assignedRole || 'stock_accounting') as OperationalRoleId;
        const divisionLabel = getRoleDisplayLabel(evRole, roleConfigs);
        const resp = getEffectiveAssignResponse(ev, picName, selectedItem.occurrenceDate);
        return {
          rowKey: ev.id,
          picName,
          divisionLabel,
          resp,
        };
      })
    : [];

  const selectedTargetPicLabel =
    viewerTargetAssignEvent
      ? (
          (viewerTargetAssignEvent.assignedPic || '').trim() ||
          (viewerTargetAssignEvent.assignedPicUpper || '').trim()
        ).toUpperCase()
      : '';

  const handleSelectAdminTargetEvent = (nextId: string) => {
    setSelectedAdminEventId(nextId);
    setResponseError(null);
    setShowCancelBox(false);
    if (nextId === 'ALL') {
      setReturnTimeInput('');
      setCancelReasonInput('');
      return;
    }
    const target = groupedAssignEvents.find((ev) => ev.id === nextId);
    if (target) {
      const r = getEffectiveAssignResponse(
        target,
        target.assignedPicUpper || target.assignedPic,
        selectedItem.occurrenceDate
      );
      setReturnTimeInput(r.returnTime || '');
      setCancelReasonInput(r.cancelReason || '');
    }
  };

  const handleSaveReturnTime = async () => {
    const targetEvent = viewerTargetAssignEvent || assignEvent;
    if (!targetEvent) return;
    setResponseError(null);
    const trimmed = returnTimeInput.trim();
    const timingErr = validateAssignReturnTimeTiming({
      assignDate: selectedItem.occurrenceDate,
      startTime: selectedItem.startTime,
      returnTime: trimmed,
      isAdmin: isAdmin && !isRespondingForSelf,
    });
    if (timingErr) {
      setResponseError(timingErr);
      return;
    }
    setResponseBusy(true);
    try {
      const targetEvents = isRespondingForSelf
        ? [targetEvent]
        : isAdmin && isMultiPicGroup && effectiveAdminEventId === 'ALL'
          ? groupedAssignEvents
          : [targetEvent];
      for (const ev of targetEvents) {
        await onUpdateAssignResponse(ev.id, {
          assignStatus: 'completed',
          returnTime: trimmed,
          cancelReason: '',
          occurrenceDate: selectedItem.occurrenceDate,
          ...(isDivisionAssign && (isRespondingForSelf || !isAdmin)
            ? { targetPic: viewerPicUpper }
            : {}),
        });
      }
      onClose();
    } catch (err) {
      setResponseError(formatFriendlyFirestoreError(err, 'Gagal menyimpan jam pulang.'));
    } finally {
      setResponseBusy(false);
    }
  };

  const handleConfirmNotGoing = async () => {
    if (!assignEvent) return;
    setResponseError(null);
    setResponseBusy(true);
    try {
      const targetEvents = isRespondingForSelf
        ? [viewerTargetAssignEvent || assignEvent]
        : isAdmin && isDivisionAssign
          ? groupedAssignEvents
          : isAdmin && isMultiPicGroup && effectiveAdminEventId === 'ALL'
            ? groupedAssignEvents
            : [viewerTargetAssignEvent || assignEvent];
      for (const ev of targetEvents) {
        await onUpdateAssignResponse(ev.id, {
          assignStatus: 'cancelled',
          returnTime: '',
          cancelReason: cancelReasonInput.trim(),
          occurrenceDate: selectedItem.occurrenceDate,
          ...(isDivisionAssign
            ? isAdmin && !isRespondingForSelf
              ? { forceGlobal: true }
              : { targetPic: viewerPicUpper }
            : {}),
        });
      }
      onClose();
    } catch (err) {
      setResponseError(formatFriendlyFirestoreError(err, 'Gagal membatalkan penugasan.'));
    } finally {
      setResponseBusy(false);
    }
  };

  const handleSaveVisitReturnTime = async () => {
    if (!visitItem || !onSaveManualVisitReturnTime) return;
    setResponseError(null);
    const trimmed = returnTimeInput.trim();
    const timingErr = validateAssignReturnTimeTiming({
      assignDate: selectedItem.occurrenceDate,
      startTime: visitItem.fromTime,
      returnTime: trimmed,
      isAdmin: isStrictAdmin,
    });
    if (timingErr) {
      setResponseError(timingErr);
      return;
    }
    if (isVisitToSlotLocked(trimmed, visitItem.fromTime, sameDayOtherVisits)) {
      setResponseError(
        `Jam pulang ${trimmed} WIB bentrok dengan jadwal kunjungan lain pada tanggal ini.`
      );
      return;
    }
    setResponseBusy(true);
    try {
      await onSaveManualVisitReturnTime({
        roleId: visitItem.roleId,
        person: visitItem.person,
        day: selectedItem.occurrenceDate,
        entryId: visitItem.entryId,
        returnTime: trimmed,
      });
      onClose();
    } catch (err) {
      setResponseError(formatFriendlyFirestoreError(err, 'Gagal menyimpan jam pulang kunjungan.'));
    } finally {
      setResponseBusy(false);
    }
  };

  const handleReactivateAssign = async () => {
    if (!assignEvent || !isAdmin) return;
    setResponseError(null);
    setResponseBusy(true);
    try {
      const targetEvents = isRespondingForSelf
        ? [viewerTargetAssignEvent || assignEvent]
        : isDivisionAssign
          ? groupedAssignEvents
          : isMultiPicGroup && effectiveAdminEventId === 'ALL'
            ? groupedAssignEvents
            : [viewerTargetAssignEvent || assignEvent];
      for (const ev of targetEvents) {
        await onUpdateAssignResponse(ev.id, {
          assignStatus: 'assigned',
          returnTime: '',
          cancelReason: '',
          occurrenceDate: selectedItem.occurrenceDate,
          ...(isDivisionAssign
            ? isRespondingForSelf
              ? { targetPic: viewerPicUpper }
              : { forceGlobal: true }
            : {}),
        });
      }
      onClose();
    } catch (err) {
      setResponseError(formatFriendlyFirestoreError(err, 'Gagal mengaktifkan kembali assign.'));
    } finally {
      setResponseBusy(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-detail-title"
        onClick={onClose}
      >
        <div
          className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div className="min-w-0">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                {isAdjustment && adjustmentItem ? (
                  <>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        isHolidayAdjustment
                          ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                          : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                      }`}
                    >
                      <CalendarOff className="h-3 w-3" />
                      {DAY_ADJUSTMENT_TYPE_LABELS[adjustmentItem.type] || 'Adjustment Hari Kerja'}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      -{adjustmentWorkingDays} Hari Efektif KPI
                    </span>
                  </>
                ) : isLeave && leaveItem ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                      <CalendarOff className="h-3 w-3" />
                      {LEAVE_TYPE_LABELS[leaveItem.leaveType] || 'Cuti / Off'}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Disetujui · -{leaveItem.workingDaysCount} Hari Efektif KPI
                    </span>
                  </>
                ) : isAssign ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                      {isDivisionAssign ? (
                        <Users className="h-3 w-3" />
                      ) : (
                        <UserCheck className="h-3 w-3" />
                      )}
                      {isAllDivisionsGroup
                        ? 'Assign Semua Divisi'
                        : groupedDivisions.length > 1
                          ? 'Assign Multi Divisi'
                          : isDivisionAssign
                            ? 'Assign Divisi'
                            : isMultiPicGroup
                              ? `Assign Multi PIC (${groupedAssignEvents.length} Orang)`
                              : 'Assign PIC'}
                    </span>
                    {assignStatus === 'completed' ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Selesai · Pulang {effectiveReturnTime} (+1 Kunjungan)
                      </span>
                    ) : assignStatus === 'cancelled' ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                        <XCircle className="h-3 w-3" />
                        Tidak Jadi Pergi (0 Kunjungan)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                        Ditugaskan (Menunggu Jam Pulang)
                      </span>
                    )}
                  </>
                ) : isVisit && visitItem ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                      <MapPin className="h-3 w-3" />
                      Kunjungan Lapangan
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {getRoleDisplayLabel(visitItem.roleId, roleConfigs)}
                    </span>
                    {visitItem.toTime ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Selesai · Pulang {visitItem.toTime}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                        Belum Input Jam Pulang
                      </span>
                    )}
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-800 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300">
                    <Bell className="h-3 w-3" />
                    Reminder Personal
                  </span>
                )}
              </div>
              <h3
                id="event-detail-title"
                className={`text-lg font-bold text-slate-900 dark:text-slate-100 ${
                  isAssign && assignStatus === 'cancelled' ? 'line-through opacity-75' : ''
                }`}
              >
                {selectedItem.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup detail"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 space-y-3 text-sm">
            {isAdjustment && adjustmentItem ? (
              <>
                {adjustmentItem.scope === 'person' ? (
                  <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                    <UserCheck
                      className={`h-4 w-4 shrink-0 ${
                        isHolidayAdjustment
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    />
                    <div>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Personil (PIC):{' '}
                      </span>
                      <span className="font-semibold">{adjustmentItem.pic || '—'}</span>
                    </div>
                  </div>
                ) : null}

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <Users
                    className={`h-4 w-4 shrink-0 ${
                      isHolidayAdjustment
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Berlaku Untuk:{' '}
                    </span>
                    <span className="font-semibold">
                      {adjustmentItem.scope === 'all'
                        ? 'Semua Divisi (All Divisi)'
                        : adjustmentRoles.length > 0
                          ? adjustmentRoles
                              .map((r) => getRoleDisplayLabel(r, roleConfigs))
                              .join(', ')
                          : 'Divisi Terkait'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <CalendarIcon
                    className={`h-4 w-4 shrink-0 ${
                      isHolidayAdjustment
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Periode: </span>
                    <span className="font-semibold">
                      {adjustmentItem.dateFrom === adjustmentItem.dateTo
                        ? fmtDateWeekdayLong(adjustmentItem.dateFrom)
                        : `${fmtDateSlash(adjustmentItem.dateFrom)} – ${fmtDateSlash(adjustmentItem.dateTo)}`}
                    </span>
                    <span
                      className={`ml-1.5 font-mono text-xs ${
                        isHolidayAdjustment
                          ? 'text-rose-800 dark:text-rose-300'
                          : 'text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      (-{adjustmentWorkingDays} hari kerja efektif KPI)
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Keterangan
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                    {adjustmentItem.note || 'Tidak ada keterangan.'}
                  </p>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Adjustment hari kerja dikelola melalui menu{' '}
                  <span className="font-semibold">Master → 6. Adjustment Hari Kerja</span>.
                </p>
              </>
            ) : isLeave && leaveItem ? (
              <>
                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <UserCheck className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Personil (PIC): </span>
                    <span className="font-semibold">{leaveItem.requesterPic}</span>
                    {leaveItem.requesterName &&
                      leaveItem.requesterName.toUpperCase() !== leaveItem.requesterPic.toUpperCase() && (
                        <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">
                          ({leaveItem.requesterName})
                        </span>
                      )}
                  </div>
                </div>

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <Users className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Divisi: </span>
                    <span className="font-semibold">
                      {getRoleDisplayLabel(leaveItem.requesterRole, roleConfigs)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <CalendarIcon className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Periode Cuti / Off: </span>
                    <span className="font-semibold">
                      {leaveItem.dateFrom === leaveItem.dateTo
                        ? fmtDateWeekdayLong(leaveItem.dateFrom)
                        : `${fmtDateSlash(leaveItem.dateFrom)} – ${fmtDateSlash(leaveItem.dateTo)}`}
                    </span>
                    <span className="ml-1.5 font-mono text-xs text-amber-800 dark:text-amber-300">
                      ({leaveItem.workingDaysCount} hari kerja)
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Alasan / Keterangan
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                    {leaveItem.reason || 'Tidak ada keterangan.'}
                  </p>
                </div>

                {(leaveItem.reviewedByName || leaveItem.reviewedByEmail) && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200">
                    <div>
                      <span className="font-semibold">Disetujui oleh: </span>
                      <span>
                        {leaveItem.reviewedByName || leaveItem.reviewedByEmail}
                        {leaveItem.reviewedByEmail ? ` (${leaveItem.reviewedByEmail})` : ''}
                      </span>
                    </div>
                    {leaveItem.reviewNote && (
                      <div className="mt-1">
                        <span className="font-semibold">Catatan Approval: </span>
                        <span>{leaveItem.reviewNote}</span>
                      </div>
                    )}
                  </div>
                )}

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Pengajuan dan status Cuti / Off dikelola melalui menu <span className="font-semibold">Cuti / Off</span>.
                </p>
              </>
            ) : isVisit && visitItem ? (
              <>
                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <UserCheck className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Personil (PIC): </span>
                    <span className="font-semibold">{visitItem.person}</span>
                    <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">
                      ({getRoleDisplayLabel(visitItem.roleId, roleConfigs)})
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <MapPin className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Outlet: </span>
                    <span className="font-mono font-semibold">{visitItem.outlet || '—'}</span>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <CalendarIcon className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Tanggal: </span>
                    <span className="font-semibold">
                      {fmtDateWeekdayLong(selectedItem.occurrenceDate)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <Clock className="h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Jam Pergi: </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {visitItem.fromTime} WIB
                    </span>
                    {visitItem.toTime ? (
                      <span className="ml-2 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        → Pulang {visitItem.toTime} WIB
                      </span>
                    ) : (
                      <span className="ml-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                        · Belum input jam pulang
                      </span>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Keterangan Kunjungan
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                    {visitItem.note || 'Tidak ada keterangan.'}
                  </p>
                </div>

                {canRespondToVisit && onSaveManualVisitReturnTime && (
                  <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 dark:border-teal-900/60 dark:bg-teal-950/25">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Laporan Kepulangan Kunjungan
                    </div>

                    {responseError && (
                      <div className="mt-2 overflow-hidden break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium leading-relaxed text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                        {responseError}
                      </div>
                    )}

                    {visitItem.toTime && !isAdmin ? (
                      <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <div>
                          <div className="font-semibold">
                            Jam pulang sudah tercatat:{' '}
                            <span className="font-mono">{visitItem.toTime} WIB</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-emerald-700/90 dark:text-emerald-300/80">
                            Data kepulangan sudah dikunci (Mode View). Hubungi Admin jika perlu
                            perubahan.
                          </div>
                        </div>
                      </div>
                    ) : (
                      (() => {
                        const nowWib = currentWibDateTime();
                        const isFutureDateForUser =
                          !isAdmin && selectedItem.occurrenceDate > nowWib.dateIso;
                        const isTodayForUser =
                          !isAdmin && selectedItem.occurrenceDate === nowWib.dateIso;
                        const isBeforeDepartureToday =
                          isTodayForUser && nowWib.timeHm < visitItem.fromTime;

                        if (isFutureDateForUser) {
                          return (
                            <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                              Jam pulang belum dapat diisi karena tanggal kunjungan (
                              <span className="font-mono font-semibold">
                                {fmtDateSlash(selectedItem.occurrenceDate)}
                              </span>
                              ) masih di masa depan.
                            </div>
                          );
                        }

                        return (
                          <div className="mt-3 space-y-1.5">
                            <div className="flex flex-wrap items-end gap-2.5">
                              <div className="min-w-[170px] flex-1">
                                <label
                                  htmlFor="visit-return-time"
                                  className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                                >
                                  Jam Pulang Kunjungan (08:00 – 19:00 WIB)
                                </label>
                                <select
                                  id="visit-return-time"
                                  disabled={isBeforeDepartureToday}
                                  value={returnTimeInput}
                                  onChange={(e) => setReturnTimeInput(e.target.value)}
                                  className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                                >
                                  <option value="">Pilih jam pulang...</option>
                                  {returnTimeInput &&
                                    !CALENDAR_TIME_SLOTS.includes(returnTimeInput) && (
                                      <option value={returnTimeInput}>{returnTimeInput} WIB</option>
                                    )}
                                  {CALENDAR_TIME_SLOTS.map((slot) => {
                                    const isBeforeStart = slot < visitItem.fromTime;
                                    const isFutureSlot = isTodayForUser && slot > nowWib.timeHm;
                                    const isOverlapLocked =
                                      !isBeforeStart &&
                                      !isFutureSlot &&
                                      isVisitToSlotLocked(
                                        slot,
                                        visitItem.fromTime,
                                        sameDayOtherVisits
                                      );
                                    const slotDisabled =
                                      isBeforeStart || isFutureSlot || isOverlapLocked;
                                    return (
                                      <option key={slot} value={slot} disabled={slotDisabled}>
                                        {slot} WIB
                                        {isBeforeStart
                                          ? ' (sebelum jam pergi)'
                                          : isFutureSlot
                                            ? ` (belum lewat · sekarang ${nowWib.timeHm} WIB)`
                                            : isOverlapLocked
                                              ? ' (bentrok jadwal lain)'
                                              : ''}
                                      </option>
                                    );
                                  })}
                                </select>
                              </div>
                              <button
                                type="button"
                                disabled={responseBusy || isBeforeDepartureToday || !returnTimeInput}
                                onClick={handleSaveVisitReturnTime}
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>{responseBusy ? 'Menyimpan...' : 'Simpan Jam Pulang'}</span>
                              </button>
                            </div>
                            {isBeforeDepartureToday && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                Jam pulang baru dapat diinput setelah jam pergi ({visitItem.fromTime}{' '}
                                WIB). Waktu saat ini: {nowWib.timeHm} WIB.
                              </p>
                            )}
                          </div>
                        );
                      })()
                    )}
                  </div>
                )}

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Data kunjungan manual juga dapat dilihat dan dikelola melalui menu{' '}
                  <span className="font-semibold">Kunjungan</span>.
                </p>
              </>
            ) : (
              <>
                {isAssign && assignEvent && (
                  <>
                    <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                      {isDivisionAssign ? (
                        <Users className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                      ) : (
                        <UserCheck className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                      )}
                      <div>
                        {isDivisionAssign ? (
                          <>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              Divisi Tujuan:{' '}
                            </span>
                            <span className="font-semibold">
                              {formatAssignDivisionTargetDetail(groupedDivisions, roleConfigs)}
                            </span>
                            <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">
                              {isAllDivisionsGroup
                                ? '(Semua akun di seluruh divisi)'
                                : '(Semua akun divisi)'}
                            </span>
                          </>
                        ) : isMultiPicGroup ? (
                          <>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              PIC Tujuan ({groupedAssignEvents.length} Orang):{' '}
                            </span>
                            <span className="font-semibold">
                              {multiPicResponseEntries.map((e) => e.picName).join(', ')}
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="text-xs text-slate-500 dark:text-slate-400">PIC Tujuan: </span>
                            <span className="font-semibold">{assignEvent.assignedPic || '—'}</span>
                            {assignEvent.assignedRole && (
                              <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">
                                ({getRoleDisplayLabel(assignEvent.assignedRole, roleConfigs)})
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {assignEvent.assignedOutlet && (
                      <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                        <MapPin className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                        <div>
                          <span className="text-xs text-slate-500 dark:text-slate-400">Outlet: </span>
                          <span className="font-mono font-semibold">{assignEvent.assignedOutlet}</span>
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <CalendarIcon className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Tanggal: </span>
                    <span className="font-semibold">
                      {fmtDateWeekdayLong(selectedItem.occurrenceDate)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-slate-700 dark:text-slate-200">
                  <Clock className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {isAssign ? 'Jam Berangkat: ' : 'Jam Reminder: '}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {selectedItem.startTime} WIB
                    </span>
                    {isAssign && effectiveReturnTime && assignStatus !== 'cancelled' && (
                      <span className="ml-2 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        → Pulang {effectiveReturnTime} WIB
                      </span>
                    )}
                  </div>
                </div>

                {selectedItem.isRecurring && (assignEvent || personalReminder) && (
                  <div className="flex items-start gap-3 text-slate-700 dark:text-slate-200">
                    <Repeat
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        isAssign
                          ? 'text-blue-700 dark:text-blue-400'
                          : 'text-violet-700 dark:text-violet-400'
                      }`}
                    />
                    <div>
                      <span className="text-xs text-slate-500 dark:text-slate-400">Pengulangan: </span>
                      <span className="font-semibold">
                        {formatCalendarRecurrenceLabel((assignEvent || personalReminder)!)}
                      </span>
                      {selectedItem.occurrenceDate !== (assignEvent || personalReminder)!.date && (
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          Mulai seri: {fmtDateSlash((assignEvent || personalReminder)!.date)}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Catatan
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                    {(isAssign ? assignEvent?.notes : personalReminder?.notes) || 'Tidak ada catatan.'}
                  </p>
                </div>
              </>
            )}

            {isAssign && assignEvent && assignStatus === 'cancelled' && effectiveCancelReason && (
              <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                <span className="font-semibold">Alasan tidak jadi pergi: </span>
                {effectiveCancelReason}
              </div>
            )}

            {isAssign &&
              ((isAdmin && isDivisionAssign && divisionResponseEntries.length > 0) ||
                (!isAdmin && isDivisionAssign && divisionCompanionEntries.length > 1) ||
                (isMultiPicGroup && multiPicResponseEntries.length > 0)) && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {isAdmin
                      ? `Status Laporan Per PIC (${
                          isDivisionAssign
                            ? divisionResponseEntries.length
                            : multiPicResponseEntries.length
                        })`
                      : `Pergi Bersama (${
                          isDivisionAssign
                            ? divisionCompanionEntries.length
                            : multiPicResponseEntries.length
                        } Orang)`}
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {(isDivisionAssign
                      ? isAdmin
                        ? divisionResponseEntries
                        : divisionCompanionEntries
                      : multiPicResponseEntries
                    ).map(({ rowKey, picName, divisionLabel, resp }) => {
                      const isSelfRow =
                        (!isAdmin || isRespondingForSelf) &&
                        Boolean(viewerPicUpper) &&
                        picName.trim().toUpperCase() === viewerPicUpper;
                      return (
                        <div
                          key={rowKey}
                          className="flex items-center justify-between gap-2 rounded-md border border-slate-200/80 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                        >
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {picName}
                            {isSelfRow && (
                              <span className="ml-1 text-[10px] font-semibold text-blue-700 dark:text-blue-400">
                                (Anda)
                              </span>
                            )}
                            {divisionLabel && (
                              <span className="ml-1.5 text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                ({divisionLabel})
                              </span>
                            )}
                          </span>
                          {resp.status === 'completed' ? (
                            <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              Selesai · Pulang {resp.returnTime} WIB (+1)
                            </span>
                          ) : resp.status === 'cancelled' ? (
                            <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                              Tidak Jadi Pergi (0){resp.cancelReason ? ` · ${resp.cancelReason}` : ''}
                            </span>
                          ) : (
                            <span className="text-[11px] text-amber-700 dark:text-amber-400">
                              Ditugaskan (Menunggu Pulang)
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

            {isAssign && assignEvent && canRespondToAssign && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 dark:border-blue-900/60 dark:bg-blue-950/25">
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  {isRespondingForSelf
                    ? `Laporan Kepulangan / Kehadiran Anda${viewerPicUpper ? ` (${viewerPicUpper})` : ''}`
                    : isDivisionAssign && isAdmin
                      ? 'Kontrol Status Assign Divisi'
                      : 'Laporan Kepulangan / Kehadiran Assign'}
                </div>

                {isAdmin && !isRespondingForSelf && isMultiPicGroup && (
                  <div className="mt-2.5">
                    <label
                      htmlFor="admin-target-pic-select"
                      className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                    >
                      Pilih PIC yang Diinput
                    </label>
                    <select
                      id="admin-target-pic-select"
                      value={effectiveAdminEventId}
                      onChange={(e) => handleSelectAdminTargetEvent(e.target.value)}
                      className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {multiPicResponseEntries.map(({ rowKey, picName, divisionLabel, resp }) => (
                        <option key={rowKey} value={rowKey}>
                          {picName}
                          {divisionLabel ? ` (${divisionLabel})` : ''} —{' '}
                          {resp.status === 'completed'
                            ? `Pulang ${resp.returnTime} WIB`
                            : resp.status === 'cancelled'
                              ? 'Tidak Jadi Pergi'
                              : 'Menunggu Pulang'}
                        </option>
                      ))}
                      <option value="ALL">
                        Semua PIC ({groupedAssignEvents.length} Orang sekaligus)
                      </option>
                    </select>
                  </div>
                )}

                {responseError && (
                  <div className="mt-2 overflow-hidden break-words rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium leading-relaxed text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                    {responseError}
                  </div>
                )}

                {assignStatus === 'cancelled' ? (
                  <div className="mt-2 space-y-2.5">
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Penugasan ini dibatalkan (tidak jadi pergi), sehingga tidak menambah kunjungan (0 kunjungan).
                    </p>
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={responseBusy}
                        onClick={handleReactivateAssign}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-50 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-blue-950/60"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Aktifkan Kembali Assign</span>
                      </button>
                    )}
                  </div>
                ) : assignStatus === 'completed' && (!isAdmin || isRespondingForSelf) ? (
                  <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div>
                      <div className="font-semibold">
                        Jam pulang Anda sudah tercatat: <span className="font-mono">{effectiveReturnTime} WIB</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-emerald-700/90 dark:text-emerald-300/80">
                        Data kepulangan sudah dikunci (Mode View). Hubungi Admin jika perlu perubahan.
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 space-y-3">
                    {(!isDivisionAssign || isRespondingForSelf || !isAdmin) && (() => {
                      const nowWib = currentWibDateTime();
                      const enforceUserTimeRules = !isAdmin || isRespondingForSelf;
                      const isFutureDateForUser =
                        enforceUserTimeRules && selectedItem.occurrenceDate > nowWib.dateIso;
                      const isTodayForUser =
                        enforceUserTimeRules && selectedItem.occurrenceDate === nowWib.dateIso;
                      const isBeforeDepartureToday =
                        isTodayForUser && nowWib.timeHm < selectedItem.startTime;

                      if (isFutureDateForUser) {
                        return (
                          <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                            Jam pulang belum dapat diisi karena tanggal penugasan (
                            <span className="font-mono font-semibold">
                              {fmtDateSlash(selectedItem.occurrenceDate)}
                            </span>
                            ) masih di masa depan.
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-end gap-2.5">
                            <div className="min-w-[170px] flex-1">
                              <label
                                htmlFor="assign-return-time"
                                className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                              >
                                Jam Pulang dari Assign (08:00 – 19:00 WIB)
                              </label>
                              <select
                                id="assign-return-time"
                                disabled={isBeforeDepartureToday}
                                value={returnTimeInput}
                                onChange={(e) => setReturnTimeInput(e.target.value)}
                                className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                              >
                                <option value="">Pilih jam pulang...</option>
                                {returnTimeInput && !CALENDAR_TIME_SLOTS.includes(returnTimeInput) && (
                                  <option value={returnTimeInput}>{returnTimeInput} WIB</option>
                                )}
                                {CALENDAR_TIME_SLOTS.map((slot) => {
                                  const isBeforeStart = slot < selectedItem.startTime;
                                  const isFutureSlot = isTodayForUser && slot > nowWib.timeHm;
                                  const slotDisabled = isBeforeStart || isFutureSlot;
                                  return (
                                    <option key={slot} value={slot} disabled={slotDisabled}>
                                      {slot} WIB
                                      {isBeforeStart
                                        ? ' (sebelum jam berangkat)'
                                        : isFutureSlot
                                          ? ` (belum lewat · sekarang ${nowWib.timeHm} WIB)`
                                          : ''}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                            <button
                              type="button"
                              disabled={responseBusy || isBeforeDepartureToday}
                              onClick={handleSaveReturnTime}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>{responseBusy ? 'Menyimpan...' : 'Simpan Jam Pulang'}</span>
                            </button>
                          </div>
                          {isBeforeDepartureToday && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300">
                              Jam pulang baru dapat diinput setelah jam berangkat ({selectedItem.startTime} WIB). Waktu saat ini: {nowWib.timeHm} WIB.
                            </p>
                          )}
                        </div>
                      );
                    })()}

                    {!showCancelBox ? (
                      <div
                        className={
                          !isDivisionAssign || isRespondingForSelf || !isAdmin
                            ? 'border-t border-blue-200/70 pt-2.5 dark:border-blue-900/50'
                            : ''
                        }
                      >
                        <button
                          type="button"
                          disabled={responseBusy}
                          onClick={() => setShowCancelBox(true)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 hover:underline dark:text-rose-400"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>
                            {isRespondingForSelf
                              ? 'Tidak Jadi Pergi (Batalkan Kunjungan Anda = 0)'
                              : isDivisionAssign && isAdmin
                                ? isAllDivisionsGroup
                                  ? 'Batalkan Assign Semua Divisi Ini (0 Kunjungan)'
                                  : 'Batalkan Assign Divisi Ini (0 Kunjungan)'
                                : isMultiPicGroup &&
                                    isAdmin &&
                                    effectiveAdminEventId !== 'ALL' &&
                                    selectedTargetPicLabel
                                  ? `Tidak Jadi Pergi untuk ${selectedTargetPicLabel} (0 Kunjungan)`
                                  : 'Tidak Jadi Pergi (Batalkan Kunjungan = 0)'}
                          </span>
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2 rounded-lg border border-rose-200 bg-white p-3 dark:border-rose-900/60 dark:bg-slate-900">
                        <label
                          htmlFor="assign-cancel-reason"
                          className="block text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                        >
                          Alasan tidak jadi pergi (opsional)
                        </label>
                        <input
                          id="assign-cancel-reason"
                          type="text"
                          maxLength={200}
                          value={cancelReasonInput}
                          onChange={(e) => setCancelReasonInput(e.target.value.toUpperCase())}
                          placeholder="CONTOH: JADWAL DIUNDUR / OUTLET TUTUP"
                          className="min-h-[36px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs uppercase text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={responseBusy}
                            onClick={() => setShowCancelBox(false)}
                            className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={responseBusy}
                            onClick={handleConfirmNotGoing}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Konfirmasi Tidak Jadi Pergi</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {!isLeave && !isAdjustment && !isVisit && (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <UserCheck className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Dibuat oleh{' '}
                  {isAssign ? assignEvent?.createdByName : personalReminder?.createdByName} (
                  {isAssign ? assignEvent?.createdByEmail : personalReminder?.createdByEmail})
                </span>
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
            {canEditOrDelete && (
              <>
                <button
                  type="button"
                  onClick={onOpenConfirmDelete}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Hapus</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedItem.kind === 'assign') {
                      onEditAssign(selectedItem.event, selectedItem.groupedEvents);
                    } else if (personalReminder) {
                      onEditPersonal(personalReminder);
                    }
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>{isAssign ? 'Edit Assign' : 'Edit Reminder'}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>

      {confirmDeleteOpen && !selectedItem.isRecurring && (
        <ConfirmModal
          open={true}
          title={
            isAssign
              ? `Hapus assign "${selectedItem.title}"?`
              : `Hapus reminder "${selectedItem.title}"?`
          }
          description={
            isAssign
              ? groupedAssignEvents.length > 1
                ? `Assign untuk ${formatAssignDivisionTargetDetail(groupedDivisions, roleConfigs)} akan dihapus dari seluruh kalender divisi terkait dan kunjungan otomatisnya ikut dihapus.`
                : 'Assign yang dihapus akan hilang dari kalender PIC terkait dan kunjungan otomatisnya ikut dihapus.'
              : 'Reminder personal ini akan dihapus dari kalender Anda.'
          }
          confirmLabel={isAssign ? 'Ya, Hapus Assign' : 'Ya, Hapus Reminder'}
          destructive
          onCancel={onCancelConfirmDelete}
          onConfirm={onDeleteSeries}
        />
      )}

      {confirmDeleteOpen && selectedItem.isRecurring && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-recurring-title"
          onClick={() => !deleteBusy && onCancelConfirmDelete()}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="delete-recurring-title"
              className="text-base font-bold text-slate-900 dark:text-slate-100"
            >
              {isAssign ? 'Hapus Assign Berulang' : 'Hapus Reminder Berulang'}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {isAssign ? 'Assign' : 'Reminder'}{' '}
              <span className="font-semibold">"{selectedItem.title}"</span>
              {groupedAssignEvents.length > 1
                ? ` (${formatAssignDivisionTargetDetail(groupedDivisions, roleConfigs)})`
                : ''}{' '}
              merupakan jadwal berulang. Pilih apakah ingin menghapus tanggal{' '}
              <span className="font-mono font-semibold">
                {fmtDateSlash(selectedItem.occurrenceDate)}
              </span>{' '}
              saja atau seluruh seri pengulangan.
            </p>

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={onDeleteSingleOccurrence}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                {deleteBusy
                  ? 'Memproses...'
                  : `Hapus Tanggal Ini Saja (${fmtDateSlash(selectedItem.occurrenceDate)})`}
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={onDeleteSeries}
                className="min-h-[40px] w-full rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
              >
                Hapus Seluruh Seri Pengulangan
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={onCancelConfirmDelete}
                className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
