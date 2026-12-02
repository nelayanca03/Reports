import { Check, CheckCircle2, Clock, Eye, Minus, Users } from 'lucide-react';
import { useState } from 'react';
import { OutletStoreState, RoleConfig, VisitEntry, VisitPersonStats } from '../../types/outlet';
import {
  fmtDate,
  fmtDateFull,
  fmtDateLong,
  getCountableVisitEntries,
  getVisitEntries,
  isVisitEntryCounted,
} from '../../utils/outletLogic';
import { DateRangeFilterPopover } from '../records/DateRangeFilterPopover';

interface KunjunganLeaderboardAndMatrixProps {
  config: RoleConfig;
  store: OutletStoreState;
  days: string[];
  today: string;
  personList: string[];
  activePerson: string;
  activeDay: string;
  boardDateMode: 'all' | 'single' | 'range';
  boardDateExact: string;
  boardDateFrom: string;
  boardDateTo: string;
  elapsedDays: number;
  grandTotalVisits: number;
  rows: VisitPersonStats[];
  filteredMatrixDays: string[];
  onChangeBoardDateMode: (mode: 'all' | 'single' | 'range') => void;
  onChangeBoardDateExact: (val: string) => void;
  onChangeBoardDateFrom: (val: string) => void;
  onChangeBoardDateTo: (val: string) => void;
  onSelectCell: (person: string, day: string) => void;
}

