import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  ImageDown,
  Info,
  Layers,
  Lock,
  Save,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  AccountProfile,
  CalculatedTask,
  OutletStoreState,
  RoleConfig,
  TaskDefinition,
  WorkingDayAdjustment,
} from '../../types/outlet';
import {
  DAY_ADJUSTMENT_TYPE_LABELS,
  canEditOutletDay,
  fmtDateLong,
  fmtDateWeekdayLong,
  fmtMonth,
  formatPicTitle,
  getAdjustmentForPersonDay,
  isPeriodOpen,
} from '../../utils/outletLogic';
import { InputHarianTaskRow } from './InputHarianTaskRow';

export interface CalculatedTaskRowItem {
  def: TaskDefinition;
  calc: CalculatedTask;
  displayD: string;
  displayN: string;
  isDirty: boolean;
}

export interface OutletDailySection {
  outlet: string;
  isFilled: boolean;
  canEdit: boolean;
  calculatedTasks: CalculatedTaskRowItem[];
  dirtyEntries: Record<string, { d: string; n: string; cleared?: boolean }>;
  hasUnsavedChanges: boolean;
  missingTaskLabels: string[];
  updateCount: number;
  pendingCount: number;
}

interface InputHarianDailyModalProps {
  open: boolean;
  editingRecordRefCode?: string | null;
  saving: boolean;
  saveError: string | null;
  account: AccountProfile;
  config: RoleConfig;
  store: OutletStoreState;
  days: string[];
  today: string;
  selectedDay: string;
  prevDay: string | null;
  nextDay: string | null;
  personList: string[];
  peopleMap: Record<string, string[]>;
  activePerson: string;
  outletsForPerson: string[];
  activeOutlet: string;
  ownPic: string | null;
  isAdmin: boolean;
  isPicOwner: boolean;
  selectedDayPeriodOpen: boolean;
  selectedDayIsSunday: boolean;
  selectedDayIsFuture: boolean;
  selectedDayAdjustment?: WorkingDayAdjustment | null;
  outletSections: OutletDailySection[];
  onClose: () => void;
  onChangeDay: (day: string) => void;
  onChangePerson: (person: string) => void;
  onChangeOutlet: (outlet: string) => void;
  onOpenExportPhoto: () => void;
  onSaveDay: () => Promise<void>;
  onSetTaskDraft: (
    outlet: string,
    taskKey: string,
    baseD: string,
    baseN: string,
    patch: { d?: string; n?: string; cleared?: boolean }
  ) => void;
  onClearTaskDraft: (outlet: string, taskKey: string, hasOwnSaved: boolean) => void;
  onClearNotices: () => void;
}

