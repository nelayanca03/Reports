import {
  ArrowRight,
  CalendarCheck2,
  CalendarClock,
  Copy,
  Lock,
  LockOpen,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import {
  AccountProfile,
  AccountRole,
  FormulaType,
  LeaveApprovalFlowConfig,
  OperationalRoleId,
  OutletAssignment,
  RecordPrefix,
  RoleConfig,
  TaskDefinition,
  TaskInputType,
  WorkingDayAdjustment,
} from '../types/outlet';
import {
  DAY_ADJUSTMENT_TYPE_LABELS,
  STOCK_ACCOUNTING_OUTLETS,
  STOCK_ACCOUNTING_TASKS,
  buildFormulaNote,
  buildMonthWorkingDays,
  collectAllMasterOutlets,
  currentMonthKey,
  fmtMonth,
  formatTaskScheduleLabel,
  getManageablePeriodMonths,
  getOrderedOperationalRoles,
  getPeopleMap,
  getPersonList,
  getTaskInputType,
  getTaskTolerance,
  isCustomScheduledTask,
  isPeriodOpen,
  isScheduledTaskExpired,
  normalizePicName,
  shiftMonthKey,
  todayIso,
} from '../utils/outletLogic';
import { AdminAccountsView } from './AdminAccountsView';
import { AdminDayAdjustmentsSection } from './admin/AdminDayAdjustmentsSection';
import { AdminFaviconSection } from './admin/AdminFaviconSection';
import { AdminLeaveApprovalFlowSection } from './admin/AdminLeaveApprovalFlowSection';
import { AdminMasterOutletsSection } from './admin/AdminMasterOutletsSection';
import { AdminMasterRolesSection } from './admin/AdminMasterRolesSection';
import {
  DEFAULT_TASK_SCHEDULE_DRAFT,
  TaskScheduleDraft,
  TaskScheduleFields,
} from './admin/TaskScheduleFields';
import { ConfirmModal } from './ConfirmModal';

export type MasterSectionId =
  | 'period'
  | 'roles'
  | 'outlets'
  | 'users'
  | 'pic_outlets'
  | 'tasks'
  | 'adjustments'
  | 'approval_flow'
  | 'favicon';

const MASTER_SECTIONS: Array<{ id: MasterSectionId; num: number; label: string }> = [
  { id: 'period', num: 1, label: 'Periode Kerja' },
  { id: 'roles', num: 2, label: 'Role' },
  { id: 'outlets', num: 3, label: 'Outlet' },
  { id: 'users', num: 4, label: 'User' },
  { id: 'pic_outlets', num: 5, label: 'Pengaturan PIC ke Outlet' },
  { id: 'tasks', num: 6, label: 'Daftar Tugas' },
  { id: 'adjustments', num: 7, label: 'Adjustment Hari Kerja' },
  { id: 'approval_flow', num: 8, label: 'Approval Flow User' },
  { id: 'favicon', num: 9, label: 'Logo Tab Browser' },
];

interface AdminTasksOutletsViewProps {
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  effectiveRoleConfigs: Record<OperationalRoleId, RoleConfig>;
  initialRoleId: OperationalRoleId;
  initialSection?: MasterSectionId;
  activeMonth: string;
  accounts: AccountProfile[];
  isPrimaryAdmin: boolean;
  leaveApprovalFlow: LeaveApprovalFlowConfig | null;
  onSaveRoleConfig: (roleId: OperationalRoleId, nextConfig: RoleConfig) => Promise<void>;
  onCreateRole: (input: {
    label: string;
    refPrefix: string;
    roleId?: string;
  }) => Promise<OperationalRoleId>;
  onDeleteCustomRole: (roleId: OperationalRoleId) => Promise<void>;
  onSaveMasterOutletsAllRoles: (nextMasterOutlets: string[]) => Promise<void>;
  onSaveLeaveApprovalFlow: (input: {
    approverEmails: string[];
    approverNames: string[];
  }) => Promise<void>;
  onSaveOpenUntilMonthAllRoles: (openUntilMonth?: string) => Promise<void>;
  onTogglePastMonthAllRoles?: (monthKey: string, open: boolean) => Promise<void>;
  onTogglePeriodStatusAllRoles: (monthKey: string, open: boolean) => Promise<void>;
  onSaveDayAdjustmentAllRoles: (adjustment: WorkingDayAdjustment) => Promise<void>;
  onSaveDayAdjustmentsBatch: (
    entries: Array<{ roleId: OperationalRoleId; adjustment: WorkingDayAdjustment }>
  ) => Promise<void>;
  onDeleteDayAdjustmentAllRoles: (adjustmentId: string) => Promise<void>;
  onSaveAccount: (input: {
    email: string;
    name: string;
    role: AccountRole;
    picName: string;
    refPrefix?: RecordPrefix;
    photoDataUrl?: string | null;
    active: boolean;
  }) => Promise<void>;
  onDeleteAccount: (accountId: string) => Promise<void>;
  appLogoDataUrl?: string;
  onUpdateAppLogo?: (logoDataUrl: string | null) => Promise<void>;
}

const FORMULA_LABELS: Record<FormulaType, string> = {
  daily_plus_1: 'Harian (+1 dari tgl kerja)',
  weekly_plus_1: 'Mingguan (Selisih minggu + 1)',
  memo_month: 'Bulanan (Selisih bulan + 1)',
  ref_task: 'Mengikuti tugas lain',
};

function slugifyKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

export function AdminTasksOutletsView({
  roleConfigs,
  effectiveRoleConfigs,
  initialRoleId,
  initialSection = 'period',
  activeMonth,
  accounts,
  isPrimaryAdmin,
  leaveApprovalFlow,
  onSaveRoleConfig,
  onCreateRole,
  onDeleteCustomRole,
  onSaveMasterOutletsAllRoles,
  onSaveLeaveApprovalFlow,
  onSaveOpenUntilMonthAllRoles,
  onTogglePeriodStatusAllRoles,
  onSaveDayAdjustmentAllRoles,
  onSaveDayAdjustmentsBatch,
  onDeleteDayAdjustmentAllRoles,
  onSaveAccount,
  onDeleteAccount,
  appLogoDataUrl = '',
  onUpdateAppLogo,
}: AdminTasksOutletsViewProps) {
  const [activeSection, setActiveSection] = useState<MasterSectionId>(initialSection);
  const [hasSwitchedSection, setHasSwitchedSection] = useState(false);
  const [targetRole, setTargetRole] = useState<OperationalRoleId>(initialRoleId);

  const selectMasterSection = (nextSection: MasterSectionId) => {
    if (nextSection !== activeSection) {
      setHasSwitchedSection(true);
    }
    setActiveSection(nextSection);
  };
  const orderedRoles = useMemo(() => getOrderedOperationalRoles(roleConfigs), [roleConfigs]);
  const safeTargetRole: OperationalRoleId = roleConfigs[targetRole]
    ? targetRole
    : orderedRoles[0]?.id || 'stock_accounting';
  const config = roleConfigs[safeTargetRole] || roleConfigs.stock_accounting;
  const effectiveConfig = effectiveRoleConfigs[safeTargetRole] || config;

  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Task form state
  const [taskLabel, setTaskLabel] = useState('');
  const [taskShort, setTaskShort] = useState('');
  const [taskInputType, setTaskInputType] = useState<TaskInputType>('date');
  const [taskFormula, setTaskFormula] = useState<FormulaType>('daily_plus_1');
  const [taskRefKey, setTaskRefKey] = useState('');
  const [taskTolerance, setTaskTolerance] = useState<string>('1');
  const [taskSchedule, setTaskSchedule] = useState<TaskScheduleDraft>(DEFAULT_TASK_SCHEDULE_DRAFT);
  const [toleranceDrafts, setToleranceDrafts] = useState<Record<string, string>>({});
  const [editingScheduleTask, setEditingScheduleTask] = useState<TaskDefinition | null>(null);
  const [editScheduleDraft, setEditScheduleDraft] = useState<TaskScheduleDraft>(
    DEFAULT_TASK_SCHEDULE_DRAFT
  );

  // Outlet assignment form state
  const [outletPerson, setOutletPerson] = useState('');
  const [outletCode, setOutletCode] = useState('');
  const [selectedOutletCodes, setSelectedOutletCodes] = useState<string[]>([]);
  const [migrateTargetByPic, setMigrateTargetByPic] = useState<Record<string, string>>({});
  const [errorFeedback, setErrorFeedback] = useState<string | null>(null);

  // Month access state (defaults to configured openUntilMonth or Dec 2027 for convenience)
  const today = todayIso();
  const activeCalMonth = currentMonthKey(today);
  const autoOpenMonth = shiftMonthKey(activeCalMonth, 1);
  const [openUntilDraft, setOpenUntilDraft] = useState<string>(
    () => config.openUntilMonth || '2027-12'
  );

  // Confirm delete dialog
  const [pendingDelete, setPendingDelete] = useState<
    | { type: 'task'; key: string; label: string }
    | { type: 'outlet'; code: string; person: string }
    | null
  >(null);

  const handleSelectRole = (rId: OperationalRoleId) => {
    setTargetRole(rId);
    setOpenUntilDraft(roleConfigs[rId]?.openUntilMonth || '2027-12');
    setOutletPerson('');
    setOutletCode('');
    setSelectedOutletCodes([]);
    setMigrateTargetByPic({});
    setToleranceDrafts({});
    setFeedback(null);
    setErrorFeedback(null);
  };

  const peopleList = getPersonList(config.outlets);
  const peopleMap = getPeopleMap(config.outlets);
  const roleAccounts = useMemo(
    () => accounts.filter((a) => a.active && a.role === safeTargetRole),
    [accounts, safeTargetRole]
  );

  // Registered active users for the selected division, keyed by canonical uppercase PIC/username
  const registeredRoleUsers = useMemo(() => {
    const byPic = new Map<string, { pic: string; displayName: string; emails: string[] }>();
    for (const acc of roleAccounts) {
      const pic = normalizePicName(acc.picName || acc.name);
      const displayName = normalizePicName(acc.name || acc.picName);
      if (!pic) continue;
      const existing = byPic.get(pic);
      if (!existing) {
        byPic.set(pic, { pic, displayName, emails: [acc.email] });
      } else if (!existing.emails.includes(acc.email)) {
        existing.emails.push(acc.email);
      }
    }
    return Array.from(byPic.values()).sort((a, b) => a.pic.localeCompare(b.pic));
  }, [roleAccounts]);

  const registeredRoleUserMap = useMemo(() => {
    const map = new Map<string, { pic: string; displayName: string; emails: string[] }>();
    for (const u of registeredRoleUsers) {
      map.set(u.pic, u);
    }
    return map;
  }, [registeredRoleUsers]);

  const registeredRolePicNames = useMemo(
    () => registeredRoleUsers.map((u) => u.pic),
    [registeredRoleUsers]
  );

  const effectiveOutletPerson = useMemo(() => {
    if (registeredRolePicNames.includes(outletPerson)) {
      return outletPerson;
    }
    if (registeredRolePicNames.length === 1) {
      return registeredRolePicNames[0];
    }
    return '';
  }, [outletPerson, registeredRolePicNames]);

  const suggestedPicNames = Array.from(
    new Set([...peopleList, ...registeredRolePicNames])
  ).sort((a, b) => a.localeCompare(b));

  const masterOutletCodes = useMemo(() => collectAllMasterOutlets(roleConfigs), [roleConfigs]);
  const unassignedMasterOutletsForRole = useMemo(() => {
    const usedInRole = new Set(config.outlets.map((o) => o.code.trim().toUpperCase()));
    return masterOutletCodes.filter((code) => !usedInRole.has(code));
  }, [masterOutletCodes, config.outlets]);

  const effectiveSelectedOutletCodes = useMemo(() => {
    const validMulti = selectedOutletCodes.filter((c) =>
      unassignedMasterOutletsForRole.includes(c)
    );
    if (validMulti.length > 0) return validMulti;
    const cleanSingle = outletCode.trim().toUpperCase();
    if (cleanSingle && unassignedMasterOutletsForRole.includes(cleanSingle)) {
      return [cleanSingle];
    }
    return [];
  }, [selectedOutletCodes, outletCode, unassignedMasterOutletsForRole]);

  const activeCalDays = buildMonthWorkingDays(activeCalMonth);
  const effectiveOpenMonth =
    config.openUntilMonth && config.openUntilMonth > autoOpenMonth
      ? config.openUntilMonth
      : autoOpenMonth;
  const manageablePeriodMonths = getManageablePeriodMonths(today, effectiveOpenMonth, [
    activeMonth,
    ...(config.unlockedPastMonths || []),
    ...(config.closedMonths || []),
  ])
    .slice()
    .reverse();
  const isCurrentMonthOpenForRole = isPeriodOpen(config, activeCalMonth, today);

  const handleSaveOpenMonthSingle = async (nextMonth?: string) => {
    setBusy(true);
    setErrorFeedback(null);
    try {
      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        openUntilMonth: nextMonth,
      });
      if (nextMonth) {
        setOpenUntilDraft(nextMonth);
        setFeedback(
          `Akses periode ${config.label} dibuka hingga ${fmtMonth(`${nextMonth}-01`)}.`
        );
      } else {
        setFeedback(
          `Akses periode ${config.label} dikembalikan ke mode otomatis (bulan berjalan + 1).`
        );
      }
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'menyimpan periode kerja'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOpenMonthAll = async (nextMonth?: string) => {
    setBusy(true);
    setErrorFeedback(null);
    try {
      await onSaveOpenUntilMonthAllRoles(nextMonth);
      if (nextMonth) {
        setOpenUntilDraft(nextMonth);
        setFeedback(
          `Akses periode untuk semua role (Stock Accounting, GL, Accounting) dibuka hingga ${fmtMonth(`${nextMonth}-01`)}.`
        );
      } else {
        setFeedback(
          'Akses periode semua role dikembalikan ke mode otomatis (bulan berjalan + 1).'
        );
      }
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'menyimpan periode kerja semua role'));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePeriodSingle = async (monthKey: string, open: boolean) => {
    setBusy(true);
    setErrorFeedback(null);
    try {
      const curMonth = currentMonthKey(today);
      const prevUnlocked = config.unlockedPastMonths || [];
      const prevClosed = config.closedMonths || [];

      const nextClosed = open
        ? prevClosed.filter((m) => m !== monthKey)
        : Array.from(new Set([...prevClosed, monthKey])).sort();

      const nextUnlocked =
        monthKey < curMonth
          ? open
            ? Array.from(new Set([...prevUnlocked, monthKey])).sort()
            : prevUnlocked.filter((m) => m !== monthKey)
          : prevUnlocked;

      const autoMaxMonth = shiftMonthKey(curMonth, 1);
      const curMaxMonth =
        config.openUntilMonth && config.openUntilMonth > autoMaxMonth
          ? config.openUntilMonth
          : autoMaxMonth;
      const nextOpenUntilMonth =
        open && monthKey > curMaxMonth ? monthKey : config.openUntilMonth;

      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        openUntilMonth: nextOpenUntilMonth,
        unlockedPastMonths: nextUnlocked,
        closedMonths: nextClosed,
      });
      setFeedback(
        open
          ? `Periode ${fmtMonth(`${monthKey}-01`)} dibuka (Open Period) untuk ${config.label}.`
          : `Periode ${fmtMonth(`${monthKey}-01`)} ditutup (Close Period) untuk ${config.label}.`
      );
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'mengubah status periode kerja'));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePeriodAll = async (monthKey: string, open: boolean) => {
    setBusy(true);
    setErrorFeedback(null);
    try {
      await onTogglePeriodStatusAllRoles(monthKey, open);
      setFeedback(
        open
          ? `Periode ${fmtMonth(`${monthKey}-01`)} dibuka (Open Period) untuk semua role.`
          : `Periode ${fmtMonth(`${monthKey}-01`)} ditutup (Close Period) untuk semua role.`
      );
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'mengubah status periode kerja semua role'));
    } finally {
      setBusy(false);
    }
  };

  const isScheduleDraftValid = (draft: TaskScheduleDraft): boolean => {
    if (draft.scheduleMode === 'weekdays') return draft.scheduleWeekdays.length > 0;
    if (draft.scheduleMode === 'monthly_dates') return draft.scheduleMonthDays.length > 0;
    if (draft.scheduleMode === 'once') return draft.scheduleDates.length > 0;
    return true;
  };

  const buildSchedulePatch = (draft: TaskScheduleDraft): Partial<TaskDefinition> => {
    if (draft.scheduleMode === 'weekdays') {
      return {
        scheduleMode: 'weekdays',
        scheduleWeekdays: draft.scheduleWeekdays,
        ...(draft.scheduleRepeatEnd ? { scheduleRepeatEnd: draft.scheduleRepeatEnd } : {}),
      };
    }
    if (draft.scheduleMode === 'monthly_dates') {
      return {
        scheduleMode: 'monthly_dates',
        scheduleMonthDays: draft.scheduleMonthDays,
        ...(draft.scheduleRepeatEnd ? { scheduleRepeatEnd: draft.scheduleRepeatEnd } : {}),
      };
    }
    if (draft.scheduleMode === 'once') {
      return {
        scheduleMode: 'once',
        scheduleDates: draft.scheduleDates,
      };
    }
    return {};
  };

  const openEditScheduleModal = (task: TaskDefinition) => {
    setEditingScheduleTask(task);
    setEditScheduleDraft({
      scheduleMode: task.scheduleMode || 'always',
      scheduleWeekdays: task.scheduleWeekdays?.length ? [...task.scheduleWeekdays] : [1],
      scheduleMonthDays: task.scheduleMonthDays?.length ? [...task.scheduleMonthDays] : [1],
      scheduleDates: task.scheduleDates?.length ? [...task.scheduleDates] : [],
      scheduleRepeatEnd: task.scheduleRepeatEnd || '',
    });
  };

  const handleSaveTaskSchedule = async () => {
    if (!editingScheduleTask || !isScheduleDraftValid(editScheduleDraft)) return;
    const updatedTasks = config.tasks.map((t) => {
      if (t.key !== editingScheduleTask.key) return t;
      const base: TaskDefinition = {
        key: t.key,
        label: t.label,
        shortLabel: t.shortLabel,
        defaultDate: t.defaultDate,
        ...(t.inputType ? { inputType: t.inputType } : {}),
        formulaType: t.formulaType,
        ...(t.refTaskKey ? { refTaskKey: t.refTaskKey } : {}),
        ...(t.toleranceOffset !== undefined ? { toleranceOffset: t.toleranceOffset } : {}),
        formulaNote: t.formulaNote,
        ...buildSchedulePatch(editScheduleDraft),
      };
      return base;
    });
    setBusy(true);
    setErrorFeedback(null);
    try {
      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        tasks: updatedTasks,
      });
      const updatedDef = updatedTasks.find((t) => t.key === editingScheduleTask.key);
      setFeedback(
        `Jadwal tugas "${editingScheduleTask.label}" diperbarui: ${
          updatedDef ? formatTaskScheduleLabel(updatedDef) : 'Setiap Hari Kerja'
        }.`
      );
      setEditingScheduleTask(null);
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'menyimpan jadwal tugas'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddTask = async (e: FormEvent) => {
    e.preventDefault();
    const cleanLabel = taskLabel.trim().toUpperCase();
    if (!cleanLabel || !isScheduleDraftValid(taskSchedule) || config.tasks.length >= 30) return;
    const baseKey = slugifyKey(cleanLabel) || `tugas_${config.tasks.length + 1}`;
    let finalKey = baseKey;
    let counter = 2;
    while (config.tasks.some((t) => t.key === finalKey)) {
      finalKey = `${baseKey}_${counter++}`;
    }

    const parsedTolerance = Math.max(-15, Math.min(31, Math.round(Number(taskTolerance) || 0)));
    const refLabel =
      taskFormula === 'ref_task' && taskRefKey
        ? config.tasks.find((t) => t.key === taskRefKey)?.shortLabel || taskRefKey
        : undefined;
    const formulaNote = buildFormulaNote(taskFormula, parsedTolerance, refLabel);

    const newTask: TaskDefinition = {
      key: finalKey,
      label: cleanLabel.slice(0, 80),
      shortLabel: (taskShort.trim().toUpperCase() || cleanLabel).slice(0, 24),
      defaultDate: '',
      inputType: taskInputType,
      formulaType: taskFormula,
      ...(taskFormula === 'ref_task' && taskRefKey ? { refTaskKey: taskRefKey } : {}),
      toleranceOffset: parsedTolerance,
      formulaNote,
      ...buildSchedulePatch(taskSchedule),
    };

    setBusy(true);
    setErrorFeedback(null);
    try {
      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        tasks: [...config.tasks, newTask],
      });
      setTaskLabel('');
      setTaskShort('');
      setTaskSchedule(DEFAULT_TASK_SCHEDULE_DRAFT);
      setFeedback(
        `Tugas "${newTask.label}" (${formatTaskScheduleLabel(newTask)}) ditambahkan ke ${config.label}.`
      );
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'menambahkan tugas'));
    } finally {
      setBusy(false);
    }
  };

  const handleChangeTaskInputType = async (task: TaskDefinition, nextType: TaskInputType) => {
    const tol = getTaskTolerance(task);
    const updatedTasks = config.tasks.map((t) => {
      if (t.key !== task.key) return t;
      let nextFormula: FormulaType = t.formulaType;
      let nextFormulaNote = t.formulaNote;
      if (t.formulaType !== 'ref_task') {
        if (nextType === 'month') {
          nextFormula = 'memo_month';
          nextFormulaNote = buildFormulaNote('memo_month', tol);
        } else if (nextType === 'week') {
          nextFormula = 'weekly_plus_1';
          nextFormulaNote = buildFormulaNote('weekly_plus_1', tol);
        } else {
          nextFormula = 'daily_plus_1';
          nextFormulaNote = buildFormulaNote('daily_plus_1', tol);
        }
      }
      return {
        ...t,
        inputType: nextType,
        formulaType: nextFormula,
        formulaNote: nextFormulaNote,
      };
    });
    const typeLabel =
      nextType === 'month'
        ? 'Per Bulan'
        : nextType === 'week'
          ? 'Per Minggu'
          : 'Per Tanggal';
    setBusy(true);
    setErrorFeedback(null);
    try {
      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        tasks: updatedTasks,
      });
      setFeedback(`Jenis input tugas "${task.label}" diubah menjadi ${typeLabel}.`);
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'mengubah jenis input tugas'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTaskTolerance = async (task: TaskDefinition, rawValue: string) => {
    const parsed = Math.max(-15, Math.min(31, Math.round(Number(rawValue) || 0)));
    const refLabel =
      task.formulaType === 'ref_task' && task.refTaskKey
        ? config.tasks.find((t) => t.key === task.refTaskKey)?.shortLabel || task.refTaskKey
        : undefined;
    const updatedTasks = config.tasks.map((t) =>
      t.key === task.key
        ? {
            ...t,
            toleranceOffset: parsed,
            formulaNote: buildFormulaNote(t.formulaType, parsed, refLabel),
          }
        : t
    );

    setBusy(true);
    setErrorFeedback(null);
    try {
      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        tasks: updatedTasks,
      });
      setToleranceDrafts((prev) => {
        const next = { ...prev };
        delete next[task.key];
        return next;
      });
      const unitWord =
        task.formulaType === 'memo_month'
          ? 'bulan'
          : task.formulaType === 'weekly_plus_1'
            ? 'minggu'
            : 'hari';
      setFeedback(
        `Batas toleransi tugas "${task.label}" diperbarui menjadi ${parsed >= 0 ? `+${parsed}` : parsed} ${unitWord}.`
      );
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'menyimpan batas toleransi'));
    } finally {
      setBusy(false);
    }
  };

  const formatActionError = (err: unknown, actionLabel: string): string => {
    if (err instanceof Error) {
      try {
        const parsed = JSON.parse(err.message);
        const msg = String(parsed?.error || err.message || '');
        const lower = msg.toLowerCase();
        if (lower.includes('quota exceeded')) {
          return `Gagal ${actionLabel}: Kuota harian database tercapai. Silakan coba lagi besok setelah kuota di-reset.`;
        }
        if (lower.includes('missing or insufficient permissions')) {
          const pathStr = parsed?.path ? String(parsed.path) : '';
          const pathSuffix = pathStr ? ` (${pathStr})` : '';
          if (isPrimaryAdmin || pathStr.startsWith('roleConfigs/')) {
            return `Gagal ${actionLabel}${pathSuffix}: Aturan keamanan database (firestore.rules) di server Firebase belum diperbarui. Silakan publish/deploy file firestore.rules terbaru di Google AI Studio atau Firebase Console, lalu coba lagi.`;
          }
          return `Gagal ${actionLabel}${pathSuffix}: Akses ditolak oleh aturan keamanan. Pastikan akun yang sedang login masih berstatus Admin.`;
        }
        return `Gagal ${actionLabel}: ${msg}`;
      } catch {
        if (err.message.toLowerCase().includes('quota exceeded')) {
          return `Gagal ${actionLabel}: Kuota harian database tercapai. Silakan coba lagi besok setelah kuota di-reset.`;
        }
        return `Gagal ${actionLabel}: ${err.message}`;
      }
    }
    return `Gagal ${actionLabel}. Periksa koneksi atau izin akses Admin Anda.`;
  };

  const handleAddOutlet = async (e: FormEvent) => {
    e.preventDefault();
    setErrorFeedback(null);
    const cleanPerson = effectiveOutletPerson.trim().toUpperCase().slice(0, 60);
    const codesToAdd = effectiveSelectedOutletCodes
      .map((c) => c.trim().toUpperCase().slice(0, 40))
      .filter(Boolean);

    if (!cleanPerson) {
      setErrorFeedback(
        `Pilih Nama PIC dari User aktif ${config.label} terlebih dahulu (atau daftarkan user di menu 4. User).`
      );
      return;
    }
    if (codesToAdd.length === 0) {
      setErrorFeedback(
        `Pilih minimal 1 Outlet dari Master Outlet terlebih dahulu (atau tambahkan outlet di menu 3. Outlet).`
      );
      return;
    }

    if (!registeredRolePicNames.includes(cleanPerson)) {
      setErrorFeedback(
        `NAMA PIC "${cleanPerson}" HARUS DIPILIH DARI USER AKTIF ${config.label.toUpperCase()}. DAFTARKAN TERLEBIH DAHULU DI MENU 4. USER.`
      );
      return;
    }

    const existingOutletCodes = new Set(
      config.outlets.map((o) => o.code.trim().toUpperCase())
    );
    const validNewCodes = codesToAdd.filter(
      (code) => masterOutletCodes.includes(code) && !existingOutletCodes.has(code)
    );

    if (validNewCodes.length === 0) {
      setErrorFeedback(
        `OUTLET YANG DIPILIH SUDAH TERDAFTAR PADA ROLE ${config.label.toUpperCase()}.`
      );
      return;
    }

    const nextOutlets: OutletAssignment[] = [
      ...config.outlets,
      ...validNewCodes.map((code) => ({ person: cleanPerson, code })),
    ];

    setBusy(true);
    try {
      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        outlets: nextOutlets,
        masterOutlets: masterOutletCodes,
      });
      setOutletPerson(cleanPerson);
      setOutletCode('');
      setSelectedOutletCodes([]);
      setFeedback(
        validNewCodes.length === 1
          ? `OUTLET ${validNewCodes[0]} (${cleanPerson}) BERHASIL DISIMPAN KE ${config.label.toUpperCase()}.`
          : `${validNewCodes.length} OUTLET (${validNewCodes.join(', ')}) UNTUK PIC ${cleanPerson} BERHASIL DISIMPAN KE ${config.label.toUpperCase()}.`
      );
    } catch (err) {
      setErrorFeedback(formatActionError(err, `menyimpan outlet ke ${config.label}`));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyStockTemplate = async () => {
    setBusy(true);
    setErrorFeedback(null);
    try {
      await onSaveRoleConfig(safeTargetRole, {
        ...config,
        tasks: config.tasks.length ? config.tasks : STOCK_ACCOUNTING_TASKS,
        outlets: config.outlets.length ? config.outlets : STOCK_ACCOUNTING_OUTLETS,
      });
      setFeedback(`Template tugas & outlet berhasil disalin ke ${config.label}.`);
    } catch (err) {
      setErrorFeedback(formatActionError(err, `menyalin template ke ${config.label}`));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    setErrorFeedback(null);
    try {
      if (pendingDelete.type === 'task') {
        await onSaveRoleConfig(safeTargetRole, {
          ...config,
          tasks: config.tasks.filter((t) => t.key !== pendingDelete.key),
        });
        setFeedback(`Tugas "${pendingDelete.label}" dihapus dari ${config.label}.`);
      } else {
        await onSaveRoleConfig(safeTargetRole, {
          ...config,
          outlets: config.outlets.filter(
            (o) => !(o.code === pendingDelete.code && o.person === pendingDelete.person)
          ),
        });
        setFeedback(`Outlet ${pendingDelete.code} dihapus dari ${config.label}.`);
      }
    } catch (err) {
      setErrorFeedback(formatActionError(err, 'menghapus item'));
    } finally {
      setBusy(false);
      setPendingDelete(null);
    }
  };

  return (
    <div className="space-y-5">
      {errorFeedback && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
        >
          <span>{errorFeedback}</span>
          <button
            type="button"
            onClick={() => setErrorFeedback(null)}
            className="text-xs font-medium underline"
          >
            Tutup
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Master Navigation Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Master Data &amp; Pengaturan
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Pusat pengelolaan periode kerja, master role &amp; kode referensi, master outlet, akun user, penugasan PIC ke outlet, daftar tugas, adjustment hari kerja, dan approval flow cuti.
            </p>
          </div>

          {(activeSection === 'period' ||
            activeSection === 'pic_outlets' ||
            activeSection === 'tasks' ||
            activeSection === 'adjustments') && (
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {orderedRoles.map((r) => {
                const isSelected = safeTargetRole === r.id;
                const liveLabel = roleConfigs[r.id]?.label?.trim() || r.label;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => handleSelectRole(r.id)}
                    className={`min-h-[38px] whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {liveLabel}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 8 Numbered Master Tabs */}
        <div
          role="tablist"
          aria-label="Menu Master"
          className="mt-4 flex flex-wrap gap-1.5 border-t border-slate-100 pt-4 dark:border-slate-800"
        >
          {MASTER_SECTIONS.map((sec) => {
            const isActive = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  selectMasterSection(sec.id);
                  setFeedback(null);
                }}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all duration-200 ease-out ${
                  isActive
                    ? 'border-blue-700 bg-blue-700 text-white shadow-xs dark:border-blue-600 dark:bg-blue-600'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                <span className="font-mono text-[11px] opacity-80">{sec.num}.</span>
                <span>{sec.label}</span>
              </button>
            );
          })}
        </div>

        {(activeSection === 'roles' ||
          activeSection === 'outlets' ||
          activeSection === 'users' ||
          activeSection === 'pic_outlets') && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-blue-200/80 bg-blue-50/60 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-200">
            <span className="font-semibold">Alur Master Terhubung:</span>
            <button
              type="button"
              onClick={() => selectMasterSection('roles')}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                activeSection === 'roles'
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'hover:bg-blue-100 dark:hover:bg-blue-900/50'
              }`}
            >
              1. Master Role &amp; Prefix ({orderedRoles.length})
            </button>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <button
              type="button"
              onClick={() => selectMasterSection('outlets')}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                activeSection === 'outlets'
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'hover:bg-blue-100 dark:hover:bg-blue-900/50'
              }`}
            >
              2. Daftar Outlet ({masterOutletCodes.length})
            </button>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <button
              type="button"
              onClick={() => selectMasterSection('users')}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                activeSection === 'users'
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'hover:bg-blue-100 dark:hover:bg-blue-900/50'
              }`}
            >
              3. Daftar User Gmail &amp; Nama ({accounts.filter((a) => a.active).length})
            </button>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <button
              type="button"
              onClick={() => selectMasterSection('pic_outlets')}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                activeSection === 'pic_outlets'
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'hover:bg-blue-100 dark:hover:bg-blue-900/50'
              }`}
            >
              4. Assign User ke Outlet
            </button>
          </div>
        )}

        {(activeSection === 'tasks' || activeSection === 'pic_outlets') &&
          targetRole !== 'stock_accounting' &&
          config.tasks.length === 0 &&
          config.outlets.length === 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
              <span className="text-xs text-slate-600 dark:text-slate-300">
                Role {config.label} belum memiliki tugas dan outlet. Anda dapat menambahkannya manual di bawah atau menyalin daftar awal dari Stock Accounting lalu menyesuaikannya.
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={handleCopyStockTemplate}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Salin Template Awal</span>
              </button>
            </div>
          )}
      </section>

      <div key={activeSection} className={hasSwitchedSection ? 'page-transition-fade' : ''}>
      {/* 1. Periode Kerja */}
      {activeSection === 'period' && (
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400">
              <CalendarCheck2 className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Periode Kerja & Akses Bulan/Tahun · {config.label}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Hari kerja otomatis mengikuti bulan kalender (Senin–Sabtu, tanpa hari Minggu) dan otomatis bertambah setiap masuk bulan baru. Admin juga dapat langsung membuka akses bulan tahun 2027 (atau tahun berikutnya) untuk semua role — tanggal yang belum tiba tetap dikunci hanya baca sampai hari kerja tersebut tiba.
              </p>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-right dark:border-slate-700 dark:bg-slate-800">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Akses Terbuka Saat Ini
            </div>
            <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              s.d. {fmtMonth(`${effectiveOpenMonth}-01`)} ({activeCalDays.length} hr/bln ini)
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div>
            <label
              htmlFor="open-until-month"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Buka Akses Periode Hingga Bulan
            </label>
            <input
              id="open-until-month"
              type="month"
              min="2026-11"
              max="2030-12"
              value={openUntilDraft}
              onChange={(e) => setOpenUntilDraft(e.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <button
            type="button"
            disabled={busy || !openUntilDraft}
            onClick={() => handleSaveOpenMonthSingle(openUntilDraft)}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <LockOpen className="h-3.5 w-3.5" />
            <span>Buka untuk {config.label}</span>
          </button>

          <button
            type="button"
            disabled={busy || !openUntilDraft}
            onClick={() => handleSaveOpenMonthAll(openUntilDraft)}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <LockOpen className="h-3.5 w-3.5" />
            <span>Terapkan ke Semua Role</span>
          </button>

          {effectiveOpenMonth < '2027-12' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSaveOpenMonthAll('2027-12')}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
            >
              <span>Buka Penuh 2027 (Semua Role)</span>
            </button>
          )}

          {config.openUntilMonth && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSaveOpenMonthAll(undefined)}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Mode Otomatis</span>
            </button>
          )}
        </div>

        {/* Open Period / Close Period Management */}
        <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4 className="text-xs font-semibold tracking-wide text-slate-900 uppercase dark:text-slate-100">
                Status Periode Kerja — Open Period &amp; Close Period
              </h4>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Atur status <span className="font-semibold">Open Period</span> atau{' '}
                <span className="font-semibold">Close Period</span> untuk setiap bulan kerja. Selama periode berstatus{' '}
                <span className="font-semibold">Open Period</span>, user dapat menginput data harian (termasuk input mundur untuk outlet yang belum terisi). Jika diubah ke{' '}
                <span className="font-semibold">Close Period</span>, seluruh input &amp; edit user non-admin pada bulan tersebut terkunci.
              </p>
            </div>
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                isCurrentMonthOpenForRole
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300'
              }`}
            >
              {isCurrentMonthOpenForRole ? (
                <LockOpen className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              <span>
                Bulan Berjalan ({fmtMonth(`${activeCalMonth}-01`)}) ·{' '}
                {isCurrentMonthOpenForRole ? 'Open Period' : 'Close Period'}
              </span>
            </div>
          </div>

          <div className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/60 dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-800/30">
            {manageablePeriodMonths.map((mKey) => {
              const isOpenForRole = isPeriodOpen(config, mKey, today);
              const openRolesCount = orderedRoles.filter((r) =>
                isPeriodOpen(roleConfigs[r.id], mKey, today)
              ).length;
              const allRolesOpen = openRolesCount === orderedRoles.length;
              const isCurrent = mKey === activeCalMonth;
              const isPast = mKey < activeCalMonth;

              return (
                <div
                  key={mKey}
                  className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                    isCurrent ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {fmtMonth(`${mKey}-01`)}
                    </span>
                    {isCurrent && (
                      <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                        Bulan Berjalan
                      </span>
                    )}
                    {isPast && (
                      <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                        Periode Lalu
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        isOpenForRole
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300'
                      }`}
                    >
                      {isOpenForRole ? (
                        <LockOpen className="h-3 w-3" />
                      ) : (
                        <Lock className="h-3 w-3" />
                      )}
                      <span>
                        {isOpenForRole
                          ? `Open Period (${config.label})`
                          : `Close Period (${config.label})`}
                      </span>
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {openRolesCount}/{orderedRoles.length} role open
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleTogglePeriodSingle(mKey, !isOpenForRole)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                        isOpenForRole
                          ? 'border-red-200 bg-white text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:bg-slate-800 dark:text-red-300 dark:hover:bg-red-950/40'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60'
                      }`}
                    >
                      {isOpenForRole ? (
                        <Lock className="h-3.5 w-3.5" />
                      ) : (
                        <LockOpen className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {isOpenForRole
                          ? `Close Period (${config.label})`
                          : `Open Period (${config.label})`}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleTogglePeriodAll(mKey, !allRolesOpen)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                        allRolesOpen
                          ? 'border border-slate-300 bg-slate-200/80 text-slate-800 hover:bg-slate-300/80 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600'
                          : 'bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500'
                      }`}
                    >
                      {allRolesOpen ? (
                        <Lock className="h-3.5 w-3.5" />
                      ) : (
                        <LockOpen className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {allRolesOpen ? 'Close Period Semua Role' : 'Open Period Semua Role'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
      )}

      {/* 2. Master Role & Kode Referensi */}
      {activeSection === 'roles' && (
        <AdminMasterRolesSection
          roleConfigs={roleConfigs}
          accounts={accounts}
          busy={busy}
          onSaveRoleConfig={async (rId, nextCfg) => {
            setBusy(true);
            try {
              await onSaveRoleConfig(rId, nextCfg);
            } finally {
              setBusy(false);
            }
          }}
          onCreateRole={async (input) => {
            setBusy(true);
            try {
              return await onCreateRole(input);
            } finally {
              setBusy(false);
            }
          }}
          onDeleteCustomRole={async (rId) => {
            setBusy(true);
            try {
              await onDeleteCustomRole(rId);
              if (targetRole === rId) {
                setTargetRole('stock_accounting');
              }
            } finally {
              setBusy(false);
            }
          }}
          onFeedback={setFeedback}
        />
      )}

      {/* 3. Master Outlet */}
      {activeSection === 'outlets' && (
        <AdminMasterOutletsSection
          roleConfigs={roleConfigs}
          busy={busy}
          onSaveMasterOutlets={async (nextMasterOutlets) => {
            setBusy(true);
            try {
              await onSaveMasterOutletsAllRoles(nextMasterOutlets);
            } finally {
              setBusy(false);
            }
          }}
          onFeedback={setFeedback}
        />
      )}

      {/* 4. User (Kelola Akun) */}
      {activeSection === 'users' && (
        <AdminAccountsView
          accounts={accounts}
          roleConfigs={roleConfigs}
          isPrimaryAdmin={isPrimaryAdmin}
          onSaveAccount={onSaveAccount}
          onDeleteAccount={onDeleteAccount}
        />
      )}

      {/* 6. Daftar Tugas */}
      {activeSection === 'tasks' && (
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            6. Daftar Tugas (Alokasi Nama Tugas &amp; Toleransi) · {config.label} ({config.tasks.length})
          </h3>
        </div>

        <form
          onSubmit={handleAddTask}
          className="grid grid-cols-1 items-end gap-3 border-b border-slate-200 bg-slate-50/60 p-5 sm:grid-cols-2 lg:grid-cols-12 dark:border-slate-800 dark:bg-slate-800/30"
        >
          <div className="lg:col-span-3">
            <label
              htmlFor="new-task-label"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Nama Tugas
            </label>
            <input
              id="new-task-label"
              type="text"
              required
              value={taskLabel}
              onChange={(e) => setTaskLabel(e.target.value.toUpperCase())}
              placeholder="CONTOH: REKONSILIASI BANK"
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="new-task-short"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Singkatan
            </label>
            <input
              id="new-task-short"
              type="text"
              value={taskShort}
              onChange={(e) => setTaskShort(e.target.value.toUpperCase())}
              placeholder="REKON BANK"
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="new-task-input-type"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Jenis Input
            </label>
            <select
              id="new-task-input-type"
              value={taskInputType}
              onChange={(e) => {
                const nextInput = e.target.value as TaskInputType;
                setTaskInputType(nextInput);
                if (nextInput === 'month') {
                  setTaskFormula('memo_month');
                  setTaskTolerance('1');
                } else if (nextInput === 'week') {
                  setTaskFormula('weekly_plus_1');
                  setTaskTolerance('1');
                } else if (taskFormula === 'memo_month' || taskFormula === 'weekly_plus_1') {
                  setTaskFormula('daily_plus_1');
                  setTaskTolerance('1');
                }
              }}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="date">Per Tanggal</option>
              <option value="week">Per Minggu</option>
              <option value="month">Per Bulan</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="new-task-formula"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Rumus Keterlambatan
            </label>
            <select
              id="new-task-formula"
              value={taskFormula}
              onChange={(e) => {
                const nextFormula = e.target.value as FormulaType;
                setTaskFormula(nextFormula);
                setTaskTolerance(nextFormula === 'ref_task' ? '0' : '1');
                if (nextFormula === 'memo_month') {
                  setTaskInputType('month');
                } else if (nextFormula === 'weekly_plus_1') {
                  setTaskInputType('week');
                } else if (
                  nextFormula === 'daily_plus_1' &&
                  (taskInputType === 'month' || taskInputType === 'week')
                ) {
                  setTaskInputType('date');
                }
              }}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="daily_plus_1">Harian (vs tgl kerja)</option>
              <option value="weekly_plus_1">Mingguan (vs minggu ini)</option>
              <option value="memo_month">Bulanan (vs bulan ini)</option>
              {config.tasks.length > 0 && (
                <option value="ref_task">Mengikuti tugas lain</option>
              )}
            </select>
          </div>

          <div className="lg:col-span-1">
            <label
              htmlFor="new-task-tol"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
              title="Contoh: 1 = toleransi H-1 masih dianggap Update; 0 = harus tepat hari H; 2 = toleransi 2 hari"
            >
              Toleransi
            </label>
            <input
              id="new-task-tol"
              type="number"
              min={-15}
              max={31}
              value={taskTolerance}
              onChange={(e) => setTaskTolerance(e.target.value)}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          {taskFormula === 'ref_task' && config.tasks.length > 0 && (
            <div className="lg:col-span-2">
              <label
                htmlFor="new-task-ref"
                className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Tugas Acuan
              </label>
              <select
                id="new-task-ref"
                value={taskRefKey}
                onChange={(e) => setTaskRefKey(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="">Pilih tugas...</option>
                {config.tasks.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-12">
            <TaskScheduleFields
              value={taskSchedule}
              onChange={setTaskSchedule}
              disabled={busy}
              idPrefix="new-task-sched"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2 lg:col-span-12">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {config.tasks.length >= 30
                ? 'Maksimal 30 tugas per divisi sudah tercapai.'
                : `Tugas custom hanya tampil di Input Harian & dihitung KPI sesuai jadwal kemunculannya (${config.tasks.length}/30).`}
            </span>
            <button
              type="submit"
              disabled={
                busy ||
                !taskLabel.trim() ||
                !isScheduleDraftValid(taskSchedule) ||
                config.tasks.length >= 30
              }
              className="flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Tugas</span>
            </button>
          </div>
        </form>

        {config.tasks.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Belum ada tugas untuk role {config.label}. Gunakan formulir di atas untuk menambahkan tugas.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <th className="px-5 py-3">Nama Tugas</th>
                  <th className="px-4 py-3">Singkatan</th>
                  <th className="px-4 py-3">Jadwal Muncul</th>
                  <th className="px-4 py-3">Jenis Input</th>
                  <th className="px-4 py-3">Rumus</th>
                  <th className="px-4 py-3">Toleransi Keterlambatan</th>
                  <th className="px-5 py-3 text-right">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {config.tasks.map((t) => {
                  const savedTol = getTaskTolerance(t);
                  const draftVal = toleranceDrafts[t.key] ?? String(savedTol);
                  const isDirty = draftVal !== String(savedTol);
                  const unitLabel =
                    t.formulaType === 'memo_month'
                      ? 'bln'
                      : t.formulaType === 'weekly_plus_1'
                        ? 'mgg'
                        : 'hari';
                  const currentInputType = getTaskInputType(t);
                  const isCustomSched = isCustomScheduledTask(t);
                  const isExpired = isCustomSched && isScheduledTaskExpired(t, today);
                  const scheduleLabel = formatTaskScheduleLabel(t);
                  return (
                    <tr key={t.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                        <div>{t.label}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                        {t.shortLabel}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${
                              !isCustomSched
                                ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                : isExpired
                                  ? 'bg-slate-200 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-500'
                                  : t.scheduleMode === 'once'
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                    : 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                            }`}
                          >
                            {scheduleLabel}
                          </span>
                          {isExpired && (
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                              Sudah lewat
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openEditScheduleModal(t)}
                            title={`Atur jadwal muncul ${t.label}`}
                            aria-label={`Atur jadwal ${t.label}`}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-blue-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-blue-400"
                          >
                            <CalendarClock className="h-3.5 w-3.5" />
                            <span>Atur</span>
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Jenis input ${t.label}`}
                          disabled={busy}
                          value={currentInputType}
                          onChange={(e) =>
                            handleChangeTaskInputType(t, e.target.value as TaskInputType)
                          }
                          className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <option value="date">Per Tanggal</option>
                          <option value="week">Per Minggu</option>
                          <option value="month">Per Bulan</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                        {FORMULA_LABELS[t.formulaType]}
                        {t.refTaskKey ? ` (${t.refTaskKey})` : ''}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={-15}
                            max={31}
                            disabled={busy}
                            aria-label={`Toleransi ${t.label}`}
                            value={draftVal}
                            onChange={(e) =>
                              setToleranceDrafts((prev) => ({
                                ...prev,
                                [t.key]: e.target.value,
                              }))
                            }
                            className="min-h-[34px] w-16 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          />
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {unitLabel}
                          </span>
                          {isDirty && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSaveTaskTolerance(t, draftVal)}
                              className="min-h-[32px] rounded-md bg-blue-700 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                            >
                              Simpan
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({ type: 'task', key: t.key, label: t.label })
                          }
                          aria-label={`Hapus tugas ${t.label}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="border-t border-slate-100 px-5 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Toleransi +1 berarti input H-1 masih berstatus UPDATE (0 dianggap tepat batas); ubah ke 0 jika harus tepat hari H, atau +2 / lebih untuk memperlonggar batas keterlambatan. Tugas custom dengan jadwal "Sekali Muncul Lalu Hilang" hanya tampil pada tanggal terpilih dan otomatis hilang pada hari lain.
            </div>
          </div>
        )}
      </section>
      )}

      {/* 5. Pengaturan PIC ke Outlet */}
      {activeSection === 'pic_outlets' && (
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            5. Pengaturan PIC ke Outlet · {config.label} ({config.outlets.length} outlet)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Pilih Nama PIC dari User aktif yang terdaftar di menu 4. User dan pasangkan satu atau beberapa Outlet sekaligus dari menu 3. Outlet.
          </p>
        </div>

        <form
          onSubmit={handleAddOutlet}
          className="space-y-4 border-b border-slate-200 bg-slate-50/60 p-5 dark:border-slate-800 dark:bg-slate-800/30"
        >
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="new-outlet-person"
                className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Nama PIC (Dari Master User)
              </label>
              <select
                id="new-outlet-person"
                required
                disabled={busy || registeredRoleUsers.length === 0}
                value={effectiveOutletPerson}
                onChange={(e) => {
                  setOutletPerson(e.target.value);
                  setErrorFeedback(null);
                }}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
              >
                <option value="">
                  {registeredRoleUsers.length === 0
                    ? `-- BELUM ADA USER ${config.label.toUpperCase()} --`
                    : '-- PILIH USER / PIC TERDAFTAR --'}
                </option>
                {registeredRoleUsers.map((u) => {
                  const assignedCount = (peopleMap[u.pic] || []).length;
                  const nameLabel =
                    u.displayName && u.displayName !== u.pic
                      ? `${u.displayName} (${u.pic})`
                      : u.pic;
                  return (
                    <option key={u.pic} value={u.pic}>
                      {nameLabel} ({assignedCount} outlet) · {u.emails.join(', ')}
                    </option>
                  );
                })}
              </select>
              {registeredRoleUsers.length > 0 ? (
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Terdaftar {registeredRoleUsers.length} user aktif pada {config.label}.{' '}
                  <button
                    type="button"
                    onClick={() => setActiveSection('users')}
                    className="font-semibold text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Kelola di 4. User
                  </button>
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Belum ada user {config.label}?{' '}
                  <button
                    type="button"
                    onClick={() => setActiveSection('users')}
                    className="font-semibold text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Daftarkan di 4. User
                  </button>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="new-outlet-code"
                className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Outlet (Dari Master Outlet)
              </label>
              <select
                id="new-outlet-code"
                disabled={busy || unassignedMasterOutletsForRole.length === 0}
                value={unassignedMasterOutletsForRole.includes(outletCode) ? outletCode : ''}
                onChange={(e) => {
                  const val = e.target.value;
                  setOutletCode(val);
                  setErrorFeedback(null);
                  if (val) {
                    setSelectedOutletCodes((prev) =>
                      prev.includes(val) ? prev : [...prev, val]
                    );
                  }
                }}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm uppercase text-slate-900 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
              >
                <option value="">
                  {masterOutletCodes.length === 0
                    ? '-- BELUM ADA MASTER OUTLET --'
                    : unassignedMasterOutletsForRole.length === 0
                      ? '-- SEMUA MASTER OUTLET SUDAH DIATUR --'
                      : '-- PILIH OUTLET DARI MASTER --'}
                </option>
                {unassignedMasterOutletsForRole.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
              {unassignedMasterOutletsForRole.length > 0 ? (
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Tersedia {unassignedMasterOutletsForRole.length} outlet dari Master Outlet.{' '}
                  <button
                    type="button"
                    onClick={() => setActiveSection('outlets')}
                    className="font-semibold text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Kelola di 3. Outlet
                  </button>
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Perlu outlet baru?{' '}
                  <button
                    type="button"
                    onClick={() => setActiveSection('outlets')}
                    className="font-semibold text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Tambah di 3. Outlet
                  </button>
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={
                busy ||
                !effectiveOutletPerson ||
                !registeredRolePicNames.includes(effectiveOutletPerson) ||
                effectiveSelectedOutletCodes.length === 0
              }
              className="flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-4 w-4" />
              <span>
                {effectiveSelectedOutletCodes.length > 1
                  ? `Simpan ${effectiveSelectedOutletCodes.length} Outlet ke PIC`
                  : 'Pasangkan PIC & Outlet'}
              </span>
            </button>
          </div>

          {unassignedMasterOutletsForRole.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Pilih Cepat Outlet untuk{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {effectiveOutletPerson || 'PIC Terpilih'}
                  </strong>{' '}
                  ({effectiveSelectedOutletCodes.length} dipilih):
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setSelectedOutletCodes([...unassignedMasterOutletsForRole]);
                      setOutletCode(unassignedMasterOutletsForRole[0] || '');
                    }}
                    className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Pilih Semua ({unassignedMasterOutletsForRole.length})
                  </button>
                  {effectiveSelectedOutletCodes.length > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSelectedOutletCodes([]);
                        setOutletCode('');
                      }}
                      className="text-xs font-medium text-slate-500 hover:underline dark:text-slate-400"
                    >
                      Reset Pilihan
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {unassignedMasterOutletsForRole.map((code) => {
                  const isChecked = effectiveSelectedOutletCodes.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setErrorFeedback(null);
                        setSelectedOutletCodes((prev) => {
                          const base =
                            prev.length > 0
                              ? prev
                              : outletCode && unassignedMasterOutletsForRole.includes(outletCode)
                                ? [outletCode]
                                : [];
                          const next = base.includes(code)
                            ? base.filter((c) => c !== code)
                            : [...base, code];
                          if (next.length === 0) {
                            setOutletCode('');
                          } else if (!next.includes(outletCode)) {
                            setOutletCode(next[0]);
                          }
                          return next;
                        });
                      }}
                      className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                        isChecked
                          ? 'border-blue-700 bg-blue-700 text-white dark:border-blue-500 dark:bg-blue-600'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-700'
                      }`}
                    >
                      <span>{code}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </form>

        {peopleList.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Belum ada outlet yang ditugaskan untuk role {config.label}. Pilih User dan Master Outlet di atas.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {peopleList.map((person) => {
              const normalizedPerson = normalizePicName(person);
              const linkedUser = registeredRoleUserMap.get(normalizedPerson);
              const migrateTarget =
                migrateTargetByPic[normalizedPerson] || registeredRoleUsers[0]?.pic || '';
              return (
                <div key={person} className="flex flex-col gap-2.5 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {person}
                      </span>
                      {linkedUser ? (
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {linkedUser.emails.join(', ')}
                        </span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setActiveSection('users')}
                            className="text-[11px] font-medium text-amber-700 hover:underline dark:text-amber-400"
                          >
                            Belum terhubung ke User aktif · Daftarkan di 4. User
                          </button>
                          {registeredRoleUsers.length > 0 && (
                            <div className="inline-flex items-center gap-1.5">
                              <select
                                value={migrateTarget}
                                disabled={busy}
                                onChange={(e) =>
                                  setMigrateTargetByPic((prev) => ({
                                    ...prev,
                                    [normalizedPerson]: e.target.value,
                                  }))
                                }
                                aria-label={`Pilih User tujuan untuk memindahkan outlet ${person}`}
                                className="min-h-[28px] rounded-md border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:border-amber-700 dark:bg-slate-800 dark:text-slate-100"
                              >
                                {registeredRoleUsers.map((u) => (
                                  <option key={u.pic} value={u.pic}>
                                    {u.pic}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={busy || !migrateTarget}
                                onClick={async () => {
                                  if (!migrateTarget) return;
                                  setBusy(true);
                                  setErrorFeedback(null);
                                  setFeedback(null);
                                  try {
                                    const nextOutlets = config.outlets.map((o) =>
                                      normalizePicName(o.person) === normalizedPerson
                                        ? { ...o, person: migrateTarget }
                                        : o
                                    );
                                    await onSaveRoleConfig(safeTargetRole, {
                                      ...config,
                                      outlets: nextOutlets,
                                    });
                                    setFeedback(
                                      `Semua outlet milik "${person}" (${peopleMap[person].length} outlet) dipindahkan ke "${migrateTarget}".`
                                    );
                                  } catch (err) {
                                    setErrorFeedback(
                                      err instanceof Error
                                        ? err.message
                                        : 'Gagal memindahkan outlet ke User aktif.'
                                    );
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="min-h-[28px] rounded-md bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-50 dark:bg-amber-500 dark:hover:bg-amber-600"
                              >
                                Pindahkan ke User
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {peopleMap[person].length} outlet ditugaskan
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {peopleMap[person].map((code) => (
                      <div
                        key={code}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <span>{code}</span>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ type: 'outlet', code, person })}
                          aria-label={`Hapus outlet ${code}`}
                          className="text-slate-400 transition-colors hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}

      {/* 6. Adjustment Hari Kerja */}
      {activeSection === 'adjustments' && (
      <div className="space-y-3">
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
          Catatan: Pengajuan <strong>Cuti/Off</strong> yang sudah disetujui di menu Cuti/Off otomatis terhubung ke perhitungan <strong>Total Adj</strong> &amp; <strong>Hari Efektif KPI</strong> di bawah ini. Adjustment yang disimpan di sini juga otomatis tampil di <strong>Kalender</strong> dan mengurangi hari efektif KPI.
        </div>
        <AdminDayAdjustmentsSection
          config={config}
          effectiveConfig={effectiveConfig}
          roleConfigs={roleConfigs}
          accounts={accounts}
          activeMonth={activeMonth}
          suggestedPicNames={suggestedPicNames}
          busy={busy}
          onAddAdjustmentsBatch={async (entries, summaryLabel) => {
            setBusy(true);
            setErrorFeedback(null);
            setFeedback(null);
            try {
              await onSaveDayAdjustmentsBatch(entries);
              setFeedback(
                `Adjustment berhasil disimpan untuk ${summaryLabel} dan langsung tampil di Kalender serta memperbarui Hari Efektif KPI.`
              );
            } catch (err) {
              setErrorFeedback(formatActionError(err, 'menyimpan adjustment hari kerja'));
              throw err;
            } finally {
              setBusy(false);
            }
          }}
          onDeleteRoleAdjustment={async (adjId) => {
            setBusy(true);
            setErrorFeedback(null);
            setFeedback(null);
            try {
              await onSaveRoleConfig(safeTargetRole, {
                ...config,
                dayAdjustments: (config.dayAdjustments || []).filter((a) => a.id !== adjId),
              });
              setFeedback(`Adjustment hari kerja dihapus dari ${config.label}.`);
            } catch (err) {
              setErrorFeedback(formatActionError(err, 'menghapus adjustment hari kerja'));
              throw err;
            } finally {
              setBusy(false);
            }
          }}
          onAddAllRolesAdjustment={async (adj) => {
            setBusy(true);
            setErrorFeedback(null);
            setFeedback(null);
            try {
              await onSaveDayAdjustmentAllRoles(adj);
              setFeedback(
                `Adjustment ${DAY_ADJUSTMENT_TYPE_LABELS[adj.type]} berhasil diterapkan ke semua divisi, tampil di Kalender, dan mengurangi Hari Efektif KPI.`
              );
            } catch (err) {
              setErrorFeedback(formatActionError(err, 'menyimpan adjustment semua divisi'));
              throw err;
            } finally {
              setBusy(false);
            }
          }}
          onDeleteAllRolesAdjustment={async (adjId) => {
            setBusy(true);
            setErrorFeedback(null);
            setFeedback(null);
            try {
              await onDeleteDayAdjustmentAllRoles(adjId);
              setFeedback('Adjustment hari kerja dihapus dari semua divisi.');
            } catch (err) {
              setErrorFeedback(formatActionError(err, 'menghapus adjustment semua divisi'));
              throw err;
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
      )}

      {/* 8. Approval Flow User */}
      {activeSection === 'approval_flow' && (
        <AdminLeaveApprovalFlowSection
          accounts={accounts}
          approvalFlow={leaveApprovalFlow}
          roleConfigs={roleConfigs}
          busy={busy}
          onSaveApprovalFlow={onSaveLeaveApprovalFlow}
          onFeedback={setFeedback}
        />
      )}

      {/* 9. Logo Tab Browser (Favicon) */}
      {activeSection === 'favicon' && onUpdateAppLogo && (
        <AdminFaviconSection
          appLogoDataUrl={appLogoDataUrl}
          onUpdateAppLogo={onUpdateAppLogo}
          onFeedback={setFeedback}
        />
      )}
      </div>

      {editingScheduleTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-task-schedule-title"
          onClick={() => !busy && setEditingScheduleTask(null)}
        >
          <div
            className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h3
                  id="edit-task-schedule-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Atur Jadwal Muncul Tugas
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {editingScheduleTask.label} · {config.label}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditingScheduleTask(null)}
                aria-label="Tutup modal jadwal tugas"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-y-auto p-5">
              <TaskScheduleFields
                value={editScheduleDraft}
                onChange={setEditScheduleDraft}
                disabled={busy}
                idPrefix="edit-task-sched"
              />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditingScheduleTask(null)}
                className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || !isScheduleDraftValid(editScheduleDraft)}
                onClick={handleSaveTaskSchedule}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{busy ? 'Menyimpan...' : 'Simpan Jadwal'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.type === 'task'
            ? `Hapus tugas "${pendingDelete.label}"?`
            : `Hapus outlet "${pendingDelete?.code}"?`
        }
        description="Item ini akan dihapus dari konfigurasi role aktif. Riwayat input sebelumnya tidak ikut terhapus dari database."
        confirmLabel="Ya, Hapus"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
