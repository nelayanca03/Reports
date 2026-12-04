import { User, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  auth,
  db,
  emailToAccountId,
  googleProvider,
  handleFirestoreError,
} from '../firebase';
import {
  AccountProfile,
  AccountRole,
  AppView,
  OperationalRoleId,
  OutletStoreState,
  RecordPrefix,
  RoleConfig,
} from '../types/outlet';
import {
  DEFAULT_LEAVE_APPROVER_NAMES,
  DEFAULT_ROLE_CONFIGS,
  DEFAULT_START,
  LEGACY_STORAGE_KEY,
  buildOutletsByPicMap,
  createDefaultCustomRoleConfig,
  currentMonthKey,
  getOrderedRoleIds,
  getRoleDisplayLabel,
  getRoleRefPrefix,
  getSelectableMonths,
  isAccountLeaveApprover,
  isPeriodOpen,
  isValidRecordPrefix,
  mergeApprovedLeavesIntoDayAdjustments,
  todayIso,
} from '../utils/outletLogic';
import { useAdminManagementActions } from './useAdminManagementActions';
import { useCalendarAndRecordsActions } from './useCalendarAndRecordsActions';
import { useThemePreference } from './useThemePreference';
import { useWorkspaceEntryActions } from './useWorkspaceEntryActions';
import { useWorkspaceListeners } from './useWorkspaceListeners';

export type AuthStatus = 'loading' | 'signed_out' | 'unregistered' | 'inactive' | 'ready';

function readLegacyLocalStorage(): {
  ent: OutletStoreState['ent'];
  visit: OutletStoreState['visit'];
  start: string;
} | null {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      ent: parsed.ent && typeof parsed.ent === 'object' ? parsed.ent : {},
      visit: parsed.visit && typeof parsed.visit === 'object' ? parsed.visit : {},
      start: typeof parsed.start === 'string' && parsed.start ? parsed.start : DEFAULT_START,
    };
  } catch {
    return null;
  }
}