export function InputHarianDailyModal({
  open,
  editingRecordRefCode = null,
  saving,
  saveError,
  account,
  config,
  store,
  days,
  today,
  selectedDay,
  prevDay,
  nextDay,
  personList,
  peopleMap,
  activePerson,
  outletsForPerson,
  activeOutlet,
  ownPic,
  isAdmin,
  isPicOwner,
  selectedDayPeriodOpen,
  selectedDayIsSunday,
  selectedDayIsFuture,
  selectedDayAdjustment = null,
  outletSections,
  onClose,
  onChangeDay,
  onChangePerson,
  onChangeOutlet,
  onOpenExportPhoto,
  onSaveDay,
  onSetTaskDraft,
  onClearTaskDraft,
  onClearNotices,
}: InputHarianDailyModalProps) {
  const [outletViewMode, setOutletViewMode] = useState<'all' | 'single'>('all');
  const [prevOpen, setPrevOpen] = useState(false);
  const [prevEditingRef, setPrevEditingRef] = useState<string | null>(editingRecordRefCode);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setOutletViewMode(editingRecordRefCode || outletsForPerson.length <= 1 ? 'single' : 'all');
    }
  }
  if (editingRecordRefCode !== prevEditingRef) {
    setPrevEditingRef(editingRecordRefCode);
    if (editingRecordRefCode) {
      setOutletViewMode('single');
    }
  }

  if (!open) return null;

  const hasMultipleOutlets = outletsForPerson.length > 1;
  const effectiveViewMode: 'all' | 'single' = hasMultipleOutlets ? outletViewMode : 'single';

  const filledCount = outletSections.filter((s) => s.isFilled).length;
  const unfilledCount = outletSections.length - filledCount;
  const editableSections = outletSections.filter((s) => s.canEdit);
  const anyOutletCanEdit = editableSections.length > 0;

  const dirtySections = outletSections.filter((s) => s.canEdit && s.hasUnsavedChanges);
  const dirtySectionsWithMissing = dirtySections.filter((s) => s.missingTaskLabels.length > 0);
  const readyToSaveSections = dirtySections.filter((s) => s.missingTaskLabels.length === 0);
  const canSubmitSave =
    dirtySections.length > 0 && dirtySectionsWithMissing.length === 0 && !saving;

  const visibleSections =
    effectiveViewMode === 'all'
      ? outletSections
      : outletSections.filter((s) => s.outlet === activeOutlet).length > 0
        ? outletSections.filter((s) => s.outlet === activeOutlet)
        : outletSections.slice(0, 1);

  const canJumpToToday =
    days.includes(today) &&
    selectedDay !== today &&
    (isAdmin || isPeriodOpen(config, today.slice(0, 7), today));

  const saveButtonLabel = saving
    ? 'Menyimpan...'
    : editingRecordRefCode
      ? 'Simpan Perubahan'
      : dirtySections.length > 1
        ? `Save Semua (${dirtySections.length} Outlet)`
        : dirtySections.length === 1
          ? `Save (${dirtySections[0].outlet})`
          : 'Save';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-input-modal-title"
      onClick={() => !saving && onClose()}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50 shadow-xl dark:border-slate-800 dark:bg-slate-950"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h2
              id="daily-input-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {editingRecordRefCode ? 'Edit Update Daily' : 'Tambah Update Daily'} · {config.label}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {editingRecordRefCode ? (
                <>
                  <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                    {editingRecordRefCode}
                  </span>
                  {' · '}
                </>
              ) : null}
              {effectiveViewMode === 'all'
                ? `Semua Outlet (${outletsForPerson.length})`
                : activeOutlet}{' '}
              · {formatPicTitle(activePerson)} · {fmtDateWeekdayLong(selectedDay)}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup form Update Daily"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* PIC Lock Banner */}
          {!isPicOwner && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200"
            >
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div>
                  <span className="font-semibold">Akses Terkunci — Tugas {activePerson}</span>
                  <span className="mx-1.5 opacity-50" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs sm:text-sm">
                    {ownPic && personList.includes(ownPic)
                      ? `Akun Anda (${account.name} · ${ownPic}) hanya dapat menginput tugas untuk outlet ${ownPic}.`
                      : `Akun Anda belum dipasangkan ke nama PIC pada ${config.label}, sehingga penginputan dikunci. Hubungi Admin untuk mengatur Tugas PIC akun Anda.`}
                  </span>
                </div>
              </div>
              {ownPic && personList.includes(ownPic) && (
                <button
                  type="button"
                  onClick={() => {
                    onClearNotices();
                    onChangePerson(ownPic);
                  }}
                  className="min-h-[36px] shrink-0 whitespace-nowrap rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-500"
                >
                  Buka Tugas {ownPic}
                </button>
              )}
            </div>
          )}

          {/* Close Period Lock Banner */}
          {isPicOwner && !isAdmin && !selectedDayPeriodOpen && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-200"
            >
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                <div>
                  <span className="font-semibold">
                    Close Period — Periode {fmtMonth(selectedDay)} Ditutup
                  </span>
                  <span className="mx-1.5 opacity-50" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs sm:text-sm">
                    Input dan edit data oleh user non-admin dikunci selama periode berstatus Close
                    Period. Hubungi Admin untuk membuka periode (Open Period) di menu Master.
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Admin info banner when PIC has a day adjustment on selectedDay */}
          {isAdmin && selectedDayAdjustment && !selectedDayIsSunday && !selectedDayIsFuture && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 sm:text-sm dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200"
            >
              <div className="flex items-start gap-2.5">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div>
                  <span className="font-semibold">
                    {DAY_ADJUSTMENT_TYPE_LABELS[selectedDayAdjustment.type]} · {activePerson} (
                    {fmtDateLong(selectedDay)})
                  </span>
                  <span className="mx-1.5 opacity-50" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs sm:text-sm">
                    PIC tercatat libur / adjustment
                    {selectedDayAdjustment.note ? ` (${selectedDayAdjustment.note})` : ''} pada
                    tanggal ini. Input harian dikunci untuk user non-admin.
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Sunday / Future / Holiday Adjustment / All-Filled Past Day Lock Banner */}
          {isPicOwner && selectedDayPeriodOpen && !anyOutletCanEdit && (
            <div
              role="status"
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                selectedDayAdjustment && !selectedDayIsSunday && !selectedDayIsFuture
                  ? 'border-amber-200 bg-amber-50/90 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <Lock
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    selectedDayAdjustment && !selectedDayIsSunday && !selectedDayIsFuture
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
                <div>
                  <span
                    className={`font-semibold ${
                      selectedDayAdjustment && !selectedDayIsSunday && !selectedDayIsFuture
                        ? 'text-amber-950 dark:text-amber-100'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {selectedDayIsSunday
                      ? `Hari Minggu — Libur Input (${fmtDateLong(selectedDay)})`
                      : selectedDayIsFuture
                        ? `Akses Ditutup (${fmtDateLong(selectedDay)})`
                        : selectedDayAdjustment
                          ? `${DAY_ADJUSTMENT_TYPE_LABELS[selectedDayAdjustment.type]} — Libur Input (${fmtDateLong(selectedDay)})`
                          : `Sudah Diinput & Terkunci untuk Edit (${fmtDateLong(selectedDay)})`}
                  </span>
                  <span className="mx-1.5 opacity-50" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs sm:text-sm">
                    {selectedDayIsSunday
                      ? 'Tidak ada input harian pada hari Minggu dan hari Minggu tidak masuk ke kalkulasi keterlambatan maupun rata-rata.'
                      : selectedDayIsFuture
                        ? 'Tanggal H+1 dari hari ini dan seterusnya tetap dikunci.'
                        : selectedDayAdjustment
                          ? `${activePerson} tercatat ${DAY_ADJUSTMENT_TYPE_LABELS[selectedDayAdjustment.type]}${selectedDayAdjustment.note ? ` (${selectedDayAdjustment.note})` : ''} pada tanggal ini. Input harian dikunci dan tanggal ini tidak masuk ke perhitungan hari kerja efektif.`
                          : `Semua outlet ${activePerson} pada tanggal ini sudah terisi. Edit data hanya diperbolehkan pada hari ini (${fmtDateLong(today)}); data hari kemarin dan sebelumnya tidak dapat diedit lagi.`}
                  </span>
                </div>
              </div>
              {canJumpToToday && (
                <button
                  type="button"
                  onClick={() => {
                    onClearNotices();
                    onChangeDay(today);
                  }}
                  className="min-h-[36px] shrink-0 whitespace-nowrap rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Buka Hari Ini ({fmtDateLong(today)})
                </button>
              )}
            </div>
          )}

          {/* Backdate Info Banner (Open Period, past date, at least 1 outlet unfilled & editable) */}
          {isPicOwner &&
            !isAdmin &&
            selectedDayPeriodOpen &&
            !selectedDayIsSunday &&
            selectedDay < today &&
            anyOutletCanEdit && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs text-blue-900 sm:text-sm dark:border-blue-900/70 dark:bg-blue-950/35 dark:text-blue-200"
              >
                <div className="flex items-start gap-2.5">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
                  <div>
                    <span className="font-semibold">Input Mundur (Periode Aktif)</span>
                    <span className="mx-1.5 opacity-50" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs sm:text-sm">
                      Anda dapat menginput mundur outlet yang belum terisi pada{' '}
                      {fmtDateLong(selectedDay)} selama periode berstatus Open Period. Outlet yang
                      sudah terisi sebelumnya tetap terkunci karena edit hanya diperbolehkan pada
                      hari ini ({fmtDateLong(today)}).
                    </span>
                  </div>
                </div>
                {canJumpToToday && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearNotices();
                      onChangeDay(today);
                    }}
                    className="min-h-[34px] shrink-0 whitespace-nowrap rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                  >
                    Ke Hari Ini
                  </button>
                )}
              </div>
            )}

          {/* Controls & Outlet Status Section */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="select-day"
                    className="block text-xs font-medium text-slate-500 dark:text-slate-400"
                  >
                    Tanggal Kerja
                  </label>
                  {canJumpToToday && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearNotices();
                        onChangeDay(today);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline dark:text-blue-400"
                    >
                      <CalendarCheck className="h-3 w-3" />
                      <span>Hari Ini ({fmtDateLong(today)})</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!prevDay}
                    onClick={() => {
                      if (!prevDay) return;
                      onClearNotices();
                      onChangeDay(prevDay);
                    }}
                    aria-label="Hari kerja sebelumnya"
                    className="flex h-[42px] w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <select
                    id="select-day"
                    value={selectedDay}
                    onChange={(e) => {
                      onClearNotices();
                      onChangeDay(e.target.value);
                    }}
                    className={`min-h-[42px] min-w-0 flex-1 rounded-lg border px-3 py-2 font-mono text-sm tabular-nums focus:border-blue-600 focus:outline-none ${
                      anyOutletCanEdit
                        ? 'border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                        : 'border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-500'
                    }`}
                  >
                    {days.map((d) => {
                      const dayPeriodOpen = isPeriodOpen(config, d.slice(0, 7), today);
                      const dayAdj = getAdjustmentForPersonDay(
                        config.dayAdjustments,
                        activePerson,
                        d
                      );
                      const isAccessible = outletsForPerson.some((o) =>
                        canEditOutletDay(
                          store,
                          config.tasks,
                          days,
                          o,
                          d,
                          today,
                          isAdmin,
                          dayPeriodOpen,
                          dayAdj
                        )
                      );
                      return (
                        <option
                          key={d}
                          value={d}
                          className={
                            isAccessible
                              ? 'bg-white font-medium text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                              : 'bg-slate-100 text-slate-400 dark:bg-slate-900 dark:text-slate-500'
                          }
                        >
                          {fmtDateLong(d)}
                          {d === today ? ' (Hari Ini)' : ''}
                          {dayAdj ? ` — ${DAY_ADJUSTMENT_TYPE_LABELS[dayAdj.type]}` : ''}
                        </option>
                      );
                    })}
                  </select>
                  <button
                    type="button"
                    disabled={!nextDay}
                    onClick={() => {
                      if (!nextDay) return;
                      onClearNotices();
                      onChangeDay(nextDay);
                    }}
                    aria-label="Hari kerja berikutnya"
                    className="flex h-[42px] w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="select-person"
                  className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
                >
                  Nama PIC
                </label>
                <select
                  id="select-person"
                  value={activePerson}
                  onChange={(e) => {
                    onClearNotices();
                    onChangePerson(e.target.value);
                  }}
                  className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {personList.map((p) => (
                    <option key={p} value={p}>
                      {p} ({(peopleMap[p] || []).length} outlet)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Outlet Status Overview + Switcher + Save Actions */}
            <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Status Outlet ({fmtDateLong(selectedDay)}):
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {filledCount}/{outletSections.length} Sudah Diinput
                    </span>
                  </span>
                  {unfilledCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                      <CircleDashed className="h-3.5 w-3.5" />
                      <span>{unfilledCount} Belum Diinput</span>
                    </span>
                  )}
                  {readyToSaveSections.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-semibold text-blue-700 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300">
                      <span>{readyToSaveSections.length} Siap Disimpan</span>
                    </span>
                  )}
                </div>
                {hasMultipleOutlets && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Anda dapat langsung mengisi semua outlet sekaligus lalu klik{' '}
                    <span className="font-semibold">Save</span> satu kali.
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {hasMultipleOutlets && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearNotices();
                        setOutletViewMode('all');
                      }}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                        effectiveViewMode === 'all'
                          ? 'border-blue-700 bg-blue-700 text-white dark:border-blue-600 dark:bg-blue-600'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0" />
                      <span>Semua Outlet ({outletsForPerson.length})</span>
                    </button>
                  )}

                  {outletSections.map((sec) => {
                    const isFocused =
                      effectiveViewMode === 'single' && sec.outlet === activeOutlet;
                    const statusLabel = sec.hasUnsavedChanges
                      ? sec.missingTaskLabels.length > 0
                        ? `Draft (${sec.missingTaskLabels.length} kosong)`
                        : 'Siap Save'
                      : sec.isFilled
                        ? 'Sudah Diinput'
                        : 'Belum Diinput';

                    return (
                      <button
                        key={sec.outlet}
                        type="button"
                        onClick={() => {
                          onClearNotices();
                          onChangeOutlet(sec.outlet);
                          setOutletViewMode('single');
                        }}
                        className={`flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          isFocused
                            ? 'border-blue-700 bg-blue-700 text-white dark:border-blue-600 dark:bg-blue-600'
                            : sec.hasUnsavedChanges && sec.missingTaskLabels.length === 0
                              ? 'border-blue-300 bg-blue-50/80 text-blue-900 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200 dark:hover:bg-blue-950/70'
                              : sec.isFilled
                                ? 'border-emerald-200 bg-emerald-50/60 text-slate-800 hover:bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/25 dark:text-slate-200 dark:hover:bg-emerald-950/45'
                                : 'border-amber-200 bg-amber-50/60 text-slate-800 hover:bg-amber-50 dark:border-amber-900/70 dark:bg-amber-950/25 dark:text-slate-200 dark:hover:bg-amber-950/45'
                        }`}
                      >
                        <span className="font-semibold">{sec.outlet}</span>
                        <span
                          aria-hidden="true"
                          className={
                            isFocused ? 'text-blue-200' : 'text-slate-300 dark:text-slate-600'
                          }
                        >
                          ·
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            isFocused
                              ? 'text-blue-100'
                              : sec.hasUnsavedChanges
                                ? sec.missingTaskLabels.length > 0
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-blue-700 dark:text-blue-400'
                                : sec.isFilled
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {sec.isFilled && !sec.hasUnsavedChanges ? (
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                          ) : !sec.hasUnsavedChanges ? (
                            <CircleDashed className="h-3 w-3 shrink-0" />
                          ) : null}
                          <span>{statusLabel}</span>
                          {!sec.canEdit && isPicOwner && !isAdmin && (
                            <Lock className="h-3 w-3 shrink-0 opacity-75" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onOpenExportPhoto}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <ImageDown className="h-4 w-4 shrink-0" />
                    <span>Ekspor Foto</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canSubmitSave}
                    title={
                      dirtySectionsWithMissing.length > 0
                        ? 'Lengkapi semua item yang masih kosong pada outlet yang diinput sebelum menyimpan'
                        : undefined
                    }
                    onClick={onSaveDay}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:bg-blue-600 dark:hover:bg-blue-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
                  >
                    <Save className="h-4 w-4 shrink-0" />
                    <span>{saveButtonLabel}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Global missing-items alert for outlets with unsaved edits */}
            {dirtySectionsWithMissing.length > 0 && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/45 dark:text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <span className="font-semibold">
                    Tidak dapat Save — masih ada item yang kosong pada outlet yang diubah:
                  </span>{' '}
                  {dirtySectionsWithMissing.map((s, idx) => (
                    <span key={s.outlet}>
                      {idx > 0 ? '; ' : ''}
                      <span className="font-semibold">{s.outlet}</span> (
                      <span className="underline decoration-amber-400/80 underline-offset-2">
                        {s.missingTaskLabels.join(', ')}
                      </span>
                      )
                    </span>
                  ))}
                  . Lengkapi item kosong tersebut agar tombol <span className="font-semibold">Save</span>{' '}
                  dapat digunakan.
                </div>
              </div>
            )}

            {saveError && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
              >
                {saveError}
              </div>
            )}
          </section>

          {/* Outlet Cards (All stacked or Single focused) */}
          {visibleSections.map((section) => {
            const sectionHasMissing = section.missingTaskLabels.length > 0;
            return (
              <section
                key={section.outlet}
                className={`rounded-xl border dark:border-slate-800 ${
                  section.hasUnsavedChanges && !sectionHasMissing
                    ? 'border-blue-300 bg-white dark:border-blue-800 dark:bg-slate-900'
                    : section.canEdit
                      ? 'border-slate-200 bg-white dark:bg-slate-900'
                      : 'border-slate-200 bg-slate-50/90 dark:bg-slate-900/70'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        {section.outlet}
                      </h3>
                      {section.hasUnsavedChanges ? (
                        sectionHasMissing ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            <AlertTriangle className="h-3 w-3" />
                            <span>Draft · {section.missingTaskLabels.length} item kosong</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                            <span>Siap Disimpan</span>
                          </span>
                        )
                      ) : section.isFilled ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Sudah Diinput</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300">
                          <CircleDashed className="h-3 w-3" />
                          <span>Belum Diinput</span>
                        </span>
                      )}

                      {!section.canEdit && isPicOwner && !isAdmin && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                          <Lock className="h-3 w-3" />
                          <span>
                            {!selectedDayPeriodOpen
                              ? 'Close Period'
                              : selectedDayAdjustment
                                ? `${DAY_ADJUSTMENT_TYPE_LABELS[selectedDayAdjustment.type]} (Libur)`
                                : section.isFilled && selectedDay < today
                                  ? 'Terkunci (Edit Hanya Hari Ini)'
                                  : 'Terkunci'}
                          </span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      {formatPicTitle(activePerson)} ({config.label}) ·{' '}
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        {fmtDateWeekdayLong(selectedDay)}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-3 text-xs font-medium tabular-nums">
                    <span className="text-emerald-700 dark:text-emerald-400">
                      {section.updateCount} update
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span
                      className={
                        section.pendingCount > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {section.pendingCount} pending
                    </span>
                  </div>
                </div>

                {section.canEdit && sectionHasMissing && (
                  <div className="border-b border-amber-200/80 bg-amber-50/70 px-5 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                    <span className="font-semibold">
                      {section.missingTaskLabels.length} item masih kosong di {section.outlet}:
                    </span>{' '}
                    {section.missingTaskLabels.join(', ')}
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table
                    className={`w-full border-collapse text-left text-sm ${
                      isAdmin ? 'min-w-[960px]' : 'min-w-[860px]'
                    }`}
                  >
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                        <th className="px-5 py-3">Item</th>
                        <th className="px-4 py-3 whitespace-nowrap">Pengisian Update</th>
                        <th className="px-4 py-3">Sumber</th>
                        {isAdmin && <th className="px-4 py-3">Rumus</th>}
                        {isAdmin && <th className="px-4 py-3 text-right">+/-</th>}
                        <th className="px-4 py-3">Status</th>
                        <th className="px-5 py-3">Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {section.calculatedTasks.length === 0 ? (
                        <tr>
                          <td
                            colSpan={isAdmin ? 7 : 5}
                            className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                          >
                            Tidak ada tugas yang dijadwalkan untuk tanggal{' '}
                            {fmtDateLong(selectedDay)}.
                          </td>
                        </tr>
                      ) : (
                        section.calculatedTasks.map(({ def, calc, displayD, displayN, isDirty }) => {
                          const refTaskItem =
                            def.formulaType === 'ref_task' && def.refTaskKey
                              ? section.calculatedTasks.find(
                                  (item) => item.def.key === def.refTaskKey
                                )
                              : undefined;
                          const refDate = refTaskItem?.displayD || calc.rumus || selectedDay;
                          return (
                            <InputHarianTaskRow
                              key={`${section.outlet}-${def.key}`}
                              def={def}
                              calc={calc}
                              displayD={displayD}
                              displayN={displayN}
                              isDirty={isDirty}
                              canEditDay={section.canEdit}
                              isAdmin={isAdmin}
                              days={days}
                              selectedDay={selectedDay}
                              today={today}
                              refDate={refDate}
                              onSetDraft={(taskKey, baseD, baseN, patch) =>
                                onSetTaskDraft(section.outlet, taskKey, baseD, baseN, patch)
                              }
                              onClearDraft={(taskKey, hasOwnSaved) =>
                                onClearTaskDraft(section.outlet, taskKey, hasOwnSaved)
                              }
                            />
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>

        {/* Sticky Footer Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {dirtySectionsWithMissing.length > 0 ? (
              <span className="font-medium text-amber-700 dark:text-amber-400">
                Lengkapi item kosong pada {dirtySectionsWithMissing.map((s) => s.outlet).join(', ')}{' '}
                sebelum menyimpan.
              </span>
            ) : readyToSaveSections.length > 0 ? (
              <span className="font-medium text-blue-700 dark:text-blue-400">
                Siap disimpan ({readyToSaveSections.length} outlet):{' '}
                <span className="font-semibold">
                  {readyToSaveSections.map((s) => s.outlet).join(', ')}
                </span>
              </span>
            ) : (
              <span>
                Semua item pada outlet yang diinput wajib diisi sebelum Save
                {isAdmin ? '; nilai +/- negatif menandakan status PENDING.' : '.'}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              Tutup
            </button>
            <button
              type="button"
              disabled={!canSubmitSave}
              onClick={onSaveDay}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:bg-blue-600 dark:hover:bg-blue-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
            >
              <Save className="h-3.5 w-3.5 shrink-0" />
              <span>{saveButtonLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
