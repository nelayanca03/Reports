import { CalendarOff, Plus, Trash2, UserCheck, Users } from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import {
  AccountProfile,
  DayAdjustmentType,
  OperationalRoleId,
  RoleConfig,
  WorkingDayAdjustment,
} from '../../types/outlet';
import {
  DAY_ADJUSTMENT_TYPE_LABELS,
  buildMonthWorkingDays,
  countAdjustedWorkingDays,
  countWorkingDaysInRange,
  fmtDate,
  fmtMonth,
  getOrderedOperationalRoles,
  getRoleDisplayLabel,
  resolveAllAssignablePics,
  todayIso,
} from '../../utils/outletLogic';
import { DateRangeFilterPopover } from '../records/DateRangeFilterPopover';

interface AdminDayAdjustmentsSectionProps {
  config: RoleConfig;
  effectiveConfig: RoleConfig;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  accounts: AccountProfile[];
  activeMonth: string;
  suggestedPicNames: string[];
  busy: boolean;
  onAddAdjustmentsBatch: (
    entries: Array<{ roleId: OperationalRoleId; adjustment: WorkingDayAdjustment }>,
    summaryLabel: string
  ) => Promise<void>;
  onDeleteRoleAdjustment: (adjustmentId: string) => Promise<void>;
  onAddAllRolesAdjustment: (adjustment: WorkingDayAdjustment) => Promise<void>;
  onDeleteAllRolesAdjustment: (adjustmentId: string) => Promise<void>;
}

const ADJUSTMENT_TYPES: DayAdjustmentType[] = [
  'off_day',
  'cuti_izin',
  'cuti_bersama',
  'libur_nasional',
];

type TargetMode = 'person' | 'division';

function makeAdjustmentId(suffix = ''): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const cleanSuffix = suffix ? `_${suffix.replace(/[^a-z0-9]/gi, '').slice(0, 8)}` : '';
  return `adj_${Date.now().toString(36)}_${rand}${cleanSuffix}`;
}

