import {
  CalendarEvent,
  InputLogEntry,
  LeaveRequest,
  OperationalRoleId,
  OutletStoreState,
  RoleConfig,
  SavedRecord,
} from '../types/outlet';
import {
  buildDataset,
  classifyAgingBucket,
  classifyWibInputWindow,
  isBackwardDateEdit,
} from './exportDataset';
import {
  DAY_ADJUSTMENT_TYPE_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  buildMonthsWorkingDays,
  calcRecap,
  calcTask,
  calcVisitLeaderboard,
  diffWorkingDays,
  escapeCsvCell,
  expandCalendarEventsForRange,
  fmtDate,
  fmtDateLong,
  fmtDateTimeWithSeconds,
  fmtMonth,
  fmtWeek,
  formatTaskScheduleLabel,
  getActiveTasksForDay,
  getAdjustmentForPersonDay,
  getEffectiveAssignResponse,
  getOrderedRoleIds,
  getPeopleMap,
  getPersonList,
  getRoleDisplayLabel,
  getSelectableMonths,
  getCountableVisitEntries,
  getTaskInputType,
  getTaskTolerance,
  isSunday,
  isTaskActiveOnDay,
  parseUtcDate,
  toIsoUtc,
  toWibIsoDate,
  toWibTimeString,
} from './outletLogic';

export type ExportPeriod = 'harian' | 'mingguan' | 'bulanan';

export type ReportStatusFilter = 'ALL' | 'UPDATE' | 'PENDING' | 'BLANK';

export type ExportReportId =
  | 'harian_operasional'
  | 'harian_pic_summary'
  | 'harian_backfill_rapel'
  | 'harian_audit_log'
  | 'mingguan_outlet_health'
  | 'mingguan_visit'
  | 'bulanan_kpi'
  | 'bulanan_all_tasks'
  | 'bulanan_matrix_kalender'
  | 'bulanan_sla_task'
  | 'bulanan_visit_category'
  | 'bulanan_cuti_adjustment'
  | 'bulanan_assign_realisasi'
  | 'bulanan_saved_records'
  | 'analitik_aging_mttr'
  | 'analitik_disiplin_input'
  | 'analitik_cakupan_kunjungan'
  | 'audit_rekonsiliasi_anomali';

export interface ExportReportOption {
  id: ExportReportId;
  period: ExportPeriod;
  label: string;
  description: string;
  supportsStatusFilter: boolean;
  supportsBlankFilter?: boolean;
  supportsFlexiblePeriod?: boolean;
}

export const EXPORT_REPORT_OPTIONS: ExportReportOption[] = [
  {
    id: 'harian_operasional',
    period: 'harian',
    label: 'Status Operasional & Aging Tugas Harian (Terpadu)',
    description:
      'Laporan harian terpadu (Pending, Belum Input Murni/Blank & Update Lengkap) beserta Streak Pending, Kategori Aging, Sumber Jam WIB & Kunjungan PIC.',
    supportsStatusFilter: true,
    supportsBlankFilter: true,
  },
  {
    id: 'harian_pic_summary',
    period: 'harian',
    label: 'Ringkasan Kepatuhan & Jam Input PIC Harian',
    description:
      'Rekap outlet lengkap, tugas update/pending, jam input pertama & terakhir WIB, indeks beban kerja, dan kunjungan tiap PIC per hari.',
    supportsStatusFilter: false,
  },
  {
    id: 'harian_backfill_rapel',
    period: 'harian',
    label: 'Audit Input Rapel (Backfill & Zona Jam WIB)',
    description:
      'Daftar tugas yang diinput menyusul (rapel/backfill) lengkap dengan jam & zona jam kerja WIB serta jeda hari kerja.',
    supportsStatusFilter: true,
  },
  {
    id: 'harian_audit_log',
    period: 'harian',
    label: 'Audit Log Aktivitas, Revisi & Jam Kerja WIB',
    description:
      'Riwayat penginputan terstruktur per item: kode tugas, aksi, revisi ke-N, nilai lama → baru, deteksi mundur tanggal, zona jam WIB & flag Cuti/Off.',
    supportsStatusFilter: false,
  },
  {
    id: 'mingguan_outlet_health',
    period: 'mingguan',
    label: 'Skor Kesehatan & Kepatuhan Outlet Mingguan',
    description:
      'Ringkasan kesehatan per outlet: % kepatuhan, total pending, rata-rata (+/-), kunjungan, dan status risiko.',
    supportsStatusFilter: true,
  },
  {
    id: 'mingguan_visit',
    period: 'mingguan',
    label: 'Rekap Kunjungan Lapangan (Jam & Durasi)',
    description:
      'Detail kunjungan lapangan lengkap dengan outlet, jam mulai–selesai, durasi, dan kategori.',
    supportsStatusFilter: false,
  },
  {
    id: 'bulanan_kpi',
    period: 'bulanan',
    label: 'Scorecard KPI, Beban Kerja & Tren PIC (Mingguan / Bulanan)',
    description:
      'Scorecard & Leaderboard PIC gabungan: Ranking, Hari Efektif, Porsi Beban (%), KPI Tertimbang Beban, MTTR, % Input Hari-H, Δ Tren Periode Lalu & Kunjungan.',
    supportsStatusFilter: false,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'bulanan_matrix_kalender',
    period: 'bulanan',
    label: 'Matriks Status Kalender (Mingguan / Bulanan / Range)',
    description:
      'Tabel matriks status harian per outlet × tugas untuk periode Minggu, Bulan, atau Range Tanggal terpilih.',
    supportsStatusFilter: true,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'bulanan_all_tasks',
    period: 'bulanan',
    label: 'Rekap Semua Tugas (All Tasks per Outlet)',
    description:
      'Seluruh tugas dalam 1 tabel per outlet dengan rata-rata (+/-) dan total hari pending tiap tugas.',
    supportsStatusFilter: true,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'bulanan_sla_task',
    period: 'bulanan',
    label: 'Analisis SLA & Bottleneck per Jenis Tugas',
    description:
      'Evaluasi tingkat kepatuhan (% SLA), rata-rata keterlambatan, jumlah rapel, dan top outlet pending per tugas.',
    supportsStatusFilter: false,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'bulanan_visit_category',
    period: 'bulanan',
    label: 'Frekuensi Kunjungan (Outlet × Kategori)',
    description:
      'Jumlah kunjungan per outlet dipecah per kategori (Stock Opname, Asset, Discrepancy, Inventory, Meeting, Custom).',
    supportsStatusFilter: false,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'bulanan_cuti_adjustment',
    period: 'bulanan',
    label: 'Rekap Cuti/Off, Izin, Sakit & Adjustment Hari Kerja',
    description:
      'Daftar pengajuan Cuti/Off dan Adjustment Hari Kerja beserta status approval, approver, dan pengurang hari efektif KPI.',
    supportsStatusFilter: false,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'bulanan_assign_realisasi',
    period: 'bulanan',
    label: 'Audit Penugasan (Assign Kalender) vs Realisasi Kunjungan',
    description:
      'Evaluasi kepatuhan penugasan kalender (Assign PIC & Divisi), jam berangkat–pulang, alasan batal, dan sinkronisasi Kunjungan.',
    supportsStatusFilter: true,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'bulanan_saved_records',
    period: 'bulanan',
    label: 'Rekap Dokumen Update Daily (Kode Referensi SA/GL)',
    description:
      'Daftar seluruh dokumen Update Daily tersimpan beserta nomor referensi atomik SA/GL, PIC, outlet, dan ringkasan item.',
    supportsStatusFilter: false,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'analitik_aging_mttr',
    period: 'bulanan',
    label: 'Analisis Aging Tunggakan & MTTR Penyelesaian (Outlet × Tugas)',
    description:
      'Sebaran umur tunggakan (1 Hari, 2-3 Hari, 4-6 Hari, >=7 Hari Kritis), streak berjalan, max streak, dan Mean Time To Resolve (MTTR) per outlet & tugas.',
    supportsStatusFilter: true,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'analitik_disiplin_input',
    period: 'bulanan',
    label: 'Indeks Disiplin Input, Jam Kerja WIB & Revisi PIC',
    description:
      'Pola jam kerja penginputan WIB (Pagi/Siang/Sore/Luar Jam), % input hari-H vs rapel, frekuensi revisi berulang, dan deteksi mundur tanggal update per PIC.',
    supportsStatusFilter: false,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'analitik_cakupan_kunjungan',
    period: 'bulanan',
    label: 'Cakupan Kunjungan, Blind-Spot & Dampak H-1 vs H+1 Outlet',
    description:
      'Deteksi outlet Blind-Spot (0 kunjungan), hari kerja sejak kunjungan terakhir, rasio menit kunjungan per pending, dampak H-1 vs H+1 pasca kunjungan & tren kepatuhan.',
    supportsStatusFilter: true,
    supportsFlexiblePeriod: true,
  },
  {
    id: 'audit_rekonsiliasi_anomali',
    period: 'bulanan',
    label: 'Audit Rekonsiliasi Silang & Anomali Kepatuhan',
    description:
      'Deteksi otomatis anomali silang: Assign selesai tanpa Kunjungan, Assign lewat tanggal belum lapor pulang, jam kunjungan bentrok, input saat Cuti/Off & mundur tanggal.',
    supportsStatusFilter: false,
    supportsFlexiblePeriod: true,
  },
];

export interface WeekRangeOption {
  key: string;
  label: string;
  days: string[];
  startDay: string;
  endDay: string;
}

export interface MonthRangeOption {
  key: string;
  label: string;
  days: string[];
}

export interface PreviewRow {
  key: string;
  status?: 'UPDATE' | 'PENDING';
  isBlank?: boolean;
  cells: Array<string | number>;
}

export interface ExportReportResult {
  columns: string[];
  rows: PreviewRow[];
  filename: string;
  subtitle: string;
}

const VISIT_CATEGORY_LIST = [
  'Stock Opname',
  'Pengecekkan Asset',
  'Pengecekkan Discrepancy',
  'Pengecekkan Inventory',
  'Meeting',
] as const;

