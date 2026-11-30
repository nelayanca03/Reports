import {
  Timestamp,
  collection,
  doc,
  getCountFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { OperationType, auth, db, handleFirestoreError } from '../firebase';
import {
  AccountProfile,
  AccountRole,
  AdminResetSecurityRecord,
  CalendarAssignStatus,
  CalendarBannerMedia,
  CalendarEvent,
  CalendarEventType,
  FirebaseStorageStats,
  InputLogEntry,
  LeaveApprovalFlowConfig,
  LeaveRequest,
  LeaveRequestStatus,
  LeaveRequestType,
  OperationalRoleId,
  OutletStoreState,
  PersonalReminder,
  RecordDepartment,
  RecordPrefix,
  RoleConfig,
  SavedRecord,
} from '../types/outlet';
import {
  DEFAULT_ROLE_CONFIGS,
  DEFAULT_START,
  FIRESTORE_SPARK_LIMIT_BYTES,
  buildMonthWorkingDays,
  buildOutletsByPicMap,
  estimateFirestoreDocBytes,
  getAccountPicUpper,
  isAccountLeaveApprover,
  isValidRecordPrefix,
  mergeAssignsIntoVisitMap,
  mergeWorkspaceStates,
  normalizeCalendarInterval,
  normalizeCalendarRecurrenceFreq,
  normalizeCalendarVisibleTo,
  normalizeCalendarWeekdays,
  normalizeExcludedDates,
  parseDayAdjustments,
  sanitizeTaskDefinitions,
  shiftMonthKey,
} from '../utils/outletLogic';
import { parseUnlockedPastMonths } from './useAdminManagementActions';
import type { AuthStatus } from './useAuthAndRoleData';

export type WorkspaceSlice = Pick<OutletStoreState, 'ent' | 'visit'>;

export const EMPTY_SLICE: WorkspaceSlice = { ent: {}, visit: {} };

function parseOutletsByPic(raw: unknown): Record<string, string[]> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const result: Record<string, string[]> = {};
  for (const [picKey, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = picKey.trim().toUpperCase();
    if (!cleanKey || !Array.isArray(val)) continue;
    result[cleanKey] = Array.from(
      new Set(
        val
          .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          .map((c) => c.trim())
      )
    );
  }
  return result;
}

function parseMasterOutlets(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        .map((c) => c.trim().toUpperCase().slice(0, 40))
    )
  )
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 150);
}

function areOutletsByPicEqual(
  a: Record<string, string[]> | undefined,
  b: Record<string, string[]>
): boolean {
  if (!a) return false;
  const aKeys = Object.keys(a).sort();
  const bKeys = Object.keys(b).sort();
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    if (aKeys[i] !== bKeys[i]) return false;
    const listA = [...(a[aKeys[i]] || [])].sort();
    const listB = [...(b[bKeys[i]] || [])].sort();
    if (listA.length !== listB.length) return false;
    for (let j = 0; j < listA.length; j++) {
      if (listA[j] !== listB[j]) return false;
    }
  }
  return true;
}

interface UseWorkspaceListenersParams {
  authStatus: AuthStatus;
  currentAccount: AccountProfile | null;
  effectiveRoleId: OperationalRoleId;
  activeMonth: string;
  selectableMonths: string[];
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  setRoleConfigs: React.Dispatch<React.SetStateAction<Record<OperationalRoleId, RoleConfig>>>;
}