export function AdminDayAdjustmentsSection({
  config,
  effectiveConfig,
  roleConfigs,
  accounts,
  activeMonth,
  suggestedPicNames,
  busy,
  onAddAdjustmentsBatch,
  onDeleteRoleAdjustment,
  onAddAllRolesAdjustment,
  onDeleteAllRolesAdjustment,
}: AdminDayAdjustmentsSectionProps) {
  const today = todayIso();
  const orderedRoles = useMemo(() => getOrderedOperationalRoles(roleConfigs), [roleConfigs]);
  const allRoleIds = useMemo(() => orderedRoles.map((r) => r.id), [orderedRoles]);
  const manualAdjustments = useMemo(
    () => (config.dayAdjustments || []).filter((a) => !a.id.startsWith('leave_')),
    [config.dayAdjustments]
  );
  const effectiveAdjustments = useMemo(
    () => effectiveConfig.dayAdjustments || [],
    [effectiveConfig.dayAdjustments]
  );
  const approvedLeaveAdjustments = useMemo(
    () => effectiveAdjustments.filter((a) => a.id.startsWith('leave_')),
    [effectiveAdjustments]
  );

  // Build deduplicated multi-role PIC list so multi-choice works seamlessly across divisions
  const allPicOptions = useMemo(() => {
    const base = resolveAllAssignablePics(roleConfigs, accounts);
    const byKey = new Map<string, { roleId: OperationalRoleId; picUpper: string; pic: string }>();
    for (const opt of base) {
      const key = `${opt.roleId}|${opt.picUpper}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          roleId: opt.roleId,
          picUpper: opt.picUpper,
          pic: opt.picUpper,
        });
      }
    }
    // Also guarantee every suggestedPicNames entry for the currently selected role is present
    for (const name of suggestedPicNames) {
      const picUpper = name.trim().toUpperCase();
      if (!picUpper) continue;
      const key = `${config.roleId}|${picUpper}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          roleId: config.roleId,
          picUpper,
          pic: picUpper,
        });
      }
    }
    return Array.from(byKey.values()).sort(
      (a, b) =>
        allRoleIds.indexOf(a.roleId) - allRoleIds.indexOf(b.roleId) ||
        a.picUpper.localeCompare(b.picUpper)
    );
  }, [roleConfigs, accounts, suggestedPicNames, config.roleId, allRoleIds]);

  const currentRolePicKeys = useMemo(
    () => allPicOptions.filter((p) => p.roleId === config.roleId).map((p) => `${p.roleId}|${p.picUpper}`),
    [allPicOptions, config.roleId]
  );

  const [adjType, setAdjType] = useState<DayAdjustmentType>('cuti_izin');
  const [targetMode, setTargetMode] = useState<TargetMode>('person');
  const [selectedPicKeys, setSelectedPicKeys] = useState<string[]>(() =>
    currentRolePicKeys[0] ? [currentRolePicKeys[0]] : []
  );
  const [selectedDivisions, setSelectedDivisions] = useState<OperationalRoleId[]>(() => [
    config.roleId,
  ]);
  const [prevRoleId, setPrevRoleId] = useState<OperationalRoleId>(config.roleId);
  const [dateExact, setDateExact] = useState<string>(today);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [previewMonth, setPreviewMonth] = useState<string>(activeMonth);

  // Sync default selection cleanly when Admin switches the role tab (prevents stale cross-role PIC bugs)
  if (prevRoleId !== config.roleId) {
    setPrevRoleId(config.roleId);
    setSelectedPicKeys(currentRolePicKeys[0] ? [currentRolePicKeys[0]] : []);
    setSelectedDivisions([config.roleId]);
  }

  // Strictly keep only valid PIC keys from allPicOptions (eliminates Charles/Jessica mismatch bug)
  const validPicKeySet = useMemo(
    () => new Set(allPicOptions.map((p) => `${p.roleId}|${p.picUpper}`)),
    [allPicOptions]
  );
  const activeSelectedPicKeys = useMemo(
    () => selectedPicKeys.filter((k) => validPicKeySet.has(k)),
    [selectedPicKeys, validPicKeySet]
  );
  const activeSelectedDivisions = useMemo(
    () => selectedDivisions.filter((r) => allRoleIds.includes(r)),
    [selectedDivisions, allRoleIds]
  );
  const allDivisionsSelected =
    allRoleIds.length > 0 && allRoleIds.every((r) => activeSelectedDivisions.includes(r));

  const resolvedFrom = dateExact || dateFrom || today;
  const resolvedTo = dateExact || dateTo || dateFrom || today;
  const normFrom = resolvedFrom <= resolvedTo ? resolvedFrom : resolvedTo;
  const normTo = resolvedFrom <= resolvedTo ? resolvedTo : resolvedFrom;
  const selectedWorkDaysCount = countWorkingDaysInRange(normFrom, normTo);

  const previewMonthDays = useMemo(
    () => buildMonthWorkingDays(previewMonth),
    [previewMonth]
  );

  // Summary rows include all PICs in this role + any PIC who has an approved Cuti/Off in this role
  const summaryPicNames = useMemo(() => {
    const set = new Set<string>(suggestedPicNames);
    for (const adj of effectiveAdjustments) {
      if (adj.scope === 'person' && adj.pic) {
        set.add(adj.pic.trim().toUpperCase());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [suggestedPicNames, effectiveAdjustments]);

  const picSummaryRows = useMemo(() => {
    return summaryPicNames.map((pic) => {
      const stats = countAdjustedWorkingDays(previewMonthDays, effectiveAdjustments, pic);
      const leaveOnlyStats = countAdjustedWorkingDays(
        previewMonthDays,
        approvedLeaveAdjustments,
        pic
      );
      return {
        pic,
        stats,
        leaveDays: leaveOnlyStats.adjusted,
      };
    });
  }, [summaryPicNames, previewMonthDays, effectiveAdjustments, approvedLeaveAdjustments]);

  // Combined list sorted by date descending (manual adjustments + approved Cuti/Off)
  const combinedAdjustments = useMemo(() => {
    return [...manualAdjustments, ...approvedLeaveAdjustments].sort(
      (a, b) =>
        b.dateFrom.localeCompare(a.dateFrom) ||
        b.dateTo.localeCompare(a.dateTo) ||
        a.id.localeCompare(b.id)
    );
  }, [manualAdjustments, approvedLeaveAdjustments]);

  const handleTogglePicKey = (picKey: string) => {
    setSelectedPicKeys((prev) =>
      prev.includes(picKey) ? prev.filter((k) => k !== picKey) : [...prev, picKey]
    );
  };

  const handleToggleDivision = (roleId: OperationalRoleId) => {
    setSelectedDivisions((prev) => {
      if (prev.includes(roleId)) {
        if (prev.length === 1) return prev;
        return prev.filter((r) => r !== roleId);
      }
      return allRoleIds.filter((r) => prev.includes(r) || r === roleId);
    });
  };

  const handleToggleAllDivisions = () => {
    setSelectedDivisions((prev) => {
      const isAll = allRoleIds.length > 0 && allRoleIds.every((r) => prev.includes(r));
      return isAll ? [config.roleId] : [...allRoleIds];
    });
  };

  const canSubmit =
    !busy &&
    selectedWorkDaysCount > 0 &&
    (targetMode === 'person'
      ? activeSelectedPicKeys.length > 0
      : activeSelectedDivisions.length > 0);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    const cleanNote = note.trim().toUpperCase().slice(0, 100);

    try {
      if (targetMode === 'division') {
        if (allDivisionsSelected) {
          const nextAdj: WorkingDayAdjustment = {
            id: makeAdjustmentId('all'),
            type: adjType,
            scope: 'all',
            dateFrom: normFrom,
            dateTo: normTo,
            ...(cleanNote ? { note: cleanNote } : {}),
          };
          await onAddAllRolesAdjustment(nextAdj);
        } else {
          const entries = activeSelectedDivisions.map((roleId) => ({
            roleId,
            adjustment: {
              id: makeAdjustmentId(roleId),
              type: adjType,
              scope: 'role' as const,
              dateFrom: normFrom,
              dateTo: normTo,
              ...(cleanNote ? { note: cleanNote } : {}),
            },
          }));
          const label = activeSelectedDivisions
            .map((r) => getRoleDisplayLabel(r, roleConfigs))
            .join(', ');
          await onAddAdjustmentsBatch(entries, `${DAY_ADJUSTMENT_TYPE_LABELS[adjType]} (${label})`);
        }
        setNote('');
        return;
      }

      const selectedPics = allPicOptions.filter((p) =>
        activeSelectedPicKeys.includes(`${p.roleId}|${p.picUpper}`)
      );
      if (selectedPics.length === 0) return;

      const entries = selectedPics.map((opt, idx) => ({
        roleId: opt.roleId,
        adjustment: {
          id: makeAdjustmentId(`p${idx}`),
          type: adjType,
          scope: 'person' as const,
          pic: opt.picUpper,
          dateFrom: normFrom,
          dateTo: normTo,
          ...(cleanNote ? { note: cleanNote } : {}),
        },
      }));

      const summaryLabel =
        selectedPics.length <= 3
          ? `${DAY_ADJUSTMENT_TYPE_LABELS[adjType]} (${selectedPics.map((p) => p.picUpper).join(', ')})`
          : `${DAY_ADJUSTMENT_TYPE_LABELS[adjType]} (${selectedPics.length} PIC)`;
      await onAddAdjustmentsBatch(entries, summaryLabel);
      setNote('');
    } catch {
      // Error feedback is already displayed in AdminTasksOutletsView banner
    }
  };

  const handleDelete = async (adj: WorkingDayAdjustment) => {
    if (adj.id.startsWith('leave_')) return;
    try {
      if (adj.scope === 'all') {
        await onDeleteAllRolesAdjustment(adj.id);
      } else {
        await onDeleteRoleAdjustment(adj.id);
      }
    } catch {
      // Error feedback is already displayed in AdminTasksOutletsView banner
    }
  };

  const formatScopeLabel = (adj: WorkingDayAdjustment) => {
    if (adj.scope === 'all') return 'Semua Orang (Semua Divisi)';
    if (adj.scope === 'role') return `Divisi ${config.label}`;
    return `Personil: ${adj.pic || '-'}`;
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <CalendarOff className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <span>
              Adjustment Hari Kerja · {config.label} ({manualAdjustments.length} manual
              {approvedLeaveAdjustments.length > 0
                ? ` + ${approvedLeaveAdjustments.length} Cuti/Off`
                : ''}
              )
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Atur Off Day, Cuti / Izin, Cuti Bersama, atau Libur Nasional untuk satu atau banyak personil maupun beberapa divisi sekaligus. Adjustment otomatis tampil di Kalender dan mengurangi hari efektif KPI (contoh: 25 − 4 = 21 hari kerja).
          </p>
        </div>
      </div>

      {/* Add Adjustment Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-4 border-b border-slate-200 bg-slate-50/60 p-5 dark:border-slate-800 dark:bg-slate-800/30"
      >
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <label
              htmlFor="adj-type"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Jenis Adjustment
            </label>
            <select
              id="adj-type"
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as DayAdjustmentType)}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {ADJUSTMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {DAY_ADJUSTMENT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-4">
            <div className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
              Berlaku Untuk
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setTargetMode('person')}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                  targetMode === 'person'
                    ? 'border-blue-700 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <UserCheck className="h-3.5 w-3.5 shrink-0" />
                <span>Per Personil</span>
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('division')}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                  targetMode === 'division'
                    ? 'border-blue-700 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Users className="h-3.5 w-3.5 shrink-0" />
                <span>Per Divisi</span>
              </button>
            </div>
          </div>

          <div className="sm:col-span-4">
            <DateRangeFilterPopover
              id="adj-date-range"
              label={`Tanggal (${selectedWorkDaysCount} hr kerja)`}
              today={today}
              allowClear={false}
              dateExact={dateExact}
              dateFrom={dateFrom}
              dateTo={dateTo}
              labelClassName="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
              triggerClassName="min-h-[40px] bg-white dark:bg-slate-900 px-3 text-sm"
              onSelectSingleDate={(iso) => {
                setDateExact(iso);
                setDateFrom('');
                setDateTo('');
              }}
              onSelectDateRange={(start, end) => {
                setDateExact('');
                setDateFrom(start);
                setDateTo(end);
              }}
            />
          </div>
        </div>

        {/* Multi-choice Target Penerapan (matching Kalender assign checkboxes) */}
        {targetMode === 'person' ? (
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Target Penerapan · Personil / PIC ({activeSelectedPicKeys.length} dipilih)
              </span>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                {currentRolePicKeys.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPicKeys(currentRolePicKeys)}
                    className="text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Semua {config.label}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPicKeys(allPicOptions.map((p) => `${p.roleId}|${p.picUpper}`))
                  }
                  className="text-blue-700 hover:underline dark:text-blue-400"
                >
                  Pilih Semua PIC
                </button>
                {activeSelectedPicKeys.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPicKeys([])}
                    className="text-slate-500 hover:text-slate-700 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            {allPicOptions.length === 0 ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                Belum ada PIC terdaftar. Tambahkan akun user atau pasangkan PIC ke Outlet terlebih dahulu.
              </div>
            ) : (
              <div className="max-h-52 space-y-2.5 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                {orderedRoles.map((roleMeta) => {
                  const rolePics = allPicOptions.filter((p) => p.roleId === roleMeta.id);
                  if (rolePics.length === 0) return null;
                  return (
                    <div key={roleMeta.id}>
                      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        {getRoleDisplayLabel(roleMeta.id, roleConfigs)}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
                        {rolePics.map((opt) => {
                          const picKey = `${opt.roleId}|${opt.picUpper}`;
                          const checked = activeSelectedPicKeys.includes(picKey);
                          return (
                            <label
                              key={picKey}
                              className={`flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                                checked
                                  ? 'border-blue-600 bg-blue-50/90 text-blue-900 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-200'
                                  : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleTogglePicKey(picKey)}
                                className="h-3.5 w-3.5 shrink-0 accent-blue-700"
                              />
                              <span className="truncate font-semibold">{opt.picUpper}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Target Penerapan · Divisi Tujuan (
                {allDivisionsSelected
                  ? 'Semua Divisi'
                  : `${activeSelectedDivisions.length} dipilih`}
                )
              </span>
              <button
                type="button"
                onClick={handleToggleAllDivisions}
                className="text-[11px] font-semibold text-blue-700 hover:underline dark:text-blue-400"
              >
                {allDivisionsSelected ? `Hanya ${config.label}` : 'Pilih Semua Divisi'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              <label
                className={`flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                  allDivisionsSelected
                    ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <input
                  type="checkbox"
                  checked={allDivisionsSelected}
                  onChange={handleToggleAllDivisions}
                  className="h-3.5 w-3.5 accent-blue-700"
                />
                <span>Semua Divisi (All Divisi)</span>
              </label>
              {orderedRoles.map((roleMeta) => {
                const checked = activeSelectedDivisions.includes(roleMeta.id);
                return (
                  <label
                    key={roleMeta.id}
                    className={`flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      checked
                        ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleDivision(roleMeta.id)}
                      className="h-3.5 w-3.5 accent-blue-700"
                    />
                    <span>{getRoleDisplayLabel(roleMeta.id, roleConfigs)}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-12">
          <div className="sm:col-span-9">
            <label
              htmlFor="adj-note"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Keterangan (Opsional)
            </label>
            <input
              id="adj-note"
              type="text"
              maxLength={100}
              value={note}
              onChange={(e) => setNote(e.target.value.toUpperCase())}
              placeholder="CONTOH: CUTI BERSAMA NATAL, OFF PENGGANTI LEMBUR, LIBUR HARI RAYA..."
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={!canSubmit}
              className="flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Adjustment</span>
            </button>
          </div>
        </div>
      </form>

      {/* Effective Working Days Preview per PIC (includes Manual Adjustments + Approved Cuti/Off) */}
      {picSummaryRows.length > 0 && (
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Ringkasan Pembagi KPI · {fmtMonth(`${previewMonth}-01`)} ({previewMonthDays.length}{' '}
                hari kerja standar)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Otomatis menggabungkan Adjustment manual + pengajuan Cuti / Off yang disetujui dari menu Cuti/Off (hari Minggu tidak dihitung).
              </div>
            </div>
            <input
              type="month"
              value={previewMonth}
              onChange={(e) => {
                if (/^\d{4}-\d{2}$/.test(e.target.value)) {
                  setPreviewMonth(e.target.value);
                }
              }}
              aria-label="Bulan pratinjau pembagi KPI"
              className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <th className="px-3 py-2">Personil (PIC)</th>
                  <th className="px-3 py-2 text-right">Off Day</th>
                  <th className="px-3 py-2 text-right">Cuti / Izin</th>
                  <th className="px-3 py-2 text-right">Cuti Bersama</th>
                  <th className="px-3 py-2 text-right">Libur Nasional</th>
                  <th className="px-3 py-2 text-right">Total Adj</th>
                  <th className="px-3 py-2 text-right">Hari Efektif KPI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {picSummaryRows.map(({ pic, stats, leaveDays }) => (
                  <tr key={pic} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/20">
                    <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                      <span>{pic}</span>
                      {leaveDays > 0 && (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          +{leaveDays} hr dari Cuti/Off
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {stats.byType.off_day || '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {stats.byType.cuti_izin || '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {stats.byType.cuti_bersama || '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {stats.byType.libur_nasional || '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium text-slate-700 tabular-nums dark:text-slate-300">
                      {stats.adjusted > 0 ? `-${stats.adjusted} hr` : '0'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                      <span
                        className={
                          stats.adjusted > 0
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }
                      >
                        {stats.effective} / {stats.total} hr
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Saved Adjustments + Approved Cuti/Off List */}
      {combinedAdjustments.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
          Belum ada adjustment hari kerja maupun pengajuan Cuti/Off disetujui untuk {config.label}. Semua hari kerja (Senin–Sabtu) masuk ke perhitungan rata-rata KPI.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                <th className="px-5 py-2.5">Jenis</th>
                <th className="px-4 py-2.5">Berlaku Untuk</th>
                <th className="px-4 py-2.5">Tanggal</th>
                <th className="px-4 py-2.5 text-right">Hari Kerja</th>
                <th className="px-4 py-2.5">Keterangan</th>
                <th className="px-5 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {combinedAdjustments.map((adj) => {
                const isFromLeaveMenu = adj.id.startsWith('leave_');
                const workDays = countWorkingDaysInRange(adj.dateFrom, adj.dateTo);
                return (
                  <tr
                    key={adj.id}
                    className={`transition-colors ${
                      isFromLeaveMenu
                        ? 'bg-amber-50/35 hover:bg-amber-50/70 dark:bg-amber-950/15 dark:hover:bg-amber-950/30'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="px-5 py-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <span>{DAY_ADJUSTMENT_TYPE_LABELS[adj.type]}</span>
                      {isFromLeaveMenu && (
                        <span className="ml-2 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                          Dari Cuti/Off
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                      {formatScopeLabel(adj)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap dark:text-slate-300">
                      {adj.dateFrom === adj.dateTo
                        ? fmtDate(adj.dateFrom)
                        : `${fmtDate(adj.dateFrom)} – ${fmtDate(adj.dateTo)}`}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold text-blue-700 tabular-nums dark:text-blue-400">
                      {workDays} hr
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                      {adj.note || '—'}
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      {isFromLeaveMenu ? (
                        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                          Menu Cuti/Off
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(adj)}
                          aria-label={`Hapus adjustment ${DAY_ADJUSTMENT_TYPE_LABELS[adj.type]}`}
                          title={
                            adj.scope === 'all'
                              ? 'Hapus dari semua divisi'
                              : 'Hapus adjustment'
                          }
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