export function classifyVisitCategory(rawNote: string): string {
  const clean = rawNote.trim();
  const upper = clean.toUpperCase();
  for (const cat of VISIT_CATEGORY_LIST) {
    const catUpper = cat.toUpperCase();
    if (upper === catUpper || upper.startsWith(`${catUpper} — `) || upper.startsWith(`${catUpper} - `)) {
      return cat;
    }
  }
  return 'Custom / Lainnya';
}

function calcDurationText(fromTime: string, toTime: string): string {
  if (!fromTime || !toTime) return '-';
  const [fh, fm] = fromTime.split(':').map(Number);
  const [th, tm] = toTime.split(':').map(Number);
  if ([fh, fm, th, tm].some((n) => Number.isNaN(n))) return '-';
  const diff = th * 60 + tm - (fh * 60 + fm);
  if (diff <= 0) return '-';
  const hours = Math.floor(diff / 60);
  const mins = diff % 60;
  if (hours > 0 && mins > 0) return `${hours}j ${mins}m`;
  if (hours > 0) return `${hours} jam`;
  return `${mins} mnt`;
}

function getMondayKey(isoStr: string): string {
  const d = parseUtcDate(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const dayOfWeek = d.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  d.setUTCDate(d.getUTCDate() + diffToMon);
  return toIsoUtc(d);
}

export function buildWeekOptions(days: string[]): WeekRangeOption[] {
  const map = new Map<string, string[]>();
  for (const d of days) {
    if (isSunday(d)) continue;
    const monKey = getMondayKey(d);
    const arr = map.get(monKey) || [];
    arr.push(d);
    map.set(monKey, arr);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, weekDays], idx) => {
      const startDay = weekDays[0];
      const endDay = weekDays[weekDays.length - 1];
      return {
        key,
        days: weekDays,
        startDay,
        endDay,
        label: `Minggu ${idx + 1} (${fmtDate(startDay)} – ${fmtDateLong(endDay)})`,
      };
    });
}

export function buildMonthOptions(days: string[]): MonthRangeOption[] {
  const map = new Map<string, string[]>();
  for (const d of days) {
    if (isSunday(d)) continue;
    const monthKey = d.slice(0, 7);
    const arr = map.get(monthKey) || [];
    arr.push(d);
    map.set(monthKey, arr);
  }
  const monthItems: MonthRangeOption[] = Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, mDays]) => ({
      key,
      label: fmtMonth(`${key}-01`),
      days: mDays,
    }));

  if (days.length > 0) {
    monthItems.push({
      key: 'ALL',
      label: `Semua Periode (${fmtDate(days[0])} – ${fmtDateLong(days[days.length - 1])})`,
      days: days.filter((d) => !isSunday(d)),
    });
  }
  return monthItems;
}

export interface BuildExportReportParams {
  reportId: ExportReportId;
  roleFilter: 'ALL' | OperationalRoleId;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  allWorkspaces: Record<OperationalRoleId, OutletStoreState>;
  inputLogs: InputLogEntry[];
  leaveRequests?: LeaveRequest[];
  calendarEvents?: CalendarEvent[];
  savedRecords?: SavedRecord[];
  availableDays?: string[];
  today: string;
  targetDay: string;
  dateMode?: 'single' | 'range' | 'week' | 'month';
  rangeFrom?: string;
  rangeTo?: string;
  weekOption?: WeekRangeOption;
  monthOption?: MonthRangeOption;
  picFilter: string;
  outletFilter: string;
  statusFilter: ReportStatusFilter;
  searchQuery: string;
}

function getRoleTargetIds(
  roleFilter: 'ALL' | OperationalRoleId,
  roleConfigs?: Partial<Record<OperationalRoleId, RoleConfig>>
): OperationalRoleId[] {
  return roleFilter === 'ALL' ? getOrderedRoleIds(roleConfigs) : [roleFilter];
}

function applyRowFilters(
  rows: PreviewRow[],
  statusFilter: ReportStatusFilter,
  supportsStatusFilter: boolean,
  searchQuery: string
): PreviewRow[] {
  const q = searchQuery.trim().toLowerCase();
  return rows.filter((row) => {
    if (supportsStatusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'BLANK') {
        if (!row.isBlank) return false;
      } else if (row.status && row.status !== statusFilter) {
        return false;
      }
    }
    if (q) {
      const joined = row.cells.map((c) => String(c ?? '')).join(' ').toLowerCase();
      if (!joined.includes(q)) return false;
    }
    return true;
  });
}

function formatAgingLabel(bucket: string): string {
  switch (bucket) {
    case '0_UPDATE':
      return '0 - Update';
    case '1_HARI':
      return '1 Hari';
    case '2_3_HARI':
      return '2–3 Hari';
    case '4_6_HARI':
      return '4–6 Hari (Waspada)';
    case '7_PLUS_KRITIS':
      return '>=7 Hari (KRITIS)';
    default:
      return bucket;
  }
}

function formatWibWindowLabel(win: string): string {
  switch (win) {
    case 'PAGI_08_11':
      return 'Pagi (08:00–10:59)';
    case 'SIANG_11_15':
      return 'Siang (11:00–14:59)';
    case 'SORE_15_18':
      return 'Sore (15:00–18:00)';
    case 'LUAR_JAM_KERJA':
      return 'Luar Jam Kerja';
    default:
      return '-';
  }
}

