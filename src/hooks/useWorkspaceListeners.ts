import {
  Timestamp,
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OperationType, auth, db, handleFirestoreError } from '../firebase';
import {
  AccountProfile,
  AccountRole,
  AdminResetSecurityRecord,
  AppView,
  CalendarAssignStatus,
  CalendarBannerMedia,
  CalendarEvent,
  CalendarEventType,
  CalendarPicResponse,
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
  BUILT_IN_ROLE_IDS,
  DEFAULT_ROLE_CONFIGS,
  DEFAULT_START,
  FIRESTORE_SPARK_LIMIT_BYTES,
  buildMonthWorkingDays,
  buildOutletsByPicMap,
  canAccountManageCalendarAssigns,
  createDefaultCustomRoleConfig,
  estimateFirestoreDocBytes,
  getAccountPicUpper,
  getOrderedRoleIds,
  getRoleDisplayLabel,
  getRoleRefPrefix,
  isAccountLeaveApprover,
  isBuiltInRoleId,
  isValidRecordPrefix,
  isValidRoleId,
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
import { parseClosedMonths, parseUnlockedPastMonths } from './useAdminManagementActions';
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
  activeView: AppView;
  selectableMonths: string[];
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  setRoleConfigs: React.Dispatch<React.SetStateAction<Record<OperationalRoleId, RoleConfig>>>;
}

