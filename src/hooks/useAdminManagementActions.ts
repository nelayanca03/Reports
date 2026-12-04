import {
  DocumentReference,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useCallback } from 'react';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  auth,
  db,
  emailToAccountId,
  handleFirestoreError,
} from '../firebase';
import {
  AccountProfile,
  AccountRole,
  EntryItem,
  FullUserResetSummary,
  OperationalRoleId,
  OutletStoreState,
  RecordPrefix,
  RoleConfig,
  WorkingDayAdjustment,
} from '../types/outlet';
import {
  DEFAULT_ROLE_CONFIGS,
  DEFAULT_START,
  LEGACY_STORAGE_KEY,
  MIN_WORKSPACE_MONTH,
  buildOutletsByPicMap,
  collectAllMasterOutlets,
  createDefaultCustomRoleConfig,
  currentMonthKey,
  getOrderedRoleIds,
  getRoleDisplayLabel,
  getRoleRefPrefix,
  isBuiltInRoleId,
  isValidRecordPrefix,
  isValidRoleId,
  parseDayAdjustments,
  sanitizeTaskDefinitions,
  shiftMonthKey,
  slugifyRoleId,
  todayIso,
} from '../utils/outletLogic';
import { createResetPasswordRecord } from '../utils/resetPasswordCrypto';
import { isValidProfilePhotoDataUrl } from '../utils/profilePhoto';

export function parseUnlockedPastMonths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw.filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
    )
  )
    .sort()
    .slice(0, 24);
}

export function parseClosedMonths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw.filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
    )
  )
    .sort()
    .slice(0, 36);
}

interface UseAdminManagementActionsParams {
  currentAccount: AccountProfile | null;
  effectiveRoleId: OperationalRoleId;
  activeMonth: string;
  selectableMonths: string[];
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  onRoleConfigSaved?: (roleId: OperationalRoleId, savedConfig: RoleConfig) => void;
  onRoleConfigDeleted?: (roleId: OperationalRoleId) => void;
}