export function buildExportReport(params: BuildExportReportParams): ExportReportResult {
  const {
    reportId,
    roleFilter,
    roleConfigs,
    allWorkspaces,
    inputLogs,
    leaveRequests = [],
    calendarEvents = [],
    savedRecords = [],
    availableDays,
    today,
    targetDay,
    dateMode = 'single',
    rangeFrom,
    rangeTo,
    weekOption,
    monthOption,
    picFilter,
    outletFilter,
    statusFilter,
    searchQuery,
  } = params;

  const calendarDays =
    availableDays && availableDays.length > 0
      ? availableDays
      : buildMonthsWorkingDays(getSelectableMonths(today));
  const meta = EXPORT_REPORT_OPTIONS.find((o) => o.id === reportId) || EXPORT_REPORT_OPTIONS[0];
  const targetRoleIds = getRoleTargetIds(roleFilter, roleConfigs);
  const roleSlug = roleFilter === 'ALL' ? 'semua-role' : roleFilter;

  const hasCustomRange = dateMode === 'range' && Boolean(rangeFrom || rangeTo);
  const useWeekScope =
    !hasCustomRange &&
    (dateMode === 'week' || (!monthOption && Boolean(weekOption))) &&
    Boolean(weekOption);

  const rawFrom = (rangeFrom || rangeTo || targetDay).trim();
  const rawTo = (rangeTo || rangeFrom || targetDay).trim();
  const effRangeFrom = rawFrom <= rawTo ? rawFrom : rawTo;
  const effRangeTo = rawFrom <= rawTo ? rawTo : rawFrom;

  const harianDays = hasCustomRange
    ? calendarDays.filter((d) => !isSunday(d) && d >= effRangeFrom && d <= effRangeTo)
    : targetDay
      ? [targetDay]
      : [];
  const harianLabel = hasCustomRange
    ? `${fmtDate(effRangeFrom)} – ${fmtDateLong(effRangeTo)}`
    : fmtDateLong(targetDay);
  const harianFileSlug = hasCustomRange ? `${effRangeFrom}_sd_${effRangeTo}` : targetDay;

  // Unified flexible period resolver for Mingguan / Bulanan / Custom Range reports
  const periodDays = hasCustomRange
    ? calendarDays.filter((d) => !isSunday(d) && d >= effRangeFrom && d <= effRangeTo)
    : useWeekScope
      ? weekOption?.days || []
      : monthOption?.days || [];
  const periodLabel = hasCustomRange
    ? harianLabel
    : useWeekScope
      ? weekOption?.label || '-'
      : monthOption?.label || '-';
  const periodFileSlug = hasCustomRange
    ? harianFileSlug
    : useWeekScope
      ? `minggu_${weekOption?.startDay || today}`
      : monthOption?.key || today;

  let columns: string[] = [];
  let rawRows: PreviewRow[] = [];
  let filename = `${reportId}-${roleSlug}-${today}.xlsx`;
  let subtitle = '';

  if (reportId === 'harian_operasional') {
    columns = [
      'Role',
      'Tanggal Kerja',
      'PIC',
      'Outlet',
      'Tugas',
      'Status Tugas',
      'Tgl Update',
      'Target Rumus',
      'Selisih (+/-)',
      'Streak Pending (Hari)',
      'Kategori Aging',
      'Sumber & Jam WIB',
      'Zona Jam WIB',
      'Kunjungan PIC',
      'Keterangan',
    ];
    subtitle = `Status Operasional & Aging Harian · ${harianLabel}`;
    filename = `operasional-harian-${roleSlug}-${harianFileSlug}.xlsx`;

    for (const dayItem of harianDays) {
      const daysUpToCurrent = calendarDays.filter((d) => !isSunday(d) && d <= dayItem);
      for (const rId of targetRoleIds) {
        const cfg = roleConfigs[rId];
        const ws = allWorkspaces[rId];
        const rDays = calendarDays;
        if (!rDays.includes(dayItem)) continue;

        for (const { code: outlet, person } of cfg.outlets) {
          if (picFilter !== 'ALL' && person !== picFilter) continue;
          if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;
          const dayAdj = getAdjustmentForPersonDay(cfg.dayAdjustments, person, dayItem);
          if (dayAdj && (statusFilter === 'PENDING' || statusFilter === 'BLANK')) continue;

          const v = ws.visit[`${person}|${dayItem}`];
          const countableVisits = getCountableVisitEntries(v);
          const visitInfo =
            countableVisits.length > 0 ? `YA (${countableVisits.length}x)` : 'TIDAK';

          for (const t of getActiveTasksForDay(cfg.tasks, dayItem)) {
            if (dayAdj) {
              rawRows.push({
                key: `${dayItem}|${rId}|${outlet}|${t.key}`,
                status: 'UPDATE',
                isBlank: false,
                cells: [
                  cfg.label,
                  fmtDateLong(dayItem),
                  person,
                  outlet,
                  t.label,
                  DAY_ADJUSTMENT_TYPE_LABELS[dayAdj.type],
                  '—',
                  '—',
                  '0',
                  0,
                  '0 - Update',
                  DAY_ADJUSTMENT_TYPE_LABELS[dayAdj.type],
                  '-',
                  visitInfo,
                  dayAdj.note || '-',
                ],
              });
              continue;
            }

            const c = calcTask(ws, rDays, cfg.tasks, outlet, dayItem, t.key, today);

            let streak = 0;
            if (c.pend) {
              for (const d of daysUpToCurrent) {
                if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) continue;
                if (!isTaskActiveOnDay(t, d)) continue;
                const check = calcTask(ws, rDays, cfg.tasks, outlet, d, t.key, today);
                streak = check.pend ? streak + 1 : 0;
              }
            }

            const inputType = getTaskInputType(t);
            const displayD = c.d
              ? inputType === 'month'
                ? fmtMonth(c.d)
                : inputType === 'week'
                  ? fmtWeek(c.d)
                  : fmtDateLong(c.d)
              : 'Belum diinput';
            const rumusLabel =
              inputType === 'month'
                ? fmtMonth(c.rumus)
                : inputType === 'week'
                  ? c.rumus
                    ? fmtWeek(c.rumus)
                    : '—'
                  : c.rumus
                    ? fmtDateLong(c.rumus)
                    : '—';
            const signedPm = !c.d ? '—' : c.pm > 0 ? `+${c.pm}` : `${c.pm}`;
            const tsFormatted = c.ts ? fmtDateTimeWithSeconds(c.ts) : '';
            const tsTimeWib = c.source === 'own' && c.ts ? toWibTimeString(c.ts) : '';
            const wibWindow = tsTimeWib
              ? formatWibWindowLabel(classifyWibInputWindow(tsTimeWib))
              : '-';

            const sourceLabel =
              c.source === 'own'
                ? tsFormatted
                  ? `Diinput (${tsFormatted})`
                  : 'Diinput'
                : c.source === 'inherited' && c.sourceDay
                  ? `Ikut ${fmtDate(c.sourceDay)}${tsFormatted ? ` (${tsFormatted})` : ''}`
                  : 'Belum diinput';

            const statusDetail = !c.d ? 'BELUM INPUT (BLANK)' : c.pend ? 'PENDING' : 'UPDATE';
            const agingLabel = formatAgingLabel(classifyAgingBucket(c.pend, streak));

            rawRows.push({
              key: `${dayItem}|${rId}|${outlet}|${t.key}`,
              status: c.pend ? 'PENDING' : 'UPDATE',
              isBlank: !c.d,
              cells: [
                cfg.label,
                fmtDateLong(dayItem),
                person,
                outlet,
                t.label,
                statusDetail,
                displayD,
                rumusLabel,
                signedPm,
                streak,
                agingLabel,
                sourceLabel,
                wibWindow,
                visitInfo,
                c.n || '-',
              ],
            });
          }
        }
      }
    }
  } else if (reportId === 'harian_pic_summary') {
    columns = [
      'Role',
      'Tanggal Kerja',
      'PIC',
      'Jumlah Outlet',
      'Indeks Beban Kerja',
      'Outlet Lengkap',
      'Tugas Update',
      'Tugas Pending',
      'Kepatuhan (%)',
      'Input Pertama (WIB)',
      'Input Terakhir (WIB)',
      'Kunjungan Hari Ini',
      'Outlet Dikunjungi',
    ];
    subtitle = `Ringkasan PIC · ${harianLabel}`;
    filename = `ringkasan-pic-harian-${roleSlug}-${harianFileSlug}.xlsx`;

    for (const dayItem of harianDays) {
      for (const rId of targetRoleIds) {
        const cfg = roleConfigs[rId];
        const ws = allWorkspaces[rId];
        const rDays = calendarDays;
        if (!rDays.includes(dayItem)) continue;
        const peopleMap = getPeopleMap(cfg.outlets);
        const personList = getPersonList(cfg.outlets);
        const avgOutletsPerPic =
          personList.length > 0 ? cfg.outlets.length / personList.length : 1;

        for (const person of personList) {
          if (picFilter !== 'ALL' && person !== picFilter) continue;
          const outlets = (peopleMap[person] || []).filter(
            (o) => outletFilter === 'ALL' || o === outletFilter
          );
          if (outlets.length === 0) continue;
          const fullOutletCount = (peopleMap[person] || []).length;
          const workloadIdx =
            avgOutletsPerPic > 0 ? `${(fullOutletCount / avgOutletsPerPic).toFixed(2)}x` : '1.00x';

          const dayAdj = getAdjustmentForPersonDay(cfg.dayAdjustments, person, dayItem);
          if (dayAdj) {
            const v = ws.visit[`${person}|${dayItem}`];
            const visitEntries = getCountableVisitEntries(v);
            const visitedOutlets = Array.from(
              new Set(visitEntries.map((e) => e.outlet).filter(Boolean))
            ).join(', ');
            rawRows.push({
              key: `${dayItem}|${rId}|${person}`,
              status: 'UPDATE',
              cells: [
                cfg.label,
                fmtDateLong(dayItem),
                person,
                outlets.length,
                workloadIdx,
                0,
                0,
                0,
                DAY_ADJUSTMENT_TYPE_LABELS[dayAdj.type],
                '-',
                '-',
                visitEntries.length > 0 ? `${visitEntries.length}x` : '0x',
                visitedOutlets || '-',
              ],
            });
            continue;
          }

          const activeTasks = getActiveTasksForDay(cfg.tasks, dayItem);
          let completeOutlets = 0;
          let updatedTasks = 0;
          let pendingTasks = 0;
          const inputTimesWib: string[] = [];

          for (const outlet of outlets) {
            let outletPend = 0;
            for (const t of activeTasks) {
              const c = calcTask(ws, rDays, cfg.tasks, outlet, dayItem, t.key, today);
              if (c.pend) {
                pendingTasks++;
                outletPend++;
              } else {
                updatedTasks++;
              }
              if (c.source === 'own' && c.ts) {
                const tStr = toWibTimeString(c.ts);
                if (tStr) inputTimesWib.push(tStr);
              }
            }
            if (activeTasks.length > 0 && outletPend === 0) completeOutlets++;
          }

          for (const log of inputLogs) {
            if (
              log.roleId === rId &&
              log.day === dayItem &&
              log.pic.trim().toUpperCase() === person.trim().toUpperCase()
            ) {
              const tStr = toWibTimeString(log.clientTs);
              if (tStr) inputTimesWib.push(tStr);
            }
          }
          inputTimesWib.sort();

          const totalTasks = updatedTasks + pendingTasks;
          const pct = totalTasks > 0 ? Math.round((updatedTasks / totalTasks) * 100) : 0;

          const v = ws.visit[`${person}|${dayItem}`];
          const visitEntries = getCountableVisitEntries(v);
          const visitedOutlets = Array.from(
            new Set(visitEntries.map((e) => e.outlet).filter(Boolean))
          ).join(', ');

          rawRows.push({
            key: `${dayItem}|${rId}|${person}`,
            status: pendingTasks > 0 ? 'PENDING' : 'UPDATE',
            cells: [
              cfg.label,
              fmtDateLong(dayItem),
              person,
              outlets.length,
              workloadIdx,
              completeOutlets,
              updatedTasks,
              pendingTasks,
              `${pct}%`,
              inputTimesWib[0] || '-',
              inputTimesWib[inputTimesWib.length - 1] || '-',
              visitEntries.length > 0 ? `${visitEntries.length}x` : '0x',
              visitedOutlets || '-',
            ],
          });
        }
      }
    }
  } else if (reportId === 'harian_audit_log') {
    columns = [
      'Waktu Input (WIB)',
      'Zona Jam WIB',
      'Nama User',
      'Role Akun',
      'Workspace',
      'Tanggal Kerja',
      'PIC',
      'Outlet',
      'Kode Tugas',
      'Aksi',
      'Revisi Ke-',
      'Nilai Lama',
      'Nilai Baru',
      'Mundur Tanggal?',
      'Catatan Lama',
      'Catatan Baru',
      'Input Saat Cuti?',
      'Detail Penginputan',
    ];
    subtitle = `Audit Log Aktivitas & Revisi · ${harianLabel}`;
    filename = `audit-log-harian-${roleSlug}-${harianFileSlug}.xlsx`;

    // Precompute revision sequence chronologically across all matching workspace/outlet/day/task logs
    const chronoLogs = [...inputLogs].sort(
      (a, b) => a.clientTs.localeCompare(b.clientTs) || a.id.localeCompare(b.id)
    );
    const revMap = new Map<string, number>();
    const revByLogId = new Map<string, number>();
    for (const l of chronoLogs) {
      const rKey = `${l.roleId}|${l.outlet}|${l.day}|${l.taskKey || l.actionType}`;
      const nextRev = (revMap.get(rKey) || 0) + 1;
      revMap.set(rKey, nextRev);
      revByLogId.set(l.id, nextRev);
    }

    const isPersonalLeave = (roleId: OperationalRoleId, picName: string, isoDay: string): boolean => {
      if (!isoDay || !picName) return false;
      const cleanPic = picName.trim().toUpperCase();
      for (const lr of leaveRequests) {
        if (lr.status !== 'approved') continue;
        if (lr.requesterRole !== roleId) continue;
        const lrPic = (lr.requesterPic || lr.requesterName || '').trim().toUpperCase();
        if (lrPic === cleanPic && isoDay >= lr.dateFrom && isoDay <= lr.dateTo) return true;
      }
      const cfg = roleConfigs[roleId];
      for (const adj of cfg?.dayAdjustments || []) {
        if (adj.scope !== 'person') continue;
        if ((adj.pic || '').trim().toUpperCase() === cleanPic && isoDay >= adj.dateFrom && isoDay <= adj.dateTo) {
          return true;
        }
      }
      return false;
    };

    for (const log of inputLogs) {
      if (hasCustomRange) {
        if (log.day < effRangeFrom || log.day > effRangeTo) continue;
      } else if (log.day !== targetDay) {
        continue;
      }
      if (roleFilter !== 'ALL' && log.roleId !== roleFilter) continue;
      if (picFilter !== 'ALL' && log.pic !== picFilter) continue;
      if (outletFilter !== 'ALL') {
        const logOutlets = log.outlet.split(',').map((s) => s.trim());
        if (!logOutlets.includes(outletFilter)) continue;
      }

      const tglInputWib = toWibIsoDate(log.clientTs);
      const jamInputWib = toWibTimeString(log.clientTs);
      const zonaWib = formatWibWindowLabel(classifyWibInputWindow(jamInputWib));
      const revisiKe = revByLogId.get(log.id) || 1;
      const mundur = log.action === 'edit' && isBackwardDateEdit(log.prevDate, log.newDate);
      const saatCuti =
        log.userRole !== 'admin' &&
        (isPersonalLeave(log.roleId, log.pic, log.day) ||
          isPersonalLeave(log.roleId, log.pic, tglInputWib));
      const aksiLabel = log.action
        ? log.action.toUpperCase()
        : log.actionType === 'kunjungan'
          ? 'VISIT'
          : 'INPUT';

      rawRows.push({
        key: log.id,
        cells: [
          fmtDateTimeWithSeconds(log.clientTs) || log.clientTs,
          zonaWib,
          `${log.userName} (${log.userEmail})`,
          getRoleDisplayLabel(log.userRole, roleConfigs),
          log.roleLabel,
          fmtDateLong(log.day),
          log.pic || '-',
          log.outlet || '-',
          log.taskKey ? log.taskKey.toUpperCase() : log.actionType === 'kunjungan' ? 'KUNJUNGAN' : '-',
          aksiLabel,
          revisiKe,
          log.prevDate || '-',
          log.newDate || '-',
          mundur ? 'YA (MUNDUR)' : 'TIDAK',
          log.prevNote || '-',
          log.newNote || '-',
          saatCuti ? 'YA (SAAT CUTI/OFF)' : 'TIDAK',
          log.details,
        ],
      });
    }
  } else if (reportId === 'harian_backfill_rapel') {
    columns = [
      'Role',
      'Tanggal Kerja',
      'PIC',
      'Outlet',
      'Tugas',
      'Tgl Update Diisi',
      'Tgl Input (WIB)',
      'Jam Input (WIB)',
      'Zona Jam WIB',
      'Jeda Input (Hari Kerja)',
      'Penalti Backfill (Hari)',
      'Status Akhir',
      'Diinput Oleh',
      'Keterangan',
    ];
    subtitle = `Audit Input Rapel / Backfill · ${harianLabel}`;
    filename = `audit-backfill-rapel-${roleSlug}-${harianFileSlug}.xlsx`;

    for (const dayItem of harianDays) {
      for (const rId of targetRoleIds) {
        const cfg = roleConfigs[rId];
        const ws = allWorkspaces[rId];
        if (!calendarDays.includes(dayItem)) continue;

        for (const { code: outlet, person } of cfg.outlets) {
          if (picFilter !== 'ALL' && person !== picFilter) continue;
          if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

          for (const t of getActiveTasksForDay(cfg.tasks, dayItem)) {
            const c = calcTask(ws, calendarDays, cfg.tasks, outlet, dayItem, t.key, today);
            if (c.source !== 'own' || !c.ts) continue;
            const tsDateWib = toWibIsoDate(c.ts);
            const tsTimeWib = toWibTimeString(c.ts);
            const jedaHari =
              c.sourceDay && tsDateWib ? diffWorkingDays(tsDateWib, c.sourceDay) : 0;
            const backfillDays = c.backfillDays || 0;
            if (jedaHari <= 0 && backfillDays <= 0) continue;

            const inputType = getTaskInputType(t);
            const displayD = c.d
              ? inputType === 'month'
                ? fmtMonth(c.d)
                : inputType === 'week'
                  ? fmtWeek(c.d)
                  : fmtDateLong(c.d)
              : '-';

            rawRows.push({
              key: `${dayItem}|${rId}|${outlet}|${t.key}`,
              status: c.pend ? 'PENDING' : 'UPDATE',
              cells: [
                cfg.label,
                fmtDateLong(dayItem),
                person,
                outlet,
                t.label,
                displayD,
                tsDateWib ? fmtDateLong(tsDateWib) : '-',
                tsTimeWib || '-',
                formatWibWindowLabel(classifyWibInputWindow(tsTimeWib)),
                jedaHari,
                backfillDays,
                c.pend ? 'PENDING' : 'UPDATE',
                c.byAdmin ? 'ADMIN' : 'PIC / USER',
                c.n || '-',
              ],
            });
          }
        }
      }
    }
  } else if (reportId === 'mingguan_visit') {
    const wDays = hasCustomRange
      ? calendarDays.filter((d) => !isSunday(d) && d >= effRangeFrom && d <= effRangeTo)
      : weekOption?.days || [];
    const visitSub = hasCustomRange
      ? harianLabel
      : weekOption
        ? weekOption.label
        : 'Minggu tidak tersedia';
    columns = [
      'Role',
      'Tanggal Kerja',
      'PIC',
      'Outlet',
      'Dari Jam',
      'Ke Jam',
      'Durasi',
      'Kategori',
      'Keterangan Kunjungan',
    ];
    subtitle = visitSub;
    filename = `kunjungan-lapangan-${roleSlug}-${hasCustomRange ? harianFileSlug : weekOption?.startDay || today}.xlsx`;

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];
      const personList = getPersonList(cfg.outlets);

      for (const d of wDays) {
        for (const person of personList) {
          if (picFilter !== 'ALL' && person !== picFilter) continue;
          const v = ws.visit[`${person}|${d}`];
          const entries = getCountableVisitEntries(v);
          if (entries.length === 0) continue;
          entries.forEach((entry, idx) => {
            if (outletFilter !== 'ALL' && entry.outlet !== outletFilter) return;
            rawRows.push({
              key: `${rId}|${d}|${person}|${entry.id || idx}`,
              cells: [
                cfg.label,
                fmtDateLong(d),
                person,
                entry.outlet || '-',
                entry.f || '-',
                entry.t || '-',
                calcDurationText(entry.f, entry.t),
                classifyVisitCategory(entry.n || ''),
                entry.n || '-',
              ],
            });
          });
        }
      }
    }
  } else if (reportId === 'mingguan_outlet_health') {
    const wDays = hasCustomRange
      ? calendarDays.filter((d) => !isSunday(d) && d >= effRangeFrom && d <= effRangeTo)
      : weekOption?.days || [];
    const subLabel = hasCustomRange ? harianLabel : weekOption?.label || 'Minggu tidak tersedia';
    columns = [
      'Role',
      'Minggu / Periode',
      'Outlet',
      'PIC',
      'Total Slot Tugas',
      'Slot Update',
      'Slot Pending',
      'Slot Belum Input',
      'Kepatuhan (%)',
      'Rata-rata (+/-)',
      'Kunjungan ke Outlet',
      'Total Durasi Kunjungan',
      'Status Kesehatan',
    ];
    subtitle = subLabel;
    filename = `kesehatan-outlet-${roleSlug}-${hasCustomRange ? harianFileSlug : weekOption?.startDay || today}.xlsx`;

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];
      const activeWeekDays = wDays.filter((d) => calendarDays.includes(d) && d <= today);

      for (const { code: outlet, person } of cfg.outlets) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

        let totalSlots = 0;
        let upd = 0;
        let pend = 0;
        let blank = 0;
        let pmSum = 0;

        for (const d of activeWeekDays) {
          if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) continue;
          for (const t of getActiveTasksForDay(cfg.tasks, d)) {
            const c = calcTask(ws, calendarDays, cfg.tasks, outlet, d, t.key, today);
            totalSlots++;
            pmSum += c.pm;
            if (c.pend) pend++;
            else upd++;
            if (!c.d) blank++;
          }
        }

        let outletVisits = 0;
        let totalVisitMins = 0;
        for (const d of wDays) {
          const v = ws.visit[`${person}|${d}`];
          for (const entry of getCountableVisitEntries(v)) {
            if (entry.outlet === outlet) {
              outletVisits++;
              const [fh, fm] = (entry.f || '').split(':').map(Number);
              const [th, tm] = (entry.t || '').split(':').map(Number);
              if (![fh, fm, th, tm].some((n) => Number.isNaN(n))) {
                const diff = th * 60 + tm - (fh * 60 + fm);
                if (diff > 0) totalVisitMins += diff;
              }
            }
          }
        }

        const compliance = totalSlots > 0 ? Math.round((upd / totalSlots) * 100) : 100;
        const avgDelay = totalSlots > 0 ? pmSum / totalSlots : 0;
        const healthStatus =
          compliance >= 85 && blank === 0
            ? 'SEHAT'
            : compliance >= 60
              ? 'WASPADA'
              : 'KRITIS';

        rawRows.push({
          key: `${rId}|${outlet}`,
          status: pend > 0 ? 'PENDING' : 'UPDATE',
          isBlank: blank > 0,
          cells: [
            cfg.label,
            subLabel,
            outlet,
            person,
            totalSlots,
            upd,
            pend,
            blank,
            `${compliance}%`,
            avgDelay.toFixed(2),
            `${outletVisits}x`,
            `${totalVisitMins} mnt`,
            healthStatus,
          ],
        });
      }
    }
  } else if (reportId === 'bulanan_kpi') {
    const mDays = periodDays;
    columns = [
      'Ranking',
      'Role',
      'Periode',
      'PIC',
      'Jumlah Outlet',
      'Hari Kerja Efektif',
      'Hari Adjustment',
      'Porsi Beban (%)',
      'Total Update',
      'Total Pending',
      'Kepatuhan Tugas (%)',
      'KPI Tertimbang Beban',
      'Δ Kepatuhan (%)',
      'Tren Performa',
      'Rata-rata (+/-)',
      'MTTR Penyelesaian (Hari)',
      '% Input Hari-H',
      'Hari Kunjungan',
      'Total Kunjungan',
      'Porsi Kunjungan (%)',
      'Rincian Kategori Kunjungan',
    ];
    subtitle = `Scorecard KPI & Leaderboard PIC · ${periodLabel}`;
    filename = `scorecard-kpi-pic-${roleSlug}-${periodFileSlug}.xlsx`;

    const ds = buildDataset({
      roleFilter,
      roleConfigs,
      allWorkspaces,
      inputLogs,
      savedRecords,
      calendarEvents,
      leaveRequests,
      availableDays: calendarDays,
      today,
      dateFrom: mDays[0],
      dateTo: mDays[mDays.length - 1],
      picFilter,
      outletFilter,
    });
    const kpiRowMap = new Map<string, Record<string, string | number>>();
    for (const kr of ds.tables.fact_kpi_periode_pic.rows) {
      kpiRowMap.set(`${kr.role_id}|${kr.pic}`, kr);
    }

    const sortableRows: Array<{
      key: string;
      weightedKpi: number;
      compliance: number;
      avgDelay: number;
      cells: Array<string | number>;
    }> = [];

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];
      const rDays = calendarDays;
      const evalDays = mDays.filter((d) => rDays.includes(d) && d <= today);
      const peopleMap = getPeopleMap(cfg.outlets);
      const personList = getPersonList(cfg.outlets);
      const visitBoard = calcVisitLeaderboard(
        ws,
        mDays.length ? mDays : rDays,
        personList,
        today,
        mDays[0],
        mDays[mDays.length - 1],
        cfg.dayAdjustments
      );

      for (const person of personList) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        const outlets = (peopleMap[person] || []).filter(
          (o) => outletFilter === 'ALL' || o === outletFilter
        );
        if (outlets.length === 0) continue;

        let totalSlots = 0;
        let upd = 0;
        let pend = 0;
        let pmSum = 0;
        let personEffectiveDays = 0;
        let personAdjustedDays = 0;
        for (const d of evalDays) {
          if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) {
            personAdjustedDays++;
            continue;
          }
          personEffectiveDays++;
          const activeTasks = getActiveTasksForDay(cfg.tasks, d);
          for (const outlet of outlets) {
            for (const t of activeTasks) {
              const c = calcTask(ws, rDays, cfg.tasks, outlet, d, t.key, today);
              totalSlots++;
              pmSum += c.pm;
              if (c.pend) pend++;
              else upd++;
            }
          }
        }

        const compliance = totalSlots > 0 ? Math.round((upd / totalSlots) * 100) : 0;
        const avgDelay = totalSlots > 0 ? pmSum / totalSlots : 0;
        const visitStat = visitBoard.rows.find((r) => r.person === person);
        const kpiExtra = kpiRowMap.get(`${rId}|${person}`);

        const workloadShare = Number(kpiExtra?.workload_share_pct ?? 0);
        const weightedKpi = Number(kpiExtra?.workload_adjusted_kpi ?? compliance);
        const deltaPct = Number(kpiExtra?.delta_compliance_pct ?? 0);
        const trenLabel = String(kpiExtra?.tren_performa || 'AWAL_PERIODE');
        const mttrVal = Number(kpiExtra?.mttr_hari_kerja ?? 0);
        const sameDayPct = Number(kpiExtra?.same_day_input_pct ?? 0);

        const catCount: Record<string, number> = {};
        for (const d of mDays) {
          const v = ws.visit[`${person}|${d}`];
          for (const entry of getCountableVisitEntries(v)) {
            if (outletFilter !== 'ALL' && entry.outlet !== outletFilter) continue;
            const cat = classifyVisitCategory(entry.n);
            catCount[cat] = (catCount[cat] || 0) + 1;
          }
        }
        const catSummary =
          Object.entries(catCount)
            .sort((a, b) => b[1] - a[1])
            .map(([cat, cnt]) => `${cat}: ${cnt}x`)
            .join(', ') || '-';

        sortableRows.push({
          key: `${rId}|${person}`,
          weightedKpi,
          compliance,
          avgDelay,
          cells: [
            0,
            cfg.label,
            periodLabel,
            person,
            outlets.length,
            personEffectiveDays,
            personAdjustedDays,
            `${workloadShare.toFixed(1)}%`,
            upd,
            pend,
            `${compliance}%`,
            `${weightedKpi.toFixed(1)}`,
            deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`,
            trenLabel,
            avgDelay.toFixed(2),
            mttrVal > 0 ? `${mttrVal} hr` : '-',
            `${sameDayPct.toFixed(0)}%`,
            visitStat?.visitedCount || 0,
            `${visitStat?.totalVisits || 0}x`,
            `${Math.round((visitStat?.rate || 0) * 100)}%`,
            catSummary,
          ],
        });
      }
    }

    sortableRows.sort(
      (a, b) =>
        b.weightedKpi - a.weightedKpi || b.compliance - a.compliance || b.avgDelay - a.avgDelay
    );
    rawRows = sortableRows.map((item, idx) => {
      const cells = [...item.cells];
      cells[0] = idx + 1;
      return { key: item.key, cells };
    });
  } else if (reportId === 'bulanan_all_tasks') {
    const mDays = periodDays;
    const uptoDay =
      (hasCustomRange ? (effRangeTo > today ? today : effRangeTo) : undefined) ||
      mDays.filter((d) => d <= today).slice(-1)[0] ||
      mDays[mDays.length - 1] ||
      today;

    const taskList: Array<{ key: string; shortLabel: string }> = [];
    for (const rId of targetRoleIds) {
      for (const t of roleConfigs[rId].tasks) {
        if (!taskList.some((x) => x.key === t.key)) {
          taskList.push({ key: t.key, shortLabel: t.shortLabel || t.label });
        }
      }
    }

    columns = [
      'Role',
      'Periode',
      'PIC',
      'Outlet',
      ...taskList.map((t) => `${t.shortLabel} (Avg | Pend)`),
      'Total Hari Pending',
      'Rata-rata Keseluruhan',
    ];
    subtitle =
      hasCustomRange || useWeekScope
        ? `Rekap Semua Tugas · ${periodLabel}`
        : `Rekap Semua Tugas s.d. ${fmtDateLong(uptoDay)}`;
    filename = `rekap-semua-tugas-${roleSlug}-${periodFileSlug}.xlsx`;

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];
      const rDays = calendarDays;
      const scopedDays = rDays.filter((d) => mDays.includes(d));
      const daysToCalc = scopedDays.length > 0 ? scopedDays : rDays;
      const calcUpto =
        daysToCalc.filter((d) => d <= today).slice(-1)[0] || daysToCalc[daysToCalc.length - 1] || uptoDay;

      for (const { code: outlet, person } of cfg.outlets) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

        let totalPend = 0;
        let avgSum = 0;
        let taskCount = 0;

        const taskCells = taskList.map((tCol) => {
          const matchingTask = cfg.tasks.find((t) => t.key === tCol.key);
          if (!matchingTask) return '—';
          const recap = calcRecap(
            ws,
            rDays,
            cfg.tasks,
            outlet,
            person,
            matchingTask.key,
            calcUpto,
            today,
            hasCustomRange ? effRangeFrom : daysToCalc[0],
            cfg.dayAdjustments
          );
          if (recap.totalDays === 0) return '—';
          totalPend += recap.pend;
          avgSum += recap.avg;
          taskCount++;
          return `${recap.avg.toFixed(1)} | ${recap.pend} hr`;
        });

        const overallAvg = taskCount > 0 ? (avgSum / taskCount).toFixed(2) : '0.00';
        rawRows.push({
          key: `${rId}|${outlet}`,
          status: totalPend > 0 ? 'PENDING' : 'UPDATE',
          cells: [cfg.label, periodLabel, person, outlet, ...taskCells, totalPend, overallAvg],
        });
      }
    }
  } else if (reportId === 'bulanan_visit_category') {
    const mDays = periodDays;
    const buckets = [...VISIT_CATEGORY_LIST, 'Custom / Lainnya'];
    columns = ['Role', 'Periode', 'PIC', 'Outlet', ...buckets, 'Total Kunjungan'];
    subtitle = `Periode: ${periodLabel}`;
    filename = `kunjungan-per-kategori-${roleSlug}-${periodFileSlug}.xlsx`;

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];
      const rDays = calendarDays;
      const evalDays = mDays.length > 0 ? mDays : rDays;

      const knownOutletsByPerson = new Map<string, Set<string>>();
      for (const { code: outlet, person } of cfg.outlets) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

        if (!knownOutletsByPerson.has(person)) {
          knownOutletsByPerson.set(person, new Set());
        }
        knownOutletsByPerson.get(person)!.add(outlet);

        const counts: Record<string, number> = {};
        for (const b of buckets) counts[b] = 0;
        let totalVisits = 0;

        for (const d of evalDays) {
          const v = ws.visit[`${person}|${d}`];
          for (const entry of getCountableVisitEntries(v)) {
            if (entry.outlet === outlet) {
              const cat = classifyVisitCategory(entry.n);
              counts[cat] = (counts[cat] || 0) + 1;
              totalVisits++;
            }
          }
        }

        rawRows.push({
          key: `${rId}|${outlet}`,
          cells: [cfg.label, periodLabel, person, outlet, ...buckets.map((b) => counts[b]), totalVisits],
        });
      }

      // Catch visits with empty outlet ('') or outlet not listed in cfg.outlets so zero visits are silently dropped
      const personList = getPersonList(cfg.outlets);
      for (const person of personList) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        const knownSet = knownOutletsByPerson.get(person) || new Set<string>();
        const extraCountsByLabel = new Map<string, Record<string, number>>();
        for (const d of evalDays) {
          const v = ws.visit[`${person}|${d}`];
          for (const entry of getCountableVisitEntries(v)) {
            const rawOutlet = (entry.outlet || '').trim();
            if (rawOutlet && knownSet.has(rawOutlet)) continue;
            if (outletFilter !== 'ALL') {
              if (!rawOutlet || rawOutlet !== outletFilter) continue;
            }
            const label = rawOutlet || '(tanpa outlet)';
            let bucketCounts = extraCountsByLabel.get(label);
            if (!bucketCounts) {
              bucketCounts = {};
              for (const b of buckets) bucketCounts[b] = 0;
              extraCountsByLabel.set(label, bucketCounts);
            }
            const cat = classifyVisitCategory(entry.n);
            bucketCounts[cat] = (bucketCounts[cat] || 0) + 1;
          }
        }
        for (const [label, bucketCounts] of extraCountsByLabel.entries()) {
          const totalVisits = buckets.reduce((sum, b) => sum + (bucketCounts[b] || 0), 0);
          if (totalVisits > 0) {
            rawRows.push({
              key: `${rId}|${person}|${label}`,
              cells: [
                cfg.label,
                periodLabel,
                person,
                label,
                ...buckets.map((b) => bucketCounts[b] || 0),
                totalVisits,
              ],
            });
          }
        }
      }
    }
  } else if (reportId === 'bulanan_matrix_kalender') {
    const mDays = hasCustomRange
      ? periodDays
      : periodDays.filter((d) => d <= today);
    columns = [
      'Role',
      'PIC',
      'Outlet',
      'Tugas',
      ...mDays.map((d) => (mDays.length <= 7 ? fmtDate(d) : d.slice(5))),
      'Total Update',
      'Total Pending',
      'Kepatuhan (%)',
      'Avg (+/-)',
    ];
    subtitle = `Matriks Kalender (${mDays.length} Hari Kerja) · ${periodLabel}`;
    filename = `matriks-kalender-${roleSlug}-${periodFileSlug}.xlsx`;

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];

      for (const { code: outlet, person } of cfg.outlets) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

        for (const t of cfg.tasks) {
          let upd = 0;
          let pend = 0;
          let blank = 0;
          let pmSum = 0;
          let activeCount = 0;

          const dayCells = mDays.map((d) => {
            if (!calendarDays.includes(d) || !isTaskActiveOnDay(t, d)) return '—';
            const adj = getAdjustmentForPersonDay(cfg.dayAdjustments, person, d);
            if (adj) return 'CUTI/OFF';
            const c = calcTask(ws, calendarDays, cfg.tasks, outlet, d, t.key, today);
            activeCount++;
            pmSum += c.pm;
            if (c.pend) {
              pend++;
              if (!c.d) blank++;
              return c.d ? `P (${c.pm})` : 'BLANK';
            }
            upd++;
            return `OK (${c.pm >= 0 ? `+${c.pm}` : c.pm})`;
          });

          if (activeCount === 0) continue;
          const pct = Math.round((upd / activeCount) * 100);
          const avg = (pmSum / activeCount).toFixed(2);

          rawRows.push({
            key: `${rId}|${outlet}|${t.key}`,
            status: pend > 0 ? 'PENDING' : 'UPDATE',
            isBlank: blank > 0,
            cells: [
              cfg.label,
              person,
              outlet,
              t.shortLabel || t.label,
              ...dayCells,
              upd,
              pend,
              `${pct}%`,
              avg,
            ],
          });
        }
      }
    }
  } else if (reportId === 'bulanan_sla_task') {
    const mDays = hasCustomRange ? periodDays : periodDays.filter((d) => d <= today);
    columns = [
      'Role',
      'Periode',
      'Kode Tugas',
      'Nama Tugas',
      'Tipe Input',
      'Rumus & Toleransi',
      'Jadwal',
      'Total Observasi',
      'Total Update',
      'Total Pending',
      'Total Belum Input',
      '% SLA Terpenuhi',
      'Rata-rata (+/-)',
      'Total Rapel (Backfill)',
      'Top Outlet Pending',
    ];
    subtitle = `Analisis SLA per Jenis Tugas · ${periodLabel}`;
    filename = `analisis-sla-tugas-${roleSlug}-${periodFileSlug}.xlsx`;

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];
      const evalDays = mDays.filter((d) => calendarDays.includes(d) && d <= today);
      const scopedOutlets = cfg.outlets.filter(
        (o) =>
          (picFilter === 'ALL' || o.person === picFilter) &&
          (outletFilter === 'ALL' || o.code === outletFilter)
      );

      for (const t of cfg.tasks) {
        let totalObs = 0;
        let upd = 0;
        let pend = 0;
        let blank = 0;
        let backfillCount = 0;
        let pmSum = 0;
        const outletPendingMap = new Map<string, number>();

        for (const { code: outlet, person } of scopedOutlets) {
          for (const d of evalDays) {
            if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) continue;
            if (!isTaskActiveOnDay(t, d)) continue;
            const c = calcTask(ws, calendarDays, cfg.tasks, outlet, d, t.key, today);
            totalObs++;
            pmSum += c.pm;
            if (c.pend) {
              pend++;
              outletPendingMap.set(outlet, (outletPendingMap.get(outlet) || 0) + 1);
            } else {
              upd++;
            }
            if (!c.d) blank++;
            if ((c.backfillDays || 0) > 0) backfillCount++;
          }
        }

        const slaPct = totalObs > 0 ? Math.round((upd / totalObs) * 100) : 100;
        const avgPm = totalObs > 0 ? (pmSum / totalObs).toFixed(2) : '0.00';
        const topOutlets =
          Array.from(outletPendingMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([o, cnt]) => `${o} (${cnt}hr)`)
            .join(', ') || '-';

        rawRows.push({
          key: `${rId}|${t.key}`,
          status: pend > 0 ? 'PENDING' : 'UPDATE',
          cells: [
            cfg.label,
            periodLabel,
            t.key,
            t.label,
            getTaskInputType(t).toUpperCase(),
            `${t.formulaType} (Tol: ${getTaskTolerance(t)})`,
            formatTaskScheduleLabel(t),
            totalObs,
            upd,
            pend,
            blank,
            `${slaPct}%`,
            avgPm,
            backfillCount,
            topOutlets,
          ],
        });
      }
    }
  } else if (reportId === 'bulanan_cuti_adjustment') {
    const mDays = periodDays;
    const startBound = hasCustomRange ? effRangeFrom : mDays[0] || '';
    const endBound = hasCustomRange ? effRangeTo : mDays[mDays.length - 1] || '';

    columns = [
      'Sumber Data',
      'Divisi / Role',
      'PIC',
      'Jenis Cuti / Adjustment',
      'Dari Tanggal',
      'Sampai Tanggal',
      'Hari Kerja Terdampak',
      'Status Approval',
      'Mengurangi Hari Efektif KPI',
      'Disetujui / Direview Oleh',
      'Alasan / Keterangan',
    ];
    subtitle = `Rekap Cuti/Off & Adjustment Hari Kerja · ${periodLabel}`;
    filename = `rekap-cuti-adjustment-${roleSlug}-${periodFileSlug}.xlsx`;

    // 1. From LeaveRequests collection
    for (const lr of leaveRequests) {
      if (roleFilter !== 'ALL' && lr.requesterRole !== roleFilter) continue;
      const pic = (lr.requesterPic || lr.requesterName || '').trim().toUpperCase();
      if (picFilter !== 'ALL' && pic !== picFilter) continue;
      if (startBound && lr.dateTo < startBound) continue;
      if (endBound && lr.dateFrom > endBound) continue;

      rawRows.push({
        key: `lr_${lr.id}`,
        status: lr.status === 'approved' ? 'UPDATE' : 'PENDING',
        cells: [
          'PENGAJUAN CUTI/OFF',
          getRoleDisplayLabel(lr.requesterRole, roleConfigs),
          pic,
          LEAVE_TYPE_LABELS[lr.leaveType] || lr.leaveType,
          fmtDateLong(lr.dateFrom),
          fmtDateLong(lr.dateTo),
          lr.workingDaysCount,
          LEAVE_STATUS_LABELS[lr.status] || lr.status,
          lr.status === 'approved' ? `YA (-${lr.workingDaysCount} HARI)` : 'TIDAK (0 HARI)',
          lr.reviewedByName || lr.reviewedByEmail || '-',
          lr.reason || '-',
        ],
      });
    }

    // 2. From manual Master Day Adjustments (excluding auto-merged leave_ entries to avoid double listing)
    const seenManualAdj = new Set<string>();
    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      if (!cfg) continue;
      for (const adj of cfg.dayAdjustments || []) {
        if (adj.id.startsWith('leave_')) continue;
        const dedupKey = `${adj.type}|${adj.scope}|${adj.pic || 'ALL'}|${adj.dateFrom}|${adj.dateTo}`;
        if (seenManualAdj.has(dedupKey)) continue;
        if (picFilter !== 'ALL' && adj.scope === 'person' && adj.pic !== picFilter) continue;
        if (startBound && adj.dateTo < startBound) continue;
        if (endBound && adj.dateFrom > endBound) continue;
        seenManualAdj.add(dedupKey);

        const affectedDays = calendarDays.filter(
          (d) => !isSunday(d) && d >= adj.dateFrom && d <= adj.dateTo
        ).length;

        rawRows.push({
          key: `adj_${rId}_${adj.id}`,
          status: 'UPDATE',
          cells: [
            'MASTER ADJUSTMENT',
            roleFilter === 'ALL' ? 'SEMUA DIVISI' : cfg.label,
            adj.scope === 'person' ? adj.pic || '-' : 'SEMUA PIC',
            DAY_ADJUSTMENT_TYPE_LABELS[adj.type] || adj.type,
            fmtDateLong(adj.dateFrom),
            fmtDateLong(adj.dateTo),
            affectedDays,
            'AKTIF (MASTER)',
            `YA (-${affectedDays} HARI)`,
            'ADMIN',
            adj.note || '-',
          ],
        });
      }
    }
  } else if (reportId === 'bulanan_assign_realisasi') {
    const mDays = periodDays;
    const startBound = hasCustomRange ? effRangeFrom : mDays[0] || today;
    const endBound = hasCustomRange ? effRangeTo : mDays[mDays.length - 1] || today;

    columns = [
      'Tanggal Assign',
      'Jam Berangkat',
      'Target Scope',
      'Divisi',
      'PIC Tujuan',
      'Outlet Tujuan',
      'Judul Tugas',
      'Status Assign',
      'Jam Pulang',
      'Durasi',
      'Tercatat di Kunjungan',
      'Catatan / Alasan Batal',
      'Dibuat Oleh',
    ];
    subtitle = `Audit Penugasan Kalender vs Realisasi · ${periodLabel}`;
    filename = `audit-assign-realisasi-${roleSlug}-${periodFileSlug}.xlsx`;

    const expanded =
      startBound && endBound && startBound <= endBound
        ? expandCalendarEventsForRange(calendarEvents, startBound, endBound)
        : [];

    for (const occ of expanded) {
      const evt = occ.event;
      if (evt.eventType !== 'assign') continue;
      const d = occ.occurrenceDate;
      const scope = evt.assignScope || 'pic';
      const outlet = (evt.assignedOutlet || '').trim();
      if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

      if (scope === 'division') {
        const divRole = (evt.assignedDivision || evt.assignedRole || 'stock_accounting') as OperationalRoleId;
        if (roleFilter !== 'ALL' && divRole !== roleFilter) continue;
        const divCfg = roleConfigs[divRole];
        const divWs = allWorkspaces[divRole];
        const divPics = divCfg ? getPersonList(divCfg.outlets) : [];
        const targetPics = divPics.length > 0 ? divPics : ['(DIVISI)'];

        for (const pic of targetPics) {
          if (picFilter !== 'ALL' && pic !== picFilter) continue;
          const eff = getEffectiveAssignResponse(evt, pic, d);
          const v = divWs?.visit?.[`${pic}|${d}`];
          const entries = getCountableVisitEntries(v);
          const hasVisit =
            entries.length > 0
              ? outlet
                ? entries.some((e) => (e.outlet || '').toUpperCase() === outlet.toUpperCase())
                : true
              : false;
          const statusLabel =
            eff.status === 'completed'
              ? 'SELESAI'
              : eff.status === 'cancelled'
                ? 'BATAL PERGI'
                : 'BELUM PULANG (PENDING)';

          rawRows.push({
            key: `${evt.id}|${d}|${pic}`,
            status: eff.status === 'completed' ? 'UPDATE' : 'PENDING',
            cells: [
              fmtDateLong(d),
              evt.startTime,
              'ASSIGN DIVISI',
              divCfg?.label || divRole,
              pic,
              outlet || '-',
              evt.title,
              statusLabel,
              eff.returnTime || '-',
              calcDurationText(evt.startTime, eff.returnTime || ''),
              hasVisit ? 'YA' : 'BELUM',
              eff.cancelReason ? `[BATAL] ${eff.cancelReason}` : evt.notes || '-',
              evt.createdByName || evt.createdByEmail,
            ],
          });
        }
      } else {
        const assignRole = (evt.assignedRole || 'stock_accounting') as OperationalRoleId;
        if (roleFilter !== 'ALL' && assignRole !== roleFilter) continue;
        const pic = (evt.assignedPicUpper || evt.assignedPic || '').trim().toUpperCase();
        if (picFilter !== 'ALL' && pic !== picFilter) continue;
        const cfg = roleConfigs[assignRole];
        const ws = allWorkspaces[assignRole];
        const eff = getEffectiveAssignResponse(evt, pic, d);
        const v = pic ? ws?.visit?.[`${pic}|${d}`] : undefined;
        const entries = getCountableVisitEntries(v);
        const hasVisit =
          entries.length > 0
            ? outlet
              ? entries.some((e) => (e.outlet || '').toUpperCase() === outlet.toUpperCase())
              : true
            : false;
        const statusLabel =
          eff.status === 'completed'
            ? 'SELESAI'
            : eff.status === 'cancelled'
              ? 'BATAL PERGI'
              : 'BELUM PULANG (PENDING)';

        rawRows.push({
          key: `${evt.id}|${d}|${pic}`,
          status: eff.status === 'completed' ? 'UPDATE' : 'PENDING',
          cells: [
            fmtDateLong(d),
            evt.startTime,
            'ASSIGN PIC',
            cfg?.label || assignRole,
            pic || '-',
            outlet || '-',
            evt.title,
            statusLabel,
            eff.returnTime || '-',
            calcDurationText(evt.startTime, eff.returnTime || ''),
            hasVisit ? 'YA' : 'BELUM',
            eff.cancelReason ? `[BATAL] ${eff.cancelReason}` : evt.notes || '-',
            evt.createdByName || evt.createdByEmail,
          ],
        });
      }
    }
  } else if (reportId === 'bulanan_saved_records') {
    const mDays = periodDays;
    const startBound = hasCustomRange ? effRangeFrom : mDays[0] || '';
    const endBound = hasCustomRange ? effRangeTo : mDays[mDays.length - 1] || '';

    columns = [
      'Kode Referensi',
      'Prefix',
      'Periode YYMM',
      'Departemen',
      'Tanggal Kerja',
      'PIC',
      'Outlet',
      'Ringkasan Item',
      'Catatan Detail',
      'Dibuat Oleh',
      'Waktu Simpan (WIB)',
    ];
    subtitle = `Dokumen Update Daily Tersimpan · ${periodLabel}`;
    filename = `dokumen-update-daily-${roleSlug}-${periodFileSlug}.xlsx`;

    const sortedRecords = [...savedRecords].sort(
      (a, b) => b.date.localeCompare(a.date) || b.refCode.localeCompare(a.refCode)
    );
    for (const rec of sortedRecords) {
      if (roleFilter !== 'ALL' && rec.department !== roleFilter) continue;
      if (picFilter !== 'ALL' && rec.pic.toUpperCase() !== picFilter.toUpperCase()) continue;
      if (outletFilter !== 'ALL' && rec.outlet.toUpperCase() !== outletFilter.toUpperCase()) continue;
      if (startBound && rec.date < startBound) continue;
      if (endBound && rec.date > endBound) continue;

      rawRows.push({
        key: rec.id,
        status: 'UPDATE',
        cells: [
          rec.refCode,
          rec.prefix,
          rec.yymm,
          getRoleDisplayLabel(rec.department, roleConfigs),
          fmtDateLong(rec.date),
          rec.pic,
          rec.outlet,
          rec.summary || '-',
          rec.notes || '-',
          rec.createdByName || rec.createdByEmail,
          rec.updatedAtIso ? fmtDateTimeWithSeconds(rec.updatedAtIso) : '-',
        ],
      });
    }
  } else if (reportId === 'analitik_aging_mttr') {
    const mDays = periodDays;
    const evalDays = mDays.filter((d) => calendarDays.includes(d) && d <= today);
    const maxEval = evalDays[evalDays.length - 1] || today;
    const allDaysUpToMax = calendarDays.filter((d) => !isSunday(d) && d <= maxEval);
    const evalSet = new Set(evalDays);

    columns = [
      'Role',
      'Periode',
      'PIC',
      'Outlet',
      'Tugas',
      'Total Hari Aktif',
      'Hari Pending',
      'Hari Belum Input',
      'Streak Saat Ini',
      'Kategori Aging Saat Ini',
      'Max Streak Periode',
      'Episode Pending Selesai',
      'MTTR Penyelesaian (Hari Kerja)',
    ];
    subtitle = `Analisis Aging Tunggakan & MTTR · ${periodLabel}`;
    filename = `analisis-aging-mttr-${roleSlug}-${periodFileSlug}.xlsx`;

    for (const rId of targetRoleIds) {
      const cfg = roleConfigs[rId];
      const ws = allWorkspaces[rId];
      for (const { code: outlet, person } of cfg.outlets) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

        for (const t of cfg.tasks) {
          let streak = 0;
          let maxStreakInEval = 0;
          let currentStreakEnd = 0;
          let currentPendEnd = false;
          let currentBlankEnd = false;
          let activeInEval = 0;
          let pendInEval = 0;
          let blankInEval = 0;
          const resolvedDurations: number[] = [];

          for (const d of allDaysUpToMax) {
            if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) continue;
            if (!isTaskActiveOnDay(t, d)) continue;
            const c = calcTask(ws, calendarDays, cfg.tasks, outlet, d, t.key, today);
            if (c.pend) {
              streak++;
            } else {
              if (streak > 0 && evalSet.has(d)) {
                resolvedDurations.push(streak);
              }
              streak = 0;
            }
            if (evalSet.has(d)) {
              activeInEval++;
              if (c.pend) pendInEval++;
              if (!c.d) blankInEval++;
              if (streak > maxStreakInEval) maxStreakInEval = streak;
              currentStreakEnd = streak;
              currentPendEnd = c.pend;
              currentBlankEnd = !c.d;
            }
          }

          if (activeInEval === 0) continue;
          const mttr =
            resolvedDurations.length > 0
              ? Number(
                  (
                    resolvedDurations.reduce((s, x) => s + x, 0) / resolvedDurations.length
                  ).toFixed(2)
                )
              : 0;

          rawRows.push({
            key: `${rId}|${outlet}|${t.key}`,
            status: currentPendEnd || pendInEval > 0 ? 'PENDING' : 'UPDATE',
            isBlank: currentBlankEnd,
            cells: [
              cfg.label,
              periodLabel,
              person,
              outlet,
              t.label,
              activeInEval,
              pendInEval,
              blankInEval,
              currentStreakEnd,
              formatAgingLabel(classifyAgingBucket(currentPendEnd, currentStreakEnd)),
              maxStreakInEval,
              resolvedDurations.length,
              mttr > 0 ? `${mttr} hr` : '-',
            ],
          });
        }
      }
    }

    rawRows.sort(
      (a, b) =>
        Number(b.cells[8] || 0) - Number(a.cells[8] || 0) ||
        Number(b.cells[6] || 0) - Number(a.cells[6] || 0)
    );
  } else if (reportId === 'analitik_disiplin_input') {
    const mDays = periodDays;
    columns = [
      'Role',
      'Periode',
      'PIC',
      'Jumlah Outlet',
      'Total Slot Diinput',
      '% Input Hari-H (Tepat Hari)',
      '% Input Rapel (Backfill)',
      'Zona Jam Dominan (WIB)',
      'Input Pagi (08–11)',
      'Input Siang (11–15)',
      'Input Sore (15–18)',
      'Input Luar Jam Kerja',
      'Total Revisi Berulang',
      'Edit Mundur Tanggal',
      'Predikat Disiplin Input',
    ];
    subtitle = `Indeks Disiplin Input & Jam Kerja WIB · ${periodLabel}`;
    filename = `disiplin-input-pic-${roleSlug}-${periodFileSlug}.xlsx`;

    const ds = buildDataset({
      roleFilter,
      roleConfigs,
      allWorkspaces,
      inputLogs,
      savedRecords,
      calendarEvents,
      leaveRequests,
      availableDays: calendarDays,
      today,
      dateFrom: mDays[0],
      dateTo: mDays[mDays.length - 1],
      picFilter,
      outletFilter,
    });

    const winCountByPic = new Map<
      string,
      { ownTotal: number; pagi: number; siang: number; sore: number; luar: number }
    >();
    for (const tr of ds.tables.fact_task_harian.rows) {
      if (tr.sumber !== 'own') continue;
      const pKey = `${tr.role_id}|${tr.pic}`;
      const stat = winCountByPic.get(pKey) || {
        ownTotal: 0,
        pagi: 0,
        siang: 0,
        sore: 0,
        luar: 0,
      };
      stat.ownTotal++;
      const w = String(tr.input_window_wib || '');
      if (w === 'PAGI_08_11') stat.pagi++;
      else if (w === 'SIANG_11_15') stat.siang++;
      else if (w === 'SORE_15_18') stat.sore++;
      else if (w === 'LUAR_JAM_KERJA') stat.luar++;
      winCountByPic.set(pKey, stat);
    }

    for (const kr of ds.tables.fact_kpi_periode_pic.rows) {
      const pKey = `${kr.role_id}|${kr.pic}`;
      const wStat = winCountByPic.get(pKey) || {
        ownTotal: 0,
        pagi: 0,
        siang: 0,
        sore: 0,
        luar: 0,
      };
      const sameDayPct = Number(kr.same_day_input_pct || 0);
      const backfillPct = Number(kr.backfill_pct || 0);
      const mundurCnt = Number(kr.mundur_tanggal_count || 0);
      const predikat =
        wStat.ownTotal === 0
          ? 'BELUM ADA INPUT'
          : sameDayPct >= 80 && mundurCnt === 0
            ? 'DISIPLIN TINGGI'
            : sameDayPct >= 50
              ? 'CUKUP DISIPLIN'
              : 'DOMINAN RAPEL / EVALUASI';

      rawRows.push({
        key: pKey,
        cells: [
          kr.role_label,
          periodLabel,
          kr.pic,
          kr.jumlah_outlet,
          wStat.ownTotal,
          `${sameDayPct.toFixed(1)}%`,
          `${backfillPct.toFixed(1)}%`,
          formatWibWindowLabel(String(kr.jam_input_dominan || '')),
          wStat.pagi,
          wStat.siang,
          wStat.sore,
          wStat.luar,
          kr.total_revisi,
          mundurCnt,
          predikat,
        ],
      });
    }
  } else if (reportId === 'analitik_cakupan_kunjungan') {
    const mDays = periodDays;
    columns = [
      'Role',
      'Periode',
      'Outlet',
      'PIC',
      'Status Cakupan',
      'Jumlah Kunjungan',
      'Total Durasi (Menit)',
      'Kunjungan Terakhir',
      'Hari Kerja Sejak Kunjungan',
      'Slot Pending',
      'Rasio Menit / Slot Pending',
      'Dampak H-1 ke H+1 (Δ Pending)',
      'Kepatuhan (%)',
      'Δ Kepatuhan Periode Lalu (%)',
      'Aging Terparah',
      'MTTR Outlet (Hari)',
    ];
    subtitle = `Cakupan Kunjungan, Blind-Spot & Dampak H-1 vs H+1 · ${periodLabel}`;
    filename = `cakupan-dampak-kunjungan-${roleSlug}-${periodFileSlug}.xlsx`;

    const ds = buildDataset({
      roleFilter,
      roleConfigs,
      allWorkspaces,
      inputLogs,
      savedRecords,
      calendarEvents,
      leaveRequests,
      availableDays: calendarDays,
      today,
      dateFrom: mDays[0],
      dateTo: mDays[mDays.length - 1],
      picFilter,
      outletFilter,
    });

    const sortedCov = [...ds.tables.fact_cakupan_kunjungan_outlet.rows].sort(
      (a, b) =>
        Number(b.blind_spot_flag || 0) - Number(a.blind_spot_flag || 0) ||
        Number(b.slot_pending || 0) - Number(a.slot_pending || 0)
    );

    for (const cr of sortedCov) {
      const isBlindSpot = Number(cr.blind_spot_flag || 0) === 1;
      const pendCnt = Number(cr.slot_pending || 0);
      const deltaPct = Number(cr.delta_compliance_pct || 0);
      const h1Delta = Number(cr.dampak_h1_pending_delta || 0);
      const mttrVal = Number(cr.mttr_hari_kerja || 0);
      const lastVisit = String(cr.tgl_kunjungan_terakhir || '');

      rawRows.push({
        key: `${cr.role_id}|${cr.outlet}`,
        status: isBlindSpot || pendCnt > 0 ? 'PENDING' : 'UPDATE',
        cells: [
          cr.role_label,
          periodLabel,
          cr.outlet,
          cr.pic,
          isBlindSpot ? 'BLIND-SPOT (0 KUNJUNGAN)' : 'TERKUNJUNGI',
          `${cr.jumlah_kunjungan}x`,
          cr.total_durasi_menit,
          lastVisit ? fmtDateLong(lastVisit) : 'Belum pernah',
          cr.hari_sejak_kunjungan,
          pendCnt,
          cr.rasio_menit_per_pending,
          h1Delta > 0 ? `+${h1Delta}` : `${h1Delta}`,
          `${cr.compliance_pct}%`,
          deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`,
          formatAgingLabel(String(cr.aging_terparah || '0_UPDATE')),
          mttrVal > 0 ? `${mttrVal} hr` : '-',
        ],
      });
    }
  } else if (reportId === 'audit_rekonsiliasi_anomali') {
    const mDays = periodDays;
    columns = [
      'Tanggal Kejadian',
      'Tingkat Keparahan',
      'Jenis Anomali',
      'Divisi / Role',
      'PIC',
      'Outlet',
      'Referensi Tugas / Jam',
      'Detail Rekonsiliasi & Anomali',
    ];
    subtitle = `Audit Rekonsiliasi Silang & Anomali · ${periodLabel}`;
    filename = `audit-rekonsiliasi-anomali-${roleSlug}-${periodFileSlug}.xlsx`;

    const ds = buildDataset({
      roleFilter,
      roleConfigs,
      allWorkspaces,
      inputLogs,
      savedRecords,
      calendarEvents,
      leaveRequests,
      availableDays: calendarDays,
      today,
      dateFrom: mDays[0],
      dateTo: mDays[mDays.length - 1],
      picFilter,
      outletFilter,
    });

    for (const ar of ds.tables.fact_rekonsiliasi_anomali.rows) {
      const tgl = String(ar.tanggal || '');
      rawRows.push({
        key: String(ar.anomali_id),
        status: 'PENDING',
        cells: [
          tgl ? fmtDateLong(tgl) : '-',
          ar.tingkat_keparahan,
          ar.jenis_anomali,
          ar.role_label,
          ar.pic || '-',
          ar.outlet || '-',
          ar.referensi || '-',
          ar.detail_anomali,
        ],
      });
    }
  }

  const filteredRows = applyRowFilters(
    rawRows,
    statusFilter,
    meta.supportsStatusFilter,
    searchQuery
  );

  return {
    columns,
    rows: filteredRows,
    filename,
    subtitle,
  };
}