export function useWorkspaceListeners({
  authStatus,
  currentAccount,
  effectiveRoleId,
  activeMonth,
  selectableMonths,
  roleConfigs,
  setRoleConfigs,
}: UseWorkspaceListenersParams) {
  const [legacySlice, setLegacySlice] = useState<WorkspaceSlice>(EMPTY_SLICE);
  const [monthlySlices, setMonthlySlices] = useState<Record<string, WorkspaceSlice>>({});
  const [managedAccounts, setManagedAccounts] = useState<AccountProfile[]>([]);
  const [resetSecurity, setResetSecurity] = useState<AdminResetSecurityRecord | null>(null);
  const [inputLogs, setInputLogs] = useState<InputLogEntry[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [personalReminders, setPersonalReminders] = useState<PersonalReminder[]>([]);
  const [calendarBanners, setCalendarBanners] = useState<CalendarBannerMedia[]>([]);
  const [savedRecords, setSavedRecords] = useState<SavedRecord[]>([]);
  const [leaveApprovalFlow, setLeaveApprovalFlow] = useState<LeaveApprovalFlowConfig | null>(null);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [adminWorkspaceBytes, setAdminWorkspaceBytes] = useState<Record<string, number>>({});
  const [adminLegacySlices, setAdminLegacySlices] = useState<
    Record<OperationalRoleId, WorkspaceSlice>
  >({
    stock_accounting: EMPTY_SLICE,
    gl: EMPTY_SLICE,
    accounting: EMPTY_SLICE,
  });
  const [adminMonthlySlices, setAdminMonthlySlices] = useState<Record<string, WorkspaceSlice>>({});
  const [totalInputLogCount, setTotalInputLogCount] = useState<number>(0);

  // Listen to active role config & workspace (legacy + prevMonth + activeMonth)
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;

    const targetRole: OperationalRoleId =
      currentAccount.role === 'admin' ? effectiveRoleId : currentAccount.role;
    const prevMonth = shiftMonthKey(activeMonth, -1);

    const parseAndStoreRoleConfig = (rId: OperationalRoleId, d: Record<string, unknown>) => {
      const unlockedPastMonths = parseUnlockedPastMonths(d.unlockedPastMonths);
      const parsedOutletsByPic = parseOutletsByPic(d.outletsByPic);
      const parsedMasterOutlets = parseMasterOutlets(d.masterOutlets);
      const parsedDayAdjustments = parseDayAdjustments(d.dayAdjustments);
      const parsed: RoleConfig = {
        roleId: rId,
        label: String(d.label || DEFAULT_ROLE_CONFIGS[rId].label),
        ...(isValidRecordPrefix(d.refPrefix)
          ? { refPrefix: d.refPrefix.trim().toUpperCase() }
          : DEFAULT_ROLE_CONFIGS[rId].refPrefix
            ? { refPrefix: DEFAULT_ROLE_CONFIGS[rId].refPrefix }
            : {}),
        start: String(d.start || DEFAULT_START),
        ndays: Number(d.ndays || 25),
        ...(typeof d.openUntilMonth === 'string' && /^\d{4}-\d{2}$/.test(d.openUntilMonth)
          ? { openUntilMonth: d.openUntilMonth }
          : {}),
        ...(unlockedPastMonths.length > 0 ? { unlockedPastMonths } : {}),
        tasks: sanitizeTaskDefinitions(d.tasks),
        outlets: Array.isArray(d.outlets) ? d.outlets : [],
        ...(parsedMasterOutlets.length > 0 ? { masterOutlets: parsedMasterOutlets } : {}),
        ...(parsedOutletsByPic ? { outletsByPic: parsedOutletsByPic } : {}),
        ...(parsedDayAdjustments.length > 0 ? { dayAdjustments: parsedDayAdjustments } : {}),
      };
      setRoleConfigs((prev) => ({ ...prev, [rId]: parsed }));
    };

    const cfgPath = `roleConfigs/${targetRole}`;
    const unsubCfg = onSnapshot(
      doc(db, 'roleConfigs', targetRole),
      (snap) => {
        if (snap.exists()) {
          parseAndStoreRoleConfig(targetRole, snap.data() as Record<string, unknown>);
        } else {
          setRoleConfigs((prev) => ({ ...prev, [targetRole]: DEFAULT_ROLE_CONFIGS[targetRole] }));
        }
      },
      (error) => handleFirestoreError(error, OperationType.GET, cfgPath)
    );

    const extraConfigRoles: OperationalRoleId[] =
      currentAccount.role === 'accounting' ? ['stock_accounting', 'gl'] : [];
    const unsubExtraCfgs = extraConfigRoles.map((extraRole) => {
      const extraPath = `roleConfigs/${extraRole}`;
      return onSnapshot(
        doc(db, 'roleConfigs', extraRole),
        (snap) => {
          if (snap.exists()) {
            parseAndStoreRoleConfig(extraRole, snap.data() as Record<string, unknown>);
          } else {
            setRoleConfigs((prev) => ({ ...prev, [extraRole]: DEFAULT_ROLE_CONFIGS[extraRole] }));
          }
        },
        (error) => handleFirestoreError(error, OperationType.GET, extraPath)
      );
    });

    const legacyPath = `roleWorkspaces/${targetRole}`;
    const unsubLegacy = onSnapshot(
      doc(db, 'roleWorkspaces', targetRole),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setLegacySlice({
            ent: (d.ent as OutletStoreState['ent']) || {},
            visit: (d.visit as OutletStoreState['visit']) || {},
          });
        } else {
          setLegacySlice(EMPTY_SLICE);
        }
      },
      (error) => handleFirestoreError(error, OperationType.GET, legacyPath)
    );

    const monthsToListen = prevMonth === activeMonth ? [activeMonth] : [prevMonth, activeMonth];
    const unsubMonths = monthsToListen.map((mKey) => {
      const docId = `${targetRole}_${mKey}`;
      const mPath = `roleMonthlyWorkspaces/${docId}`;
      return onSnapshot(
        doc(db, 'roleMonthlyWorkspaces', docId),
        (snap) => {
          const nextSlice: WorkspaceSlice = snap.exists()
            ? {
                ent: (snap.data().ent as OutletStoreState['ent']) || {},
                visit: (snap.data().visit as OutletStoreState['visit']) || {},
              }
            : EMPTY_SLICE;
          setMonthlySlices((prev) => ({ ...prev, [docId]: nextSlice }));
        },
        (error) => handleFirestoreError(error, OperationType.GET, mPath)
      );
    });

    return () => {
      unsubCfg();
      unsubExtraCfgs.forEach((u) => u());
      unsubLegacy();
      unsubMonths.forEach((u) => u());
    };
  }, [authStatus, currentAccount, effectiveRoleId, activeMonth, setRoleConfigs]);

  // Listen to calendarEvents, personalReminders, savedRecords, and calendarMedia
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;

    const unsubs: Array<() => void> = [];

    const canAccessAllRecords =
      currentAccount.role === 'admin' || currentAccount.role === 'accounting';
    const isAdminViewer =
      currentAccount.role === 'admin' || currentAccount.role === 'accounting';
    const myPicUpper = getAccountPicUpper(currentAccount);
    const myEmail = (currentAccount.email || auth.currentUser?.email || '').trim().toLowerCase();

    const mapCalendarDoc = (docSnap: {
      id: string;
      data: () => Record<string, unknown>;
    }): CalendarEvent => {
      const d = docSnap.data();
      const createdAtIso =
        d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : undefined;
      const updatedAtIso =
        d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
      const repeatFreq = normalizeCalendarRecurrenceFreq(d.repeatFreq);
      const repeatInterval = normalizeCalendarInterval(d.repeatInterval);
      const repeatUntil =
        typeof d.repeatUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.repeatUntil)
          ? d.repeatUntil
          : '';
      const repeatWeekdays = normalizeCalendarWeekdays(d.repeatWeekdays);
      const excludedDates = normalizeExcludedDates(d.excludedDates);
      const eventType: CalendarEventType = d.eventType === 'assign' ? 'assign' : 'general';
      const assignScope = d.assignScope === 'division' ? 'division' : 'pic';
      const assignedDivision: OperationalRoleId | '' =
        d.assignedDivision === 'stock_accounting' ||
        d.assignedDivision === 'gl' ||
        d.assignedDivision === 'accounting'
          ? d.assignedDivision
          : '';
      const assignStatus: CalendarAssignStatus =
        d.assignStatus === 'completed' || d.assignStatus === 'cancelled'
          ? d.assignStatus
          : 'assigned';
      const assignedRole: OperationalRoleId | undefined =
        d.assignedRole === 'stock_accounting' ||
        d.assignedRole === 'gl' ||
        d.assignedRole === 'accounting'
          ? d.assignedRole
          : assignedDivision || undefined;
      const dismissedBy = Array.isArray(d.dismissedBy)
        ? d.dismissedBy.filter((item): item is string => typeof item === 'string' && item.length > 0)
        : [];
      const picResponses: CalendarEvent['picResponses'] = {};
      if (d.picResponses && typeof d.picResponses === 'object' && !Array.isArray(d.picResponses)) {
        for (const [picKey, val] of Object.entries(d.picResponses as Record<string, unknown>)) {
          if (!val || typeof val !== 'object') continue;
          const cleanKey = picKey.trim().toUpperCase();
          if (!cleanKey || cleanKey.endsWith('|LATEST')) continue;
          const entry = val as Record<string, unknown>;
          const status: CalendarAssignStatus =
            entry.status === 'completed' || entry.status === 'cancelled'
              ? entry.status
              : 'assigned';
          picResponses[cleanKey] = {
            status,
            returnTime: typeof entry.returnTime === 'string' ? entry.returnTime : '',
            cancelReason: typeof entry.cancelReason === 'string' ? entry.cancelReason : '',
          };
        }
      }
      return {
        id: docSnap.id,
        title: String(d.title || ''),
        date: String(d.date || ''),
        startTime: String(d.startTime || '08:00'),
        visibleTo: normalizeCalendarVisibleTo(
          Array.isArray(d.visibleTo) ? (d.visibleTo as OperationalRoleId[]) : []
        ),
        notes: String(d.notes || ''),
        eventType,
        assignScope,
        assignedDivision,
        assignedPic: typeof d.assignedPic === 'string' ? d.assignedPic : '',
        assignedPicUpper: typeof d.assignedPicUpper === 'string' ? d.assignedPicUpper : '',
        assignedEmail: typeof d.assignedEmail === 'string' ? d.assignedEmail : '',
        ...(assignedRole ? { assignedRole } : {}),
        assignedOutlet: typeof d.assignedOutlet === 'string' ? d.assignedOutlet : '',
        assignStatus,
        returnTime: typeof d.returnTime === 'string' ? d.returnTime : '',
        cancelReason: typeof d.cancelReason === 'string' ? d.cancelReason : '',
        notificationDismissed: Boolean(d.notificationDismissed),
        dismissedBy,
        picResponses,
        repeatFreq,
        repeatInterval,
        repeatUntil,
        repeatWeekdays,
        excludedDates,
        createdBy: String(d.createdBy || ''),
        updatedBy: String(d.updatedBy || ''),
        createdByEmail: String(d.createdByEmail || ''),
        createdByName: String(d.createdByName || ''),
        createdAtIso,
        updatedAtIso,
      };
    };

    const sortCalendarEvents = (list: CalendarEvent[]) =>
      list.sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.startTime.localeCompare(b.startTime) ||
          a.title.localeCompare(b.title)
      );

    if (isAdminViewer) {
      const eventsQuery = query(collection(db, 'calendarEvents'), orderBy('date', 'asc'));
      unsubs.push(
        onSnapshot(
          eventsQuery,
          (snap) => {
            setCalendarEvents(sortCalendarEvents(snap.docs.map(mapCalendarDoc)));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'calendarEvents')
        )
      );
    } else {
      // Combine 3 single-field queries (zero composite index needed) so PIC assigns
      // (matched by PIC name or email) and Division assigns appear immediately on login.
      const buckets: Record<'pic' | 'email' | 'division', Map<string, CalendarEvent>> = {
        pic: new Map(),
        email: new Map(),
        division: new Map(),
      };
      const flushMergedEvents = () => {
        const merged = new Map<string, CalendarEvent>();
        for (const map of [buckets.pic, buckets.email, buckets.division]) {
          for (const [id, evt] of map.entries()) {
            merged.set(id, evt);
          }
        }
        setCalendarEvents(sortCalendarEvents(Array.from(merged.values())));
      };

      const attachBucketQuery = (
        bucketKey: 'pic' | 'email' | 'division',
        q: ReturnType<typeof query>
      ) => {
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              const nextMap = new Map<string, CalendarEvent>();
              snap.docs.forEach((docSnap) => {
                nextMap.set(
                  docSnap.id,
                  mapCalendarDoc({
                    id: docSnap.id,
                    data: () => docSnap.data() as Record<string, unknown>,
                  })
                );
              });
              buckets[bucketKey] = nextMap;
              flushMergedEvents();
            },
            (error) => handleFirestoreError(error, OperationType.LIST, 'calendarEvents')
          )
        );
      };

      if (myPicUpper) {
        attachBucketQuery(
          'pic',
          query(collection(db, 'calendarEvents'), where('assignedPicUpper', '==', myPicUpper))
        );
      }
      if (myEmail) {
        attachBucketQuery(
          'email',
          query(collection(db, 'calendarEvents'), where('assignedEmail', '==', myEmail))
        );
      }
      attachBucketQuery(
        'division',
        query(collection(db, 'calendarEvents'), where('assignedDivision', '==', currentAccount.role))
      );
    }

    const uid = auth.currentUser?.uid;
    if (uid) {
      const remindersQuery = query(
        collection(db, 'personalReminders'),
        where('createdBy', '==', uid)
      );
      unsubs.push(
        onSnapshot(
          remindersQuery,
          (snap) => {
            const list: PersonalReminder[] = snap.docs
              .map((docSnap) => {
                const d = docSnap.data();
                const createdAtIso =
                  d.createdAt instanceof Timestamp
                    ? d.createdAt.toDate().toISOString()
                    : undefined;
                const updatedAtIso =
                  d.updatedAt instanceof Timestamp
                    ? d.updatedAt.toDate().toISOString()
                    : undefined;
                const repeatFreq = normalizeCalendarRecurrenceFreq(d.repeatFreq);
                const repeatInterval = normalizeCalendarInterval(d.repeatInterval);
                const repeatUntil =
                  typeof d.repeatUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.repeatUntil)
                    ? d.repeatUntil
                    : '';
                const repeatWeekdays = normalizeCalendarWeekdays(d.repeatWeekdays);
                const excludedDates = normalizeExcludedDates(d.excludedDates);
                return {
                  id: docSnap.id,
                  title: String(d.title || ''),
                  date: String(d.date || ''),
                  startTime: String(d.startTime || '08:00'),
                  notes: String(d.notes || ''),
                  repeatFreq,
                  repeatInterval,
                  repeatUntil,
                  repeatWeekdays,
                  excludedDates,
                  createdBy: String(d.createdBy || ''),
                  updatedBy: String(d.updatedBy || ''),
                  createdByEmail: String(d.createdByEmail || ''),
                  createdByName: String(d.createdByName || ''),
                  createdAtIso,
                  updatedAtIso,
                };
              })
              .sort(
                (a, b) =>
                  a.date.localeCompare(b.date) ||
                  a.startTime.localeCompare(b.startTime) ||
                  a.title.localeCompare(b.title)
              );
            setPersonalReminders(list);
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'personalReminders')
        )
      );
    }

    const recordsQuery = canAccessAllRecords
      ? query(collection(db, 'savedRecords'), orderBy('date', 'desc'), limit(500))
      : query(collection(db, 'savedRecords'), where('department', '==', currentAccount.role));

    unsubs.push(
      onSnapshot(
        recordsQuery,
        (snap) => {
          const list: SavedRecord[] = snap.docs
            .map((docSnap) => {
              const d = docSnap.data();
              const createdAtIso =
                d.createdAt instanceof Timestamp
                  ? d.createdAt.toDate().toISOString()
                  : undefined;
              const updatedAtIso =
                d.updatedAt instanceof Timestamp
                  ? d.updatedAt.toDate().toISOString()
                  : undefined;
              return {
                id: docSnap.id,
                refCode: String(d.refCode || docSnap.id),
                prefix: (isValidRecordPrefix(d.prefix)
                  ? d.prefix.trim().toUpperCase()
                  : 'SA') as RecordPrefix,
                yymm: String(d.yymm || ''),
                department: (d.department === 'gl' || d.department === 'accounting'
                  ? d.department
                  : 'stock_accounting') as RecordDepartment,
                date: String(d.date || ''),
                pic: String(d.pic || ''),
                outlet: String(d.outlet || ''),
                summary: String(d.summary || ''),
                notes: String(d.notes || ''),
                createdBy: String(d.createdBy || ''),
                updatedBy: String(d.updatedBy || ''),
                createdByEmail: String(d.createdByEmail || ''),
                createdByName: String(d.createdByName || ''),
                createdAtIso,
                updatedAtIso,
              };
            })
            .sort((a, b) => b.date.localeCompare(a.date) || b.refCode.localeCompare(a.refCode));
          setSavedRecords(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'savedRecords')
      )
    );

    const mediaQuery =
      currentAccount.role === 'admin'
        ? query(collection(db, 'calendarMedia'), limit(30))
        : query(
            collection(db, 'calendarMedia'),
            where('visibleTo', 'array-contains', currentAccount.role),
            limit(30)
          );
    unsubs.push(
      onSnapshot(
        mediaQuery,
        (snap) => {
          const list: CalendarBannerMedia[] = [];
          for (const docSnap of snap.docs) {
            const d = docSnap.data();
            const imageDataUrl = typeof d.imageDataUrl === 'string' ? d.imageDataUrl : '';
            if (!imageDataUrl.startsWith('data:image/')) continue;
            const updatedAtIso =
              d.updatedAt instanceof Timestamp
                ? d.updatedAt.toDate().toISOString()
                : undefined;
            const sortOrder =
              typeof d.sortOrder === 'number' && Number.isFinite(d.sortOrder)
                ? Math.max(0, Math.floor(d.sortOrder))
                : 0;
            const rawVisibleTo = Array.isArray(d.visibleTo)
              ? d.visibleTo.filter((r): r is OperationalRoleId =>
                  ['stock_accounting', 'gl', 'accounting'].includes(String(r))
                )
              : [];
            list.push({
              id: docSnap.id,
              imageDataUrl,
              caption: typeof d.caption === 'string' ? d.caption : '',
              fileName: typeof d.fileName === 'string' ? d.fileName : '',
              sortOrder,
              visibleTo:
                rawVisibleTo.length > 0
                  ? rawVisibleTo
                  : ['stock_accounting', 'gl', 'accounting'],
              updatedBy: String(d.updatedBy || ''),
              updatedByName: String(d.updatedByName || ''),
              updatedAtIso,
            });
          }
          list.sort(
            (a, b) =>
              (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
              (a.updatedAtIso || '').localeCompare(b.updatedAtIso || '') ||
              a.id.localeCompare(b.id)
          );
          setCalendarBanners(list);
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'calendarMedia')
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authStatus, currentAccount, setRoleConfigs]);

  // Listen to appSettings/leaveApprovalFlow
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    const flowPath = 'appSettings/leaveApprovalFlow';
    const unsub = onSnapshot(
      doc(db, 'appSettings', 'leaveApprovalFlow'),
      (snap) => {
        if (!snap.exists()) {
          setLeaveApprovalFlow(null);
          return;
        }
        const d = snap.data();
        const approverEmails = Array.isArray(d.approverEmails)
          ? Array.from(
              new Set(
                d.approverEmails
                  .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
                  .map((e) => e.trim().toLowerCase())
              )
            )
          : [];
        const approverNames = Array.isArray(d.approverNames)
          ? Array.from(
              new Set(
                d.approverNames
                  .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
                  .map((n) => n.trim().toUpperCase())
              )
            )
          : [];
        const updatedAtIso =
          d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
        setLeaveApprovalFlow({
          approverEmails,
          approverNames,
          updatedBy: typeof d.updatedBy === 'string' ? d.updatedBy : '',
          updatedByName: typeof d.updatedByName === 'string' ? d.updatedByName : '',
          updatedAtIso,
        });
      },
      (error) => handleFirestoreError(error, OperationType.GET, flowPath)
    );
    return () => unsub();
  }, [authStatus, currentAccount]);

  // Listen to leaveRequests (approvers & admin see all; regular users see own + approved)
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;

    const uid = auth.currentUser?.uid;
    const canSeeAllLeaves =
      currentAccount.role === 'admin' || isAccountLeaveApprover(currentAccount, leaveApprovalFlow);

    const mapLeaveDoc = (docSnap: {
      id: string;
      data: () => Record<string, unknown>;
    }): LeaveRequest => {
      const d = docSnap.data();
      const createdAtIso =
        d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : undefined;
      const updatedAtIso =
        d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
      const leaveType: LeaveRequestType =
        d.leaveType === 'off_day' || d.leaveType === 'izin' || d.leaveType === 'sakit'
          ? d.leaveType
          : 'cuti';
      const status: LeaveRequestStatus =
        d.status === 'approved' || d.status === 'rejected' || d.status === 'cancelled'
          ? d.status
          : 'pending';
      return {
        id: docSnap.id,
        requesterUid: String(d.requesterUid || ''),
        requesterEmail: String(d.requesterEmail || ''),
        requesterName: String(d.requesterName || ''),
        requesterPic: String(d.requesterPic || ''),
        requesterRole: (d.requesterRole as AccountRole) || 'stock_accounting',
        leaveType,
        dateFrom: String(d.dateFrom || ''),
        dateTo: String(d.dateTo || ''),
        workingDaysCount: Math.max(1, Number(d.workingDaysCount || 1)),
        reason: String(d.reason || ''),
        status,
        reviewedByUid: String(d.reviewedByUid || ''),
        reviewedByEmail: String(d.reviewedByEmail || ''),
        reviewedByName: String(d.reviewedByName || ''),
        reviewNote: String(d.reviewNote || ''),
        reviewedAtIso: typeof d.reviewedAtIso === 'string' ? d.reviewedAtIso : undefined,
        createdAtIso,
        updatedAtIso,
      };
    };

    const sortLeaves = (list: LeaveRequest[]) =>
      list.sort(
        (a, b) =>
          (b.createdAtIso || b.dateFrom).localeCompare(a.createdAtIso || a.dateFrom) ||
          b.dateFrom.localeCompare(a.dateFrom) ||
          a.id.localeCompare(b.id)
      );

    if (canSeeAllLeaves) {
      const unsub = onSnapshot(
        query(collection(db, 'leaveRequests'), limit(500)),
        (snap) => {
          setLeaveRequests(sortLeaves(snap.docs.map(mapLeaveDoc)));
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'leaveRequests')
      );
      return () => unsub();
    }

    const unsubs: Array<() => void> = [];
    const buckets: Record<'own' | 'approved', Map<string, LeaveRequest>> = {
      own: new Map(),
      approved: new Map(),
    };
    const flushMerged = () => {
      const merged = new Map<string, LeaveRequest>();
      for (const map of [buckets.own, buckets.approved]) {
        for (const [id, item] of map.entries()) {
          merged.set(id, item);
        }
      }
      setLeaveRequests(sortLeaves(Array.from(merged.values())));
    };

    if (uid) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'leaveRequests'), where('requesterUid', '==', uid), limit(100)),
          (snap) => {
            const next = new Map<string, LeaveRequest>();
            snap.docs.forEach((docSnap) => next.set(docSnap.id, mapLeaveDoc(docSnap)));
            buckets.own = next;
            flushMerged();
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'leaveRequests')
        )
      );
    }

    unsubs.push(
      onSnapshot(
        query(collection(db, 'leaveRequests'), where('status', '==', 'approved'), limit(300)),
        (snap) => {
          const next = new Map<string, LeaveRequest>();
          snap.docs.forEach((docSnap) => next.set(docSnap.id, mapLeaveDoc(docSnap)));
          buckets.approved = next;
          flushMerged();
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'leaveRequests')
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authStatus, currentAccount, leaveApprovalFlow]);

  // Admin-only listeners: all 3 roleConfigs (outletsByPic sync) + workspaces + adminRegistry + inputLogs
  useEffect(() => {
    if (authStatus !== 'ready' || currentAccount?.role !== 'admin') return;

    const unsubs: Array<() => void> = [];
    const roleIds: OperationalRoleId[] = ['stock_accounting', 'gl', 'accounting'];

    for (const rId of roleIds) {
      const path = `roleConfigs/${rId}`;
      unsubs.push(
        onSnapshot(
          doc(db, 'roleConfigs', rId),
          (snap) => {
            if (snap.exists()) {
              const d = snap.data();
              const unlockedPastMonths = parseUnlockedPastMonths(d.unlockedPastMonths);
              const parsedOutlets = Array.isArray(d.outlets) ? d.outlets : [];
              const parsedMasterOutlets = parseMasterOutlets(d.masterOutlets);
              const parsedOutletsByPic = parseOutletsByPic(d.outletsByPic);
              const parsedDayAdjustments = parseDayAdjustments(d.dayAdjustments);
              const expectedOutletsByPic = buildOutletsByPicMap(parsedOutlets);
              if (!areOutletsByPicEqual(parsedOutletsByPic, expectedOutletsByPic) && auth.currentUser?.uid) {
                void updateDoc(doc(db, 'roleConfigs', rId), {
                  outletsByPic: expectedOutletsByPic,
                  updatedAt: serverTimestamp(),
                  updatedBy: auth.currentUser.uid,
                }).catch(() => {});
              }
              setRoleConfigs((prev) => ({
                ...prev,
                [rId]: {
                  roleId: rId,
                  label: String(d.label || DEFAULT_ROLE_CONFIGS[rId].label),
                  ...(isValidRecordPrefix(d.refPrefix)
                    ? { refPrefix: d.refPrefix.trim().toUpperCase() }
                    : DEFAULT_ROLE_CONFIGS[rId].refPrefix
                      ? { refPrefix: DEFAULT_ROLE_CONFIGS[rId].refPrefix }
                      : {}),
                  start: String(d.start || DEFAULT_START),
                  ndays: Number(d.ndays || 25),
                  ...(typeof d.openUntilMonth === 'string' && /^\d{4}-\d{2}$/.test(d.openUntilMonth)
                    ? { openUntilMonth: d.openUntilMonth }
                    : {}),
                  ...(unlockedPastMonths.length > 0 ? { unlockedPastMonths } : {}),
                  tasks: sanitizeTaskDefinitions(d.tasks),
                  outlets: parsedOutlets,
                  ...(parsedMasterOutlets.length > 0 ? { masterOutlets: parsedMasterOutlets } : {}),
                  outletsByPic: areOutletsByPicEqual(parsedOutletsByPic, expectedOutletsByPic)
                    ? parsedOutletsByPic || expectedOutletsByPic
                    : expectedOutletsByPic,
                  ...(parsedDayAdjustments.length > 0
                    ? { dayAdjustments: parsedDayAdjustments }
                    : {}),
                },
              }));
            }
          },
          (error) => handleFirestoreError(error, OperationType.GET, path)
        )
      );

      unsubs.push(
        onSnapshot(
          doc(db, 'roleWorkspaces', rId),
          (snap) => {
            const bytes = snap.exists()
              ? estimateFirestoreDocBytes(`roleWorkspaces/${rId}`, snap.data())
              : 0;
            setAdminWorkspaceBytes((prev) => ({ ...prev, [`legacy_${rId}`]: bytes }));

            const d = snap.exists() ? snap.data() : null;
            setAdminLegacySlices((prev) => ({
              ...prev,
              [rId]: {
                ent: (d?.ent as OutletStoreState['ent']) || {},
                visit: (d?.visit as OutletStoreState['visit']) || {},
              },
            }));
          },
          (error) => handleFirestoreError(error, OperationType.GET, `roleWorkspaces/${rId}`)
        )
      );

      for (const mKey of selectableMonths) {
        const docId = `${rId}_${mKey}`;
        const mPath = `roleMonthlyWorkspaces/${docId}`;
        unsubs.push(
          onSnapshot(
            doc(db, 'roleMonthlyWorkspaces', docId),
            (snap) => {
              const bytes = snap.exists()
                ? estimateFirestoreDocBytes(mPath, snap.data())
                : 0;
              setAdminWorkspaceBytes((prev) => ({ ...prev, [docId]: bytes }));

              const d = snap.exists() ? snap.data() : null;
              setAdminMonthlySlices((prev) => ({
                ...prev,
                [docId]: {
                  ent: (d?.ent as OutletStoreState['ent']) || {},
                  visit: (d?.visit as OutletStoreState['visit']) || {},
                },
              }));
            },
            (error) => handleFirestoreError(error, OperationType.GET, mPath)
          )
        );
      }
    }

    const regPath = 'adminRegistry/accounts';
    unsubs.push(
      onSnapshot(
        doc(db, 'adminRegistry', 'accounts'),
        (snap) => {
          if (snap.exists()) {
            const accountsMap = (snap.data().accounts || {}) as Record<
              string,
              Omit<AccountProfile, 'id'>
            >;
            const list: AccountProfile[] = Object.entries(accountsMap)
              .map(([id, val]) => ({
                id,
                email: String(val.email || ''),
                name: String(val.name || ''),
                role: (val.role as AccountRole) || 'stock_accounting',
                picName: String(val.picName || ''),
                ...(isValidRecordPrefix(val.refPrefix)
                  ? { refPrefix: val.refPrefix.trim().toUpperCase() as RecordPrefix }
                  : {}),
                active: Boolean(val.active),
              }))
              .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
            setManagedAccounts(list);
          }
        },
        (error) => handleFirestoreError(error, OperationType.GET, regPath)
      )
    );

    const resetSecPath = 'adminRegistry/resetSecurity';
    unsubs.push(
      onSnapshot(
        doc(db, 'adminRegistry', 'resetSecurity'),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            const passwordHash = typeof d.passwordHash === 'string' ? d.passwordHash : '';
            const salt = typeof d.salt === 'string' ? d.salt : '';
            const iterations =
              typeof d.iterations === 'number' &&
              Number.isInteger(d.iterations) &&
              d.iterations > 0
                ? d.iterations
                : 100000;
            const updatedAtIso =
              d.updatedAt instanceof Timestamp
                ? d.updatedAt.toDate().toISOString()
                : undefined;
            if (/^[0-9a-f]{64}$/.test(passwordHash) && /^[0-9a-f]{32}$/.test(salt)) {
              setResetSecurity({
                passwordHash,
                salt,
                iterations,
                updatedBy: String(d.updatedBy || ''),
                updatedAtIso,
              });
            } else {
              setResetSecurity(null);
            }
          } else {
            setResetSecurity(null);
          }
        },
        (error) => handleFirestoreError(error, OperationType.GET, resetSecPath)
      )
    );

    const logsQuery = query(collection(db, 'inputLogs'), orderBy('createdAt', 'desc'), limit(300));
    unsubs.push(
      onSnapshot(
        logsQuery,
        (snap) => {
          const list: InputLogEntry[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            const action =
              d.action === 'set' || d.action === 'clear' || d.action === 'edit'
                ? d.action
                : undefined;
            return {
              id: docSnap.id,
              uid: String(d.uid || ''),
              userEmail: String(d.userEmail || ''),
              userName: String(d.userName || ''),
              userRole: (d.userRole as AccountRole) || 'stock_accounting',
              roleId: (d.roleId as OperationalRoleId) || 'stock_accounting',
              roleLabel: String(d.roleLabel || ''),
              actionType: d.actionType === 'kunjungan' ? 'kunjungan' : 'input_harian',
              pic: String(d.pic || ''),
              outlet: String(d.outlet || ''),
              day: String(d.day || ''),
              details: String(d.details || ''),
              itemCount: Number(d.itemCount || 1),
              clientTs: String(d.clientTs || ''),
              ...(typeof d.taskKey === 'string' && d.taskKey ? { taskKey: d.taskKey } : {}),
              ...(typeof d.prevDate === 'string' ? { prevDate: d.prevDate } : {}),
              ...(typeof d.newDate === 'string' ? { newDate: d.newDate } : {}),
              ...(typeof d.prevNote === 'string' ? { prevNote: d.prevNote } : {}),
              ...(typeof d.newNote === 'string' ? { newNote: d.newNote } : {}),
              ...(action ? { action } : {}),
            };
          });
          setInputLogs(list);

          void (async () => {
            try {
              const countSnap = await getCountFromServer(collection(db, 'inputLogs'));
              setTotalInputLogCount(countSnap.data().count);
            } catch (error) {
              handleFirestoreError(error, OperationType.LIST, 'inputLogs');
            }
          })();
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'inputLogs')
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authStatus, currentAccount, selectableMonths, setRoleConfigs]);

  const days = useMemo(() => buildMonthWorkingDays(activeMonth), [activeMonth]);

  const workspaceData: OutletStoreState = useMemo(() => {
    const prevMonth = shiftMonthKey(activeMonth, -1);
    const merged = mergeWorkspaceStates(
      legacySlice,
      monthlySlices[`${effectiveRoleId}_${prevMonth}`],
      monthlySlices[`${effectiveRoleId}_${activeMonth}`]
    );
    const outlets = roleConfigs[effectiveRoleId]?.outlets || [];
    return {
      ...merged,
      visit: mergeAssignsIntoVisitMap(merged.visit, calendarEvents, effectiveRoleId, outlets),
      start: `${activeMonth}-01`,
    };
  }, [legacySlice, monthlySlices, effectiveRoleId, activeMonth, calendarEvents, roleConfigs]);

  const adminAllWorkspaces: Record<OperationalRoleId, OutletStoreState> = useMemo(() => {
    const result = {} as Record<OperationalRoleId, OutletStoreState>;
    const roleIds: OperationalRoleId[] = ['stock_accounting', 'gl', 'accounting'];
    for (const rId of roleIds) {
      const monthStates = selectableMonths.map((m) => adminMonthlySlices[`${rId}_${m}`]);
      const merged = mergeWorkspaceStates(adminLegacySlices[rId], ...monthStates);
      const outlets = roleConfigs[rId]?.outlets || [];
      result[rId] = {
        ...merged,
        visit: mergeAssignsIntoVisitMap(merged.visit, calendarEvents, rId, outlets),
        start: `${activeMonth}-01`,
      };
    }
    return result;
  }, [adminLegacySlices, adminMonthlySlices, selectableMonths, activeMonth, calendarEvents, roleConfigs]);

  const firebaseStorage: FirebaseStorageStats | null = useMemo(() => {
    if (currentAccount?.role !== 'admin') return null;

    const roleIds: OperationalRoleId[] = ['stock_accounting', 'gl', 'accounting'];
    let usedBytes = 0;
    let totalDocs = 0;

    for (const rId of roleIds) {
      usedBytes += estimateFirestoreDocBytes(`roleConfigs/${rId}`, roleConfigs[rId]);
      totalDocs += 1;
    }

    for (const wsBytes of Object.values(adminWorkspaceBytes)) {
      if (wsBytes > 0) {
        usedBytes += wsBytes;
        totalDocs += 1;
      }
    }

    const accountsRegistryMap: Record<string, unknown> = {};
    for (const acc of managedAccounts) {
      accountsRegistryMap[acc.id] = {
        email: acc.email,
        name: acc.name,
        role: acc.role,
        picName: acc.picName,
        active: acc.active,
      };
      usedBytes += estimateFirestoreDocBytes(`accounts/${acc.id}`, {
        email: acc.email,
        name: acc.name,
        role: acc.role,
        picName: acc.picName,
        active: acc.active,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: 'uid_placeholder_28chars_admin',
      });
      totalDocs += 1;
    }
    usedBytes += estimateFirestoreDocBytes('adminRegistry/accounts', {
      accounts: accountsRegistryMap,
      updatedAt: new Date(),
      updatedBy: 'uid_placeholder_28chars_admin',
    });
    totalDocs += 1;

    const effectiveLogCount = Math.max(inputLogs.length, totalInputLogCount);
    if (inputLogs.length > 0 && effectiveLogCount > 0) {
      const sampleTotal = inputLogs.reduce(
        (sum, log) => sum + estimateFirestoreDocBytes(`inputLogs/${log.id}`, log),
        0
      );
      const avgLogBytes = sampleTotal / inputLogs.length;
      usedBytes += Math.round(avgLogBytes * effectiveLogCount);
      totalDocs += effectiveLogCount;
    }

    for (const evt of calendarEvents) {
      usedBytes += estimateFirestoreDocBytes(`calendarEvents/${evt.id}`, evt);
      totalDocs += 1;
    }

    for (const rem of personalReminders) {
      usedBytes += estimateFirestoreDocBytes(`personalReminders/${rem.id}`, rem);
      totalDocs += 1;
    }

    for (const rec of savedRecords) {
      usedBytes += estimateFirestoreDocBytes(`savedRecords/${rec.id}`, rec);
      totalDocs += 1;
    }

    for (const bannerItem of calendarBanners) {
      usedBytes += estimateFirestoreDocBytes(`calendarMedia/${bannerItem.id}`, bannerItem);
      totalDocs += 1;
    }

    if (leaveApprovalFlow) {
      usedBytes += estimateFirestoreDocBytes('appSettings/leaveApprovalFlow', leaveApprovalFlow);
      totalDocs += 1;
    }

    for (const req of leaveRequests) {
      usedBytes += estimateFirestoreDocBytes(`leaveRequests/${req.id}`, req);
      totalDocs += 1;
    }

    const limitBytes = FIRESTORE_SPARK_LIMIT_BYTES;
    const remainingBytes = Math.max(0, limitBytes - usedBytes);
    const usedPercent = Math.min(100, (usedBytes / limitBytes) * 100);

    return {
      usedBytes,
      limitBytes,
      remainingBytes,
      usedPercent,
      totalDocs,
    };
  }, [
    currentAccount?.role,
    roleConfigs,
    adminWorkspaceBytes,
    managedAccounts,
    inputLogs,
    totalInputLogCount,
    calendarEvents,
    personalReminders,
    calendarBanners,
    savedRecords,
    leaveApprovalFlow,
    leaveRequests,
  ]);

  return {
    days,
    workspaceData,
    adminAllWorkspaces,
    managedAccounts,
    resetSecurity,
    inputLogs,
    calendarEvents,
    personalReminders,
    calendarBanners,
    savedRecords,
    leaveApprovalFlow,
    leaveRequests,
    firebaseStorage,
  };
}