export function useWorkspaceListeners({
  authStatus,
  currentAccount,
  effectiveRoleId,
  activeMonth,
  activeView,
  selectableMonths,
  roleConfigs,
  setRoleConfigs,
}: UseWorkspaceListenersParams) {
  const [monthlySlices, setMonthlySlices] = useState<Record<string, WorkspaceSlice>>({});
  const [managedAccounts, setManagedAccounts] = useState<AccountProfile[]>([]);
  const [resetSecurity, setResetSecurity] = useState<AdminResetSecurityRecord | null>(null);
  const [inputLogs, setInputLogs] = useState<InputLogEntry[]>([]);
  const [rawCalendarEvents, setRawCalendarEvents] = useState<CalendarEvent[]>([]);
  const [assignResponsesByEvent, setAssignResponsesByEvent] = useState<
    Record<string, Record<string, CalendarPicResponse>>
  >({});
  const [personalReminders, setPersonalReminders] = useState<PersonalReminder[]>([]);
  const [calendarBanners, setCalendarBanners] = useState<CalendarBannerMedia[]>([]);
  const [savedRecords, setSavedRecords] = useState<SavedRecord[]>([]);
  const [leaveApprovalFlow, setLeaveApprovalFlow] = useState<LeaveApprovalFlowConfig | null>(null);
  const [appLogoDataUrl, setAppLogoDataUrl] = useState<string>('');
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [adminWorkspaceBytes, setAdminWorkspaceBytes] = useState<Record<string, number>>({});
  const [adminMonthlySlices, setAdminMonthlySlices] = useState<Record<string, WorkspaceSlice>>({});
  const loadedPrevMonthlyDocsRef = useRef<Set<string>>(new Set());
  const loadedAdminMonthlyDocsRef = useRef<Set<string>>(new Set());
  const loadedBannersRef = useRef<boolean>(false);
  const loadedRemindersRef = useRef<boolean>(false);
  const loadedResetSecurityRef = useRef<boolean>(false);
  const [monthlyRefreshSeq, setMonthlyRefreshSeq] = useState<number>(0);
  const [totalInputLogCount, setTotalInputLogCount] = useState<number>(0);

  const roleIdsKey = useMemo(() => getOrderedRoleIds(roleConfigs).join(','), [roleConfigs]);
  const orderedRoleIds = useMemo<OperationalRoleId[]>(
    () => (roleIdsKey ? roleIdsKey.split(',') : [...BUILT_IN_ROLE_IDS]),
    [roleIdsKey]
  );

  // Reset one-time cache refs when user signs out or switches account
  const currentAccountId = currentAccount?.id || '';
  useEffect(() => {
    loadedPrevMonthlyDocsRef.current.clear();
    loadedAdminMonthlyDocsRef.current.clear();
    loadedBannersRef.current = false;
    loadedRemindersRef.current = false;
    loadedResetSecurityRef.current = false;
  }, [authStatus, currentAccountId]);

  const refreshMonthlySlices = useCallback(() => {
    loadedPrevMonthlyDocsRef.current.clear();
    loadedAdminMonthlyDocsRef.current.clear();
    setMonthlyRefreshSeq((seq) => seq + 1);
  }, []);

  // Fetch roleConfigs on demand (rarely changes — one-time getDocs/getDoc instead of live onSnapshot)
  const refreshRoleConfigs = useCallback(async () => {
    if (authStatus !== 'ready' || !currentAccount) return;

    const parseRoleConfigDoc = (
      rId: OperationalRoleId,
      d: Record<string, unknown>,
      syncOutletsByPicForAdmin: boolean
    ): RoleConfig => {
      const unlockedPastMonths = parseUnlockedPastMonths(d.unlockedPastMonths);
      const closedMonths = parseClosedMonths(d.closedMonths);
      const parsedOutlets = Array.isArray(d.outlets) ? d.outlets : [];
      const parsedOutletsByPic = parseOutletsByPic(d.outletsByPic);
      const parsedMasterOutlets = parseMasterOutlets(d.masterOutlets);
      const parsedDayAdjustments = parseDayAdjustments(d.dayAdjustments);
      const expectedOutletsByPic = buildOutletsByPicMap(parsedOutlets);
      if (
        syncOutletsByPicForAdmin &&
        !areOutletsByPicEqual(parsedOutletsByPic, expectedOutletsByPic) &&
        auth.currentUser?.uid
      ) {
        void updateDoc(doc(db, 'roleConfigs', rId), {
          outletsByPic: expectedOutletsByPic,
          updatedAt: serverTimestamp(),
          updatedBy: auth.currentUser.uid,
        }).catch(() => {});
      }
      const builtInFallback = isBuiltInRoleId(rId) ? DEFAULT_ROLE_CONFIGS[rId] : undefined;
      return {
        roleId: rId,
        label: String(d.label || builtInFallback?.label || getRoleDisplayLabel(rId)),
        ...(isValidRecordPrefix(d.refPrefix)
          ? { refPrefix: d.refPrefix.trim().toUpperCase() }
          : builtInFallback?.refPrefix
            ? { refPrefix: builtInFallback.refPrefix }
            : { refPrefix: getRoleRefPrefix(rId) }),
        start: String(d.start || DEFAULT_START),
        ndays: Number(d.ndays || 25),
        ...(typeof d.openUntilMonth === 'string' && /^\d{4}-\d{2}$/.test(d.openUntilMonth)
          ? { openUntilMonth: d.openUntilMonth }
          : {}),
        ...(unlockedPastMonths.length > 0 ? { unlockedPastMonths } : {}),
        ...(closedMonths.length > 0 ? { closedMonths } : {}),
        tasks: sanitizeTaskDefinitions(d.tasks),
        outlets: parsedOutlets,
        ...(parsedMasterOutlets.length > 0 ? { masterOutlets: parsedMasterOutlets } : {}),
        ...(syncOutletsByPicForAdmin
          ? {
              outletsByPic: areOutletsByPicEqual(parsedOutletsByPic, expectedOutletsByPic)
                ? parsedOutletsByPic || expectedOutletsByPic
                : expectedOutletsByPic,
            }
          : parsedOutletsByPic
            ? { outletsByPic: parsedOutletsByPic }
            : {}),
        ...(parsedDayAdjustments.length > 0 ? { dayAdjustments: parsedDayAdjustments } : {}),
      };
    };

    const canListAllRoleConfigs = canAccountManageCalendarAssigns(currentAccount);

    if (canListAllRoleConfigs) {
      const syncOutlets = currentAccount.role === 'admin';
      try {
        const snap = await getDocs(query(collection(db, 'roleConfigs'), limit(40)));
        const nextMap: Record<OperationalRoleId, RoleConfig> = { ...DEFAULT_ROLE_CONFIGS };
        for (const docSnap of snap.docs) {
          const rId = docSnap.id;
          if (!isValidRoleId(rId)) continue;
          nextMap[rId] = parseRoleConfigDoc(
            rId,
            docSnap.data() as Record<string, unknown>,
            syncOutlets
          );
        }
        setRoleConfigs(nextMap);
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, 'roleConfigs');
      }
      return;
    }

    const targetRole: OperationalRoleId = currentAccount.role;
    const cfgPath = `roleConfigs/${targetRole}`;
    try {
      const snap = await getDoc(doc(db, 'roleConfigs', targetRole));
      if (snap.exists()) {
        const parsed = parseRoleConfigDoc(
          targetRole,
          snap.data() as Record<string, unknown>,
          false
        );
        setRoleConfigs((prev) => ({ ...prev, [targetRole]: parsed }));
      } else {
        const fallback =
          (isBuiltInRoleId(targetRole) ? DEFAULT_ROLE_CONFIGS[targetRole] : undefined) ||
          createDefaultCustomRoleConfig({
            roleId: targetRole,
            label: getRoleDisplayLabel(targetRole),
            refPrefix: getRoleRefPrefix(targetRole),
          });
        setRoleConfigs((prev) => ({ ...prev, [targetRole]: fallback }));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, cfgPath);
    }
  }, [authStatus, currentAccount, setRoleConfigs]);

  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    void refreshRoleConfigs();
  }, [authStatus, currentAccount, refreshRoleConfigs]);

  // Live-subscribe to own roleConfig for non-admin users (1 doc) so dayAdjustments & period locks take effect immediately
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount || currentAccount.role === 'admin') return;
    const targetRole: OperationalRoleId = currentAccount.role;
    const cfgPath = `roleConfigs/${targetRole}`;
    const unsub = onSnapshot(
      doc(db, 'roleConfigs', targetRole),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Record<string, unknown>;
        const unlockedPastMonths = parseUnlockedPastMonths(d.unlockedPastMonths);
        const closedMonths = parseClosedMonths(d.closedMonths);
        const parsedOutlets = Array.isArray(d.outlets) ? d.outlets : [];
        const parsedOutletsByPic = parseOutletsByPic(d.outletsByPic);
        const parsedMasterOutlets = parseMasterOutlets(d.masterOutlets);
        const parsedDayAdjustments = parseDayAdjustments(d.dayAdjustments);
        const builtInFallback = isBuiltInRoleId(targetRole)
          ? DEFAULT_ROLE_CONFIGS[targetRole]
          : undefined;
        const parsed: RoleConfig = {
          roleId: targetRole,
          label: String(d.label || builtInFallback?.label || getRoleDisplayLabel(targetRole)),
          ...(isValidRecordPrefix(d.refPrefix)
            ? { refPrefix: d.refPrefix.trim().toUpperCase() }
            : builtInFallback?.refPrefix
              ? { refPrefix: builtInFallback.refPrefix }
              : { refPrefix: getRoleRefPrefix(targetRole) }),
          start: String(d.start || DEFAULT_START),
          ndays: Number(d.ndays || 25),
          ...(typeof d.openUntilMonth === 'string' && /^\d{4}-\d{2}$/.test(d.openUntilMonth)
            ? { openUntilMonth: d.openUntilMonth }
            : {}),
          ...(unlockedPastMonths.length > 0 ? { unlockedPastMonths } : {}),
          ...(closedMonths.length > 0 ? { closedMonths } : {}),
          tasks: sanitizeTaskDefinitions(d.tasks),
          outlets: parsedOutlets,
          ...(parsedMasterOutlets.length > 0 ? { masterOutlets: parsedMasterOutlets } : {}),
          ...(parsedOutletsByPic ? { outletsByPic: parsedOutletsByPic } : {}),
          ...(parsedDayAdjustments.length > 0 ? { dayAdjustments: parsedDayAdjustments } : {}),
        };
        setRoleConfigs((prev) => ({ ...prev, [targetRole]: parsed }));
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, cfgPath);
      }
    );
    return () => unsub();
  }, [authStatus, currentAccount, setRoleConfigs]);

  // Listen live to active role's activeMonth only; fetch prevMonth once via getDoc (cached per session)
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;

    let cancelled = false;
    const targetRole: OperationalRoleId =
      currentAccount.role === 'admin' ? effectiveRoleId : currentAccount.role;
    const isAdminViewer = currentAccount.role === 'admin';
    const prevMonth = shiftMonthKey(activeMonth, -1);

    const activeDocId = `${targetRole}_${activeMonth}`;
    const activePath = `roleMonthlyWorkspaces/${activeDocId}`;
    const unsubActive = onSnapshot(
      doc(db, 'roleMonthlyWorkspaces', activeDocId),
      (snap) => {
        const rawData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        const nextSlice: WorkspaceSlice = rawData
          ? {
              ent: (rawData.ent as OutletStoreState['ent']) || {},
              visit: (rawData.visit as OutletStoreState['visit']) || {},
            }
          : EMPTY_SLICE;
        setMonthlySlices((prev) => ({ ...prev, [activeDocId]: nextSlice }));
        if (isAdminViewer) {
          const bytes = rawData ? estimateFirestoreDocBytes(activePath, rawData) : 0;
          setAdminWorkspaceBytes((prev) =>
            prev[activeDocId] === bytes ? prev : { ...prev, [activeDocId]: bytes }
          );
          setAdminMonthlySlices((prev) => ({ ...prev, [activeDocId]: nextSlice }));
        }
      },
      (error) => handleFirestoreError(error, OperationType.GET, activePath)
    );

    if (prevMonth !== activeMonth) {
      const prevDocId = `${targetRole}_${prevMonth}`;
      const prevPath = `roleMonthlyWorkspaces/${prevDocId}`;
      if (!loadedPrevMonthlyDocsRef.current.has(prevDocId)) {
        void getDoc(doc(db, 'roleMonthlyWorkspaces', prevDocId))
          .then((snap) => {
            if (cancelled) return;
            loadedPrevMonthlyDocsRef.current.add(prevDocId);
            const rawData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            const nextSlice: WorkspaceSlice = rawData
              ? {
                  ent: (rawData.ent as OutletStoreState['ent']) || {},
                  visit: (rawData.visit as OutletStoreState['visit']) || {},
                }
              : EMPTY_SLICE;
            setMonthlySlices((prev) => ({ ...prev, [prevDocId]: nextSlice }));
            if (isAdminViewer) {
              loadedAdminMonthlyDocsRef.current.add(prevDocId);
              const bytes = rawData ? estimateFirestoreDocBytes(prevPath, rawData) : 0;
              setAdminWorkspaceBytes((prev) =>
                prev[prevDocId] === bytes ? prev : { ...prev, [prevDocId]: bytes }
              );
              setAdminMonthlySlices((prev) => ({ ...prev, [prevDocId]: nextSlice }));
            }
          })
          .catch((error) => {
            loadedPrevMonthlyDocsRef.current.delete(prevDocId);
            handleFirestoreError(error, OperationType.GET, prevPath);
          });
      }
    }

    return () => {
      cancelled = true;
      unsubActive();
    };
  }, [authStatus, currentAccount, effectiveRoleId, activeMonth, monthlyRefreshSeq]);

  // Listen to calendarEvents and calendarAssignResponses
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;

    const unsubs: Array<() => void> = [];

    const isAdminViewer = canAccountManageCalendarAssigns(currentAccount);
    const myPicUpper = getAccountPicUpper(currentAccount);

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
      const assignedDivision: OperationalRoleId | '' = isValidRoleId(d.assignedDivision)
        ? d.assignedDivision
        : '';
      const assignStatus: CalendarAssignStatus =
        d.assignStatus === 'completed' || d.assignStatus === 'cancelled'
          ? d.assignStatus
          : 'assigned';
      const assignedRole: OperationalRoleId | undefined = isValidRoleId(d.assignedRole)
        ? d.assignedRole
        : assignedDivision || undefined;
      const dismissedBy = Array.isArray(d.dismissedBy)
        ? d.dismissedBy.filter((item): item is string => typeof item === 'string' && item.length > 0)
        : [];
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
        dismissedBy,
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
            setRawCalendarEvents(sortCalendarEvents(snap.docs.map(mapCalendarDoc)));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'calendarEvents')
        )
      );
    } else {
      // Single-field queries (zero composite index needed):
      // 'assigns' fetches all assign docs so users can see companions going together
      // on the same assign (including cross-division & historical assigns); UI filtering
      // still restricts display strictly to assigns that include the current user.
      type BucketKey = 'assigns' | 'visible';
      const buckets: Record<BucketKey, Map<string, CalendarEvent>> = {
        assigns: new Map(),
        visible: new Map(),
      };
      const flushMergedEvents = () => {
        const merged = new Map<string, CalendarEvent>();
        for (const map of [buckets.assigns, buckets.visible]) {
          for (const [id, evt] of map.entries()) {
            merged.set(id, evt);
          }
        }
        setRawCalendarEvents(sortCalendarEvents(Array.from(merged.values())));
      };

      const attachBucketQuery = (
        bucketKey: BucketKey,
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

      attachBucketQuery(
        'assigns',
        query(collection(db, 'calendarEvents'), where('eventType', '==', 'assign'))
      );
      attachBucketQuery(
        'visible',
        query(
          collection(db, 'calendarEvents'),
          where('visibleTo', 'array-contains', currentAccount.role)
        )
      );
    }

    // Listen to dedicated /calendarAssignResponses (per-PIC & per-occurrence responses)
    interface ParsedAssignResponseDoc {
      eventId: string;
      responseKey: string;
      entry: CalendarPicResponse;
    }
    const parseAssignResponseDoc = (
      raw: Record<string, unknown>
    ): ParsedAssignResponseDoc | null => {
      const eventId = typeof raw.eventId === 'string' ? raw.eventId.trim() : '';
      const responseKey =
        typeof raw.responseKey === 'string' ? raw.responseKey.trim().toUpperCase() : '';
      if (!eventId || !responseKey) return null;
      const status: CalendarAssignStatus =
        raw.status === 'completed' || raw.status === 'cancelled' ? raw.status : 'assigned';
      return {
        eventId,
        responseKey,
        entry: {
          status,
          returnTime: typeof raw.returnTime === 'string' ? raw.returnTime : '',
          cancelReason: typeof raw.cancelReason === 'string' ? raw.cancelReason : '',
        },
      };
    };
    const buildResponsesByEventMap = (
      docs: Iterable<ParsedAssignResponseDoc>
    ): Record<string, Record<string, CalendarPicResponse>> => {
      const grouped: Record<string, Record<string, CalendarPicResponse>> = {};
      for (const item of docs) {
        if (!grouped[item.eventId]) grouped[item.eventId] = {};
        grouped[item.eventId][item.responseKey] = item.entry;
      }
      return grouped;
    };

    if (isAdminViewer) {
      const responsesQuery = query(collection(db, 'calendarAssignResponses'), limit(2000));
      unsubs.push(
        onSnapshot(
          responsesQuery,
          (snap) => {
            const parsed: ParsedAssignResponseDoc[] = [];
            snap.docs.forEach((docSnap) => {
              const item = parseAssignResponseDoc(docSnap.data() as Record<string, unknown>);
              if (item) parsed.push(item);
            });
            setAssignResponsesByEvent(buildResponsesByEventMap(parsed));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'calendarAssignResponses')
        )
      );
    } else {
      type RespBucketKey = 'pic' | 'role';
      const respBuckets: Record<RespBucketKey, Map<string, ParsedAssignResponseDoc>> = {
        pic: new Map(),
        role: new Map(),
      };
      const flushMergedResponses = () => {
        const merged = new Map<string, ParsedAssignResponseDoc>();
        for (const map of [respBuckets.pic, respBuckets.role]) {
          for (const [id, item] of map.entries()) {
            merged.set(id, item);
          }
        }
        setAssignResponsesByEvent(buildResponsesByEventMap(merged.values()));
      };
      const attachRespBucket = (bucketKey: RespBucketKey, q: ReturnType<typeof query>) => {
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              const nextMap = new Map<string, ParsedAssignResponseDoc>();
              snap.docs.forEach((docSnap) => {
                const item = parseAssignResponseDoc(docSnap.data() as Record<string, unknown>);
                if (item) nextMap.set(docSnap.id, item);
              });
              respBuckets[bucketKey] = nextMap;
              flushMergedResponses();
            },
            (error) => handleFirestoreError(error, OperationType.LIST, 'calendarAssignResponses')
          )
        );
      };
      if (myPicUpper) {
        attachRespBucket(
          'pic',
          query(collection(db, 'calendarAssignResponses'), where('picUpper', '==', myPicUpper))
        );
      }
      attachRespBucket(
        'role',
        query(collection(db, 'calendarAssignResponses'), where('assignedRole', '==', currentAccount.role))
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authStatus, currentAccount]);

  // Lazy-load personalReminders (self-only, rarely changed — one-time getDocs on calendar view)
  const refreshPersonalReminders = useCallback(async () => {
    if (authStatus !== 'ready' || !currentAccount) return;
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    try {
      const snap = await getDocs(
        query(collection(db, 'personalReminders'), where('createdBy', '==', uid))
      );
      loadedRemindersRef.current = true;
      const list: PersonalReminder[] = snap.docs
        .map((docSnap) => {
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
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'personalReminders');
    }
  }, [authStatus, currentAccount]);

  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    if (activeView !== 'calendar' || loadedRemindersRef.current) return;
    void refreshPersonalReminders();
  }, [authStatus, currentAccount, activeView, refreshPersonalReminders]);

  // Live-subscribe to calendarMedia banners while on calendar view so all active users immediately see Admin-added images
  const parseCalendarBannersDocs = useCallback(
    (docs: Array<{ id: string; data: () => Record<string, unknown> }>) => {
      const list: CalendarBannerMedia[] = [];
      for (const docSnap of docs) {
        const d = docSnap.data();
        const imageDataUrl = typeof d.imageDataUrl === 'string' ? d.imageDataUrl : '';
        if (!imageDataUrl.startsWith('data:image/')) continue;
        const updatedAtIso =
          d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
        const sortOrder =
          typeof d.sortOrder === 'number' && Number.isFinite(d.sortOrder)
            ? Math.max(0, Math.floor(d.sortOrder))
            : 0;
        const rawVisibleTo = Array.isArray(d.visibleTo)
          ? d.visibleTo.filter((r): r is OperationalRoleId => isValidRoleId(String(r)))
          : [];
        list.push({
          id: docSnap.id,
          imageDataUrl,
          caption: typeof d.caption === 'string' ? d.caption : '',
          fileName: typeof d.fileName === 'string' ? d.fileName : '',
          sortOrder,
          visibleTo: rawVisibleTo.length > 0 ? rawVisibleTo : [...BUILT_IN_ROLE_IDS],
          updatedBy: String(d.updatedBy || ''),
          updatedByName: String(d.updatedByName || ''),
          updatedAtIso,
        });
      }
      list.sort(
        (a, b) =>
          (b.sortOrder ?? 0) - (a.sortOrder ?? 0) ||
          (b.updatedAtIso || '').localeCompare(a.updatedAtIso || '') ||
          b.id.localeCompare(a.id)
      );
      return list;
    },
    []
  );

  const refreshCalendarBanners = useCallback(async () => {
    if (authStatus !== 'ready' || !currentAccount) return;
    const mediaQuery = query(collection(db, 'calendarMedia'), limit(30));
    try {
      const snap = await getDocs(mediaQuery);
      loadedBannersRef.current = true;
      setCalendarBanners(parseCalendarBannersDocs(snap.docs));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'calendarMedia');
    }
  }, [authStatus, currentAccount, parseCalendarBannersDocs]);

  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    if (activeView !== 'calendar') return;

    const mediaQuery = query(collection(db, 'calendarMedia'), limit(30));
    const unsub = onSnapshot(
      mediaQuery,
      (snap) => {
        loadedBannersRef.current = true;
        setCalendarBanners(parseCalendarBannersDocs(snap.docs));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'calendarMedia');
      }
    );

    return () => unsub();
  }, [authStatus, currentAccount, activeView, parseCalendarBannersDocs]);

  // Lazy-load savedRecords only when viewing Input Harian or Export
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    if (activeView !== 'input' && activeView !== 'export') return;

    const canAccessAllRecords =
      currentAccount.role === 'admin' || currentAccount.role === 'accounting';
    const recordsQuery = canAccessAllRecords
      ? query(collection(db, 'savedRecords'), orderBy('date', 'desc'), limit(500))
      : query(collection(db, 'savedRecords'), where('department', '==', currentAccount.role));

    const unsub = onSnapshot(
      recordsQuery,
      (snap) => {
        const list: SavedRecord[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            const createdAtIso =
              d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : undefined;
            const updatedAtIso =
              d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
            return {
              id: docSnap.id,
              refCode: String(d.refCode || docSnap.id),
              prefix: (isValidRecordPrefix(d.prefix)
                ? d.prefix.trim().toUpperCase()
                : 'SA') as RecordPrefix,
              yymm: String(d.yymm || ''),
              department: (isValidRoleId(d.department)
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
    );

    return () => unsub();
  }, [authStatus, currentAccount, activeView]);

  // Fetch appSettings/leaveApprovalFlow once on login (rarely changed)
  const refreshLeaveApprovalFlow = useCallback(async () => {
    if (authStatus !== 'ready' || !currentAccount) return;
    const flowPath = 'appSettings/leaveApprovalFlow';
    try {
      const snap = await getDoc(doc(db, 'appSettings', 'leaveApprovalFlow'));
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
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, flowPath);
    }
  }, [authStatus, currentAccount]);

  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refreshLeaveApprovalFlow();
    });
    return () => {
      cancelled = true;
    };
  }, [authStatus, currentAccount, refreshLeaveApprovalFlow]);

  // Fetch appSettings/branding once on login (rarely changed)
  const refreshAppLogo = useCallback(async () => {
    if (authStatus !== 'ready' || !currentAccount) return;
    const brandingPath = 'appSettings/branding';
    try {
      const snap = await getDoc(doc(db, 'appSettings', 'branding'));
      if (!snap.exists()) {
        setAppLogoDataUrl('');
        return;
      }
      const d = snap.data();
      setAppLogoDataUrl(typeof d.logoDataUrl === 'string' ? d.logoDataUrl : '');
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, brandingPath);
    }
  }, [authStatus, currentAccount]);

  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refreshAppLogo();
    });
    return () => {
      cancelled = true;
    };
  }, [authStatus, currentAccount, refreshAppLogo]);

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

  // Admin-only workspaces: one-time getDoc for active/prev month across other roles; lazy-load historical months only on Export
  useEffect(() => {
    if (authStatus !== 'ready' || currentAccount?.role !== 'admin') {
      loadedAdminMonthlyDocsRef.current.clear();
      return;
    }

    let cancelled = false;
    const prevActiveMonth = shiftMonthKey(activeMonth, -1);
    const monthsToEnsure =
      activeView === 'export'
        ? selectableMonths
        : prevActiveMonth === activeMonth
          ? [activeMonth]
          : [prevActiveMonth, activeMonth];

    const applyMonthlySnap = (
      docId: string,
      mPath: string,
      exists: boolean,
      rawData: Record<string, unknown> | null
    ) => {
      const bytes = exists && rawData ? estimateFirestoreDocBytes(mPath, rawData) : 0;
      setAdminWorkspaceBytes((prev) => (prev[docId] === bytes ? prev : { ...prev, [docId]: bytes }));
      setAdminMonthlySlices((prev) => ({
        ...prev,
        [docId]: {
          ent: (rawData?.ent as OutletStoreState['ent']) || {},
          visit: (rawData?.visit as OutletStoreState['visit']) || {},
        },
      }));
    };

    for (const rId of orderedRoleIds) {
      for (const mKey of monthsToEnsure) {
        // Active role's activeMonth is already live-listened via monthlySlices above (avoid duplicate read/listener)
        if (rId === effectiveRoleId && mKey === activeMonth) continue;
        const docId = `${rId}_${mKey}`;
        const mPath = `roleMonthlyWorkspaces/${docId}`;
        if (!loadedAdminMonthlyDocsRef.current.has(docId)) {
          void getDoc(doc(db, 'roleMonthlyWorkspaces', docId))
            .then((snap) => {
              if (cancelled) return;
              loadedAdminMonthlyDocsRef.current.add(docId);
              applyMonthlySnap(
                docId,
                mPath,
                snap.exists(),
                snap.exists() ? (snap.data() as Record<string, unknown>) : null
              );
            })
            .catch((error) => {
              loadedAdminMonthlyDocsRef.current.delete(docId);
              handleFirestoreError(error, OperationType.GET, mPath);
            });
        }
      }
    }

    return () => {
      cancelled = true;
    };
  }, [
    authStatus,
    currentAccount,
    effectiveRoleId,
    activeMonth,
    activeView,
    selectableMonths,
    orderedRoleIds,
    monthlyRefreshSeq,
  ]);

  // Admin & Accounting: fetch adminRegistry/accounts once on login (rarely changed — refreshed on account mutations)
  const refreshManagedAccounts = useCallback(async () => {
    if (authStatus !== 'ready' || !canAccountManageCalendarAssigns(currentAccount)) {
      return;
    }

    const regPath = 'adminRegistry/accounts';
    try {
      const snap = await getDoc(doc(db, 'adminRegistry', 'accounts'));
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
            ...(typeof val.photoDataUrl === 'string' && val.photoDataUrl.startsWith('data:image/')
              ? { photoDataUrl: val.photoDataUrl }
              : {}),
            active: Boolean(val.active),
          }))
          .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
        setManagedAccounts(list);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, regPath);
    }
  }, [authStatus, currentAccount]);

  useEffect(() => {
    if (authStatus !== 'ready' || !canAccountManageCalendarAssigns(currentAccount)) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refreshManagedAccounts();
    });
    return () => {
      cancelled = true;
    };
  }, [authStatus, currentAccount, refreshManagedAccounts]);

  // Admin-only lazy fetch: adminRegistry/resetSecurity (only needed in Export / Reset view)
  const refreshResetSecurity = useCallback(async () => {
    if (authStatus !== 'ready' || currentAccount?.role !== 'admin') return;
    const resetSecPath = 'adminRegistry/resetSecurity';
    try {
      const snap = await getDoc(doc(db, 'adminRegistry', 'resetSecurity'));
      loadedResetSecurityRef.current = true;
      if (snap.exists()) {
        const d = snap.data();
        const passwordHash = typeof d.passwordHash === 'string' ? d.passwordHash : '';
        const salt = typeof d.salt === 'string' ? d.salt : '';
        const iterations =
          typeof d.iterations === 'number' && Number.isInteger(d.iterations) && d.iterations > 0
            ? d.iterations
            : 100000;
        const failedAttempts =
          typeof d.failedAttempts === 'number' &&
          Number.isInteger(d.failedAttempts) &&
          d.failedAttempts >= 0
            ? d.failedAttempts
            : 0;
        const lockoutUntilMs =
          typeof d.lockoutUntilMs === 'number' &&
          Number.isFinite(d.lockoutUntilMs) &&
          d.lockoutUntilMs >= 0
            ? Math.floor(d.lockoutUntilMs)
            : 0;
        const updatedAtIso =
          d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
        if (/^[0-9a-f]{64}$/.test(passwordHash) && /^[0-9a-f]{32}$/.test(salt)) {
          setResetSecurity({
            passwordHash,
            salt,
            iterations,
            failedAttempts,
            lockoutUntilMs,
            updatedBy: String(d.updatedBy || ''),
            updatedAtIso,
          });
        } else {
          setResetSecurity(null);
        }
      } else {
        setResetSecurity(null);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, resetSecPath);
    }
  }, [authStatus, currentAccount]);

  useEffect(() => {
    if (authStatus !== 'ready' || currentAccount?.role !== 'admin') return;
    if (activeView !== 'export' || loadedResetSecurityRef.current) return;
    void refreshResetSecurity();
  }, [authStatus, currentAccount, activeView, refreshResetSecurity]);

  // Admin-only lazy fetch: inputLogs (only loaded when opening Log Aktivitas or Export)
  const refreshInputLogs = useCallback(async () => {
    if (authStatus !== 'ready' || currentAccount?.role !== 'admin') return;
    try {
      const logsQuery = query(collection(db, 'inputLogs'), orderBy('createdAt', 'desc'), limit(300));
      const snap = await getDocs(logsQuery);
      const list: InputLogEntry[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const action =
          d.action === 'set' || d.action === 'clear' || d.action === 'edit' ? d.action : undefined;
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
      const countSnap = await getCountFromServer(collection(db, 'inputLogs'));
      setTotalInputLogCount(countSnap.data().count);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'inputLogs');
    }
  }, [authStatus, currentAccount]);

  useEffect(() => {
    if (authStatus !== 'ready' || currentAccount?.role !== 'admin') return;
    if (activeView !== 'admin_logs' && activeView !== 'export') return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refreshInputLogs();
    });
    return () => {
      cancelled = true;
    };
  }, [authStatus, currentAccount, activeView, refreshInputLogs]);

  const days = useMemo(() => buildMonthWorkingDays(activeMonth), [activeMonth]);

  const calendarEvents = useMemo<CalendarEvent[]>(() => {
    if (Object.keys(assignResponsesByEvent).length === 0) return rawCalendarEvents;
    return rawCalendarEvents.map((evt) => {
      const external = assignResponsesByEvent[evt.id];
      if (!external) return evt;
      return {
        ...evt,
        picResponses: external,
      };
    });
  }, [rawCalendarEvents, assignResponsesByEvent]);

  const workspaceData: OutletStoreState = useMemo(() => {
    const prevMonth = shiftMonthKey(activeMonth, -1);
    const merged = mergeWorkspaceStates(
      monthlySlices[`${effectiveRoleId}_${prevMonth}`],
      monthlySlices[`${effectiveRoleId}_${activeMonth}`]
    );
    const outlets = roleConfigs[effectiveRoleId]?.outlets || [];
    return {
      ...merged,
      visit: mergeAssignsIntoVisitMap(merged.visit, calendarEvents, effectiveRoleId, outlets),
      start: `${activeMonth}-01`,
    };
  }, [monthlySlices, effectiveRoleId, activeMonth, calendarEvents, roleConfigs]);

  const adminAllWorkspaces: Record<OperationalRoleId, OutletStoreState> = useMemo(() => {
    const result = {} as Record<OperationalRoleId, OutletStoreState>;
    for (const rId of orderedRoleIds) {
      const monthStates = selectableMonths.map(
        (m) =>
          (rId === effectiveRoleId ? monthlySlices[`${rId}_${m}`] : undefined) ||
          adminMonthlySlices[`${rId}_${m}`]
      );
      const merged = mergeWorkspaceStates(...monthStates);
      const outlets = roleConfigs[rId]?.outlets || [];
      result[rId] = {
        ...merged,
        visit: mergeAssignsIntoVisitMap(merged.visit, calendarEvents, rId, outlets),
        start: `${activeMonth}-01`,
      };
    }
    return result;
  }, [
    adminMonthlySlices,
    monthlySlices,
    effectiveRoleId,
    selectableMonths,
    activeMonth,
    calendarEvents,
    roleConfigs,
    orderedRoleIds,
  ]);

  const firebaseStorage: FirebaseStorageStats | null = useMemo(() => {
    if (currentAccount?.role !== 'admin') return null;

    let usedBytes = 0;
    let totalDocs = 0;

    for (const rId of orderedRoleIds) {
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

    for (const evt of rawCalendarEvents) {
      usedBytes += estimateFirestoreDocBytes(`calendarEvents/${evt.id}`, evt);
      totalDocs += 1;
    }

    for (const [eventId, respMap] of Object.entries(assignResponsesByEvent)) {
      for (const [respKey, entry] of Object.entries(respMap)) {
        usedBytes += estimateFirestoreDocBytes(
          `calendarAssignResponses/${eventId}__${respKey}`,
          { eventId, responseKey: respKey, ...entry }
        );
        totalDocs += 1;
      }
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

    if (appLogoDataUrl) {
      usedBytes += estimateFirestoreDocBytes('appSettings/branding', { logoDataUrl: appLogoDataUrl });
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
    orderedRoleIds,
    adminWorkspaceBytes,
    managedAccounts,
    inputLogs,
    totalInputLogCount,
    rawCalendarEvents,
    assignResponsesByEvent,
    personalReminders,
    calendarBanners,
    savedRecords,
    leaveApprovalFlow,
    appLogoDataUrl,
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
    appLogoDataUrl,
    leaveRequests,
    firebaseStorage,
    refreshRoleConfigs,
    refreshManagedAccounts,
    refreshLeaveApprovalFlow,
    refreshAppLogo,
    refreshResetSecurity,
    refreshCalendarBanners,
    refreshPersonalReminders,
    refreshMonthlySlices,
    refreshInputLogs,
  };
}