export function useAdminManagementActions({
  currentAccount,
  effectiveRoleId,
  activeMonth,
  selectableMonths,
  roleConfigs,
  onRoleConfigSaved,
  onRoleConfigDeleted,
}: UseAdminManagementActionsParams) {
  const isEffectiveAdmin =
    currentAccount?.role === 'admin' ||
    (currentAccount?.email || '').trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;

  const isCallerAdmin = useCallback(() => {
    const liveEmail = (auth.currentUser?.email || currentAccount?.email || '')
      .trim()
      .toLowerCase();
    return isEffectiveAdmin || liveEmail === BOOTSTRAPPED_ADMIN_EMAIL;
  }, [currentAccount?.email, isEffectiveAdmin]);

  const saveRoleConfig = useCallback(
    async (roleId: OperationalRoleId, nextConfig: RoleConfig) => {
      const uid = auth.currentUser?.uid;
      if (!uid) {
        throw new Error('Sesi login tidak aktif. Silakan muat ulang halaman dan coba lagi.');
      }
      const path = `roleConfigs/${roleId}`;
      const validOpenMonth =
        nextConfig.openUntilMonth && /^\d{4}-\d{2}$/.test(nextConfig.openUntilMonth)
          ? nextConfig.openUntilMonth
          : undefined;
      const curMonth = currentMonthKey(todayIso());
      const validClosedMonths = parseClosedMonths(nextConfig.closedMonths);
      const closedSet = new Set(validClosedMonths);
      const validUnlockedPast = parseUnlockedPastMonths(nextConfig.unlockedPastMonths).filter(
        (m) => m < curMonth && !closedSet.has(m)
      );
      const manualAdjustmentsOnly = Array.isArray(nextConfig.dayAdjustments)
        ? nextConfig.dayAdjustments.filter(
            (adj) =>
              !(adj && typeof adj === 'object' && typeof adj.id === 'string' && adj.id.startsWith('leave_'))
          )
        : [];
      const validDayAdjustments = parseDayAdjustments(manualAdjustmentsOnly).map((adj) => ({
        ...adj,
        ...(adj.pic ? { pic: adj.pic.trim().toUpperCase().slice(0, 60) } : {}),
        ...(adj.note ? { note: adj.note.trim().toUpperCase().slice(0, 100) } : {}),
      }));
      const boundedMasterOutlets = Array.from(
        new Set(
          (nextConfig.masterOutlets || [])
            .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
            .map((c) => c.trim().toUpperCase().slice(0, 40))
        )
      )
        .sort((a, b) => a.localeCompare(b))
        .slice(0, 150);
      try {
        const boundedOutlets = (nextConfig.outlets || [])
          .slice(0, 100)
          .map((o) => ({
            code: (o.code || '').trim().toUpperCase().slice(0, 40),
            person: (o.person || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60),
          }))
          .filter((o) => o.code.length > 0 && o.person.length > 0);
        const cleanTasks = sanitizeTaskDefinitions(nextConfig.tasks).map((t) => ({
          ...t,
          label: t.label.trim().toUpperCase().slice(0, 80),
          shortLabel: t.shortLabel.trim().toUpperCase().slice(0, 40),
          formulaNote: (t.formulaNote || '').trim().toUpperCase().slice(0, 120),
        }));
        const cleanRefPrefix = isValidRecordPrefix(nextConfig.refPrefix)
          ? nextConfig.refPrefix.trim().toUpperCase()
          : undefined;
        const rawLabel = (nextConfig.label || '').trim().slice(0, 60);
        const cleanLabel =
          rawLabel.length >= 2
            ? rawLabel
            : DEFAULT_ROLE_CONFIGS[roleId]?.label || getRoleDisplayLabel(roleId);
        const cleanStart =
          typeof nextConfig.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nextConfig.start)
            ? nextConfig.start
            : DEFAULT_START;
        const cleanNdays = Math.max(1, Math.min(60, Math.round(Number(nextConfig.ndays) || 25)));
        const cleanOutletsByPic = buildOutletsByPicMap(boundedOutlets);

        const persistedConfig: RoleConfig = {
          roleId,
          label: cleanLabel,
          ...(cleanRefPrefix ? { refPrefix: cleanRefPrefix } : {}),
          start: cleanStart,
          ndays: cleanNdays,
          ...(validOpenMonth ? { openUntilMonth: validOpenMonth } : {}),
          ...(validUnlockedPast.length > 0 ? { unlockedPastMonths: validUnlockedPast } : {}),
          ...(validClosedMonths.length > 0 ? { closedMonths: validClosedMonths } : {}),
          ...(validDayAdjustments.length > 0 ? { dayAdjustments: validDayAdjustments } : {}),
          ...(boundedMasterOutlets.length > 0 ? { masterOutlets: boundedMasterOutlets } : {}),
          tasks: cleanTasks,
          outlets: boundedOutlets,
          outletsByPic: cleanOutletsByPic,
        };

        await setDoc(doc(db, 'roleConfigs', roleId), {
          ...persistedConfig,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });

        onRoleConfigSaved?.(roleId, persistedConfig);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [onRoleConfigSaved]
  );

  const createRoleConfig = useCallback(
    async (input: { label: string; refPrefix: string; roleId?: string }): Promise<OperationalRoleId> => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) {
        throw new Error('Hanya Admin yang dapat menambahkan role baru.');
      }
      const cleanLabel = (input.label || '').trim().slice(0, 60);
      if (cleanLabel.length < 2) {
        throw new Error('Nama Role minimal 2 karakter.');
      }
      const cleanPrefix = (input.refPrefix || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (!isValidRecordPrefix(cleanPrefix)) {
        throw new Error(
          'Prefix Kode Ref harus 2–6 karakter huruf kapital/angka dan diawali huruf (contoh: TAX, FIN, WH).'
        );
      }
      const candidateRoleId = (input.roleId || '').trim()
        ? (input.roleId || '').trim().toLowerCase()
        : slugifyRoleId(cleanLabel);
      if (!isValidRoleId(candidateRoleId)) {
        throw new Error(
          'Kode ID Role harus 2–30 karakter huruf kecil, angka, atau garis bawah (_), diawali huruf, dan bukan "admin" atau "all".'
        );
      }

      const existingIds = getOrderedRoleIds(roleConfigs);
      if (existingIds.length >= 30) {
        throw new Error('Jumlah role operasional sudah mencapai batas maksimum (30 role).');
      }
      if (existingIds.includes(candidateRoleId)) {
        throw new Error(`Kode Role "${candidateRoleId}" sudah terdaftar. Gunakan nama/kode lain.`);
      }

      const cfgRef = doc(db, 'roleConfigs', candidateRoleId);
      try {
        const existingSnap = await getDoc(cfgRef);
        if (existingSnap.exists()) {
          throw new Error(`Kode Role "${candidateRoleId}" sudah ada di database.`);
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('sudah ada')) {
          throw err;
        }
        handleFirestoreError(err, OperationType.GET, `roleConfigs/${candidateRoleId}`);
      }

      const templateBase = roleConfigs.stock_accounting || DEFAULT_ROLE_CONFIGS.stock_accounting;
      const sharedMasterOutlets = collectAllMasterOutlets(roleConfigs);
      const nextCfg = createDefaultCustomRoleConfig({
        roleId: candidateRoleId,
        label: cleanLabel,
        refPrefix: cleanPrefix,
        baseConfig: {
          start: templateBase.start,
          ndays: templateBase.ndays,
          openUntilMonth: templateBase.openUntilMonth,
          unlockedPastMonths: templateBase.unlockedPastMonths,
          closedMonths: templateBase.closedMonths,
          masterOutlets: sharedMasterOutlets,
        },
      });
      await saveRoleConfig(candidateRoleId, nextCfg);
      return candidateRoleId;
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const deleteCustomRole = useCallback(
    async (roleId: OperationalRoleId) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) {
        throw new Error('Hanya Admin yang dapat menghapus role.');
      }
      if (isBuiltInRoleId(roleId)) {
        throw new Error('Role bawaan sistem tidak dapat dihapus.');
      }
      if (!isValidRoleId(roleId)) {
        throw new Error('Kode Role tidak valid.');
      }

      // Guard: ensure no registered accounts are still assigned to this role
      try {
        const regSnap = await getDoc(doc(db, 'adminRegistry', 'accounts'));
        if (regSnap.exists()) {
          const accMap = (regSnap.data().accounts || {}) as Record<string, { role?: string }>;
          const assignedCount = Object.values(accMap).filter((a) => a?.role === roleId).length;
          if (assignedCount > 0) {
            throw new Error(
              `Role ini masih digunakan oleh ${assignedCount} akun user. Pindahkan atau ubah role user tersebut di menu User terlebih dahulu.`
            );
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('masih digunakan')) {
          throw err;
        }
        handleFirestoreError(err, OperationType.GET, 'adminRegistry/accounts');
      }

      try {
        await deleteDoc(doc(db, 'roleConfigs', roleId));
        onRoleConfigDeleted?.(roleId);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `roleConfigs/${roleId}`);
      }
    },
    [isCallerAdmin, onRoleConfigDeleted]
  );

  const saveMasterOutletsAllRoles = useCallback(
    async (nextMasterOutlets: string[]) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) return;
      const cleanList = Array.from(
        new Set(
          nextMasterOutlets
            .map((c) => (c || '').trim().toUpperCase().slice(0, 40))
            .filter(Boolean)
        )
      )
        .sort((a, b) => a.localeCompare(b))
        .slice(0, 150);
      const allowedSet = new Set(cleanList);
      const roleIds = getOrderedRoleIds(roleConfigs);
      for (const rId of roleIds) {
        const currentCfg = roleConfigs[rId] || DEFAULT_ROLE_CONFIGS[rId];
        if (!currentCfg) continue;
        const nextOutlets = (currentCfg.outlets || []).filter((o) =>
          allowedSet.has((o.code || '').trim().toUpperCase())
        );
        await saveRoleConfig(rId, {
          ...currentCfg,
          masterOutlets: cleanList,
          outlets: nextOutlets,
        });
      }
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const saveLeaveApprovalFlow = useCallback(
    async (input: { approverEmails: string[]; approverNames: string[] }) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) {
        throw new Error('Hanya Admin yang dapat mengubah pengaturan approval cuti.');
      }
      const cleanEmails = Array.from(
        new Set(
          (input.approverEmails || [])
            .map((e) => (e || '').trim().toLowerCase().slice(0, 120))
            .filter((e) => e.length >= 3)
        )
      )
        .sort()
        .slice(0, 30);
      const cleanNames = Array.from(
        new Set(
          (input.approverNames || [])
            .map((n) => (n || '').trim().toUpperCase().slice(0, 80))
            .filter((n) => n.length >= 1)
        )
      )
        .sort()
        .slice(0, 30);
      const updatedByName =
        ((currentAccount?.name || '').trim() || currentAccount?.email || auth.currentUser?.email || 'ADMIN')
          .toUpperCase()
          .slice(0, 80);
      const path = 'appSettings/leaveApprovalFlow';
      const ref = doc(db, 'appSettings', 'leaveApprovalFlow');
      try {
        const snap = await getDoc(ref);
        const payload = {
          approverEmails: cleanEmails,
          approverNames: cleanNames,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
          updatedByName,
        };
        if (snap.exists()) {
          await updateDoc(ref, payload);
        } else {
          await setDoc(ref, payload);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [currentAccount, isCallerAdmin]
  );

  const saveAppLogo = useCallback(
    async (logoDataUrl: string | null) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) return;
      const cleanLogo =
        typeof logoDataUrl === 'string' &&
        logoDataUrl.length >= 22 &&
        logoDataUrl.length <= 150_000 &&
        /^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(logoDataUrl)
          ? logoDataUrl
          : '';
      const updatedByName =
        ((currentAccount?.name || '').trim() || currentAccount?.email || auth.currentUser?.email || 'ADMIN')
          .toUpperCase()
          .slice(0, 80);
      const path = 'appSettings/branding';
      const ref = doc(db, 'appSettings', 'branding');
      try {
        const snap = await getDoc(ref);
        const payload = {
          logoDataUrl: cleanLogo,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
          updatedByName,
        };
        if (snap.exists()) {
          await updateDoc(ref, payload);
        } else {
          await setDoc(ref, payload);
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [currentAccount, isCallerAdmin]
  );

  const saveOpenUntilMonthAllRoles = useCallback(
    async (openUntilMonth?: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) return;
      const validOpenMonth =
        openUntilMonth && /^\d{4}-\d{2}$/.test(openUntilMonth) ? openUntilMonth : undefined;
      const roleIds = getOrderedRoleIds(roleConfigs);
      for (const rId of roleIds) {
        const currentCfg = roleConfigs[rId] || DEFAULT_ROLE_CONFIGS[rId];
        if (!currentCfg) continue;
        await saveRoleConfig(rId, {
          ...currentCfg,
          openUntilMonth: validOpenMonth,
        });
      }
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const togglePastMonthAllRoles = useCallback(
    async (monthKey: string, open: boolean) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) return;
      const curMonth = currentMonthKey(todayIso());
      if (!/^\d{4}-\d{2}$/.test(monthKey) || monthKey >= curMonth) return;
      const roleIds = getOrderedRoleIds(roleConfigs);
      for (const rId of roleIds) {
        const currentCfg = roleConfigs[rId] || DEFAULT_ROLE_CONFIGS[rId];
        if (!currentCfg) continue;
        const prevUnlocked = currentCfg.unlockedPastMonths || [];
        const prevClosed = currentCfg.closedMonths || [];
        const nextUnlocked = open
          ? Array.from(new Set([...prevUnlocked, monthKey])).sort()
          : prevUnlocked.filter((m) => m !== monthKey);
        const nextClosed = open
          ? prevClosed.filter((m) => m !== monthKey)
          : Array.from(new Set([...prevClosed, monthKey])).sort();
        await saveRoleConfig(rId, {
          ...currentCfg,
          unlockedPastMonths: nextUnlocked,
          closedMonths: nextClosed,
        });
      }
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const togglePeriodStatusAllRoles = useCallback(
    async (monthKey: string, open: boolean) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) return;
      if (!/^\d{4}-\d{2}$/.test(monthKey)) return;
      const curMonth = currentMonthKey(todayIso());
      const roleIds = getOrderedRoleIds(roleConfigs);
      for (const rId of roleIds) {
        const currentCfg = roleConfigs[rId] || DEFAULT_ROLE_CONFIGS[rId];
        if (!currentCfg) continue;
        const prevUnlocked = currentCfg.unlockedPastMonths || [];
        const prevClosed = currentCfg.closedMonths || [];
        const nextClosed = open
          ? prevClosed.filter((m) => m !== monthKey)
          : Array.from(new Set([...prevClosed, monthKey])).sort();
        const nextUnlocked =
          monthKey < curMonth
            ? open
              ? Array.from(new Set([...prevUnlocked, monthKey])).sort()
              : prevUnlocked.filter((m) => m !== monthKey)
            : prevUnlocked.filter((m) => m !== monthKey);
        await saveRoleConfig(rId, {
          ...currentCfg,
          unlockedPastMonths: nextUnlocked,
          closedMonths: nextClosed,
        });
      }
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const saveDayAdjustmentAllRoles = useCallback(
    async (adjustment: WorkingDayAdjustment) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) {
        throw new Error('Hanya akun berstatus Admin aktif yang dapat menyimpan adjustment hari kerja.');
      }
      const sanitized = parseDayAdjustments([adjustment]);
      if (sanitized.length === 0) {
        throw new Error('Data adjustment hari kerja tidak valid.');
      }
      const entry = sanitized[0];
      const roleIds = getOrderedRoleIds(roleConfigs);
      for (const rId of roleIds) {
        const currentCfg = roleConfigs[rId] || DEFAULT_ROLE_CONFIGS[rId];
        if (!currentCfg) continue;
        const prevList = currentCfg.dayAdjustments || [];
        const nextList = [entry, ...prevList.filter((a) => a.id !== entry.id)];
        await saveRoleConfig(rId, {
          ...currentCfg,
          dayAdjustments: nextList,
        });
      }
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const saveDayAdjustmentsBatch = useCallback(
    async (
      entries: Array<{ roleId: OperationalRoleId; adjustment: WorkingDayAdjustment }>
    ) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) {
        throw new Error('Hanya akun berstatus Admin aktif yang dapat menyimpan adjustment hari kerja.');
      }
      if (entries.length === 0) return;

      const byRole = new Map<OperationalRoleId, WorkingDayAdjustment[]>();
      for (const item of entries) {
        const sanitized = parseDayAdjustments([item.adjustment]);
        if (sanitized.length === 0) continue;
        const list = byRole.get(item.roleId) || [];
        list.push(sanitized[0]);
        byRole.set(item.roleId, list);
      }

      for (const [rId, additions] of byRole.entries()) {
        if (additions.length === 0) continue;
        const currentCfg = roleConfigs[rId] || DEFAULT_ROLE_CONFIGS[rId];
        if (!currentCfg) continue;
        const prevList = currentCfg.dayAdjustments || [];
        const newIds = new Set(additions.map((a) => a.id));
        const nextList = [...additions, ...prevList.filter((a) => !newIds.has(a.id))];
        await saveRoleConfig(rId, {
          ...currentCfg,
          dayAdjustments: nextList,
        });
      }
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const deleteDayAdjustmentAllRoles = useCallback(
    async (adjustmentId: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || !isCallerAdmin()) {
        throw new Error('Hanya akun berstatus Admin aktif yang dapat menghapus adjustment hari kerja.');
      }
      const roleIds = getOrderedRoleIds(roleConfigs);
      for (const rId of roleIds) {
        const currentCfg = roleConfigs[rId] || DEFAULT_ROLE_CONFIGS[rId];
        if (!currentCfg) continue;
        const prevList = currentCfg.dayAdjustments || [];
        if (!prevList.some((a) => a.id === adjustmentId)) continue;
        await saveRoleConfig(rId, {
          ...currentCfg,
          dayAdjustments: prevList.filter((a) => a.id !== adjustmentId),
        });
      }
    },
    [isCallerAdmin, roleConfigs, saveRoleConfig]
  );

  const saveAccount = useCallback(
    async (input: {
      email: string;
      name: string;
      role: AccountRole;
      picName: string;
      refPrefix?: RecordPrefix;
      photoDataUrl?: string | null;
      active: boolean;
    }) => {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      const email = input.email.trim().toLowerCase();
      const isOwnerEmail = email === BOOTSTRAPPED_ADMIN_EMAIL;
      const effectiveRole: AccountRole = isOwnerEmail ? 'admin' : input.role;
      const effectiveActive = isOwnerEmail ? true : input.active;
      const accId = emailToAccountId(email);
      const accPath = `accounts/${accId}`;
      const accRef = doc(db, 'accounts', accId);

      try {
        const existingSnap = await getDoc(accRef);
        const existingData = existingSnap.exists() ? existingSnap.data() : null;
        const cleanName = input.name.replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 80);
        const cleanPic =
          effectiveRole === 'admin'
            ? ''
            : (input.picName.replace(/\s+/g, ' ').trim() || cleanName).toUpperCase().slice(0, 60);
        const validRefPrefix =
          effectiveRole === 'accounting' && isValidRecordPrefix(input.refPrefix)
            ? input.refPrefix.trim().toUpperCase()
            : undefined;

        const existingPhoto =
          typeof existingData?.photoDataUrl === 'string' &&
          isValidProfilePhotoDataUrl(existingData.photoDataUrl)
            ? existingData.photoDataUrl
            : '';
        let resolvedPhoto: string | undefined;
        if (input.photoDataUrl === undefined) {
          resolvedPhoto = existingPhoto || undefined;
        } else if (input.photoDataUrl === null || input.photoDataUrl === '') {
          resolvedPhoto = undefined;
        } else {
          if (!isValidProfilePhotoDataUrl(input.photoDataUrl)) {
            throw new Error('Format foto profil tidak valid atau melebihi batas ukuran.');
          }
          resolvedPhoto = input.photoDataUrl;
        }

        if (existingSnap.exists()) {
          await updateDoc(accRef, {
            name: cleanName,
            role: effectiveRole,
            picName: cleanPic,
            refPrefix: validRefPrefix ? validRefPrefix : deleteField(),
            photoDataUrl: resolvedPhoto ? resolvedPhoto : deleteField(),
            active: effectiveActive,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(accRef, {
            email,
            name: cleanName,
            role: effectiveRole,
            picName: cleanPic,
            ...(validRefPrefix ? { refPrefix: validRefPrefix } : {}),
            ...(resolvedPhoto ? { photoDataUrl: resolvedPhoto } : {}),
            active: effectiveActive,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            createdBy: uid,
          });
        }

        // Sync adminRegistry/accounts
        const regRef = doc(db, 'adminRegistry', 'accounts');
        const regSnap = await getDoc(regRef);
        const prevMap = regSnap.exists() ? regSnap.data().accounts || {} : {};
        await setDoc(regRef, {
          accounts: {
            ...prevMap,
            [accId]: {
              email,
              name: cleanName,
              role: effectiveRole,
              picName: cleanPic,
              ...(validRefPrefix ? { refPrefix: validRefPrefix } : {}),
              ...(resolvedPhoto ? { photoDataUrl: resolvedPhoto } : {}),
              active: effectiveActive,
            },
          },
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });

        // If an existing operational user's name/PIC changed within the same division,
        // keep their assigned outlets in roleConfigs synchronized with the new exact name.
        if (existingData && effectiveRole !== 'admin') {
          const prevRole = existingData.role as AccountRole | undefined;
          const prevNames = new Set(
            [existingData.picName, existingData.name]
              .map((v) => String(v || '').replace(/\s+/g, ' ').trim().toUpperCase())
              .filter((v) => Boolean(v) && v !== cleanPic)
          );
          if (prevRole === effectiveRole && prevNames.size > 0 && cleanPic) {
            const targetCfg = roleConfigs[effectiveRole];
            if (
              targetCfg &&
              targetCfg.outlets.some((o) =>
                prevNames.has((o.person || '').replace(/\s+/g, ' ').trim().toUpperCase())
              )
            ) {
              const renamedOutlets = targetCfg.outlets.map((o) =>
                prevNames.has((o.person || '').replace(/\s+/g, ' ').trim().toUpperCase())
                  ? { ...o, person: cleanPic }
                  : o
              );
              await saveRoleConfig(effectiveRole, {
                ...targetCfg,
                outlets: renamedOutlets,
              });
            }
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, accPath);
      }
    },
    [roleConfigs, saveRoleConfig]
  );

  const updateAccountProfilePhoto = useCallback(
    async (targetEmail: string, photoDataUrl: string | null) => {
      const uid = auth.currentUser?.uid;
      if (!uid || currentAccount?.role !== 'admin') {
        throw new Error('Hanya Admin yang dapat mengubah foto profil.');
      }
      const cleanEmail = targetEmail.trim().toLowerCase();
      if (!cleanEmail) {
        throw new Error('Email akun tidak valid.');
      }
      const cleanPhoto = photoDataUrl ? photoDataUrl.trim() : '';
      if (cleanPhoto && !isValidProfilePhotoDataUrl(cleanPhoto)) {
        throw new Error('Format foto profil tidak valid atau ukuran terlalu besar.');
      }
      const accId = emailToAccountId(cleanEmail);
      const accPath = `accounts/${accId}`;
      const accRef = doc(db, 'accounts', accId);
      try {
        await updateDoc(accRef, {
          photoDataUrl: cleanPhoto ? cleanPhoto : deleteField(),
          updatedAt: serverTimestamp(),
        });

        const regRef = doc(db, 'adminRegistry', 'accounts');
        const regSnap = await getDoc(regRef);
        if (regSnap.exists()) {
          const prevMap = (regSnap.data().accounts || {}) as Record<string, Record<string, unknown>>;
          const prevEntry = prevMap[accId];
          if (prevEntry) {
            const nextEntry: Record<string, unknown> = { ...prevEntry };
            if (cleanPhoto) {
              nextEntry.photoDataUrl = cleanPhoto;
            } else {
              delete nextEntry.photoDataUrl;
            }
            await setDoc(regRef, {
              accounts: {
                ...prevMap,
                [accId]: nextEntry,
              },
              updatedAt: serverTimestamp(),
              updatedBy: uid,
            });
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, accPath);
      }
    },
    [currentAccount?.role]
  );

  const deleteAccount = useCallback(async (accountId: string) => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const accPath = `accounts/${accountId}`;
    try {
      await deleteDoc(doc(db, 'accounts', accountId));
      const regRef = doc(db, 'adminRegistry', 'accounts');
      const regSnap = await getDoc(regRef);
      if (regSnap.exists()) {
        const prevMap = { ...(regSnap.data().accounts || {}) };
        delete prevMap[accountId];
        await setDoc(regRef, {
          accounts: prevMap,
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, accPath);
    }
  }, []);

  const importWorkspaceData = useCallback(
    async (incoming: OutletStoreState) => {
      const uid = auth.currentUser?.uid;
      if (!uid || currentAccount?.role !== 'admin') return;

      const byMonth: Record<string, { ent: OutletStoreState['ent']; visit: OutletStoreState['visit'] }> = {};
      const ensureBucket = (mKey: string) => {
        if (!byMonth[mKey]) byMonth[mKey] = { ent: {}, visit: {} };
        return byMonth[mKey];
      };

      for (const [outlet, outletMap] of Object.entries(incoming.ent || {})) {
        for (const [k, item] of Object.entries(outletMap || {})) {
          const day = k.split('|')[0] || '';
          const mKey = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(0, 7) : activeMonth;
          const bucket = ensureBucket(mKey);
          if (!bucket.ent[outlet]) bucket.ent[outlet] = {};
          bucket.ent[outlet][k] = item as EntryItem;
        }
      }

      for (const [vKey, vItem] of Object.entries(incoming.visit || {})) {
        const parts = vKey.split('|');
        const day = parts[1] || '';
        const mKey = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(0, 7) : activeMonth;
        const bucket = ensureBucket(mKey);
        bucket.visit[vKey] = vItem;
      }

      const monthKeys = Object.keys(byMonth);
      if (monthKeys.length === 0) {
        monthKeys.push(activeMonth);
        ensureBucket(activeMonth);
      }

      for (const mKey of monthKeys) {
        const docId = `${effectiveRoleId}_${mKey}`;
        const path = `roleMonthlyWorkspaces/${docId}`;
        try {
          const wsRef = doc(db, 'roleMonthlyWorkspaces', docId);
          const snap = await getDoc(wsRef);
          const payload = byMonth[mKey];
          if (snap.exists()) {
            await updateDoc(wsRef, {
              ent: payload.ent,
              visit: payload.visit,
              updatedAt: serverTimestamp(),
              updatedBy: uid,
            });
          } else {
            await setDoc(wsRef, {
              roleId: effectiveRoleId,
              monthKey: mKey,
              ent: payload.ent,
              visit: payload.visit,
              updatedAt: serverTimestamp(),
              updatedBy: uid,
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, path);
        }
      }
    },
    [currentAccount?.role, effectiveRoleId, activeMonth]
  );

  const resetRoleWorkspace = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    const docId = `${effectiveRoleId}_${activeMonth}`;
    const monthlyPath = `roleMonthlyWorkspaces/${docId}`;
    try {
      const mRef = doc(db, 'roleMonthlyWorkspaces', docId);
      const mSnap = await getDoc(mRef);
      if (mSnap.exists()) {
        await updateDoc(mRef, {
          ent: {},
          visit: {},
          updatedAt: serverTimestamp(),
          updatedBy: uid,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, monthlyPath);
    }

  }, [effectiveRoleId, activeMonth]);

  const saveResetPassword = useCallback(
    async (newPassword: string) => {
      const uid = auth.currentUser?.uid;
      if (!uid || currentAccount?.role !== 'admin') {
        throw new Error('Hanya Admin yang dapat mengatur password reset.');
      }
      const payload = await createResetPasswordRecord(newPassword);
      const ref = doc(db, 'adminRegistry', 'resetSecurity');
      const path = 'adminRegistry/resetSecurity';
      try {
        const snap = await getDoc(ref);
        if (snap.exists()) {
          await updateDoc(ref, {
            ...payload,
            failedAttempts: 0,
            lockoutUntilMs: 0,
            updatedAt: serverTimestamp(),
            updatedBy: uid,
          });
        } else {
          await setDoc(ref, {
            ...payload,
            failedAttempts: 0,
            lockoutUntilMs: 0,
            updatedAt: serverTimestamp(),
            updatedBy: uid,
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [currentAccount?.role]
  );

  const resetAllUserInputData = useCallback(
    async (onProgress?: (step: string) => void): Promise<FullUserResetSummary> => {
      const uid = auth.currentUser?.uid;
      if (!uid || currentAccount?.role !== 'admin') {
        throw new Error('Hanya Admin yang dapat mereset seluruh data input user.');
      }

      // Server-side verification of resetSecurity existence and active lockout status
      const resetSecRef = doc(db, 'adminRegistry', 'resetSecurity');
      const resetSecSnap = await getDoc(resetSecRef);
      if (!resetSecSnap.exists()) {
        throw new Error('Password reset belum dikonfigurasi di server.');
      }
      const resetSecData = resetSecSnap.data();
      const serverLockoutMs =
        typeof resetSecData.lockoutUntilMs === 'number' && Number.isFinite(resetSecData.lockoutUntilMs)
          ? resetSecData.lockoutUntilMs
          : 0;
      if (serverLockoutMs > Date.now()) {
        const waitSec = Math.max(1, Math.ceil((serverLockoutMs - Date.now()) / 1000));
        throw new Error(`Reset sedang terkunci karena percobaan gagal berulang. Tunggu ${waitSec} detik lagi.`);
      }

      const roleIds = getOrderedRoleIds(roleConfigs);
      const seenMonths = new Set<string>([activeMonth, ...selectableMonths]);
      const seenCounters = new Set<string>();

      const workspacesCleared = 0;
      let monthlyDocsDeleted = 0;
      let savedRecordsDeleted = 0;
      let countersDeleted = 0;
      let inputLogsDeleted = 0;
      let leaveRequestsDeleted = 0;

      const deleteRefsInBatches = async (refs: DocumentReference[], pathLabel: string) => {
        for (let i = 0; i < refs.length; i += 400) {
          const chunk = refs.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const r of chunk) {
            batch.delete(r);
          }
          try {
            await batch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.DELETE, pathLabel);
          }
        }
      };

      // 1. Delete all savedRecords (paginated batches)
      onProgress?.('Menghapus data tersimpan & kode referensi...');
      for (let page = 0; page < 500; page++) {
        let snap;
        try {
          snap = await getDocs(query(collection(db, 'savedRecords'), limit(400)));
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, 'savedRecords');
        }
        if (snap.empty) break;

        const batch = writeBatch(db);
        for (const docSnap of snap.docs) {
          const d = docSnap.data();
          if (typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
            seenMonths.add(d.date.slice(0, 7));
          }
          if (
            isValidRecordPrefix(d.prefix) &&
            typeof d.yymm === 'string' &&
            /^\d{4}$/.test(d.yymm)
          ) {
            seenCounters.add(`${d.prefix.trim().toUpperCase()}_${d.yymm}`);
          }
          batch.delete(docSnap.ref);
        }
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, 'savedRecords');
        }
        savedRecordsDeleted += snap.size;
        onProgress?.(`Menghapus data tersimpan (${savedRecordsDeleted} data)...`);
        if (snap.size < 400) break;
      }

      // 2. Delete all inputLogs (paginated batches)
      onProgress?.('Menghapus log aktivitas input...');
      for (let page = 0; page < 500; page++) {
        let snap;
        try {
          snap = await getDocs(query(collection(db, 'inputLogs'), limit(400)));
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, 'inputLogs');
        }
        if (snap.empty) break;

        const batch = writeBatch(db);
        for (const docSnap of snap.docs) {
          const d = docSnap.data();
          if (typeof d.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.day)) {
            seenMonths.add(d.day.slice(0, 7));
          }
          batch.delete(docSnap.ref);
        }
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, 'inputLogs');
        }
        inputLogsDeleted += snap.size;
        onProgress?.(`Menghapus log aktivitas (${inputLogsDeleted} log)...`);
        if (snap.size < 400) break;
      }

      // 2b. Delete all leaveRequests (paginated batches)
      onProgress?.('Menghapus data pengajuan cuti & off user...');
      for (let page = 0; page < 500; page++) {
        let snap;
        try {
          snap = await getDocs(query(collection(db, 'leaveRequests'), limit(400)));
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, 'leaveRequests');
        }
        if (snap.empty) break;

        const batch = writeBatch(db);
        for (const docSnap of snap.docs) {
          batch.delete(docSnap.ref);
        }
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, 'leaveRequests');
        }
        leaveRequestsDeleted += snap.size;
        onProgress?.(`Menghapus pengajuan cuti/off (${leaveRequestsDeleted} data)...`);
        if (snap.size < 400) break;
      }

      // 3. Build full set of candidate months from MIN_WORKSPACE_MONTH through +12 months ahead
      const endSweepMonth = shiftMonthKey(currentMonthKey(todayIso()), 12);
      let cursorMonth = MIN_WORKSPACE_MONTH;
      let guard = 0;
      while (cursorMonth <= endSweepMonth && guard < 240) {
        seenMonths.add(cursorMonth);
        cursorMonth = shiftMonthKey(cursorMonth, 1);
        guard += 1;
      }
      const candidateMonths = Array.from(seenMonths)
        .filter((m) => /^\d{4}-\d{2}$/.test(m))
        .sort();

      // 4. Delete all existing roleMonthlyWorkspaces docs across all roles & candidate months
      onProgress?.('Menghapus data input harian & kunjungan semua bulan...');
      const monthlyDocIds: string[] = [];
      for (const rId of roleIds) {
        for (const mKey of candidateMonths) {
          monthlyDocIds.push(`${rId}_${mKey}`);
        }
      }
      const existingMonthlyRefs: DocumentReference[] = [];
      for (let i = 0; i < monthlyDocIds.length; i += 25) {
        const chunk = monthlyDocIds.slice(i, i + 25);
        try {
          const snaps = await Promise.all(
            chunk.map((id) => getDoc(doc(db, 'roleMonthlyWorkspaces', id)))
          );
          for (const s of snaps) {
            if (s.exists()) {
              existingMonthlyRefs.push(s.ref);
            }
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, 'roleMonthlyWorkspaces');
        }
      }
      if (existingMonthlyRefs.length > 0) {
        await deleteRefsInBatches(existingMonthlyRefs, 'roleMonthlyWorkspaces');
        monthlyDocsDeleted = existingMonthlyRefs.length;
      }

      // 6. Delete all existing recordCounters so reference numbering restarts at 0001
      onProgress?.('Mereset urutan nomor kode referensi...');
      const sweepPrefixes = Array.from(
        new Set<string>([
          'SA',
          'GL',
          'ACC',
          ...roleIds.map((rId) => getRoleRefPrefix(rId, roleConfigs)),
        ])
      );
      for (const mKey of candidateMonths) {
        const yymm = mKey.slice(2, 4) + mKey.slice(5, 7);
        for (const pfx of sweepPrefixes) {
          seenCounters.add(`${pfx}_${yymm}`);
        }
      }
      const counterIds = Array.from(seenCounters).filter((id) =>
        /^[A-Z][A-Z0-9]{1,5}_\d{4}$/.test(id)
      );
      const existingCounterRefs: DocumentReference[] = [];
      for (let i = 0; i < counterIds.length; i += 25) {
        const chunk = counterIds.slice(i, i + 25);
        try {
          const snaps = await Promise.all(
            chunk.map((id) => getDoc(doc(db, 'recordCounters', id)))
          );
          for (const s of snaps) {
            if (s.exists()) {
              existingCounterRefs.push(s.ref);
            }
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, 'recordCounters');
        }
      }
      if (existingCounterRefs.length > 0) {
        await deleteRefsInBatches(existingCounterRefs, 'recordCounters');
        countersDeleted = existingCounterRefs.length;
      }

      // 7. Clear any stale legacy local cache in browser
      try {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // ignore storage access issues
      }

      return {
        workspacesCleared,
        monthlyDocsDeleted,
        savedRecordsDeleted,
        countersDeleted,
        inputLogsDeleted,
        leaveRequestsDeleted,
      };
    },
    [currentAccount?.role, activeMonth, selectableMonths, roleConfigs]
  );

  return {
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
  };
}
