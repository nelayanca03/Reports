import { CheckCircle2, Clock, Lock, Trash2 } from 'lucide-react';
import { VisitEntry } from '../../types/outlet';
import { currentWibDateTime } from '../../utils/outletLogic';
import {
  CUSTOM_REASON_VALUE,
  VISIT_REASON_OPTIONS,
  VISIT_TIME_SLOTS,
  composeVisitNote,
  isValidVisitTimeSlot,
  isVisitFromSlotLocked,
  isVisitToSlotLocked,
  parseVisitNote,
} from './kunjunganUtils';

interface KunjunganEntryListProps {
  draftEntries: VisitEntry[];
  assignEntries?: VisitEntry[];
  savedManualIds: Set<string>;
  activeDay: string;
  today: string;
  isAdmin: boolean;
  isPicOwner: boolean;
  isDirty: boolean;
  manualReturnInputs: Record<string, string>;
  manualReturnBusyId: string | null;
  customModeByRow: Record<string, boolean>;
  canEditSelectedCell: boolean;
  showValidationErrors?: boolean;
  conflictingRowIds?: Set<string>;
  activePerson: string;
  activePersonOutlets: string[];
  otherOutlets: string[];
  onSetCustomMode: (rowId: string, active: boolean) => void;
  onUpdateRow: (id: string, patch: Partial<VisitEntry>) => void;
  onRemoveRow: (id: string) => void;
  onChangeManualReturnInput: (rowId: string, value: string) => void;
  onSaveManualReturnTime: (entry: VisitEntry) => Promise<void>;
}

