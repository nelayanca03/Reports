import { Suspense, lazy, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { AssignNotificationBanner } from './components/AssignNotificationBanner';
import { LoginView } from './components/LoginView';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';

const loadAdminExportTools = () => import('./components/AdminExportTools');
const loadAdminLogsView = () => import('./components/AdminLogsView');
const loadAdminTasksOutletsView = () => import('./components/AdminTasksOutletsView');
const loadInputHarianView = () => import('./components/InputHarianView');
const loadKalenderView = () => import('./components/KalenderView');
const loadKunjunganView = () => import('./components/KunjunganView');
const loadLeaveRequestsView = () => import('./components/LeaveRequestsView');
const loadRekapRankingView = () => import('./components/RekapRankingView');

const AdminExportTools = lazy(() =>
  loadAdminExportTools().then((m) => ({ default: m.AdminExportTools }))
);
const AdminLogsView = lazy(() =>
  loadAdminLogsView().then((m) => ({ default: m.AdminLogsView }))
);
const AdminTasksOutletsView = lazy(() =>
  loadAdminTasksOutletsView().then((m) => ({ default: m.AdminTasksOutletsView }))
);
const InputHarianView = lazy(() =>
  loadInputHarianView().then((m) => ({ default: m.InputHarianView }))
);
const KalenderView = lazy(() =>
  loadKalenderView().then((m) => ({ default: m.KalenderView }))
);
const KunjunganView = lazy(() =>
  loadKunjunganView().then((m) => ({ default: m.KunjunganView }))
);
const LeaveRequestsView = lazy(() =>
  loadLeaveRequestsView().then((m) => ({ default: m.LeaveRequestsView }))
);
const RekapRankingView = lazy(() =>
  loadRekapRankingView().then((m) => ({ default: m.RekapRankingView }))
);
import { BOOTSTRAPPED_ADMIN_EMAIL } from './firebase';
import { useAuthAndRoleData } from './hooks/useAuthAndRoleData';
import { AppView, OperationalRoleId, SavedRecord } from './types/outlet';
import { downloadXlsxWorkbook } from './utils/exportXlsx';
import {
  buildDailyFleetTable,
  buildMonthWorkingDays,
  buildRecapTable,
  buildVisitTable,
  canAccountEditPic,
  currentMonthKey,
  getAdminOverdueReturnTimeNotifications,
  getPendingAssignNotificationItems,
  getPendingManualVisitReturnNotifications,
  getPeopleMap,
  getPersonList,
  isSunday,
  mergeWorkspaceStates,
  nearestWorkingDay,
  resolveAccountPic,
  sortAssignNotificationItems,
  todayIso,
  yesterdayIso,
} from './utils/outletLogic';

const VIEW_ORDER: Record<AppView, number> = {
  calendar: 0,
  leave: 1,
  input: 2,
  rekap: 3,
  kunj: 4,
  export: 5,
  admin_tasks: 6,
  admin_accounts: 6,
  admin_logs: 7,
};

const VIEW_PREFETCHERS: Record<AppView, () => Promise<unknown>> = {
  calendar: loadKalenderView,
  leave: loadLeaveRequestsView,
  input: loadInputHarianView,
  rekap: loadRekapRankingView,
  kunj: loadKunjunganView,
  export: loadAdminExportTools,
  admin_tasks: loadAdminTasksOutletsView,
  admin_accounts: loadAdminTasksOutletsView,
  admin_logs: loadAdminLogsView,
};

function prefetchViewChunk(view: AppView) {
  void VIEW_PREFETCHERS[view]?.().catch(() => {});
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('calendar');

  const {
    firebaseUser,
    authStatus,
    authError,
    currentAccount,
    activeRoleId,
    setActiveRoleId,
    activeMonth,
    setActiveMonth,
    selectableMonths,
    isActivePeriodOpen,
    canAccessMonthForWrite,
    rawRoleConfigs,
    roleConfigs,
    activeConfig,
    days,
    store,
    allWorkspaces,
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
    isLeaveApprover,
    firebaseStorage,
    theme,
    toggleTheme,
    signInWithGoogle,
    signOutUser,
    saveOutletDayEntries,
    saveMultipleOutletDayEntries,
    saveVisitDay,
    saveManualVisitReturnTime,
    saveRoleConfig,
    createRoleConfig,
    deleteCustomRole,
    saveMasterOutletsAllRoles,
    saveLeaveApprovalFlow,
    saveAppLogo,
    saveOpenUntilMonthAllRoles,
    togglePastMonthAllRoles,
    togglePeriodStatusAllRoles,
    saveDayAdjustmentAllRoles,
    saveDayAdjustmentsBatch,
    deleteDayAdjustmentAllRoles,
    saveAccount,
    deleteAccount,
    importWorkspaceData,
    resetRoleWorkspace,
    saveResetPassword,
    resetAllUserInputData,
    createCalendarEvent,
    updateCalendarEvent,
    deleteCalendarEvent,
    bulkCreateAssignEvents,
    updateAssignResponse,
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
  } = useAuthAndRoleData(activeView);

  const [viewDirection, setViewDirection] = useState<'forward' | 'backward' | 'neutral'>('neutral');
  const [isViewPending, startViewTransition] = useTransition();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const lastScrolledViewRef = useRef<string>('calendar');

  // Sync shared website favicon to the browser tab for all users
  useEffect(() => {
    const FAVICON_CACHE_KEY = 'uho_app_favicon_v1';
    let effectiveHref = appLogoDataUrl;

    if (authStatus === 'ready') {
      try {
        if (effectiveHref) {
          window.localStorage.setItem(FAVICON_CACHE_KEY, effectiveHref);
        } else {
          window.localStorage.removeItem(FAVICON_CACHE_KEY);
        }
      } catch {
        // Ignore storage quota / privacy mode errors
      }
    } else if (!effectiveHref) {
      try {
        effectiveHref = window.localStorage.getItem(FAVICON_CACHE_KEY) || '';
      } catch {
        effectiveHref = '';
      }
    }

    const rels = ['icon', 'shortcut icon', 'apple-touch-icon'];
    if (effectiveHref) {
      rels.forEach((rel) => {
        let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
        if (!link) {
          link = document.createElement('link');
          link.rel = rel;
          document.head.appendChild(link);
        }
        link.href = effectiveHref;
      });
    } else {
      rels.forEach((rel) => {
        const existing = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
        if (existing) existing.remove();
      });
    }
  }, [appLogoDataUrl, authStatus]);

  const navigateToView = useCallback(
    (nextView: AppView, beforeSwitch?: () => void) => {
      prefetchViewChunk(nextView);
      const currentOrder = VIEW_ORDER[activeView] ?? 0;
      const nextOrder = VIEW_ORDER[nextView] ?? 0;
      const nextDirection =
        nextOrder > currentOrder
          ? 'forward'
          : nextOrder < currentOrder
            ? 'backward'
            : 'neutral';
      startViewTransition(() => {
        beforeSwitch?.();
        setViewDirection(nextDirection);
        setActiveView(nextView);
      });
    },
    [activeView]
  );

  const [selectedPerson, setSelectedPerson] = useState<string>('');
  const [selectedOutlet, setSelectedOutlet] = useState<string>('');
  const [selectedDay, setSelectedDay] = useState<string>(() =>
    nearestWorkingDay(days, yesterdayIso())
  );

  const [selectedTask, setSelectedTask] = useState<string>('memo');
  const [recapDate, setRecapDate] = useState<string>(() => todayIso());
  const [rekapDateMode, setRekapDateMode] = useState<'single' | 'range'>('single');
  const [rekapRangeFrom, setRekapRangeFrom] = useState<string>(() => days[0] || todayIso());
  const [rekapRangeTo, setRekapRangeTo] = useState<string>(() => todayIso());
  const [dailyModalJumpTrigger, setDailyModalJumpTrigger] = useState<number>(0);
  const [editingDailyRecord, setEditingDailyRecord] = useState<SavedRecord | null>(null);
  const [calendarFocusAssign, setCalendarFocusAssign] = useState<{
    eventId: string;
    date: string;
    seq: number;
  } | null>(null);
  const [calendarFocusVisit, setCalendarFocusVisit] = useState<{
    roleId: OperationalRoleId;
    person: string;
    date: string;
    entryId: string;
    seq: number;
  } | null>(null);

  const accountId = currentAccount?.id || '';
  const [prevAccountId, setPrevAccountId] = useState<string>('');
  const [prevActiveMonth, setPrevActiveMonth] = useState<string>(activeMonth);

  const personList = getPersonList(activeConfig.outlets);
  const peopleMap = getPeopleMap(activeConfig.outlets);

  if (prevAccountId !== accountId) {
    setPrevAccountId(accountId);
    if (accountId) {
      setActiveView('calendar');
      if (personList.length > 0) {
        const ownPic = resolveAccountPic(currentAccount, activeConfig.outlets);
        const nextPerson =
          ownPic && personList.includes(ownPic) ? ownPic : personList[0];
        setSelectedPerson(nextPerson);
        setSelectedOutlet((peopleMap[nextPerson] || [])[0] || '');
      } else {
        setSelectedPerson('');
        setSelectedOutlet('');
      }
    } else {
      setSelectedPerson('');
      setSelectedOutlet('');
    }
  }

  if (prevActiveMonth !== activeMonth && days.length > 0) {
    setPrevActiveMonth(activeMonth);
    const today = todayIso();
    const curMonth = currentMonthKey(today);
    setSelectedDay(
      activeMonth === curMonth
        ? nearestWorkingDay(days, yesterdayIso())
        : activeMonth < curMonth
          ? days[days.length - 1]
          : days[0]
    );
    setRecapDate(
      activeMonth === curMonth
        ? today
        : activeMonth < curMonth
          ? days[days.length - 1]
          : days[0]
    );
    setRekapRangeFrom(days[0]);
    setRekapRangeTo(
      activeMonth === curMonth
        ? today
        : activeMonth < curMonth
          ? days[days.length - 1]
          : days[0]
    );
  }

  const effectiveSelectedPerson =
    personList.length === 0
      ? ''
      : personList.includes(selectedPerson)
        ? selectedPerson
        : (() => {
            const ownPic = resolveAccountPic(currentAccount, activeConfig.outlets);
            return ownPic && personList.includes(ownPic) ? ownPic : personList[0];
          })();

  const outletsForEffectivePerson = peopleMap[effectiveSelectedPerson] || [];
  const effectiveSelectedOutlet =
    outletsForEffectivePerson.length === 0
      ? ''
      : outletsForEffectivePerson.includes(selectedOutlet)
        ? selectedOutlet
        : outletsForEffectivePerson[0];

  const effectiveSelectedTask =
    activeConfig.tasks.length > 0 &&
    !activeConfig.tasks.some((t) => t.key === selectedTask)
      ? activeConfig.tasks[0].key
      : selectedTask;

  const today = todayIso();
  const curMonth = currentMonthKey(today);
  const effectiveSelectedDay =
    days.length === 0 || days.includes(selectedDay)
      ? selectedDay
      : activeMonth === curMonth
        ? nearestWorkingDay(days, yesterdayIso())
        : activeMonth < curMonth
          ? days[days.length - 1]
          : days[0];

  const effectiveRecapDate =
    days.length === 0 || recapDate.slice(0, 7) === activeMonth
      ? recapDate
      : activeMonth === curMonth
        ? today
        : activeMonth < curMonth
          ? days[days.length - 1]
          : days[0];

  const effectiveRekapRangeFrom =
    days.length === 0 || rekapRangeFrom.slice(0, 7) === activeMonth
      ? rekapRangeFrom
      : days[0];

  const effectiveRekapRangeTo =
    days.length === 0 || rekapRangeTo.slice(0, 7) === activeMonth
      ? rekapRangeTo
      : activeMonth === curMonth
        ? today
        : activeMonth < curMonth
          ? days[days.length - 1]
          : days[0];

  const safeActiveView: AppView =
    currentAccount &&
    currentAccount.role !== 'admin' &&
    (activeView === 'rekap' ||
      activeView === 'export' ||
      activeView === 'admin_tasks' ||
      activeView === 'admin_accounts' ||
      activeView === 'admin_logs')
      ? 'calendar'
      : activeView;

  const viewTransitionKey =
    safeActiveView === 'admin_accounts' ? 'admin_tasks' : safeActiveView;

  // Warm lazy page chunks quietly when browser is idle after login so page transitions stay instant
  useEffect(() => {
    if (authStatus !== 'ready' || !currentAccount) return;
    const viewsToWarm: AppView[] =
      currentAccount.role === 'admin'
        ? ['leave', 'input', 'rekap', 'kunj', 'export', 'admin_tasks', 'admin_logs']
        : ['leave', 'input', 'kunj'];

    const warmAll = () => {
      for (const v of viewsToWarm) {
        prefetchViewChunk(v);
      }
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(warmAll, { timeout: 2500 });
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }

    const timerId = window.setTimeout(warmAll, 800);
    return () => window.clearTimeout(timerId);
  }, [authStatus, currentAccount]);

  // Gently reset scroll position when switching between top-level views
  useEffect(() => {
    if (lastScrolledViewRef.current === viewTransitionKey) return;
    lastScrolledViewRef.current = viewTransitionKey;
    if (typeof window !== 'undefined' && window.scrollY > 0) {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }, [viewTransitionKey]);

  // Gate entry on login & account authorization
  if (authStatus !== 'ready' || !currentAccount) {
    return (
      <LoginView
        authStatus={authStatus}
        userEmail={firebaseUser?.email || null}
        authError={authError}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSignIn={signInWithGoogle}
        onSignOut={signOutUser}
      />
    );
  }

  const isAdmin = currentAccount.role === 'admin';
  const isPrimaryAdmin = currentAccount.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
  const pendingLeaveApprovalCount = isLeaveApprover
    ? leaveRequests.filter((r) => r.status === 'pending').length
    : 0;
  const visitWorkspacesForViewer = isAdmin ? allWorkspaces : { [activeRoleId]: store };
  const pendingAssignNotifications = sortAssignNotificationItems(
    [
      ...(isAdmin
        ? getAdminOverdueReturnTimeNotifications(calendarEvents, roleConfigs, managedAccounts)
        : getPendingAssignNotificationItems(calendarEvents, currentAccount, firebaseUser?.uid)),
      ...getPendingManualVisitReturnNotifications(
        visitWorkspacesForViewer,
        roleConfigs,
        currentAccount
      ),
    ],
    { isAdmin }
  );

  const handleChangePerson = (person: string) => {
    setSelectedPerson(person);
    const firstOutlet = (peopleMap[person] || [])[0] || '';
    setSelectedOutlet(firstOutlet);
  };

  const handleJumpToInput = (person: string, outlet: string, day: string) => {
    navigateToView('input', () => {
      setEditingDailyRecord(null);
      setSelectedPerson(person);
      setSelectedOutlet(outlet);
      setSelectedDay(days.includes(day) ? day : nearestWorkingDay(days, day));
      setDailyModalJumpTrigger((n) => n + 1);
    });
  };

  const handleEditSavedRecordInDaily = (record: SavedRecord) => {
    if (!currentAccount) return;
    const targetRole: OperationalRoleId = record.department;
    const targetConfig = roleConfigs[targetRole];
    if (!targetConfig || targetConfig.tasks.length === 0 || targetConfig.outlets.length === 0) {
      return;
    }

    const targetOutlets = targetConfig.outlets;
    const matchedOutletEntry = targetOutlets.find(
      (o) => o.code.trim().toUpperCase() === record.outlet.trim().toUpperCase()
    );
    const targetPersonList = getPersonList(targetOutlets);
    const matchedPic =
      matchedOutletEntry?.person ||
      targetPersonList.find((p) => p.trim().toUpperCase() === record.pic.trim().toUpperCase()) ||
      targetPersonList[0] ||
      '';

    if (!isAdmin) {
      const today = todayIso();
      if (targetRole !== activeRoleId) return;
      if (record.date !== today || isSunday(record.date)) return;
      if (!canAccessMonthForWrite(record.date.slice(0, 7))) return;
      if (!canAccountEditPic(currentAccount, targetOutlets, matchedPic)) return;
    }

    const targetMonth = /^\d{4}-\d{2}-\d{2}$/.test(record.date)
      ? record.date.slice(0, 7)
      : activeMonth;

    if (isAdmin && targetRole !== activeRoleId) {
      setActiveRoleId(targetRole);
    }
    if (targetMonth !== activeMonth) {
      setPrevActiveMonth(targetMonth);
      setActiveMonth(targetMonth);
    }

    const targetPeopleMap = getPeopleMap(targetOutlets);
    const resolvedOutlet =
      matchedOutletEntry?.code ||
      (targetPeopleMap[matchedPic] || []).find(
        (o) => o.trim().toUpperCase() === record.outlet.trim().toUpperCase()
      ) ||
      (targetPeopleMap[matchedPic] || [])[0] ||
      '';

    const targetDays = buildMonthWorkingDays(targetMonth);
    const resolvedDay = targetDays.includes(record.date)
      ? record.date
      : nearestWorkingDay(targetDays, record.date);

    navigateToView('input', () => {
      setSelectedPerson(matchedPic);
      setSelectedOutlet(resolvedOutlet);
      setSelectedDay(resolvedDay);
      setEditingDailyRecord(record);
      setDailyModalJumpTrigger((n) => n + 1);
    });
  };

  const handleQuickExportXlsx = () => {
    if (!isAdmin) return;
    const exportToday = todayIso();
    if (safeActiveView === 'rekap') {
      const upto =
        rekapDateMode === 'range'
          ? effectiveRekapRangeTo > exportToday
            ? exportToday
            : effectiveRekapRangeTo
          : effectiveRecapDate;
      const from =
        rekapDateMode === 'range'
          ? effectiveRekapRangeFrom > upto
            ? upto
            : effectiveRekapRangeFrom
          : undefined;
      const fileSlug = from ? `${from}_sd_${upto}` : upto;
      const table = buildRecapTable(
        store,
        days,
        activeConfig,
        effectiveSelectedTask,
        upto,
        exportToday,
        from
      );
      downloadXlsxWorkbook(
        `ranking-${activeConfig.roleId}-${effectiveSelectedTask}-${fileSlug}.xlsx`,
        [{ name: 'Ranking', columns: table.columns, rows: table.rows }]
      );
      return;
    }
    if (safeActiveView === 'kunj') {
      const table = buildVisitTable(store, days, activeConfig);
      downloadXlsxWorkbook(`kunjungan-${activeConfig.roleId}-${exportToday}.xlsx`, [
        { name: 'Kunjungan', columns: table.columns, rows: table.rows },
      ]);
      return;
    }
    const table = buildDailyFleetTable(
      store,
      days,
      activeConfig,
      effectiveSelectedDay,
      exportToday,
      isAdmin
    );
    downloadXlsxWorkbook(`update-${activeConfig.roleId}-${effectiveSelectedDay}.xlsx`, [
      { name: 'Update Harian', columns: table.columns, rows: table.rows },
    ]);
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-800 dark:bg-slate-950 dark:text-slate-100">
      <AssignNotificationBanner
        notifications={pendingAssignNotifications}
        isAdmin={isAdmin}
        sessionKey={`${firebaseUser?.uid || ''}|${currentAccount.id}`}
        roleConfigs={roleConfigs}
        onOpenEvent={(evt, occurrenceDate) => {
          navigateToView('calendar', () => {
            setCalendarFocusAssign((prev) => ({
              eventId: evt.id,
              date: occurrenceDate || evt.date,
              seq: (prev?.seq || 0) + 1,
            }));
          });
        }}
        onOpenManualVisit={(visit) => {
          navigateToView('calendar', () => {
            setCalendarFocusVisit((prev) => ({
              roleId: visit.roleId,
              person: visit.person,
              date: visit.date,
              entryId: visit.entryId,
              seq: (prev?.seq || 0) + 1,
            }));
          });
        }}
      />
      <Sidebar
        account={currentAccount}
        activeRoleId={activeRoleId}
        roleConfigs={roleConfigs}
        onChangeRoleId={(rId) => {
          setActiveRoleId(rId);
          if (safeActiveView === 'admin_tasks' || safeActiveView === 'admin_accounts') {
            navigateToView('input');
          }
        }}
        activeView={safeActiveView === 'admin_accounts' ? 'admin_tasks' : safeActiveView}
        onSelectView={navigateToView}
        onPrefetchView={prefetchViewChunk}
        firebaseStorage={firebaseStorage}
        pendingLeaveCount={pendingLeaveApprovalCount}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSignOut={signOutUser}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          activeView={safeActiveView}
          roleLabel={activeConfig.label}
          isAdmin={isAdmin}
          activeMonth={activeMonth}
          selectableMonths={selectableMonths}
          isActivePeriodOpen={isActivePeriodOpen}
          onChangeMonth={setActiveMonth}
          firebaseStorage={firebaseStorage}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onQuickExportXlsx={handleQuickExportXlsx}
          isViewPending={isViewPending}
        />

        <main
          className={
            safeActiveView === 'calendar'
              ? 'flex w-full flex-1 flex-col p-3 sm:p-4'
              : 'mx-auto w-full max-w-[1200px] flex-1 p-4 sm:p-6'
          }
        >
          <Suspense
            fallback={
              <div className="page-transition-fade flex min-h-[240px] items-center justify-center rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                Memuat tampilan...
              </div>
            }
          >
            <div
              key={viewTransitionKey}
              className={`${
                viewDirection === 'forward'
                  ? 'page-transition-forward'
                  : viewDirection === 'backward'
                    ? 'page-transition-backward'
                    : 'page-transition-fade'
              } ${safeActiveView === 'calendar' ? 'flex min-h-0 flex-1 flex-col' : 'w-full'}`}
            >
            {safeActiveView === 'calendar' && (
              <KalenderView
                account={currentAccount}
                events={calendarEvents}
                personalReminders={personalReminders}
                leaveRequests={leaveRequests}
                visitWorkspaces={visitWorkspacesForViewer}
                roleConfigs={roleConfigs}
                managedAccounts={managedAccounts}
                bannerImages={calendarBanners}
                focusAssign={calendarFocusAssign}
                focusVisit={calendarFocusVisit}
                onCreateEvent={createCalendarEvent}
                onUpdateEvent={updateCalendarEvent}
                onDeleteEvent={deleteCalendarEvent}
                onBulkCreateAssigns={bulkCreateAssignEvents}
                onUpdateAssignResponse={updateAssignResponse}
                onSaveManualVisitReturnTime={saveManualVisitReturnTime}
                onCreatePersonalReminder={createPersonalReminder}
                onUpdatePersonalReminder={updatePersonalReminder}
                onDeletePersonalReminder={deletePersonalReminder}
                onAddBannerImage={addCalendarBanner}
                onUpdateBannerImage={updateCalendarBanner}
                onDeleteBannerImage={deleteCalendarBanner}
              />
            )}

            {safeActiveView === 'leave' && (
              <LeaveRequestsView
                account={currentAccount}
                currentUid={firebaseUser?.uid || ''}
                leaveRequests={leaveRequests}
                isLeaveApprover={isLeaveApprover}
                roleConfigs={roleConfigs}
                onCreateLeaveRequest={createLeaveRequest}
                onReviewLeaveRequest={reviewLeaveRequest}
                onCancelOwnLeaveRequest={cancelOwnLeaveRequest}
                onDeleteLeaveRequest={deleteLeaveRequest}
              />
            )}

            {safeActiveView === 'input' && (
              <InputHarianView
                account={currentAccount}
                currentUserUid={firebaseUser?.uid || ''}
                activeRoleId={activeRoleId}
                config={activeConfig}
                roleConfigs={roleConfigs}
                store={
                  isAdmin
                    ? {
                        ...mergeWorkspaceStates(allWorkspaces[activeRoleId], store),
                        start: store.start,
                      }
                    : store
                }
                savedRecords={savedRecords}
                days={days}
                isAdmin={isAdmin}
                selectedPerson={effectiveSelectedPerson}
                selectedOutlet={effectiveSelectedOutlet}
                selectedDay={effectiveSelectedDay}
                jumpTrigger={dailyModalJumpTrigger}
                editingRecord={editingDailyRecord}
                onEditRecordInDaily={handleEditSavedRecordInDaily}
                onClearEditingRecord={() => setEditingDailyRecord(null)}
                onChangePerson={handleChangePerson}
                onChangeOutlet={setSelectedOutlet}
                onChangeDay={setSelectedDay}
                onSaveOutletDay={saveOutletDayEntries}
                onSaveMultipleOutletDays={saveMultipleOutletDayEntries}
                onCreateSavedRecord={createSavedRecord}
                onUpdateSavedRecord={updateSavedRecord}
                onDeleteSavedRecord={deleteSavedRecord}
                onOpenAdminConfig={() => navigateToView('admin_tasks')}
              />
            )}

            {safeActiveView === 'rekap' && isAdmin && (
              <RekapRankingView
                config={activeConfig}
                store={store}
                days={days}
                selectedTask={effectiveSelectedTask}
                recapDate={effectiveRecapDate}
                recapDateMode={rekapDateMode}
                rangeFrom={effectiveRekapRangeFrom}
                rangeTo={effectiveRekapRangeTo}
                onChangeTask={setSelectedTask}
                onChangeRecapDate={setRecapDate}
                onChangeRecapDateMode={setRekapDateMode}
                onChangeRangeFrom={setRekapRangeFrom}
                onChangeRangeTo={setRekapRangeTo}
                onJumpToOutlet={handleJumpToInput}
              />
            )}

            {safeActiveView === 'kunj' && (
              <KunjunganView
                roleId={activeRoleId}
                account={currentAccount}
                isAdmin={isAdmin}
                config={activeConfig}
                store={store}
                days={days}
                selectedPerson={effectiveSelectedPerson}
                onSaveVisitDay={saveVisitDay}
                onSaveManualVisitReturnTime={saveManualVisitReturnTime}
                onUpdateAssignResponse={updateAssignResponse}
                onJumpToInput={handleJumpToInput}
              />
            )}

            {safeActiveView === 'export' && isAdmin && (
              <AdminExportTools
                alwaysExpanded
                config={activeConfig}
                roleConfigs={roleConfigs}
                store={store}
                allWorkspaces={allWorkspaces}
                inputLogs={inputLogs}
                savedRecords={savedRecords}
                calendarEvents={calendarEvents}
                leaveRequests={leaveRequests}
                managedAccounts={managedAccounts}
                days={days}
                activeMonth={activeMonth}
                selectableMonths={selectableMonths}
                selectedDay={effectiveSelectedDay}
                isPrimaryAdmin={isPrimaryAdmin}
                resetSecurity={resetSecurity}
                onImportStore={importWorkspaceData}
                onResetAllData={resetRoleWorkspace}
                onSaveResetPassword={saveResetPassword}
                onResetAllUserInputData={resetAllUserInputData}
                onOpenAdminTasks={() => navigateToView('admin_tasks')}
              />
            )}

            {(safeActiveView === 'admin_tasks' || safeActiveView === 'admin_accounts') &&
              isAdmin && (
                <AdminTasksOutletsView
                  roleConfigs={rawRoleConfigs}
                  effectiveRoleConfigs={roleConfigs}
                  initialRoleId={activeRoleId}
                  initialSection={safeActiveView === 'admin_accounts' ? 'users' : 'period'}
                  activeMonth={activeMonth}
                  accounts={managedAccounts}
                  isPrimaryAdmin={isPrimaryAdmin}
                  leaveApprovalFlow={leaveApprovalFlow}
                  onSaveRoleConfig={saveRoleConfig}
                  onCreateRole={createRoleConfig}
                  onDeleteCustomRole={deleteCustomRole}
                  onSaveMasterOutletsAllRoles={saveMasterOutletsAllRoles}
                  onSaveLeaveApprovalFlow={saveLeaveApprovalFlow}
                  onSaveOpenUntilMonthAllRoles={saveOpenUntilMonthAllRoles}
                  onTogglePastMonthAllRoles={togglePastMonthAllRoles}
                  onTogglePeriodStatusAllRoles={togglePeriodStatusAllRoles}
                  onSaveDayAdjustmentAllRoles={saveDayAdjustmentAllRoles}
                  onSaveDayAdjustmentsBatch={saveDayAdjustmentsBatch}
                  onDeleteDayAdjustmentAllRoles={deleteDayAdjustmentAllRoles}
                  onSaveAccount={saveAccount}
                  onDeleteAccount={deleteAccount}
                  appLogoDataUrl={appLogoDataUrl}
                  onUpdateAppLogo={saveAppLogo}
                />
              )}

            {safeActiveView === 'admin_logs' && isAdmin && (
              <AdminLogsView
                logs={inputLogs}
                accounts={managedAccounts}
                roleConfigs={roleConfigs}
              />
            )}
            </div>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