export function reportTableToCsv(
  columns: string[],
  rows: PreviewRow[],
  options?: { delimiter?: ',' | ';'; bom?: boolean }
): string {
  const delimiter = options?.delimiter || ',';
  const bom = options?.bom ?? true;
  const escape = (v: string | number) =>
    escapeCsvCell(v, {
      delimiter,
      decimalSeparator: delimiter === ';' ? ',' : '.',
    });
  const lines = [
    columns.map(escape).join(delimiter),
    ...rows.map((r) => r.cells.map(escape).join(delimiter)),
  ];
  const csv = lines.join('\n');
  return bom ? `\uFEFF${csv}` : csv;
}

export function reportTableToTsv(columns: string[], rows: PreviewRow[]): string {
  const clean = (v: string | number) =>
    String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  const header = columns.map(clean).join('\t');
  const body = rows.map((r) => r.cells.map(clean).join('\t'));
  return [header, ...body].join('\n');
}

export function reportTableToJson(
  columns: string[],
  rows: PreviewRow[],
  meta?: { reportId?: string; subtitle?: string }
): string {
  const objects = rows.map((r) => {
    const obj: Record<string, string | number> = {};
    columns.forEach((col, idx) => {
      obj[col] = r.cells[idx] ?? '';
    });
    return obj;
  });
  return JSON.stringify(
    {
      ...(meta || {}),
      generatedAtIso: new Date().toISOString(),
      rowCount: rows.length,
      columns,
      rows: objects,
    },
    null,
    2
  );
}
