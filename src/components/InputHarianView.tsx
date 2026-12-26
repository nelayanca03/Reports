import {
  CheckCircle2,
  CircleDashed,
  ImageDown,
  Lock,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { useState } from 'react';
import {
  AccountProfile,
  OperationalRoleId,
  OutletStoreState,
  RoleConfig,
  SavedRecord,
} from '../types/outlet';
import {
  DAY_ADJUSTMENT_TYPE_LABELS,
  calcTask,
  canAccountEditPic,
  canEditOutletDay,
  fmtDate,
  fmtDateLong,
  fmtMonth,
  fmtWeek,
  formatPicTitle,
  getAccountPicUpper,
  getActiveTasksForDay,
  getAdjustmentForPersonDay,
  getPeopleMap,
  getPersonList,
  getTaskInputType,
  isOutletDayFilled,
  isPeriodOpen,
  isSunday,
  nearestWorkingDay,
  resolveAccountPic,
  resolveAuthorizedRecordPrefix,
  todayIso,
} from '../utils/outletLogic';
import { ExportResultPhotoModal } from './ExportResultPhotoModal';
import { SavedRecordsSection } from './SavedRecordsSection';
import {
  InputHarianDailyModal,
  OutletDailySection,
} from './inputHarian/InputHarianDailyModal';

interface DraftEntry {
  d: string;
  n: string;
  cleared?: boolean;
}

interface InputHarianViewProps {
  account: AccountProfile;
  currentUserUid?: string;
  activeRoleId: OperationalRoleId;
  config: RoleConfig;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  store: OutletStoreState;
  savedRecords: SavedRecord[];
  days: string[];
  isAdmin: boolean;
  selectedPerson: string;
  selectedOutlet: string;
  selectedDay: string;
  jumpTrigger?: number;
  editingRecord?: SavedRecord | null;
  onEditRecordInDaily?: (record: SavedRecord) => void;
  onClearEditingRecord?: () => void;
  onChangePerson: (person: string) => void;
  onChangeOutlet: (outlet: string) => void;
  onChangeDay: (day: string) => void;
  onSaveOutletDay: (
    outlet: string,
    day: string,
    changes: Record<string, { d: string; n: string; cleared?: boolean }>
  ) => Promise<void>;
  onSaveMultipleOutletDays?: (
    day: string,
    outletBatches: Array<{
      outlet: string;
      changes: Record<string, { d: string; n: string; cleared?: boolean }>;
    }>
  ) => Promise<void>;
  onCreateSavedRecord: (input: {
    date: string;
    pic: string;
    outlet: string;
    summary?: string;
    notes?: string;
  }) => Promise<string>;
  onUpdateSavedRecord: (
    recordId: string,
    input: {
      date: string;
      pic: string;
      outlet: string;
      summary?: string;
      notes?: string;
    }
  ) => Promise<void>;
  onDeleteSavedRecord: (recordId: string) => Promise<void>;
  onOpenAdminConfig: () => void;
}

export function InputHarianView({
  account,
  currentUserUid = '',
  activeRoleId,
  config,
  roleConfigs,
  store,
  savedRecords,
  days,
  isAdmin,
  selectedPerson,
  selectedOutlet,
  selectedDay,
  jumpTrigger = 0,
  editingRecord = null,
  onEditRecordInDaily,
  onClearEditingRecord,
  onChangePerson,
  onChangeOutlet,
  onChangeDay,
  onSaveOutletDay,
  onSaveMultipleOutletDays,
  onCreateSavedRecord,
  onUpdateSavedRecord,
  onDeleteSavedRecord,
  onOpenAdminConfig,
}: InputHarianViewProps) {
  const [drafts, setDrafts] = useState<Record<string, Record<string, DraftEntry>>>({});
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [lastJumpTrigger, setLastJumpTrigger] = useState<number>(jumpTrigger);
  const [exportPhotoOpen, setExportPhotoOpen] = useState(false);
  const [exportPhotoContext, setExportPhotoContext] = useState<{
    person: string;
    outlet: string;
    day: string;
  } | null>(null);

  if (jumpTrigger !== lastJumpTrigger) {
    setLastJumpTrigger(jumpTrigger);
    if (jumpTrigger > 0) {
      setSavedNotice(null);
      setSaveError(null);
      setDailyModalOpen(true);
    }
  }

  const canManageRecords = account.role === 'admin' || account.role === 'accounting';
  const today = todayIso();
  const personList = getPersonList(config.outlets);
  const peopleMap = getPeopleMap(config.outlets);

  const hasDailySetup = personList.length > 0 && config.tasks.length > 0;

  const activePerson = hasDailySetup
    ? personList.includes(selectedPerson)
      ? selectedPerson
      : personList[0]
    : '';
  const outletsForPerson = hasDailySetup ? peopleMap[activePerson] || [] : [];
  const activeOutlet = hasDailySetup
    ? outletsForPerson.includes(selectedOutlet)
      ? selectedOutlet
      : outletsForPerson[0] || ''
    : '';

  const dayIndex = days.indexOf(selectedDay);
  const prevDay = dayIndex > 0 ? days[dayIndex - 1] : null;
  const nextDay = dayIndex >= 0 && dayIndex < days.length - 1 ? days[dayIndex + 1] : null;

  const selectedDayIsSunday = isSunday(selectedDay);
  const selectedDayIsFuture = selectedDay > today;
  const selectedDayPeriodOpen = isPeriodOpen(config, selectedDay.slice(0, 7), today);
  const selectedDayAdjustment = hasDailySetup
    ? getAdjustmentForPersonDay(config.dayAdjustments, activePerson, selectedDay)
    : null;
  const ownPic = resolveAccountPic(account, config.outlets);
  const isPicOwner = isAdmin || canAccountEditPic(account, config.outlets, activePerson);

  const outletSections: OutletDailySection[] = hasDailySetup
    ? outletsForPerson.map((outlet) => {
        const key = `${outlet}|${selectedDay}`;
        const draftMap = drafts[key] || {};
        const activeDayTasks = getActiveTasksForDay(config.tasks, selectedDay, store, outlet);
        const calculatedTasks = activeDayTasks.map((t) => {
          const calc = calcTask(store, days, config.tasks, outlet, selectedDay, t.key, today);
          const draft = draftMap[t.key];
          const displayD = draft ? draft.d : calc.d;
          const displayN = draft ? draft.n : calc.n;
          const isDirty = Boolean(
            draft &&
              (draft.d !== calc.d || draft.n !== calc.n || (draft.cleared && calc.own))
          );
          return {
            def: t,
            calc,
            displayD,
            displayN,
            isDirty,
          };
        });

        const dirtyEntries: Record<string, { d: string; n: string; cleared?: boolean }> = {};
        for (const item of calculatedTasks) {
          const draft = draftMap[item.def.key];
          if (item.isDirty && draft) {
            dirtyEntries[item.def.key] = {
              d: draft.d,
              n: draft.n.slice(0, 100),
              cleared: draft.cleared,
            };
          }
        }

        const missingTaskLabels = calculatedTasks
          .filter((item) => !item.displayD.trim())
          .map((item) => item.def.label);
        const pendingCount = calculatedTasks.filter((item) => item.calc.pend).length;
        const updateCount = calculatedTasks.length - pendingCount;
        const isFilled = isOutletDayFilled(store, config.tasks, outlet, selectedDay);
        const canEdit = isPicOwner
          ? canEditOutletDay(
              store,
              config.tasks,
              days,
              outlet,
              selectedDay,
              today,
              isAdmin,
              selectedDayPeriodOpen,
              selectedDayAdjustment
            )
          : false;

        return {
          outlet,
          isFilled,
          canEdit,
          calculatedTasks,
          dirtyEntries,
          hasUnsavedChanges: Object.keys(dirtyEntries).length > 0,
          missingTaskLabels,
          updateCount,
          pendingCount,
        };
      })
    : [];

  // Status summary for today (or nearest working day in active month) shown on the main Input Harian screen
  const statusDisplayDay = days.includes(today)
    ? today
    : days.length > 0
      ? nearestWorkingDay(days, today)
      : selectedDay;
  const statusDisplayPeriodOpen = isPeriodOpen(config, statusDisplayDay.slice(0, 7), today);
  const statusDisplayAdjustment = hasDailySetup
    ? getAdjustmentForPersonDay(config.dayAdjustments, activePerson, statusDisplayDay)
    : null;
  const todayOutletStatuses = hasDailySetup
    ? outletsForPerson.map((outlet) => ({
        outlet,
        isFilled: isOutletDayFilled(store, config.tasks, outlet, statusDisplayDay),
      }))
    : [];
  const todayFilledCount = todayOutletStatuses.filter((o) => o.isFilled).length;
  const todayUnfilledCount = todayOutletStatuses.length - todayFilledCount;

  const setTaskDraft = (
    outlet: string,
    taskKey: string,
    baseD: string,
    baseN: string,
    patch: Partial<DraftEntry>
  ) => {
    const targetDayKey = `${outlet}|${selectedDay}`;
    setSavedNotice(null);
    setSaveError(null);
    setDrafts((prev) => {
      const existingMap = prev[targetDayKey] || {};
      const current = existingMap[taskKey] || { d: baseD, n: baseN };
      const nextItem: DraftEntry = {
        ...current,
        ...patch,
        n: (patch.n !== undefined ? patch.n : current.n).toUpperCase().slice(0, 100),
      };
      return {
        ...prev,
        [targetDayKey]: {
          ...existingMap,
          [taskKey]: nextItem,
        },
      };
    });
  };

  const clearTaskDraft = (outlet: string, taskKey: string, hasOwnSaved: boolean) => {
    const targetDayKey = `${outlet}|${selectedDay}`;
    setSavedNotice(null);
    setSaveError(null);
    setDrafts((prev) => {
      const existingMap = prev[targetDayKey] || {};
      if (hasOwnSaved) {
        return {
          ...prev,
          [targetDayKey]: {
            ...existingMap,
            [taskKey]: { d: '', n: '', cleared: true },
          },
        };
      }
      const nextMap = { ...existingMap };
      delete nextMap[taskKey];
      return {
        ...prev,
        [targetDayKey]: nextMap,
      };
    });
  };

  const handleSaveDay = async () => {
    const dirtySections = outletSections.filter((s) => s.canEdit && s.hasUnsavedChanges);
    if (dirtySections.length === 0 || saving) return;

    const sectionsWithMissing = dirtySections.filter((s) => s.missingTaskLabels.length > 0);
    if (sectionsWithMissing.length > 0) {
      const detail = sectionsWithMissing
        .map((s) => `${s.outlet} (${s.missingTaskLabels.join(', ')})`)
        .join('; ');
      setSaveError(
        `Tidak dapat menyimpan: masih ada item tugas yang terlewat / kosong pada ${detail}. Lengkapi semua item terlebih dahulu sebelum menyimpan.`
      );
      return;
    }

    setSaving(true);
    setSaveError(null);
    setSavedNotice(null);

    const formatSaveError = (err: unknown, stage: 'Data Harian' | 'Kode Referensi'): string => {
      let rawErr = '';
      let errPath = '';
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message);
          rawErr = String(parsed?.error || err.message || '');
          errPath = String(parsed?.path || '');
        } catch {
          rawErr = err.message || '';
        }
      }
      const lower = rawErr.toLowerCase();
      if (
        lower.includes('missing or insufficient permissions') ||
        lower.includes('permission-denied')
      ) {
        if (!isAdmin) {
          const accountPicKey = getAccountPicUpper(account);
          const picKey = accountPicKey || (ownPic ? ownPic.replace(/\s+/g, ' ').trim().toUpperCase() : '');
          const syncedOutlets = picKey ? config.outletsByPic?.[picKey] : undefined;
          const missingOutlet = dirtySections.find(
            (s) => !syncedOutlets || !syncedOutlets.includes(s.outlet)
          );
          if (!config.outletsByPic || !picKey || missingOutlet) {
            return `Gagal menyimpan ${stage}: izin outlet ${missingOutlet?.outlet || activeOutlet} untuk PIC "${picKey || '-'}" belum sesuai/tersinkronisasi di Master PIC & Outlet. Minta Admin menyamakan nama PIC pada menu User dan Pengaturan PIC ke Outlet.`;
          }
        }
        return errPath
          ? `Gagal menyimpan ${stage} (${errPath}): Akses ditolak oleh aturan keamanan (${rawErr}).`
          : `Gagal menyimpan ${stage}: Akses ditolak oleh aturan keamanan (${rawErr}).`;
      }
      return rawErr
        ? `Gagal menyimpan ${stage}: ${rawErr}`
        : `Gagal menyimpan ${stage}. Periksa koneksi atau izin akses Anda.`;
    };

    try {
      if (onSaveMultipleOutletDays) {
        await onSaveMultipleOutletDays(
          selectedDay,
          dirtySections.map((s) => ({
            outlet: s.outlet,
            changes: s.dirtyEntries,
          }))
        );
      } else {
        for (const s of dirtySections) {
          await onSaveOutletDay(s.outlet, selectedDay, s.dirtyEntries);
        }
      }
    } catch (err) {
      setSaveError(formatSaveError(err, 'Data Harian'));
      setSaving(false);
      return;
    }

    setDrafts((prev) => {
      const next = { ...prev };
      for (const s of dirtySections) {
        delete next[`${s.outlet}|${selectedDay}`];
      }
      return next;
    });

    try {
      const { department } = resolveAuthorizedRecordPrefix(account, activeRoleId, roleConfigs);
      const savedCodes: string[] = [];

      for (const section of dirtySections) {
        const summaryItems: string[] = [];
        const noteLines: string[] = [];
        for (const item of section.calculatedTasks) {
          const dVal = item.displayD.trim();
          const nVal = item.displayN.trim();
          const label = item.def.shortLabel || item.def.label;
          const inputType = getTaskInputType(item.def);
          const dateFormatted = dVal
            ? inputType === 'month'
              ? fmtMonth(dVal)
              : inputType === 'week'
                ? fmtWeek(dVal)
                : fmtDate(dVal)
            : 'Kosong';
          summaryItems.push(`${label}: ${dateFormatted}`);
          noteLines.push(
            nVal
              ? `${item.def.label}: ${dateFormatted} (${nVal})`
              : `${item.def.label}: ${dateFormatted}`
          );
        }
        const summary = `[INPUT HARIAN] ${summaryItems.join(' · ')}`.toUpperCase().slice(0, 200);
        const notes = noteLines.join('\n').toUpperCase().slice(0, 1000);

        const matchingEditingRecord =
          editingRecord &&
          editingRecord.department === department &&
          editingRecord.date === selectedDay &&
          editingRecord.outlet.toUpperCase() === section.outlet.toUpperCase()
            ? editingRecord
            : null;

        const existingDailyRecord =
          matchingEditingRecord ||
          savedRecords.find(
            (r) =>
              r.department === department &&
              r.date === selectedDay &&
              r.outlet.toUpperCase() === section.outlet.toUpperCase() &&
              r.summary.toUpperCase().startsWith('[INPUT HARIAN]') &&
              (canManageRecords ||
                (isPicOwner && selectedDay === today) ||
                (currentUserUid
                  ? r.createdBy === currentUserUid
                  : r.createdByEmail.toLowerCase() === account.email.toLowerCase()))
          );

        if (existingDailyRecord) {
          await onUpdateSavedRecord(existingDailyRecord.id, {
            date: selectedDay,
            pic: activePerson,
            outlet: section.outlet,
            summary,
            notes,
          });
          savedCodes.push(existingDailyRecord.refCode);
        } else {
          const createdCode = await onCreateSavedRecord({
            date: selectedDay,
            pic: activePerson,
            outlet: section.outlet,
            summary,
            notes,
          });
          if (createdCode) savedCodes.push(createdCode);
        }
      }

      const outletNames = dirtySections.map((s) => s.outlet).join(', ');
      setExportPhotoContext({
        person: activePerson,
        outlet: dirtySections[0].outlet,
        day: selectedDay,
      });
      setSavedNotice(
        dirtySections.length > 1
          ? savedCodes.length > 0
            ? `Data ${dirtySections.length} outlet (${outletNames}) tanggal ${fmtDateLong(selectedDay)} tersimpan · Kode Referensi: ${savedCodes.join(', ')}.`
            : `Data ${dirtySections.length} outlet (${outletNames}) tanggal ${fmtDateLong(selectedDay)} tersimpan.`
          : savedCodes[0]
            ? `Data ${outletNames} (${fmtDateLong(selectedDay)}) tersimpan · Kode Referensi: ${savedCodes[0]}.`
            : `Data ${outletNames} (${fmtDateLong(selectedDay)}) tersimpan.`
      );
      setDailyModalOpen(false);
      onClearEditingRecord?.();
    } catch (err) {
      setSaveError(
        `Data harian tersimpan, namun gagal membuat/memperbarui Kode Referensi. ${formatSaveError(err, 'Kode Referensi')}`
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {savedNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{savedNotice}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {hasDailySetup && (
              <button
                type="button"
                onClick={() => {
                  if (!exportPhotoContext) {
                    setExportPhotoContext({
                      person: activePerson,
                      outlet: activeOutlet,
                      day: selectedDay,
                    });
                  }
                  setExportPhotoOpen(true);
                }}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <ImageDown className="h-3.5 w-3.5 shrink-0" />
                <span>Ekspor Foto Hasil</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSavedNotice(null)}
              aria-label="Tutup notifikasi tersimpan"
              className="shrink-0 underline hover:no-underline"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* Today's Outlet Input Status Overview */}
      {hasDailySetup && todayOutletStatuses.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Status Input Outlet · {formatPicTitle(activePerson)}
                </h2>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {fmtDateLong(statusDisplayDay)}
                  {statusDisplayDay === today ? ' (Hari Ini)' : ''}
                </span>
                {!statusDisplayPeriodOpen && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
                    <Lock className="h-3 w-3" />
                    <span>Close Period</span>
                  </span>
                )}
                {statusDisplayAdjustment && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                    <Lock className="h-3 w-3" />
                    <span>{DAY_ADJUSTMENT_TYPE_LABELS[statusDisplayAdjustment.type]}</span>
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {statusDisplayAdjustment ? (
                  <>
                    {DAY_ADJUSTMENT_TYPE_LABELS[statusDisplayAdjustment.type]}
                    {statusDisplayAdjustment.note ? ` (${statusDisplayAdjustment.note})` : ''}
                    {' · '}
                    {isAdmin
                      ? 'Input harian dikunci untuk user pada tanggal ini'
                      : 'Hari libur — input harian tidak tersedia'}
                  </>
                ) : (
                  <>
                    {todayFilledCount}/{todayOutletStatuses.length} outlet sudah diinput
                    {todayUnfilledCount > 0
                      ? ` · ${todayUnfilledCount} outlet belum diinput`
                      : ' · Semua outlet sudah diinput'}
                  </>
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setSavedNotice(null);
                setSaveError(null);
                onClearEditingRecord?.();
                if (days.includes(statusDisplayDay)) {
                  onChangeDay(statusDisplayDay);
                }
                setDailyModalOpen(true);
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                statusDisplayAdjustment && !isAdmin
                  ? 'border border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  : 'bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500'
              }`}
            >
              {statusDisplayAdjustment && !isAdmin ? (
                <Lock className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Plus className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {statusDisplayAdjustment && !isAdmin
                  ? 'Lihat Input Harian'
                  : todayOutletStatuses.length > 1
                    ? 'Input Semua Outlet'
                    : 'Input Harian'}
              </span>
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {todayOutletStatuses.map((item) => (
              <button
                key={item.outlet}
                type="button"
                onClick={() => {
                  setSavedNotice(null);
                  setSaveError(null);
                  onClearEditingRecord?.();
                  onChangeOutlet(item.outlet);
                  if (days.includes(statusDisplayDay)) {
                    onChangeDay(statusDisplayDay);
                  }
                  setDailyModalOpen(true);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  item.isFilled
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/70 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/60'
                    : 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100/70 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/60'
                }`}
              >
                {item.isFilled ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <CircleDashed className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="font-semibold">{item.outlet}</span>
                <span className="opacity-60">·</span>
                <span>{item.isFilled ? 'Sudah Diinput' : 'Belum Diinput'}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <SavedRecordsSection
        account={account}
        activeRoleId={activeRoleId}
        roleConfigs={roleConfigs}
        records={savedRecords}
        onOpenAddDaily={
          hasDailySetup
            ? () => {
                setSavedNotice(null);
                setSaveError(null);
                onClearEditingRecord?.();
                setDailyModalOpen(true);
              }
            : undefined
        }
        onOpenEditDaily={onEditRecordInDaily}
        canEditRecordInDaily={(record) => {
          const targetCfg = roleConfigs[record.department];
          if (!targetCfg || targetCfg.tasks.length === 0 || targetCfg.outlets.length === 0) {
            return false;
          }
          if (isAdmin) return true;
          if (record.department !== activeRoleId) return false;
          const periodOpen = isPeriodOpen(targetCfg, record.date.slice(0, 7), today);
          if (!periodOpen) return false;
          const matchedOutlet = targetCfg.outlets.find(
            (o) => o.code.trim().toUpperCase() === record.outlet.trim().toUpperCase()
          );
          const targetPic = matchedOutlet?.person || record.pic;
          if (!canAccountEditPic(account, targetCfg.outlets, targetPic)) {
            return false;
          }
          const recordDayAdj = getAdjustmentForPersonDay(
            targetCfg.dayAdjustments,
            targetPic,
            record.date
          );
          return canEditOutletDay(
            store,
            targetCfg.tasks,
            days,
            matchedOutlet?.code || record.outlet,
            record.date,
            today,
            false,
            periodOpen,
            recordDayAdj
          );
        }}
        onOpenExportPhoto={
          hasDailySetup
            ? () => {
                setExportPhotoContext({
                  person: ownPic && personList.includes(ownPic) ? ownPic : activePerson,
                  outlet: activeOutlet,
                  day: selectedDay,
                });
                setExportPhotoOpen(true);
              }
            : undefined
        }
        onOpenExportPhotoForRecord={
          hasDailySetup
            ? (record) => {
                const matchedPic =
                  personList.find((p) => p.toUpperCase() === record.pic.trim().toUpperCase()) ||
                  (ownPic && personList.includes(ownPic) ? ownPic : activePerson);
                setExportPhotoContext({
                  person: matchedPic,
                  outlet: record.outlet,
                  day: days.includes(record.date)
                    ? record.date
                    : nearestWorkingDay(days, record.date),
                });
                setExportPhotoOpen(true);
              }
            : undefined
        }
        onCreateRecord={onCreateSavedRecord}
        onUpdateRecord={onUpdateSavedRecord}
        onDeleteRecord={onDeleteSavedRecord}
      />

      {!hasDailySetup && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Belum Ada Tugas atau Outlet untuk {config.label}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
            {personList.length === 0 && config.tasks.length === 0
              ? `Admin belum menambahkan daftar tugas maupun outlet untuk role ${config.label}.`
              : personList.length === 0
                ? `Admin belum menambahkan outlet untuk role ${config.label}.`
                : `Admin belum menambahkan daftar tugas untuk role ${config.label}.`}
          </p>
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdminConfig}
              className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>Buka Master {config.label}</span>
            </button>
          )}
        </section>
      )}

      {hasDailySetup && (
        <>
          <InputHarianDailyModal
            open={dailyModalOpen}
            editingRecordRefCode={
              editingRecord &&
              editingRecord.date === selectedDay &&
              editingRecord.outlet.toUpperCase() === activeOutlet.toUpperCase()
                ? editingRecord.refCode
                : null
            }
            saving={saving}
            saveError={saveError}
            account={account}
            config={config}
            store={store}
            days={days}
            today={today}
            selectedDay={selectedDay}
            prevDay={prevDay}
            nextDay={nextDay}
            personList={personList}
            peopleMap={peopleMap}
            activePerson={activePerson}
            outletsForPerson={outletsForPerson}
            activeOutlet={activeOutlet}
            ownPic={ownPic}
            isAdmin={isAdmin}
            isPicOwner={isPicOwner}
            selectedDayPeriodOpen={selectedDayPeriodOpen}
            selectedDayIsSunday={selectedDayIsSunday}
            selectedDayIsFuture={selectedDayIsFuture}
            selectedDayAdjustment={selectedDayAdjustment}
            outletSections={outletSections}
            onClose={() => {
              setDailyModalOpen(false);
              onClearEditingRecord?.();
            }}
            onChangeDay={onChangeDay}
            onChangePerson={onChangePerson}
            onChangeOutlet={onChangeOutlet}
            onOpenExportPhoto={() => {
              setExportPhotoContext({
                person: activePerson,
                outlet: activeOutlet,
                day: selectedDay,
              });
              setExportPhotoOpen(true);
            }}
            onSaveDay={handleSaveDay}
            onSetTaskDraft={setTaskDraft}
            onClearTaskDraft={clearTaskDraft}
            onClearNotices={() => {
              setSavedNotice(null);
              setSaveError(null);
            }}
          />

          <ExportResultPhotoModal
            open={exportPhotoOpen}
            account={account}
            config={config}
            store={store}
            days={days}
            initialPerson={exportPhotoContext?.person || activePerson}
            initialOutlet={exportPhotoContext?.outlet || activeOutlet}
            initialDay={exportPhotoContext?.day || selectedDay}
            onClose={() => setExportPhotoOpen(false)}
          />
        </>
      )}
    </div>
  );
}
