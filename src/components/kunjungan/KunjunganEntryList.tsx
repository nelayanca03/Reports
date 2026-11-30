import { Trash2 } from 'lucide-react';
import { VisitEntry } from '../../types/outlet';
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
}

export function KunjunganEntryList({
  draftEntries,
  assignEntries = [],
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
}: KunjunganEntryListProps) {
  if (draftEntries.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/30 dark:text-slate-400">
        {canEditSelectedCell
          ? 'Belum ada kunjungan dicatat. Klik "Tambah Kunjungan" untuk mengisi kunjungan outlet, atau tekan Save jika ingin menghapus catatan kunjungan hari ini.'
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
        const isRowConflicting = Boolean(conflictingRowIds?.has(entry.id));
        const missingOutlet = !entry.outlet.trim();
        const invalidFrom =
          !entry.f.trim() || !isValidVisitTimeSlot(entry.f) || isRowConflicting;
        const invalidTo =
          !entry.t.trim() ||
          !isValidVisitTimeSlot(entry.t) ||
          (Boolean(entry.f) && isValidVisitTimeSlot(entry.f) && entry.t < entry.f) ||
          isRowConflicting;
        const missingNote = !entry.n.trim();
        const parsedNote = parseVisitNote(entry.n, customModeByRow[entry.id]);
        const fromOptions =
          !canEditSelectedCell && entry.f && !VISIT_TIME_SLOTS.includes(entry.f)
            ? [entry.f, ...VISIT_TIME_SLOTS]
            : VISIT_TIME_SLOTS;
        const toOptions =
          !canEditSelectedCell && entry.t && !VISIT_TIME_SLOTS.includes(entry.t)
            ? [entry.t, ...VISIT_TIME_SLOTS]
            : VISIT_TIME_SLOTS;

        return (
          <div
            key={entry.id}
            className="grid grid-cols-1 items-end gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5 sm:grid-cols-2 lg:grid-cols-12 dark:border-slate-800 dark:bg-slate-800/35"
          >
            <div className="lg:col-span-2">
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
                Dari jam (08:00–19:00)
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

            <div className="lg:col-span-2">
              <label
                htmlFor={`visit-to-${entry.id}`}
                className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Ke jam (08:00–19:00)
              </label>
              <select
                id={`visit-to-${entry.id}`}
                disabled={!canEditSelectedCell}
                value={toOptions.includes(entry.t) ? entry.t : ''}
                onChange={(e) => onUpdateRow(entry.id, { t: e.target.value })}
                className={`min-h-[40px] w-full rounded-lg border bg-white px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums disabled:cursor-not-allowed disabled:bg-slate-200/80 disabled:text-slate-400 focus:border-blue-600 focus:outline-none dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-500 ${
                  canEditSelectedCell && (showValidationErrors || isRowConflicting) && invalidTo
                    ? 'border-red-400 dark:border-red-500'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <option value="">Pilih jam...</option>
                {toOptions.map((slot) => {
                  const isBeforeFrom =
                    canEditSelectedCell &&
                    Boolean(entry.f) &&
                    isValidVisitTimeSlot(entry.f) &&
                    slot < entry.f;
                  const isOverlapLocked =
                    canEditSelectedCell &&
                    !isBeforeFrom &&
                    Boolean(entry.f) &&
                    isValidVisitTimeSlot(entry.f) &&
                    isVisitToSlotLocked(slot, entry.f, otherEntries);
                  return (
                    <option
                      key={slot}
                      value={slot}
                      disabled={isBeforeFrom || isOverlapLocked}
                    >
                      {slot}
                      {isBeforeFrom
                        ? ' (< dari jam)'
                        : isOverlapLocked
                          ? ' (bentrok jam)'
                          : ''}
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

            <div className={canEditSelectedCell ? 'lg:col-span-2' : 'lg:col-span-3'}>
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
        );
      })}
    </div>
  );
}