export function useAuthAndRoleData(activeView: AppView = 'calendar') {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>('loading');
  const [authError, setAuthError] = useState<string | null>(null);
  const [currentAccount, setCurrentAccount] = useState<AccountProfile | null>(null);

  const [activeRoleId, setActiveRoleId] = useState<OperationalRoleId>('stock_accounting');
  const [activeMonth, setActiveMonth] = useState<string>(() => currentMonthKey(todayIso()));
  const [roleConfigs, setRoleConfigs] = useState<Record<OperationalRoleId, RoleConfig>>(
    DEFAULT_ROLE_CONFIGS
  );

  const { theme, toggleTheme } = useThemePreference();

  const effectiveRoleId: OperationalRoleId =
    currentAccount?.role === 'admin'
      ? roleConfigs[activeRoleId]
        ? activeRoleId
        : 'stock_accounting'
      : (currentAccount?.role as OperationalRoleId) || 'stock_accounting';

  const activeConfig =
    roleConfigs[effectiveRoleId] ||
    DEFAULT_ROLE_CONFIGS[effectiveRoleId] ||
    createDefaultCustomRoleConfig({
      roleId: effectiveRoleId,
      label: getRoleDisplayLabel(effectiveRoleId, roleConfigs),
      refPrefix: getRoleRefPrefix(effectiveRoleId, roleConfigs),
    });
  const isAdminAccount = currentAccount?.role === 'admin';

  const maxAdminOpenMonth = useMemo(() => {
    const candidates = Object.values(roleConfigs)
      .map((c) => c.openUntilMonth || '')
      .filter((m) => /^\d{4}-\d{2}$/.test(m))
      .sort();
    return candidates[candidates.length - 1] || '';
  }, [roleConfigs]);

  const unlockedPastMonthsKey = (activeConfig.unlockedPastMonths || []).join(',');
  const stableUnlockedPastMonths = useMemo(
    () => (unlockedPastMonthsKey ? unlockedPastMonthsKey.split(',') : []),
    [unlockedPastMonthsKey]
  );
  const closedMonthsKey = (activeConfig.closedMonths || []).join(',');
  const stableClosedMonths = useMemo(
    () => (closedMonthsKey ? closedMonthsKey.split(',') : []),
    [closedMonthsKey]
  );

  const selectableMonths = useMemo(
    () =>
      getSelectableMonths(
        todayIso(),
        isAdminAccount ? [activeMonth] : [],
        isAdminAccount ? maxAdminOpenMonth : activeConfig.openUntilMonth,
        {
          isAdmin: isAdminAccount,
          unlockedPastMonths: stableUnlockedPastMonths,
          closedMonths: stableClosedMonths,
        }
      ),
    [
      activeMonth,
      isAdminAccount,
      maxAdminOpenMonth,
      activeConfig.openUntilMonth,
      stableUnlockedPastMonths,
      stableClosedMonths,
    ]
  );

  const resolvedActiveMonth = useMemo(() => {
    if (authStatus !== 'ready' || !currentAccount) return activeMonth;
    if (selectableMonths.includes(activeMonth)) return activeMonth;
    const cur = currentMonthKey(todayIso());
    return selectableMonths.includes(cur) ? cur : selectableMonths[0] || cur;
  }, [authStatus, currentAccount, selectableMonths, activeMonth]);

  const bootstrapOwnerEnvironment = useCallback(async (user: User) => {
    const email = (user.email || '').trim().toLowerCase();
    const accId = emailToAccountId(email);
    const accPath = `accounts/${accId}`;
    const accRef = doc(db, 'accounts', accId);

    let accSnap;
    try {
      accSnap = await getDoc(accRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, accPath);
    }

    const displayName = (user.displayName || 'Admin').slice(0, 80);

    if (!accSnap.exists()) {
      try {
        await setDoc(accRef, {
          email,
          name: displayName,
          role: 'admin',
          picName: '',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: user.uid,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, accPath);
      }
    } else if (accSnap.data().role !== 'admin' || accSnap.data().active !== true) {
      try {
        await updateDoc(accRef, {
          role: 'admin',
          active: true,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, accPath);
      }
    }

    const dirPath = 'adminRegistry/accounts';
    const dirRef = doc(db, 'adminRegistry', 'accounts');
    try {
      const dirSnap = await getDoc(dirRef);
      if (!dirSnap.exists()) {
        await setDoc(dirRef, {
          accounts: {
            [accId]: {
              email,
              name: accSnap.exists() ? accSnap.data().name : displayName,
              role: 'admin',
              picName: '',
              active: true,
            },
          },
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        });
      } else {
        const prevMap = (dirSnap.data().accounts as Record<string, Record<string, unknown>>) || {};
        const prevOwner = prevMap[accId];
        if (!prevOwner || prevOwner.role !== 'admin' || prevOwner.active !== true) {
          await setDoc(dirRef, {
            accounts: {
              ...prevMap,
              [accId]: {
                email,
                name: prevOwner?.name || (accSnap.exists() ? accSnap.data().name : displayName),
                role: 'admin',
                picName: typeof prevOwner?.picName === 'string' ? prevOwner.picName : '',
                ...(typeof prevOwner?.photoDataUrl === 'string' &&
                prevOwner.photoDataUrl.startsWith('data:image/')
                  ? { photoDataUrl: prevOwner.photoDataUrl }
                  : accSnap.exists() &&
                      typeof accSnap.data().photoDataUrl === 'string' &&
                      accSnap.data().photoDataUrl.startsWith('data:image/')
                    ? { photoDataUrl: accSnap.data().photoDataUrl }
                    : {}),
                active: true,
              },
            },
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, dirPath);
    }

    const legacy = readLegacyLocalStorage();
    const roleIds: OperationalRoleId[] = ['stock_accounting', 'gl', 'accounting'];
    for (const rId of roleIds) {
      const cfgPath = `roleConfigs/${rId}`;
      const cfgRef = doc(db, 'roleConfigs', rId);
      try {
        const cfgSnap = await getDoc(cfgRef);
        if (!cfgSnap.exists()) {
          const base = DEFAULT_ROLE_CONFIGS[rId];
          await setDoc(cfgRef, {
            ...base,
            outletsByPic: buildOutletsByPicMap(base.outlets),
            start: rId === 'stock_accounting' && legacy?.start ? legacy.start : base.start,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        } else if (!cfgSnap.data().outletsByPic) {
          const existingOutlets = Array.isArray(cfgSnap.data().outlets)
            ? cfgSnap.data().outlets
            : [];
          await updateDoc(cfgRef, {
            outletsByPic: buildOutletsByPicMap(existingOutlets),
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, cfgPath);
      }
    }

    const flowPath = 'appSettings/leaveApprovalFlow';
    const flowRef = doc(db, 'appSettings', 'leaveApprovalFlow');
    try {
      const flowSnap = await getDoc(flowRef);
      if (!flowSnap.exists()) {
        const defaultEmails = new Set<string>([BOOTSTRAPPED_ADMIN_EMAIL]);
        try {
          const dirSnapForFlow = await getDoc(dirRef);
          if (dirSnapForFlow.exists()) {
            const accMap = (dirSnapForFlow.data().accounts || {}) as Record<
              string,
              { email?: string; name?: string; picName?: string; active?: boolean }
            >;
            for (const acc of Object.values(accMap)) {
              if (!acc?.active) continue;
              const em = (acc.email || '').trim().toLowerCase();
              const nm = (acc.name || '').trim().toUpperCase();
              const pn = (acc.picName || '').trim().toUpperCase();
              if (em && (nm.includes('CARINA') || pn.includes('CARINA') || em.startsWith('carina'))) {
                defaultEmails.add(em);
              }
            }
          }
        } catch {
          // ignore secondary lookup issues
        }
        await setDoc(flowRef, {
          approverEmails: Array.from(defaultEmails).sort(),
          approverNames: [...DEFAULT_LEAVE_APPROVER_NAMES],
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
          updatedByName: displayName.toUpperCase().slice(0, 80),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, flowPath);
    }
  }, []);

  useEffect(() => {
    let unsubAccountDoc: (() => void) | null = null;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (unsubAccountDoc) {
        unsubAccountDoc();
        unsubAccountDoc = null;
      }

      if (!user) {
        setFirebaseUser(null);
        setCurrentAccount(null);
        setAuthStatus('signed_out');
        return;
      }

      setFirebaseUser(user);
      setAuthStatus('loading');
      setAuthError(null);

      const email = (user.email || '').trim().toLowerCase();
      if (!email) {
        setCurrentAccount(null);
        setAuthStatus('unregistered');
        return;
      }

      const accId = emailToAccountId(email);
      const isBootstrappedOwner = email === BOOTSTRAPPED_ADMIN_EMAIL;

      try {
        if (isBootstrappedOwner) {
          await bootstrapOwnerEnvironment(user);
        }

        unsubAccountDoc = onSnapshot(
          doc(db, 'accounts', accId),
          (snap) => {
            if (!snap.exists()) {
              setCurrentAccount(null);
              setAuthStatus('unregistered');
              return;
            }

            const data = snap.data();
            const rawRole = typeof data.role === 'string' ? data.role.trim().toLowerCase() : '';
            const profile: AccountProfile = {
              id: accId,
              email: String(data.email || email),
              name: String(data.name || user.displayName || email),
              role: isBootstrappedOwner ? 'admin' : ((rawRole as AccountRole) || 'stock_accounting'),
              picName: String(data.picName || ''),
              ...(isValidRecordPrefix(data.refPrefix)
                ? { refPrefix: data.refPrefix.trim().toUpperCase() as RecordPrefix }
                : {}),
              ...(typeof data.photoDataUrl === 'string' && data.photoDataUrl.startsWith('data:image/')
                ? { photoDataUrl: data.photoDataUrl }
                : {}),
              active: isBootstrappedOwner ? true : Boolean(data.active),
            };

            if (!profile.active) {
              setCurrentAccount(profile);
              setAuthStatus('inactive');
              return;
            }

            setCurrentAccount(profile);
            if (profile.role !== 'admin') {
              setActiveRoleId(profile.role);
            }
            setAuthStatus('ready');
          },
          (err) => {
            setAuthError(err instanceof Error ? err.message : 'Gagal memuat profil akun.');
            setAuthStatus('unregistered');
          }
        );
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Gagal memuat profil akun.');
        setAuthStatus('unregistered');
      }
    });

    return () => {
      if (unsubAccountDoc) {
        unsubAccountDoc();
      }
      unsubscribe();
    };
  }, [bootstrapOwnerEnvironment]);

  const {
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
    refreshManagedAccounts,
    refreshLeaveApprovalFlow,
    refreshAppLogo,
    refreshResetSecurity,
    refreshCalendarBanners,
    refreshPersonalReminders,
    refreshMonthlySlices,
    refreshInputLogs,
  } = useWorkspaceListeners({
    authStatus,
    currentAccount,
    effectiveRoleId,
    activeMonth: resolvedActiveMonth,
    activeView,
    selectableMonths,
    roleConfigs,
    setRoleConfigs,
  });

  const isLeaveApprover = useMemo(
    () => isAccountLeaveApprover(currentAccount, leaveApprovalFlow),
    [currentAccount, leaveApprovalFlow]
  );

  const effectiveRoleConfigs = useMemo<Record<OperationalRoleId, RoleConfig>>(() => {
    const roles = getOrderedRoleIds(roleConfigs);
    const merged = {} as Record<OperationalRoleId, RoleConfig>;
    for (const rId of roles) {
      const base =
        roleConfigs[rId] ||
        DEFAULT_ROLE_CONFIGS[rId] ||
        createDefaultCustomRoleConfig({
          roleId: rId,
          label: getRoleDisplayLabel(rId, roleConfigs),
          refPrefix: getRoleRefPrefix(rId, roleConfigs),
        });
      merged[rId] = {
        ...base,
        dayAdjustments: mergeApprovedLeavesIntoDayAdjustments(
          rId,
          base.dayAdjustments,
          leaveRequests,
          base.outlets
        ),
      };
    }
    return merged;
  }, [roleConfigs, leaveRequests]);

  const effectiveActiveConfig =
    effectiveRoleConfigs[effectiveRoleId] ||
    DEFAULT_ROLE_CONFIGS[effectiveRoleId] ||
    activeConfig;

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setAuthError(
          `Domain "${host}" belum diizinkan di Firebase Authentication. Tambahkan domain tersebut di Firebase Console → Authentication → Settings → Authorized domains.`
        );
        return;
      }
      if (code === 'auth/popup-blocked') {
        setAuthError('Popup login diblokir oleh browser. Izinkan popup untuk situs ini lalu coba lagi.');
        return;
      }
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Jendela login Google ditutup sebelum selesai.');
        return;
      }
      setAuthError(err instanceof Error ? err.message : 'Gagal masuk dengan Google.');
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const canAccessMonthForWrite = useCallback(
    (monthKey: string) => {
      if (isAdminAccount) return true;
      return isPeriodOpen(activeConfig, monthKey, todayIso());
    },
    [isAdminAccount, activeConfig]
  );

  const isActivePeriodOpen = useMemo(
    () => isPeriodOpen(activeConfig, resolvedActiveMonth, todayIso()),
    [activeConfig, resolvedActiveMonth]
  );

  const {
    updateEntry,
    saveOutletDayEntries,
    saveMultipleOutletDayEntries,
    clearEntryForDay,
    saveVisitDay,
    saveManualVisitReturnTime,
    updateVisit,
  } = useWorkspaceEntryActions({
    currentAccount,
    effectiveRoleId,
    isAdminAccount,
    activeConfig: effectiveActiveConfig,
    roleConfigs: effectiveRoleConfigs,
    workspaceData,
    days,
    canAccessMonthForWrite,
  });

  const handleRoleConfigSaved = useCallback(
    (roleId: OperationalRoleId, savedConfig: RoleConfig) => {
      setRoleConfigs((prev) => ({ ...prev, [roleId]: savedConfig }));
    },
    []
  );

  const handleRoleConfigDeleted = useCallback((roleId: OperationalRoleId) => {
    setRoleConfigs((prev) => {
      if (!(roleId in prev)) return prev;
      const next = { ...prev };
      delete next[roleId];
      return next;
    });
  }, []);

  const {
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
    updateAccountProfilePhoto,
    deleteAccount,
    importWorkspaceData,
    resetRoleWorkspace,
    saveResetPassword,
    resetAllUserInputData,
  } = useAdminManagementActions({
    currentAccount,
    effectiveRoleId,
    activeMonth: resolvedActiveMonth,
    selectableMonths,
    roleConfigs,
    onRoleConfigSaved: handleRoleConfigSaved,
    onRoleConfigDeleted: handleRoleConfigDeleted,
  });

  const {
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
  } = useCalendarAndRecordsActions({
    currentAccount,
    effectiveRoleId,
    activeOutlets: activeConfig.outlets,
    roleConfigs,
    managedAccounts,
    calendarEvents,
    leaveApprovalFlow,
  });

  const saveManualVisitReturnTimeWithRefresh = useCallback(
    async (...args: Parameters<typeof saveManualVisitReturnTime>) => {
      await saveManualVisitReturnTime(...args);
      const input = args[0];
      const targetMonth = input?.day ? input.day.slice(0, 7) : '';
      if (input?.roleId !== effectiveRoleId || (targetMonth && targetMonth !== resolvedActiveMonth)) {
        refreshMonthlySlices();
      }
    },
    [saveManualVisitReturnTime, effectiveRoleId, resolvedActiveMonth, refreshMonthlySlices]
  );

  const saveLeaveApprovalFlowWithRefresh = useCallback(
    async (...args: Parameters<typeof saveLeaveApprovalFlow>) => {
      await saveLeaveApprovalFlow(...args);
      await refreshLeaveApprovalFlow();
    },
    [saveLeaveApprovalFlow, refreshLeaveApprovalFlow]
  );

  const saveAppLogoWithRefresh = useCallback(
    async (...args: Parameters<typeof saveAppLogo>) => {
      await saveAppLogo(...args);
      await refreshAppLogo();
    },
    [saveAppLogo, refreshAppLogo]
  );

  const saveAccountWithRefresh = useCallback(
    async (...args: Parameters<typeof saveAccount>) => {
      await saveAccount(...args);
      await refreshManagedAccounts();
    },
    [saveAccount, refreshManagedAccounts]
  );

  const updateAccountProfilePhotoWithRefresh = useCallback(
    async (...args: Parameters<typeof updateAccountProfilePhoto>) => {
      await updateAccountProfilePhoto(...args);
      await refreshManagedAccounts();
    },
    [updateAccountProfilePhoto, refreshManagedAccounts]
  );

  const deleteAccountWithRefresh = useCallback(
    async (...args: Parameters<typeof deleteAccount>) => {
      await deleteAccount(...args);
      await refreshManagedAccounts();
    },
    [deleteAccount, refreshManagedAccounts]
  );

  const importWorkspaceDataWithRefresh = useCallback(
    async (...args: Parameters<typeof importWorkspaceData>) => {
      await importWorkspaceData(...args);
      refreshMonthlySlices();
    },
    [importWorkspaceData, refreshMonthlySlices]
  );

  const resetRoleWorkspaceWithRefresh = useCallback(
    async (...args: Parameters<typeof resetRoleWorkspace>) => {
      await resetRoleWorkspace(...args);
      refreshMonthlySlices();
    },
    [resetRoleWorkspace, refreshMonthlySlices]
  );

  const saveResetPasswordWithRefresh = useCallback(
    async (...args: Parameters<typeof saveResetPassword>) => {
      await saveResetPassword(...args);
      void refreshResetSecurity();
    },
    [saveResetPassword, refreshResetSecurity]
  );

  const resetAllUserInputDataWithRefresh = useCallback(
    async (...args: Parameters<typeof resetAllUserInputData>) => {
      try {
        const res = await resetAllUserInputData(...args);
        refreshMonthlySlices();
        void refreshInputLogs();
        return res;
      } finally {
        void refreshResetSecurity();
      }
    },
    [resetAllUserInputData, refreshMonthlySlices, refreshInputLogs, refreshResetSecurity]
  );

  const createPersonalReminderWithRefresh = useCallback(
    async (...args: Parameters<typeof createPersonalReminder>) => {
      const id = await createPersonalReminder(...args);
      void refreshPersonalReminders();
      return id;
    },
    [createPersonalReminder, refreshPersonalReminders]
  );

  const updatePersonalReminderWithRefresh = useCallback(
    async (...args: Parameters<typeof updatePersonalReminder>) => {
      await updatePersonalReminder(...args);
      void refreshPersonalReminders();
    },
    [updatePersonalReminder, refreshPersonalReminders]
  );

  const deletePersonalReminderWithRefresh = useCallback(
    async (...args: Parameters<typeof deletePersonalReminder>) => {
      await deletePersonalReminder(...args);
      void refreshPersonalReminders();
    },
    [deletePersonalReminder, refreshPersonalReminders]
  );

  const addCalendarBannerWithRefresh = useCallback(
    async (...args: Parameters<typeof addCalendarBanner>) => {
      const id = await addCalendarBanner(...args);
      void refreshCalendarBanners();
      return id;
    },
    [addCalendarBanner, refreshCalendarBanners]
  );

  const updateCalendarBannerWithRefresh = useCallback(
    async (...args: Parameters<typeof updateCalendarBanner>) => {
      await updateCalendarBanner(...args);
      void refreshCalendarBanners();
    },
    [updateCalendarBanner, refreshCalendarBanners]
  );

  const deleteCalendarBannerWithRefresh = useCallback(
    async (...args: Parameters<typeof deleteCalendarBanner>) => {
      await deleteCalendarBanner(...args);
      void refreshCalendarBanners();
    },
    [deleteCalendarBanner, refreshCalendarBanners]
  );

  return {
    firebaseUser,
    authStatus,
    authError,
    currentAccount,
    activeRoleId: effectiveRoleId,
    setActiveRoleId,
    activeMonth: resolvedActiveMonth,
    setActiveMonth,
    selectableMonths,
    rawRoleConfigs: roleConfigs,
    roleConfigs: effectiveRoleConfigs,
    activeConfig: effectiveActiveConfig,
    days,
    store: workspaceData,
    allWorkspaces: adminAllWorkspaces,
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
    updateEntry,
    saveOutletDayEntries,
    saveMultipleOutletDayEntries,
    clearEntryForDay,
    isActivePeriodOpen,
    canAccessMonthForWrite,
    updateVisit,
    saveVisitDay,
    saveManualVisitReturnTime: saveManualVisitReturnTimeWithRefresh,
    saveRoleConfig,
    createRoleConfig,
    deleteCustomRole,
    saveMasterOutletsAllRoles,
    saveLeaveApprovalFlow: saveLeaveApprovalFlowWithRefresh,
    saveAppLogo: saveAppLogoWithRefresh,
    saveOpenUntilMonthAllRoles,
    togglePastMonthAllRoles,
    togglePeriodStatusAllRoles,
    saveDayAdjustmentAllRoles,
    saveDayAdjustmentsBatch,
    deleteDayAdjustmentAllRoles,
    saveAccount: saveAccountWithRefresh,
    updateAccountProfilePhoto: updateAccountProfilePhotoWithRefresh,
    deleteAccount: deleteAccountWithRefresh,
    importWorkspaceData: importWorkspaceDataWithRefresh,
    resetRoleWorkspace: resetRoleWorkspaceWithRefresh,
    saveResetPassword: saveResetPasswordWithRefresh,
    resetAllUserInputData: resetAllUserInputDataWithRefresh,
    createCalendarEvent,
    updateCalendarEvent,
    deleteCalendarEvent,
    bulkCreateAssignEvents,
    updateAssignResponse,
    dismissAssignNotification,
    createPersonalReminder: createPersonalReminderWithRefresh,
    updatePersonalReminder: updatePersonalReminderWithRefresh,
    deletePersonalReminder: deletePersonalReminderWithRefresh,
    addCalendarBanner: addCalendarBannerWithRefresh,
    updateCalendarBanner: updateCalendarBannerWithRefresh,
    deleteCalendarBanner: deleteCalendarBannerWithRefresh,
    createSavedRecord,
    updateSavedRecord,
    deleteSavedRecord,
    createLeaveRequest,
    reviewLeaveRequest,
    cancelOwnLeaveRequest,
    deleteLeaveRequest,
  };
}