export function KunjunganLeaderboardAndMatrix({
  config,
  store,
  today,
  personList,
  activePerson,
  activeDay,
  boardDateMode,
  boardDateExact,
  boardDateFrom,
  boardDateTo,
  elapsedDays,
  grandTotalVisits,
  rows,
  filteredMatrixDays,
  onChangeBoardDateMode,
  onChangeBoardDateExact,
  onChangeBoardDateFrom,
  onChangeBoardDateTo,
  onSelectCell,
}: KunjunganLeaderboardAndMatrixProps) {
  const [teamPicFilter, setTeamPicFilter] = useState<string>('ALL');

  const divisionVisitItems = (() => {
    const list: Array<{
      key: string;
      day: string;
      person: string;
      entry: VisitEntry;
      isAssign: boolean;
      isCounted: boolean;
    }> = [];
    const daysDesc = [...filteredMatrixDays].sort((a, b) => b.localeCompare(a));
    for (const d of daysDesc) {
      for (const person of personList) {
        if (teamPicFilter !== 'ALL' && person !== teamPicFilter) continue;
        const v = store.visit[`${person}|${d}`];
        if (!v) continue;
        const allEntries = getVisitEntries(v);
        for (const entry of allEntries) {
          const isAssign = Boolean(entry.assignEventId);
          if (!isAssign && !v.ok) continue;
          const isCounted = isVisitEntryCounted(entry);
          list.push({
            key: `${person}|${d}|${entry.id}`,
            day: d,
            person,
            entry,
            isAssign,
            isCounted,
          });
        }
      }
    }
    return list;
  })();

  return (
    <>
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Dashboard Kunjungan ke Outlet · {config.label}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              Total kunjungan: {grandTotalVisits}x · Hari berjalan: {elapsedDays} dari{' '}
              {filteredMatrixDays.length} hari kerja · Assign Admin dihitung +1 setelah catat jam
              pulang
            </p>
          </div>

          <div className="w-full sm:w-56">
            <DateRangeFilterPopover
              id="kunjungan-board-date-filter"
              label="Filter Tanggal Kunjungan"
              hideLabel
              align="right"
              placeholder="Semua Tanggal"
              today={today}
              maxDate={today}
              allowClear
              dateExact={boardDateMode === 'single' ? boardDateExact : ''}
              dateFrom={boardDateMode === 'range' ? boardDateFrom : ''}
              dateTo={boardDateMode === 'range' ? boardDateTo : ''}
              triggerClassName="min-h-[36px]"
              onSelectSingleDate={(iso) => {
                onChangeBoardDateMode('single');
                onChangeBoardDateExact(iso);
              }}
              onSelectDateRange={(start, end) => {
                onChangeBoardDateMode('range');
                onChangeBoardDateFrom(start);
                onChangeBoardDateTo(end);
              }}
              onClearDateFilter={() => onChangeBoardDateMode('all')}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                <th className="w-12 px-5 py-3">#</th>
                <th className="px-4 py-3">Nama PIC</th>
                <th className="px-4 py-3 text-right">Hari Kunjungan</th>
                <th className="px-4 py-3 text-right">Total Kunjungan</th>
                <th className="px-4 py-3 text-right">Hari Berjalan</th>
                <th className="px-5 py-3">
                  <div>Porsi Kunjungan</div>
                  <div className="text-[10px] font-normal text-slate-400 dark:text-slate-500">
                    dari total {grandTotalVisits}x
                  </div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((r, idx) => {
                const pct = Math.round(r.rate * 100);
                const isSelectedPerson = activePerson === r.person;
                return (
                  <tr
                    key={r.person}
                    onClick={() => onSelectCell(r.person, activeDay)}
                    title={`Klik untuk melihat kunjungan ${r.person}`}
                    className={`cursor-pointer transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30 ${
                      isSelectedPerson ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                    }`}
                  >
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      {idx + 1}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-slate-900 dark:text-slate-100">
                      <div className="flex items-center gap-2">
                        <span>{r.person}</span>
                        {isSelectedPerson && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                            Sedang Dilihat
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                      {r.visitedCount}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-medium text-slate-700 tabular-nums dark:text-slate-300">
                      {r.totalVisits}x
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-slate-600 tabular-nums dark:text-slate-300">
                      {r.elapsedDays}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="h-2 w-28 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-blue-700 transition-transform dark:bg-blue-500"
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums dark:text-slate-300">
                          {pct}%
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Total Kunjungan per Hari
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Klik sel tanggal rekan 1 divisi untuk melihat detail kunjungan di formulir atas
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {filteredMatrixDays.length > 0
              ? `${fmtDate(filteredMatrixDays[0])} – ${fmtDate(filteredMatrixDays[filteredMatrixDays.length - 1])}`
              : 'Tidak ada hari kerja di filter terpilih'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[940px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                <th className="sticky left-0 z-10 bg-slate-50 px-5 py-3 font-medium dark:bg-slate-800/90">
                  Nama PIC
                </th>
                {filteredMatrixDays.map((d) => {
                  const isToday = d === today;
                  return (
                    <th
                      key={d}
                      title={fmtDateFull(d)}
                      className={`px-1.5 py-3 text-center font-mono font-medium tabular-nums ${
                        isToday ? 'text-blue-700 dark:text-blue-400' : ''
                      }`}
                    >
                      {fmtDate(d).slice(0, 2)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {personList.map((person) => (
                <tr key={person}>
                  <td className="sticky left-0 z-10 bg-white px-5 py-2.5 font-semibold text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                    {person}
                  </td>
                  {filteredMatrixDays.map((d) => {
                    const v = store.visit[`${person}|${d}`];
                    const isSelected = activePerson === person && activeDay === d;
                    const isToday = d === today;
                    const entries = getCountableVisitEntries(v);
                    const allEntries = getVisitEntries(v);
                    const pendingAssignEntries = allEntries.filter(
                      (e) => Boolean(e.assignEventId) && !isVisitEntryCounted(e)
                    );
                    const visited = entries.length > 0;
                    const count = entries.length;
                    const hasPendingAssignOnly = !visited && pendingAssignEntries.length > 0;
                    const detailsText = entries
                      .map(
                        (e) =>
                          `${e.outlet || 'Outlet'}${e.f || e.t ? ` (${e.f || '?'}–${e.t || '?'})` : ''}${e.n ? `: ${e.n}` : ''}`
                      )
                      .join(' | ');
                    const pendingText = pendingAssignEntries
                      .map((e) => `${e.outlet || 'Outlet'} (Berangkat ${e.f || '?'} · menunggu jam pulang)`)
                      .join(' | ');
                    const tooltip = visited
                      ? `${person} · ${fmtDateLong(d)}${isToday ? ' (Hari H)' : ''} · ${count}x: ${detailsText}${
                          pendingText ? ` | Assign belum pulang: ${pendingText}` : ''
                        }`
                      : hasPendingAssignOnly
                        ? `${person} · ${fmtDateLong(d)} · 0x kunjungan tercatat (Menunggu jam pulang Assign: ${pendingText})`
                        : `${person} · ${fmtDateLong(d)}${isToday ? ' (Hari H — belum dicatat)' : ''}`;

                    return (
                      <td
                        key={d}
                        className={`px-1 py-1.5 text-center ${
                          isToday ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                        }`}
                      >
                        <button
                          type="button"
                          title={tooltip}
                          aria-label={tooltip}
                          onClick={() => onSelectCell(person, d)}
                          className={`mx-auto flex h-8 w-8 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                            isSelected
                              ? 'ring-2 ring-blue-600 ring-offset-1 dark:ring-offset-slate-900'
                              : ''
                          } ${
                            visited
                              ? isToday
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-400 dark:hover:bg-emerald-950'
                                : 'bg-emerald-50/60 text-emerald-700/75 hover:bg-emerald-50 dark:bg-emerald-950/30 dark:text-emerald-400/75 dark:hover:bg-emerald-950/50'
                              : hasPendingAssignOnly
                                ? 'border border-amber-300 bg-amber-50/80 text-amber-700 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                : isToday
                                  ? 'border border-blue-200 bg-white text-slate-400 hover:bg-blue-50 hover:text-blue-700 dark:border-blue-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800'
                                  : 'bg-slate-100/70 text-slate-300 hover:bg-slate-200/70 hover:text-slate-500 dark:bg-slate-800/40 dark:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-400'
                          }`}
                        >
                          {visited ? (
                            count > 1 ? (
                              <span className="font-mono text-[11px] font-bold tabular-nums">
                                {count}x
                              </span>
                            ) : (
                              <Check className="h-4 w-4" />
                            )
                          ) : hasPendingAssignOnly ? (
                            <Clock className="h-3.5 w-3.5" />
                          ) : (
                            <Minus className="h-3 w-3" />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Users className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Riwayat & Detail Kunjungan Tim 1 Divisi · {config.label}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Daftar kunjungan seluruh rekan satu divisi pada periode terpilih ({divisionVisitItems.length}{' '}
                catatan)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="team-visit-pic-filter" className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Filter PIC:
            </label>
            <select
              id="team-visit-pic-filter"
              value={teamPicFilter}
              onChange={(e) => setTeamPicFilter(e.target.value)}
              className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="ALL">Semua Rekan Divisi ({personList.length} PIC)</option>
              {personList.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>

        {divisionVisitItems.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada catatan kunjungan rekan satu divisi pada rentang tanggal yang dipilih.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <th className="px-5 py-3">Tanggal</th>
                  <th className="px-4 py-3">Nama PIC</th>
                  <th className="px-4 py-3">Outlet</th>
                  <th className="px-4 py-3">Jam Pergi – Pulang</th>
                  <th className="px-4 py-3">Sumber & Status</th>
                  <th className="px-4 py-3">Keterangan</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {divisionVisitItems.map(({ key, day, person, entry, isAssign, isCounted }) => {
                  const hasReturn = Boolean((entry.t || '').trim());
                  return (
                    <tr
                      key={key}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                    >
                      <td className="px-5 py-3 font-mono text-slate-700 tabular-nums dark:text-slate-300">
                        {fmtDateLong(day)}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100">
                        {person}
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-slate-100">
                        {entry.outlet || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 tabular-nums dark:text-slate-300">
                        {entry.f || '?'} WIB
                        {hasReturn ? (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {' '}
                            → {entry.t} WIB
                          </span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400">
                            {' '}
                            (belum pulang)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {isAssign ? (
                          isCounted ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Assign Admin · Selesai (+1)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              <Clock className="h-3 w-3" />
                              Assign Admin · Menunggu Pulang (0)
                            </span>
                          )
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Manual (+1)
                          </span>
                        )}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-slate-600 dark:text-slate-300" title={entry.n}>
                        {entry.n || '—'}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectCell(person, day)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <Eye className="h-3 w-3" />
                          <span>Lihat</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