export function KunjunganEntryList({
  draftEntries,
  assignEntries = [],
  savedManualIds,
  activeDay,
  today,
  isAdmin,
  isPicOwner,
  isDirty,
  manualReturnInputs,
  manualReturnBusyId,
  customModeByRow,
  canEditSelectedCell,
  showValidationErrors = false,
  conflictingRowIds,
  activePerson,
  activePersonOutlets,
  otherOutlets,
  onSetCustomMode,
  onUpdateRow,
  onRemoveRow,
  onChangeManualReturnInput,
  onSaveManualReturnTime,
}: KunjunganEntryListProps) {
  if (draftEntries.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/30 dark:text-slate-400">
        {canEditSelectedCell
          ? 'Belum ada kunjungan dicatat. Klik "Tambah Kunjungan" untuk mengisi jam pergi kunjungan outlet, atau tekan Save jika ingin menghapus catatan kunjungan hari ini.'
          : 'Tidak ada catatan kunjungan pada tanggal ini.'}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {draftEntries.map((entry, idx) => {
        const otherEntries: Array<{ f: string; t: string }> = [
          ...assignEntries.map((a) => ({ f: a.f, t: a.t })),
          ...draftEntries.filter((other) => other.id !== entry.id).map((o) => ({ f: o.f, t: o.t })),
        ];
        const isSavedRow = savedManualIds.has(entry.id);
        const isRowConflicting = Boolean(conflictingRowIds?.has(entry.id));
        const missingOutlet = !entry.outlet.trim();
        const invalidFrom =
          !entry.f.trim() || !isValidVisitTimeSlot(entry.f) || isRowConflicting;
        const missingNote = !entry.n.trim();
        const parsedNote = parseVisitNote(entry.n, customModeByRow[entry.id]);
        const fromOptions =
          !canEditSelectedCell && entry.f && !VISIT_TIME_SLOTS.includes(entry.f)
            ? [entry.f, ...VISIT_TIME_SLOTS]
            : VISIT_TIME_SLOTS;

        const hasReturnTime = Boolean(entry.t.trim());
        const isOverdueReturn = isSavedRow && !hasReturnTime && activeDay < today;
        const returnVal = manualReturnInputs[entry.id] ?? entry.t ?? '';
        const isReturnBusy = manualReturnBusyId === entry.id;
        const nowWib = currentWibDateTime();
        const isFutureDateForUser = !isAdmin && activeDay > nowWib.dateIso;
        const isTodayForUser = !isAdmin && activeDay === nowWib.dateIso;
        const isBeforeDepartureToday =
          isTodayForUser && Boolean(entry.f) && nowWib.timeHm < entry.f;

        return (
          <div
            key={entry.id}
            className="space-y-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/35"
          >
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
              <div className="lg:col-span-3">
                <label
                  htmlFor={`visit-outlet-${entry.id}`}
                  className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
                >
                  Kunjungan #{idx + 1} · Outlet
                </label>
                <select
                  id={`visit-outlet-${entry.id}`}
                  disabled={!canEditSelectedCell}
                  value={entry.outlet}
                  onChange={(e) => onUpdateRow(entry.id, { outlet: e.target.value })}
                  className={`min-h-[40px] w-full rounded-lg border bg-white px-3 py-2 text-xs font-medium text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-200/80 disabled:text-slate-400 focus:border-blue-600 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-500 ${
                    canEditSelectedCell && showValidationErrors && missingOutlet
                      ? 'border-red-400 dark:border-red-500'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <option value="">Pilih outlet...</option>
                  {activePersonOutlets.length > 0 && (
                    <optgroup label={`Outlet ${activePerson}`}>
                      {activePersonOutlets.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {otherOutlets.length > 0 && (
                    <optgroup label="Outlet Lainnya">
                      {otherOutlets.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="lg:col-span-2">
                <label
                  htmlFor={`visit-from-${entry.id}`}
                  className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
                >
                  Jam Pergi (08:00–19:00)
                </label>
                <select
                  id={`visit-from-${entry.id}`}
                  disabled={!canEditSelectedCell}
                  value={fromOptions.includes(entry.f) ? entry.f : ''}
                  onChange={(e) => {
                    const nextFrom = e.target.value;
                    const patch: Partial<VisitEntry> = { f: nextFrom };
                    if (
                      nextFrom &&
                      entry.t &&
                      (entry.t < nextFrom || isVisitToSlotLocked(entry.t, nextFrom, otherEntries))
                    ) {
                      patch.t = '';
                    }
                    onUpdateRow(entry.id, patch);
                  }}
                  className={`min-h-[40px] w-full rounded-lg border bg-white px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums disabled:cursor-not-allowed disabled:bg-slate-200/80 disabled:text-slate-400 focus:border-blue-600 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-500 ${
                    canEditSelectedCell && (showValidationErrors || isRowConflicting) && invalidFrom
                      ? 'border-red-400 dark:border-red-500'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <option value="">Pilih jam...</option>
                  {fromOptions.map((slot) => {
                    const locked = canEditSelectedCell && isVisitFromSlotLocked(slot, otherEntries);
                    return (
                      <option key={slot} value={slot} disabled={locked}>
                        {slot}
                        {locked ? ' (terkunci)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="lg:col-span-3">
                <label
                  htmlFor={`visit-reason-${entry.id}`}
                  className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
                >
                  Keterangan Kunjungan <span className="text-red-500">*</span>
                </label>
                <select
                  id={`visit-reason-${entry.id}`}
                  disabled={!canEditSelectedCell}
                  value={parsedNote.category}
                  onChange={(e) => {
                    const nextCategory = e.target.value;
                    if (nextCategory === CUSTOM_REASON_VALUE) {
                      onSetCustomMode(entry.id, true);
                      onUpdateRow(entry.id, { n: parsedNote.customText });
                    } else {
                      onSetCustomMode(entry.id, false);
                      onUpdateRow(entry.id, {
                        n: composeVisitNote(nextCategory, parsedNote.customText),
                      });
                    }
                  }}
                  className={`min-h-[40px] w-full rounded-lg border bg-white px-2.5 py-2 text-xs text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-200/80 disabled:text-slate-400 focus:border-blue-600 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-500 ${
                    canEditSelectedCell && showValidationErrors && missingNote
                      ? 'border-red-400 dark:border-red-500'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <option value="">Pilih keterangan...</option>
                  {VISIT_REASON_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  <option value={CUSTOM_REASON_VALUE}>Custom (Isi Sendiri)</option>
                </select>
              </div>

              <div className={canEditSelectedCell ? 'lg:col-span-3' : 'lg:col-span-4'}>
                <label
                  htmlFor={`visit-note-${entry.id}`}
                  className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
                >
                  Keterangan Custom
                </label>
                <input
                  id={`visit-note-${entry.id}`}
                  type="text"
                  maxLength={100}
                  disabled={!canEditSelectedCell}
                  value={parsedNote.customText}
                  placeholder={
                    canEditSelectedCell
                      ? parsedNote.category && parsedNote.category !== CUSTOM_REASON_VALUE
                        ? 'CATATAN TAMBAHAN (OPSIONAL)'
                        : 'ISI KETERANGAN SENDIRI...'
                      : 'Terkunci'
                  }
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    if (!parsedNote.category) {
                      onSetCustomMode(entry.id, true);
                      onUpdateRow(entry.id, { n: val });
                    } else if (parsedNote.category === CUSTOM_REASON_VALUE) {
                      onUpdateRow(entry.id, { n: val });
                    } else {
                      onUpdateRow(entry.id, {
                        n: composeVisitNote(parsedNote.category, val),
                      });
                    }
                  }}
                  className={`min-h-[40px] w-full rounded-lg border bg-white px-3 py-1.5 text-xs uppercase text-slate-900 placeholder:text-slate-400 disabled:cursor-not-allowed disabled:bg-slate-200/80 disabled:text-slate-400 focus:border-blue-600 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-500 ${
                    canEditSelectedCell &&
                    showValidationErrors &&
                    missingNote &&
                    parsedNote.category === CUSTOM_REASON_VALUE
                      ? 'border-red-400 dark:border-red-500'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                />
              </div>

              {canEditSelectedCell && (
                <div className="flex justify-end lg:col-span-1">
                  <button
                    type="button"
                    onClick={() => onRemoveRow(entry.id)}
                    title="Hapus baris kunjungan ini"
                    aria-label={`Hapus kunjungan #${idx + 1}`}
                    className="inline-flex h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-red-600 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/50 lg:w-10 lg:px-0"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" />
                    <span className="lg:hidden">Hapus</span>
                  </button>
                </div>
              )}
            </div>

            {isSavedRow ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-700/70">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Clock className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
                    Pergi {entry.f || '?'} WIB
                    {hasReturnTime ? ` → Pulang ${entry.t} WIB` : ''}
                  </span>
                  {hasReturnTime ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Selesai
                    </span>
                  ) : isOverdueReturn ? (
                    <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                      Wajib isi jam pulang (lewat tanggal)
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      Belum input jam pulang
                    </span>
                  )}
                </div>

                {isPicOwner && (!hasReturnTime || isAdmin) ? (
                  canEditSelectedCell && isDirty ? (
                    <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                      Klik Save terlebih dahulu sebelum mengisi jam pulang.
                    </span>
                  ) : isFutureDateForUser ? (
                    <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                      Tanggal masa depan (belum bisa input pulang)
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="sr-only" htmlFor={`manual-ret-${entry.id}`}>
                        Jam Pulang Kunjungan (08:00 – 19:00 WIB)
                      </label>
                      <select
                        id={`manual-ret-${entry.id}`}
                        disabled={isReturnBusy || isBeforeDepartureToday}
                        value={returnVal}
                        onChange={(e) => onChangeManualReturnInput(entry.id, e.target.value)}
                        className="h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="">Pilih jam pulang...</option>
                        {returnVal && !VISIT_TIME_SLOTS.includes(returnVal) && (
                          <option value={returnVal}>{returnVal} WIB</option>
                        )}
                        {VISIT_TIME_SLOTS.map((slot) => {
                          const isBeforeStart = Boolean(entry.f) && slot < entry.f;
                          const isFutureSlot = isTodayForUser && slot > nowWib.timeHm;
                          const isOverlapLocked =
                            !isBeforeStart &&
                            !isFutureSlot &&
                            Boolean(entry.f) &&
                            isValidVisitTimeSlot(entry.f) &&
                            isVisitToSlotLocked(slot, entry.f, otherEntries);
                          const slotDisabled = isBeforeStart || isFutureSlot || isOverlapLocked;
                          return (
                            <option key={slot} value={slot} disabled={slotDisabled}>
                              {slot} WIB
                              {isBeforeStart
                                ? ' (< pergi)'
                                : isFutureSlot
                                  ? ' (belum lewat)'
                                  : isOverlapLocked
                                    ? ' (bentrok jam)'
                                    : ''}
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        disabled={isReturnBusy || isBeforeDepartureToday || !returnVal}
                        onClick={() => onSaveManualReturnTime(entry)}
                        className="inline-flex h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{isReturnBusy ? '...' : 'Simpan Pulang'}</span>
                      </button>
                    </div>
                  )
                ) : hasReturnTime ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1 font-mono text-xs font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <Lock className="h-3.5 w-3.5" />
                    <span>Terkunci · Pulang {entry.t} WIB</span>
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 border-t border-slate-200/70 pt-2 text-[11px] text-slate-500 dark:border-slate-700/60 dark:text-slate-400">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Jam pulang diisi setelah selesai berkunjung (notifikasi pengingat akan muncul jika
                  belum diinput).
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
