import {
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { useCallback } from 'react';
import { OperationType, auth, db, handleFirestoreError } from '../firebase';
import {
  AccountProfile,
  CalendarAssignScope,
  CalendarAssignStatus,
  CalendarEvent,
  CalendarRecurrenceFreq,
  LeaveApprovalFlowConfig,
  LeaveRequestType,
  OperationalRoleId,
  OutletAssignment,
  RoleConfig,
} from '../types/outlet';
import { ParsedAssignImportRow } from '../utils/assignImportExport';
import {
  canAccountCreateCalendarAssigns,
  canAccountEditPic,
  canAccountManageAssignEvent,
  expandCalendarEventsForRange,
  formatReferenceCode,
  formatYymmFromIsoDate,
  getAccountPicUpper,
  getAssignableRolesForAccount,
  getEffectiveAssignResponse,
  getOrderedRoleIds,
  getPeopleMap,
  isAccountLeaveApprover,
  isSunday,
  isValidCalendarReturnTime,
  isValidCalendarStartTime,
  isValidRoleId,
  normalizeCalendarInterval,
  normalizeCalendarRecurrenceFreq,
  normalizeCalendarVisibleTo,
  normalizeCalendarWeekdays,
  normalizeExcludedDates,
  normalizePicName,
  resolveAccountPic,
  resolveAllAssignablePics,
  resolveAuthorizedRecordPrefix,
  shiftIsoDays,
  todayIso,
  validateAssignReturnTimeTiming,
} from '../utils/outletLogic';

interface UseCalendarAndRecordsActionsParams {
  currentAccount: AccountProfile | null;
  effectiveRoleId: OperationalRoleId;
  activeOutlets: OutletAssignment[];
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  managedAccounts?: AccountProfile[];
  calendarEvents: CalendarEvent[];
  leaveApprovalFlow?: LeaveApprovalFlowConfig | null;
}

function buildAssignResponseDocId(
  eventId: string,
  picUpper: string,
  occurrenceDate?: string
): string {
  const safePic =
    picUpper
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'PIC';
  const base = `${eventId.trim()}__${safePic}`;
  return occurrenceDate ? `${base}__${occurrenceDate.trim()}` : base;
}

async function deleteAssignResponsesForEvent(eventId: string): Promise<void> {
  const cleanId = eventId.trim();
  if (!cleanId) return;
  const snap = await getDocs(
    query(collection(db, 'calendarAssignResponses'), where('eventId', '==', cleanId))
  );
  if (snap.empty) return;
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = writeBatch(db);
    docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

export function useCalendarAndRecordsActions({
  currentAccount,
  effectiveRoleId,
  activeOutlets,
  roleConfigs,
  managedAccounts = [],
  calendarEvents,
  leaveApprovalFlow,
}: UseCalendarAndRecordsActionsParams) {
  const createCalendarEvent = useCallback(
    async (input: {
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
      visibleTo?: OperationalRoleId[];
      repeatFreq?: CalendarRecurrenceFreq;
      repeatInterval?: number;
      repeatUntil?: string;
      repeatWeekdays?: number[];
      excludedDates?: string[];
    }) => {
      const uid = auth.currentUser?.uid;
      const email = (auth.currentUser?.email || currentAccount?.email || '').trim().toLowerCase();
      if (!uid || !email || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!canAccountCreateCalendarAssigns(currentAccount)) {
        throw new Error('Akun Anda tidak memiliki izin untuk membuat assign pada kalender.');
      }
      const cleanTitle = input.title.trim().toUpperCase().slice(0, 120);
      if (!cleanTitle) {
        throw new Error('Judul penugasan wajib diisi.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new Error('Tanggal penugasan tidak valid.');
      }
      if (!isValidCalendarStartTime(input.startTime)) {
        throw new Error('Jam mulai hanya diperbolehkan antara 08:00 hingga 19:00 (kelipatan 30 menit).');
      }

      const assignScope: CalendarAssignScope =
        input.assignScope === 'division' ? 'division' : 'pic';
      const rawDiv = typeof input.assignedDivision === 'string' ? input.assignedDivision.trim().toLowerCase() : '';
      const rawRole = typeof input.assignedRole === 'string' ? input.assignedRole.trim().toLowerCase() : '';
      const assignedRole: OperationalRoleId =
        assignScope === 'division'
          ? isValidRoleId(rawDiv)
            ? rawDiv
            : 'stock_accounting'
          : isValidRoleId(rawRole)
            ? rawRole
            : 'stock_accounting';

      const allowedRoles = getAssignableRolesForAccount(currentAccount, roleConfigs);
      if (!allowedRoles.includes(assignedRole)) {
        throw new Error(
          'Akun Anda tidak memiliki izin untuk mengatur assign pada divisi tersebut.'
        );
      }

      const cleanPic =
        assignScope === 'division'
          ? ''
          : (input.assignedPic || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60).trim();
      if (assignScope === 'pic' && !cleanPic) {
        throw new Error('Pilih PIC tujuan penugasan terlebih dahulu.');
      }
      const cleanPicUpper = assignScope === 'division' ? '' : cleanPic.toUpperCase();
      const cleanEmail =
        assignScope === 'division'
          ? ''
          : (input.assignedEmail || '').trim().toLowerCase().slice(0, 120);
      const assignedDivision: OperationalRoleId | '' =
        assignScope === 'division' ? assignedRole : '';
      const cleanOutlet = (input.assignedOutlet || '').trim().toUpperCase().slice(0, 40);
      const visibleTo = normalizeCalendarVisibleTo(
        input.visibleTo && input.visibleTo.length > 0 ? input.visibleTo : [assignedRole]
      );
      const createdByName =
        ((currentAccount.name || '').trim() || email).toUpperCase().slice(0, 80).trim() ||
        email.slice(0, 80);

      const repeatFreq = normalizeCalendarRecurrenceFreq(input.repeatFreq);
      const repeatInterval = normalizeCalendarInterval(input.repeatInterval);
      const repeatUntil =
        repeatFreq !== 'none' &&
        input.repeatUntil &&
        /^\d{4}-\d{2}-\d{2}$/.test(input.repeatUntil.trim())
          ? input.repeatUntil.trim()
          : '';
      const repeatWeekdays =
        repeatFreq === 'weekly' ? normalizeCalendarWeekdays(input.repeatWeekdays) : [];
      const excludedDates =
        repeatFreq !== 'none' ? normalizeExcludedDates(input.excludedDates) : [];

      const eventId = `asg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const evtPath = `calendarEvents/${eventId}`;
      try {
        await setDoc(doc(db, 'calendarEvents', eventId), {
          title: cleanTitle,
          date: input.date,
          startTime: input.startTime,
          visibleTo: visibleTo.length > 0 ? visibleTo : [assignedRole],
          notes: (input.notes || '').trim().toUpperCase().slice(0, 500),
          eventType: 'assign',
          assignScope,
          assignedDivision,
          assignedPic: cleanPic,
          assignedPicUpper: cleanPicUpper,
          assignedEmail: cleanEmail,
          assignedRole,
          assignedOutlet: cleanOutlet,
          assignStatus: 'assigned',
          returnTime: '',
          cancelReason: '',
          dismissedBy: [],
          ...(repeatFreq !== 'none'
            ? {
                repeatFreq,
                repeatInterval,
                repeatUntil,
                repeatWeekdays,
                excludedDates,
              }
            : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: uid,
          updatedBy: uid,
          createdByEmail: email.slice(0, 120),
          createdByName,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, evtPath);
      }
      return eventId;
    },
    [currentAccount, roleConfigs]
  );

  const updateCalendarEvent = useCallback(
    async (
      eventId: string,
      input: {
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
    ) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!canAccountCreateCalendarAssigns(currentAccount)) {
        throw new Error('Akun Anda tidak memiliki izin untuk mengubah assign kalender.');
      }
      const existingEvt = calendarEvents.find((e) => e.id === eventId);
      if (existingEvt && !canAccountManageAssignEvent(currentAccount, existingEvt)) {
        throw new Error(
          'Akun Anda tidak memiliki izin untuk mengubah assign pada divisi tersebut.'
        );
      }
      const cleanTitle = input.title.trim().toUpperCase().slice(0, 120);
      if (!cleanTitle) {
        throw new Error('Judul penugasan wajib diisi.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new Error('Tanggal penugasan tidak valid.');
      }
      if (!isValidCalendarStartTime(input.startTime)) {
        throw new Error('Jam mulai hanya diperbolehkan antara 08:00 hingga 19:00 (kelipatan 30 menit).');
      }

      const assignScope: CalendarAssignScope =
        input.assignScope === 'division' ? 'division' : 'pic';
      const rawDiv = typeof input.assignedDivision === 'string' ? input.assignedDivision.trim().toLowerCase() : '';
      const rawRole = typeof input.assignedRole === 'string' ? input.assignedRole.trim().toLowerCase() : '';
      const assignedRole: OperationalRoleId =
        assignScope === 'division'
          ? isValidRoleId(rawDiv)
            ? rawDiv
            : 'stock_accounting'
          : isValidRoleId(rawRole)
            ? rawRole
            : 'stock_accounting';

      const allowedRoles = getAssignableRolesForAccount(currentAccount, roleConfigs);
      if (!allowedRoles.includes(assignedRole)) {
        throw new Error(
          'Akun Anda tidak memiliki izin untuk mengatur assign pada divisi tersebut.'
        );
      }

      const cleanPic =
        assignScope === 'division'
          ? ''
          : (input.assignedPic || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60).trim();
      if (assignScope === 'pic' && !cleanPic) {
        throw new Error('PIC tujuan penugasan wajib diisi.');
      }
      const cleanPicUpper = assignScope === 'division' ? '' : cleanPic.toUpperCase();
      const cleanEmail =
        assignScope === 'division'
          ? ''
          : (input.assignedEmail || '').trim().toLowerCase().slice(0, 120);
      const assignedDivision: OperationalRoleId | '' =
        assignScope === 'division' ? assignedRole : '';
      const cleanOutlet = (input.assignedOutlet || '').trim().toUpperCase().slice(0, 40);
      const assignStatus: CalendarAssignStatus =
        input.assignStatus === 'completed' || input.assignStatus === 'cancelled'
          ? input.assignStatus
          : 'assigned';
      const returnTime = (input.returnTime || '').trim();
      if (!isValidCalendarReturnTime(returnTime)) {
        throw new Error('Format jam pulang harus HH:MM (contoh 15:30).');
      }
      const visibleTo = normalizeCalendarVisibleTo(
        input.visibleTo && input.visibleTo.length > 0 ? input.visibleTo : [assignedRole]
      );

      const repeatFreq = normalizeCalendarRecurrenceFreq(input.repeatFreq);
      const repeatInterval = normalizeCalendarInterval(input.repeatInterval);
      const repeatUntil =
        repeatFreq !== 'none' &&
        input.repeatUntil &&
        /^\d{4}-\d{2}-\d{2}$/.test(input.repeatUntil.trim())
          ? input.repeatUntil.trim()
          : '';
      const repeatWeekdays =
        repeatFreq === 'weekly' ? normalizeCalendarWeekdays(input.repeatWeekdays) : [];
      const excludedDates =
        repeatFreq !== 'none' ? normalizeExcludedDates(input.excludedDates) : [];

      const hadExistingRecurrence =
        existingEvt !== undefined &&
        (existingEvt.repeatFreq !== undefined && existingEvt.repeatFreq !== 'none');

      const payload: Record<string, unknown> = {
        title: cleanTitle,
        date: input.date,
        startTime: input.startTime,
        visibleTo: visibleTo.length > 0 ? visibleTo : [assignedRole],
        notes: (input.notes || '').trim().toUpperCase().slice(0, 500),
        eventType: 'assign',
        assignScope,
        assignedDivision,
        assignedPic: cleanPic,
        assignedPicUpper: cleanPicUpper,
        assignedEmail: cleanEmail,
        assignedRole,
        assignedOutlet: cleanOutlet,
        assignStatus,
        returnTime: assignStatus === 'cancelled' ? '' : returnTime,
        cancelReason:
          assignStatus === 'cancelled'
            ? (input.cancelReason || '').trim().toUpperCase().slice(0, 200)
            : '',
        ...(repeatFreq !== 'none' || hadExistingRecurrence
          ? {
              repeatFreq,
              repeatInterval,
              repeatUntil,
              repeatWeekdays,
              excludedDates,
            }
          : {}),
        updatedAt: serverTimestamp(),
        updatedBy: uid,
        notificationDismissed: deleteField(),
        picResponses: deleteField(),
      };
      if (input.resetDismissedBy) {
        payload.dismissedBy = [];
      }

      const evtPath = `calendarEvents/${eventId}`;
      try {
        await updateDoc(doc(db, 'calendarEvents', eventId), payload);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, evtPath);
      }
    },
    [currentAccount, calendarEvents, roleConfigs]
  );

  const deleteCalendarEvent = useCallback(
    async (eventId: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!canAccountCreateCalendarAssigns(currentAccount)) {
        throw new Error('Akun Anda tidak memiliki izin untuk menghapus assign kalender.');
      }
      const existingEvt = calendarEvents.find((e) => e.id === eventId);
      if (existingEvt && !canAccountManageAssignEvent(currentAccount, existingEvt)) {
        throw new Error(
          'Akun Anda tidak memiliki izin untuk menghapus assign pada divisi tersebut.'
        );
      }
      const evtPath = `calendarEvents/${eventId}`;
      try {
        await deleteDoc(doc(db, 'calendarEvents', eventId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, evtPath);
      }
      try {
        await deleteAssignResponsesForEvent(eventId);
      } catch {
        // Best-effort cleanup of per-PIC assign responses
      }
    },
    [currentAccount, calendarEvents]
  );

  const bulkCreateAssignEvents = useCallback(
    async (rows: ParsedAssignImportRow[]): Promise<number> => {
      const uid = auth.currentUser?.uid;
      const email = (auth.currentUser?.email || currentAccount?.email || '').trim().toLowerCase();
      if (!uid || !email || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!canAccountCreateCalendarAssigns(currentAccount)) {
        throw new Error('Akun Anda tidak memiliki izin untuk mengunggah data assign.');
      }
      if (!rows.length) return 0;
      const allowedRoles = getAssignableRolesForAccount(currentAccount, roleConfigs);
      if (rows.some((r) => !allowedRoles.includes(r.assignedRole))) {
        throw new Error(
          'Upload ditolak: terdapat divisi yang tidak terdaftar atau tidak diizinkan untuk akun Anda.'
        );
      }

      if (roleConfigs) {
        const masterPics = resolveAllAssignablePics(roleConfigs, managedAccounts, allowedRoles, {
          registeredUsersOnlyWhenAvailable: true,
        });
        const masterPicKeys = new Set(
          masterPics.map((p) => `${p.roleId}|${normalizePicName(p.picUpper || p.pic)}`)
        );
        const unmatchedNames: string[] = [];
        for (const r of rows) {
          if (r.assignScope === 'division') continue;
          const normPic = normalizePicName(r.assignedPic || r.assignedPicUpper);
          if (!normPic || !masterPicKeys.has(`${r.assignedRole}|${normPic}`)) {
            const label = r.assignedPic || r.assignedPicUpper || '(kosong)';
            if (!unmatchedNames.includes(label)) {
              unmatchedNames.push(label);
            }
          }
        }
        if (unmatchedNames.length > 0) {
          throw new Error(
            `Upload ditolak: nama PIC tidak sesuai dengan Master (${unmatchedNames.slice(0, 5).join(', ')}${unmatchedNames.length > 5 ? ', ...' : ''}). Samakan seluruh nama dengan Master terlebih dahulu.`
          );
        }
      }

      const createdByName =
        ((currentAccount.name || '').trim() || email).toUpperCase().slice(0, 80).trim() ||
        email.slice(0, 80);
      const createdByEmail = email.slice(0, 120);
      const CHUNK_SIZE = 400;
      let totalCreated = 0;

      const groupRolesBySig = new Map<string, OperationalRoleId[]>();
      const getBulkRowSig = (row: ParsedAssignImportRow): string =>
        [
          row.assignScope === 'division' ? 'division' : 'pic',
          row.date,
          row.startTime,
          row.title.trim().toUpperCase().slice(0, 120),
          (row.assignedOutlet || '').trim().toUpperCase().slice(0, 40),
          (row.notes || '').trim().toUpperCase().slice(0, 500),
        ].join('|');
      for (const row of rows) {
        const rawRole = typeof row.assignedRole === 'string' ? row.assignedRole.trim().toLowerCase() : '';
        const normalizedRole: OperationalRoleId = isValidRoleId(rawRole)
          ? rawRole
          : 'stock_accounting';
        const sig = getBulkRowSig(row);
        const existingRoles = groupRolesBySig.get(sig) || [];
        if (!existingRoles.includes(normalizedRole)) {
          existingRoles.push(normalizedRole);
          groupRolesBySig.set(sig, existingRoles);
        }
      }

      try {
        for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
          const chunk = rows.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          chunk.forEach((row, idx) => {
            const eventId = `asg_${Date.now()}_${i + idx}_${Math.random().toString(36).slice(2, 6)}`;
            const isDivision = row.assignScope === 'division';
            const rawRole = typeof row.assignedRole === 'string' ? row.assignedRole.trim().toLowerCase() : '';
            const normalizedRole: OperationalRoleId = isValidRoleId(rawRole)
              ? rawRole
              : 'stock_accounting';
            const cleanPic = isDivision
              ? ''
              : normalizePicName(row.assignedPic || row.assignedPicUpper).slice(0, 60).trim();
            const sharedVisibleTo = normalizeCalendarVisibleTo(
              groupRolesBySig.get(getBulkRowSig(row)) || [normalizedRole]
            );
            batch.set(doc(db, 'calendarEvents', eventId), {
              title: row.title.trim().toUpperCase().slice(0, 120),
              date: row.date,
              startTime: row.startTime,
              visibleTo: sharedVisibleTo.length > 0 ? sharedVisibleTo : [normalizedRole],
              notes: (row.notes || '').trim().toUpperCase().slice(0, 500),
              eventType: 'assign',
              assignScope: isDivision ? 'division' : 'pic',
              assignedDivision: isDivision ? normalizedRole : '',
              assignedPic: cleanPic,
              assignedPicUpper: isDivision ? '' : cleanPic,
              assignedEmail: isDivision
                ? ''
                : (row.assignedEmail || '').trim().toLowerCase().slice(0, 120),
              assignedRole: normalizedRole,
              assignedOutlet: (row.assignedOutlet || '').trim().toUpperCase().slice(0, 40),
              assignStatus: 'assigned',
              returnTime: '',
              cancelReason: '',
              dismissedBy: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              createdBy: uid,
              updatedBy: uid,
              createdByEmail,
              createdByName,
            });
          });
          await batch.commit();
          totalCreated += chunk.length;
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'calendarEvents');
      }
      return totalCreated;
    },
    [currentAccount, roleConfigs, managedAccounts]
  );

  const updateAssignResponse = useCallback(
    async (
      eventId: string,
      input: {
        assignStatus: CalendarAssignStatus;
        returnTime?: string;
        cancelReason?: string;
        targetPic?: string;
        forceGlobal?: boolean;
        occurrenceDate?: string;
      }
    ) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      const cleanId = eventId.trim();
      if (!cleanId) {
        throw new Error('ID assign tidak valid.');
      }
      const cleanReturnTime = (input.returnTime || '').trim();
      if (input.assignStatus === 'completed') {
        if (!cleanReturnTime || !isValidCalendarReturnTime(cleanReturnTime)) {
          throw new Error('Pilih jam pulang yang valid antara 08:00 – 19:00 (kelipatan 30 menit).');
        }
      } else if (cleanReturnTime && !isValidCalendarReturnTime(cleanReturnTime)) {
        throw new Error('Format jam pulang harus antara 08:00 – 19:00 (kelipatan 30 menit).');
      }

      const evt = calendarEvents.find((e) => e.id === cleanId);
      const isDivisionAssign = evt?.assignScope === 'division';
      const isRecurring = evt ? normalizeCalendarRecurrenceFreq(evt.repeatFreq) !== 'none' : false;
      const targetOccDate =
        input.occurrenceDate && /^\d{4}-\d{2}-\d{2}$/.test(input.occurrenceDate.trim())
          ? input.occurrenceDate.trim()
          : evt?.date || '';
      const canManageThisAssign = evt
        ? canAccountManageAssignEvent(currentAccount, evt)
        : currentAccount.role === 'admin';
      const resolvedPic = (
        input.targetPic ||
        getAccountPicUpper(currentAccount) ||
        resolveAccountPic(currentAccount, activeOutlets) ||
        evt?.assignedPicUpper ||
        (evt?.assignedPic || '').trim().toUpperCase()
      )
        .trim()
        .toUpperCase();

      if (evt && !canManageThisAssign) {
        const effPrev = getEffectiveAssignResponse(evt, resolvedPic, targetOccDate);
        if (effPrev.status === 'completed' || effPrev.status === 'cancelled') {
          throw new Error(
            'Jam pulang atau status assign sudah disimpan dan hanya dapat diubah oleh Admin.'
          );
        }
      }
      if (input.assignStatus === 'completed' && evt) {
        const timingErr = validateAssignReturnTimeTiming({
          assignDate: targetOccDate || evt.date,
          startTime: evt.startTime,
          returnTime: cleanReturnTime,
          isAdmin: canManageThisAssign,
        });
        if (timingErr) {
          throw new Error(timingErr);
        }
      }
      const evtPath = `calendarEvents/${cleanId}`;
      const cleanCancelReason =
        input.assignStatus === 'cancelled'
          ? (input.cancelReason || '').trim().toUpperCase().slice(0, 200)
          : '';
      const effectiveReturnTime = input.assignStatus === 'cancelled' ? '' : cleanReturnTime;
      const myEmail = (auth.currentUser?.email || currentAccount.email || '').trim().toLowerCase();
      const assignedRoleForResponse: OperationalRoleId =
        evt?.assignedDivision || evt?.assignedRole || 'stock_accounting';

      const writeDedicatedAssignResponse = async (
        picUpper: string,
        responseKey: string,
        occurrenceDate: string,
        docId: string
      ) => {
        const respPath = `calendarAssignResponses/${docId}`;
        try {
          await setDoc(doc(db, 'calendarAssignResponses', docId), {
            eventId: cleanId,
            responseKey,
            picUpper,
            occurrenceDate,
            assignedRole: assignedRoleForResponse,
            status: input.assignStatus,
            returnTime: effectiveReturnTime,
            cancelReason: cleanCancelReason,
            updatedAt: serverTimestamp(),
            updatedBy: uid,
            updatedByEmail: myEmail,
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, respPath);
        }
      };

      try {
        if (isDivisionAssign) {
          const isAdminGlobal = canManageThisAssign && Boolean(input.forceGlobal);
          if (isAdminGlobal) {
            const globalPayload: Record<string, unknown> = {
              assignStatus: input.assignStatus,
              returnTime: effectiveReturnTime,
              cancelReason: cleanCancelReason,
              updatedAt: serverTimestamp(),
              updatedBy: uid,
            };
            if (input.assignStatus === 'assigned' && input.forceGlobal) {
              globalPayload.dismissedBy = [];
            }
            await updateDoc(doc(db, 'calendarEvents', cleanId), globalPayload);
            if (input.assignStatus === 'assigned' && input.forceGlobal) {
              await deleteAssignResponsesForEvent(cleanId);
            }
          } else {
            if (!resolvedPic) {
              throw new Error('Nama PIC pada akun Anda belum diatur.');
            }
            const occDate = targetOccDate || evt?.date || todayIso();
            if (isRecurring && targetOccDate) {
              const responseKey = `${resolvedPic}|${targetOccDate}`;
              const docId = buildAssignResponseDocId(cleanId, resolvedPic, targetOccDate);
              await writeDedicatedAssignResponse(resolvedPic, responseKey, targetOccDate, docId);
            } else {
              const docId = buildAssignResponseDocId(cleanId, resolvedPic);
              await writeDedicatedAssignResponse(resolvedPic, resolvedPic, occDate, docId);
            }
          }
          return;
        }

        if (isRecurring && targetOccDate && !input.forceGlobal) {
          const picForRec = (
            evt?.assignedPicUpper ||
            (evt?.assignedPic || '').trim().toUpperCase() ||
            resolvedPic
          )
            .trim()
            .toUpperCase();
          if (picForRec) {
            const responseKey = `${picForRec}|${targetOccDate}`;
            const docId = buildAssignResponseDocId(cleanId, picForRec, targetOccDate);
            await writeDedicatedAssignResponse(picForRec, responseKey, targetOccDate, docId);
            return;
          }
        }

        const payload: Record<string, unknown> = {
          assignStatus: input.assignStatus,
          returnTime: effectiveReturnTime,
          cancelReason: cleanCancelReason,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        };
        if (input.assignStatus === 'assigned') {
          payload.dismissedBy = [];
        }
        await updateDoc(doc(db, 'calendarEvents', cleanId), payload);
        if (input.assignStatus === 'assigned' && input.forceGlobal) {
          await deleteAssignResponsesForEvent(cleanId);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, evtPath);
      }
    },
    [currentAccount, calendarEvents, activeOutlets]
  );

  const dismissAssignNotification = useCallback(
    async (eventId: string, occurrenceDate?: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      const cleanId = eventId.trim();
      if (!cleanId) return;
      const evt = calendarEvents.find((e) => e.id === cleanId);
      const isRecurring = evt ? normalizeCalendarRecurrenceFreq(evt.repeatFreq) !== 'none' : false;
      const today = todayIso();
      const targetOccDate =
        occurrenceDate && /^\d{4}-\d{2}-\d{2}$/.test(occurrenceDate.trim())
          ? occurrenceDate.trim()
          : evt?.date || '';
      if (targetOccDate && targetOccDate < today) {
        // Past-due assign requires "Isi Jam Pulang" and cannot be dismissed
        return;
      }
      const evtPath = `calendarEvents/${cleanId}`;
      try {
        if (isRecurring && evt) {
          let resolvedOccDate = targetOccDate;
          if (!resolvedOccDate || resolvedOccDate < today) {
            const myPicUpper = getAccountPicUpper(currentAccount);
            const occs = expandCalendarEventsForRange(
              [evt],
              today,
              shiftIsoDays(today, 30)
            );
            const activeOcc = occs.find((o) => {
              const eff = getEffectiveAssignResponse(evt, myPicUpper, o.occurrenceDate);
              return eff.status === 'assigned';
            });
            if (!activeOcc) return;
            resolvedOccDate = activeOcc.occurrenceDate;
          }
          const occToken = `${uid}|${resolvedOccDate}`;
          await updateDoc(doc(db, 'calendarEvents', cleanId), {
            dismissedBy: arrayUnion(occToken),
            updatedAt: serverTimestamp(),
            updatedBy: uid,
          });
        } else {
          await updateDoc(doc(db, 'calendarEvents', cleanId), {
            dismissedBy: arrayUnion(uid),
            updatedAt: serverTimestamp(),
            updatedBy: uid,
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, evtPath);
      }
    },
    [currentAccount, calendarEvents]
  );

  const createPersonalReminder = useCallback(
    async (input: {
      title: string;
      date: string;
      startTime: string;
      notes: string;
      repeatFreq?: CalendarRecurrenceFreq;
      repeatInterval?: number;
      repeatUntil?: string;
      repeatWeekdays?: number[];
      excludedDates?: string[];
    }) => {
      const uid = auth.currentUser?.uid;
      const email = (auth.currentUser?.email || currentAccount?.email || '').trim().toLowerCase();
      if (!uid || !email || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      const cleanTitle = input.title.trim().toUpperCase().slice(0, 120);
      if (!cleanTitle) {
        throw new Error('Judul reminder wajib diisi.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new Error('Tanggal reminder tidak valid.');
      }
      if (!isValidCalendarStartTime(input.startTime)) {
        throw new Error('Jam reminder hanya diperbolehkan antara 08:00 hingga 19:00 (kelipatan 30 menit).');
      }
      const repeatFreq = normalizeCalendarRecurrenceFreq(input.repeatFreq);
      const repeatInterval = normalizeCalendarInterval(input.repeatInterval);
      const rawUntil = (input.repeatUntil || '').trim();
      if (rawUntil && !/^\d{4}-\d{2}-\d{2}$/.test(rawUntil)) {
        throw new Error('Tanggal akhir pengulangan tidak valid.');
      }
      if (rawUntil && rawUntil < input.date) {
        throw new Error('Tanggal akhir pengulangan tidak boleh lebih awal dari tanggal reminder.');
      }
      const repeatUntil = repeatFreq === 'none' ? '' : rawUntil;
      const repeatWeekdays =
        repeatFreq === 'weekly' ? normalizeCalendarWeekdays(input.repeatWeekdays) : [];
      const excludedDates = normalizeExcludedDates(input.excludedDates);
      const createdByName =
        ((currentAccount.name || '').trim() || email).toUpperCase().slice(0, 80).trim() ||
        email.slice(0, 80);

      const remId = `rem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const remPath = `personalReminders/${remId}`;
      try {
        await setDoc(doc(db, 'personalReminders', remId), {
          title: cleanTitle,
          date: input.date,
          startTime: input.startTime,
          notes: (input.notes || '').trim().toUpperCase().slice(0, 500),
          repeatFreq,
          repeatInterval,
          repeatUntil,
          repeatWeekdays,
          excludedDates,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: uid,
          updatedBy: uid,
          createdByEmail: email.slice(0, 120),
          createdByName,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, remPath);
      }
      return remId;
    },
    [currentAccount]
  );

  const updatePersonalReminder = useCallback(
    async (
      reminderId: string,
      input: {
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
    ) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      const cleanTitle = input.title.trim().toUpperCase().slice(0, 120);
      if (!cleanTitle) {
        throw new Error('Judul reminder wajib diisi.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new Error('Tanggal reminder tidak valid.');
      }
      if (!isValidCalendarStartTime(input.startTime)) {
        throw new Error('Jam reminder hanya diperbolehkan antara 08:00 hingga 19:00 (kelipatan 30 menit).');
      }
      const repeatFreq = normalizeCalendarRecurrenceFreq(input.repeatFreq);
      const repeatInterval = normalizeCalendarInterval(input.repeatInterval);
      const rawUntil = (input.repeatUntil || '').trim();
      if (rawUntil && !/^\d{4}-\d{2}-\d{2}$/.test(rawUntil)) {
        throw new Error('Tanggal akhir pengulangan tidak valid.');
      }
      if (rawUntil && rawUntil < input.date) {
        throw new Error('Tanggal akhir pengulangan tidak boleh lebih awal dari tanggal reminder.');
      }
      const repeatUntil = repeatFreq === 'none' ? '' : rawUntil;
      const repeatWeekdays =
        repeatFreq === 'weekly' ? normalizeCalendarWeekdays(input.repeatWeekdays) : [];
      const excludedDates = normalizeExcludedDates(input.excludedDates);

      const remPath = `personalReminders/${reminderId}`;
      try {
        await updateDoc(doc(db, 'personalReminders', reminderId), {
          title: cleanTitle,
          date: input.date,
          startTime: input.startTime,
          notes: (input.notes || '').trim().toUpperCase().slice(0, 500),
          repeatFreq,
          repeatInterval,
          repeatUntil,
          repeatWeekdays,
          excludedDates,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, remPath);
      }
    },
    [currentAccount]
  );

  const deletePersonalReminder = useCallback(
    async (reminderId: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      const remPath = `personalReminders/${reminderId}`;
      try {
        await deleteDoc(doc(db, 'personalReminders', reminderId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, remPath);
      }
    },
    [currentAccount]
  );

  const createSavedRecord = useCallback(
    async (input: {
      date: string;
      pic: string;
      outlet: string;
      summary?: string;
      notes?: string;
    }) => {
      const uid = auth.currentUser?.uid;
      const email = (auth.currentUser?.email || currentAccount?.email || '').trim().toLowerCase();
      if (!uid || !email || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new Error('Tanggal wajib diisi dengan format yang valid.');
      }
      const cleanPic = input.pic.trim().slice(0, 60);
      const cleanOutlet = input.outlet.trim().slice(0, 40);
      if (!cleanPic) {
        throw new Error('Nama PIC wajib diisi.');
      }
      if (!cleanOutlet) {
        throw new Error('Outlet wajib dipilih dari daftar.');
      }
      const canManageAny =
        currentAccount.role === 'admin' || currentAccount.role === 'accounting';
      if (!canManageAny) {
        const isOwnPic = canAccountEditPic(currentAccount, activeOutlets, cleanPic);
        const peopleMap = getPeopleMap(activeOutlets);
        const matchedPicKey = Object.keys(peopleMap).find(
          (k) => k.trim().toUpperCase() === cleanPic.toUpperCase()
        );
        const picOutlets = matchedPicKey ? peopleMap[matchedPicKey] || [] : [];
        const ownsOutlet = picOutlets.some(
          (o) => o.trim().toUpperCase() === cleanOutlet.toUpperCase()
        );
        if (!isOwnPic || !ownsOutlet) {
          throw new Error(
            'Anda hanya dapat menyimpan data update daily untuk outlet dan tugas milik Anda sendiri.'
          );
        }
      }

      const { prefix, department } = resolveAuthorizedRecordPrefix(
        currentAccount,
        effectiveRoleId,
        roleConfigs
      );
      const yymm = formatYymmFromIsoDate(input.date);
      const counterId = `${prefix}_${yymm}`;
      const counterRef = doc(db, 'recordCounters', counterId);

      let generatedRefCode = '';
      const path = `savedRecords/${prefix}${yymm}XXXX`;
      try {
        await runTransaction(db, async (tx) => {
          const counterSnap = await tx.get(counterRef);
          const nextSeq = counterSnap.exists()
            ? Number(counterSnap.data().seq || 0) + 1
            : 1;
          generatedRefCode = formatReferenceCode(prefix, yymm, nextSeq);
          const recordRef = doc(db, 'savedRecords', generatedRefCode);

          if (!counterSnap.exists()) {
            tx.set(counterRef, {
              prefix,
              yymm,
              seq: nextSeq,
              updatedAt: serverTimestamp(),
              updatedBy: uid,
            });
          } else {
            tx.update(counterRef, {
              seq: nextSeq,
              updatedAt: serverTimestamp(),
              updatedBy: uid,
            });
          }

          tx.set(recordRef, {
            refCode: generatedRefCode,
            prefix,
            yymm,
            department,
            date: input.date,
            pic: cleanPic.toUpperCase(),
            outlet: cleanOutlet.toUpperCase(),
            summary: (input.summary || '').trim().toUpperCase().slice(0, 200),
            notes: (input.notes || '').trim().toUpperCase().slice(0, 1000),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            createdBy: uid,
            updatedBy: uid,
            createdByEmail: email.slice(0, 120),
            createdByName: (currentAccount.name || email).slice(0, 80),
          });
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }

      return generatedRefCode;
    },
    [currentAccount, effectiveRoleId, activeOutlets, roleConfigs]
  );

  const updateSavedRecord = useCallback(
    async (
      recordId: string,
      input: {
        date: string;
        pic: string;
        outlet: string;
        summary?: string;
        notes?: string;
      }
    ) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new Error('Tanggal wajib diisi dengan format yang valid.');
      }
      const cleanPic = input.pic.trim().slice(0, 60);
      const cleanOutlet = input.outlet.trim().slice(0, 40);
      if (!cleanPic) {
        throw new Error('Nama PIC wajib diisi.');
      }
      if (!cleanOutlet) {
        throw new Error('Outlet wajib dipilih dari daftar.');
      }
      const canManageAny =
        currentAccount.role === 'admin' || currentAccount.role === 'accounting';
      if (!canManageAny) {
        const isOwnPic = canAccountEditPic(currentAccount, activeOutlets, cleanPic);
        const peopleMap = getPeopleMap(activeOutlets);
        const matchedPicKey = Object.keys(peopleMap).find(
          (k) => k.trim().toUpperCase() === cleanPic.toUpperCase()
        );
        const picOutlets = matchedPicKey ? peopleMap[matchedPicKey] || [] : [];
        const ownsOutlet = picOutlets.some(
          (o) => o.trim().toUpperCase() === cleanOutlet.toUpperCase()
        );
        if (!isOwnPic || !ownsOutlet) {
          throw new Error(
            'Anda hanya dapat memperbarui data update daily untuk outlet dan tugas milik Anda sendiri.'
          );
        }
      }

      const recPath = `savedRecords/${recordId}`;
      try {
        await updateDoc(doc(db, 'savedRecords', recordId), {
          date: input.date,
          pic: cleanPic.toUpperCase(),
          outlet: cleanOutlet.toUpperCase(),
          summary: (input.summary || '').trim().toUpperCase().slice(0, 200),
          notes: (input.notes || '').trim().toUpperCase().slice(0, 1000),
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, recPath);
      }
    },
    [currentAccount, activeOutlets]
  );

  const deleteSavedRecord = useCallback(
    async (recordId: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (currentAccount.role !== 'admin' && currentAccount.role !== 'accounting') {
        throw new Error('Hanya Accounting atau Admin yang dapat menghapus data tersimpan.');
      }
      const recPath = `savedRecords/${recordId}`;
      try {
        await deleteDoc(doc(db, 'savedRecords', recordId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, recPath);
      }
    },
    [currentAccount]
  );

  const addCalendarBanner = useCallback(
    async (input: {
      imageDataUrl: string;
      caption?: string;
      fileName?: string;
      sortOrder?: number;
      visibleTo?: OperationalRoleId[];
    }) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (currentAccount.role !== 'admin') {
        throw new Error('Hanya Admin yang dapat menambahkan gambar kalender.');
      }
      const dataUrl = (input.imageDataUrl || '').trim();
      if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(dataUrl)) {
        throw new Error('Format gambar tidak didukung. Gunakan PNG, JPG, WEBP, atau GIF.');
      }
      if (dataUrl.length > 750000) {
        throw new Error('Ukuran gambar masih terlalu besar setelah kompresi. Pilih gambar yang lebih kecil.');
      }
      const sortOrder =
        typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
          ? Math.max(0, Math.min(100000, Math.floor(input.sortOrder)))
          : 0;
      const normalizedVisible = normalizeCalendarVisibleTo(input.visibleTo || []);
      const visibleTo =
        normalizedVisible.length > 0 ? normalizedVisible : getOrderedRoleIds(roleConfigs);
      const mediaId = `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const path = `calendarMedia/${mediaId}`;
      try {
        await setDoc(doc(db, 'calendarMedia', mediaId), {
          imageDataUrl: dataUrl,
          caption: (input.caption || '').trim().toUpperCase().slice(0, 200),
          fileName: (input.fileName || 'kalender-gambar.jpg').trim().slice(0, 120),
          sortOrder,
          visibleTo,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
          updatedByName: (currentAccount.name || currentAccount.email || 'Admin').slice(0, 80),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
      return mediaId;
    },
    [currentAccount, roleConfigs]
  );

  const updateCalendarBanner = useCallback(
    async (
      mediaId: string,
      input: {
        imageDataUrl: string;
        caption?: string;
        fileName?: string;
        sortOrder?: number;
        visibleTo?: OperationalRoleId[];
      }
    ) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (currentAccount.role !== 'admin') {
        throw new Error('Hanya Admin yang dapat mengubah gambar kalender.');
      }
      const cleanId = mediaId.trim();
      if (!cleanId) {
        throw new Error('ID gambar tidak valid.');
      }
      const dataUrl = (input.imageDataUrl || '').trim();
      if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(dataUrl)) {
        throw new Error('Format gambar tidak didukung. Gunakan PNG, JPG, WEBP, atau GIF.');
      }
      if (dataUrl.length > 750000) {
        throw new Error('Ukuran gambar masih terlalu besar setelah kompresi. Pilih gambar yang lebih kecil.');
      }
      const normalizedVisible = normalizeCalendarVisibleTo(input.visibleTo || []);
      const visibleTo =
        normalizedVisible.length > 0 ? normalizedVisible : getOrderedRoleIds(roleConfigs);
      const payload: Record<string, unknown> = {
        imageDataUrl: dataUrl,
        caption: (input.caption || '').trim().toUpperCase().slice(0, 200),
        fileName: (input.fileName || 'kalender-gambar.jpg').trim().slice(0, 120),
        visibleTo,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
        updatedByName: (currentAccount.name || currentAccount.email || 'Admin').slice(0, 80),
      };
      if (typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)) {
        payload.sortOrder = Math.max(0, Math.min(100000, Math.floor(input.sortOrder)));
      }
      const path = `calendarMedia/${cleanId}`;
      try {
        await updateDoc(doc(db, 'calendarMedia', cleanId), payload);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [currentAccount, roleConfigs]
  );

  const deleteCalendarBanner = useCallback(
    async (mediaId: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (currentAccount.role !== 'admin') {
        throw new Error('Hanya Admin yang dapat menghapus gambar kalender.');
      }
      const cleanId = mediaId.trim();
      if (!cleanId) return;
      const path = `calendarMedia/${cleanId}`;
      try {
        await deleteDoc(doc(db, 'calendarMedia', cleanId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [currentAccount]
  );

  const createLeaveRequest = useCallback(
    async (input: {
      leaveType: LeaveRequestType;
      dateFrom: string;
      dateTo: string;
      reason: string;
    }) => {
      const uid = auth.currentUser?.uid;
      const email = (auth.currentUser?.email || currentAccount?.email || '').trim().toLowerCase();
      if (!uid || !email || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dateFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(input.dateTo)) {
        throw new Error('Tanggal mulai dan selesai cuti/off wajib diisi.');
      }
      if (input.dateTo < input.dateFrom) {
        throw new Error('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
      }
      let workingDaysCount = 0;
      let cursor = input.dateFrom;
      let guard = 0;
      while (cursor <= input.dateTo && guard < 120) {
        if (!isSunday(cursor)) {
          workingDaysCount += 1;
        }
        cursor = shiftIsoDays(cursor, 1);
        guard += 1;
      }
      if (workingDaysCount < 1) {
        throw new Error('Rentang tanggal harus mencakup minimal 1 hari kerja (Senin–Sabtu).');
      }
      if (workingDaysCount > 60) {
        throw new Error('Maksimal pengajuan adalah 60 hari kerja dalam satu formulir.');
      }

      const requesterName =
        ((currentAccount.name || '').trim() || email).toUpperCase().slice(0, 80);
      const resolvedCanonicalPic = resolveAccountPic(currentAccount, activeOutlets) || '';
      const requesterPic = (
        resolvedCanonicalPic ||
        getAccountPicUpper(currentAccount) ||
        requesterName
      )
        .toUpperCase()
        .slice(0, 60);
      const cleanReason = (input.reason || '').trim().toUpperCase().slice(0, 300);
      const leaveType: LeaveRequestType =
        input.leaveType === 'off_day' || input.leaveType === 'izin' || input.leaveType === 'sakit'
          ? input.leaveType
          : 'cuti';

      const reqId = `lv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const path = `leaveRequests/${reqId}`;
      try {
        await setDoc(doc(db, 'leaveRequests', reqId), {
          requesterUid: uid,
          requesterEmail: email.slice(0, 120),
          requesterName,
          requesterPic,
          requesterRole: currentAccount.role,
          leaveType,
          dateFrom: input.dateFrom,
          dateTo: input.dateTo,
          workingDaysCount,
          reason: cleanReason,
          status: 'pending',
          reviewedByUid: '',
          reviewedByEmail: '',
          reviewedByName: '',
          reviewNote: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
      return reqId;
    },
    [currentAccount, activeOutlets]
  );

  const reviewLeaveRequest = useCallback(
    async (
      requestId: string,
      decision: 'approved' | 'rejected' | 'cancelled',
      reviewNote?: string
    ) => {
      const uid = auth.currentUser?.uid;
      const email = (auth.currentUser?.email || currentAccount?.email || '').trim().toLowerCase();
      if (!uid || !email || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      if (!isAccountLeaveApprover(currentAccount, leaveApprovalFlow)) {
        throw new Error('Anda tidak terdaftar sebagai approver Cuti/Off.');
      }
      const cleanId = requestId.trim();
      if (!cleanId) return;
      const reviewerName =
        ((currentAccount.name || '').trim() || email).toUpperCase().slice(0, 80);
      const path = `leaveRequests/${cleanId}`;
      try {
        await updateDoc(doc(db, 'leaveRequests', cleanId), {
          status: decision,
          reviewedByUid: uid,
          reviewedByEmail: email.slice(0, 120),
          reviewedByName: reviewerName,
          reviewNote: (reviewNote || '').trim().toUpperCase().slice(0, 300),
          reviewedAtIso: new Date().toISOString().slice(0, 40),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [currentAccount, leaveApprovalFlow]
  );

  const cancelOwnLeaveRequest = useCallback(
    async (requestId: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !currentAccount) {
        throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
      }
      const cleanId = requestId.trim();
      if (!cleanId) return;
      const path = `leaveRequests/${cleanId}`;
      try {
        await updateDoc(doc(db, 'leaveRequests', cleanId), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [currentAccount]
  );

  const deleteLeaveRequest = useCallback(
    async (requestId: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || currentAccount?.role !== 'admin') {
        throw new Error('Hanya Admin yang dapat menghapus data pengajuan cuti.');
      }
      const cleanId = requestId.trim();
      if (!cleanId) return;
      const path = `leaveRequests/${cleanId}`;
      try {
        await deleteDoc(doc(db, 'leaveRequests', cleanId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [currentAccount?.role]
  );

  return {
    createCalendarEvent,
    updateCalendarEvent,
    deleteCalendarEvent,
    bulkCreateAssignEvents,
    updateAssignResponse,
    dismissAssignNotification,
    createPersonalReminder,
    updatePersonalReminder,
    deletePersonalReminder,
    addCalendarBanner,
    updateCalendarBanner,
    deleteCalendarBanner,
    createSavedRecord,
    updateSavedRecord,
    deleteSavedRecord,
    createLeaveRequest,
    reviewLeaveRequest,
    cancelOwnLeaveRequest,
    deleteLeaveRequest,
  };
}
