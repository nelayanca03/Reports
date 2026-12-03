import {
  AccountProfile,
  CalendarEvent,
  InputLogEntry,
  LeaveRequest,
  OperationalRoleId,
  OutletStoreState,
  RoleConfig,
  SavedRecord,
} from '../types/outlet';
import { classifyVisitCategory } from './exportReports';
import {
  DAY_ADJUSTMENT_TYPE_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  buildMonthWorkingDays,
  buildMonthsWorkingDays,
  calcRecap,
  calcTask,
  diffWorkingDays,
  escapeCsvCell,
  expandCalendarEventsForRange,
  formatTaskScheduleLabel,
  getActiveTasksForDay,
  getAdjustmentForPersonDay,
  getEffectiveAssignResponse,
  getOrderedRoleIds,
  getPersonList,
  getRoleDisplayLabel,
  getSelectableMonths,
  getCountableVisitEntries,
  getTaskInputType,
  getTaskTolerance,
  getVisitEntries,
  isSunday,
  isTaskActiveOnDay,
  parseUtcDate,
  toWibIsoDate,
  toWibTimeString,
  weekStartIso,
} from './outletLogic';

export type DatasetTableId =
  | 'fact_task_harian'
  | 'fact_pic_harian'
  | 'fact_kpi_periode_pic'
  | 'fact_cakupan_kunjungan_outlet'
  | 'fact_rekonsiliasi_anomali'
  | 'fact_kunjungan'
  | 'fact_input_log'
  | 'fact_cuti_off'
  | 'fact_assign_kalender'
  | 'fact_saved_record'
  | 'dim_outlet'
  | 'dim_task'
  | 'dim_day_adjustment'
  | 'dim_kalender'
  | 'dim_akun';

export type DatasetCellValue = string | number;

export interface DatasetTable {
  id: DatasetTableId;
  label: string;
  group: 'fact' | 'dim';
  description: string;
  columns: string[];
  rows: Array<Record<string, DatasetCellValue>>;
}

export interface DatasetTableMeta {
  id: DatasetTableId;
  label: string;
  group: 'fact' | 'dim';
  description: string;
}

export const DATASET_TABLE_DEFINITIONS: DatasetTableMeta[] = [
  {
    id: 'fact_task_harian',
    label: 'fact_task_harian',
    group: 'fact',
    description:
      'Observasi harian per hari kerja × outlet × tugas (selisih, pending, streak, aging bucket, zona jam WIB, backfill).',
  },
  {
    id: 'fact_pic_harian',
    label: 'fact_pic_harian',
    group: 'fact',
    description:
      'Ringkasan harian per PIC: kepatuhan, jam input pertama/terakhir WIB, % input hari-H, revisi, beban kerja & kunjungan.',
  },
  {
    id: 'fact_kpi_periode_pic',
    label: 'fact_kpi_periode_pic',
    group: 'fact',
    description:
      'Evaluasi KPI PIC lengkap: MTTR penyelesaian pending, indeks disiplin input, rasio beban kerja (Workload KPI) & tren Δ periode lalu.',
  },
  {
    id: 'fact_cakupan_kunjungan_outlet',
    label: 'fact_cakupan_kunjungan_outlet',
    group: 'fact',
    description:
      'Cakupan & dampak kunjungan per outlet: Blind-Spot (0 kunjungan), hari sejak kunjungan terakhir, rasio menit/pending & dampak H-1 vs H+1.',
  },
  {
    id: 'fact_rekonsiliasi_anomali',
    label: 'fact_rekonsiliasi_anomali',
    group: 'fact',
    description:
      'Rekonsiliasi silang & deteksi anomali kepatuhan: Assign tanpa Kunjungan, jam kunjungan bentrok, input saat Cuti/Off & mundur tanggal.',
  },
  {
    id: 'fact_kunjungan',
    label: 'fact_kunjungan',
    group: 'fact',
    description:
      'Detail entri kunjungan lapangan per PIC & hari (outlet, jam mulai-selesai, durasi menit, kategori).',
  },
  {
    id: 'fact_input_log',
    label: 'fact_input_log',
    group: 'fact',
    description:
      'Audit log riwayat penginputan & revisi terstruktur per item (nilai_lama, nilai_baru, aksi, revisi_ke, mundur_tanggal, zona_jam_wib).',
  },
  {
    id: 'fact_cuti_off',
    label: 'fact_cuti_off',
    group: 'fact',
    description:
      'Data pengajuan Cuti, Off Day, Izin & Sakit lengkap dengan status approval, hari kerja, approver, dan dampak KPI.',
  },
  {
    id: 'fact_assign_kalender',
    label: 'fact_assign_kalender',
    group: 'fact',
    description:
      'Penugasan Assign Kalender (PIC & Divisi) lengkap dengan status realisasi, jam pulang, durasi, dan pencocokan Kunjungan.',
  },
  {
    id: 'fact_saved_record',
    label: 'fact_saved_record',
    group: 'fact',
    description: 'Data record tersimpan dengan nomor referensi atomik SA/GL.',
  },
  {
    id: 'dim_outlet',
    label: 'dim_outlet',
    group: 'dim',
    description: 'Tabel dimensi master outlet dan penugasan PIC per departemen.',
  },
  {
    id: 'dim_task',
    label: 'dim_task',
    group: 'dim',
    description: 'Tabel dimensi definisi tugas, tipe input, rumus, toleransi, dan dependensi.',
  },
  {
    id: 'dim_day_adjustment',
    label: 'dim_day_adjustment',
    group: 'dim',
    description:
      'Daftar pengurang hari kerja efektif KPI (Libur Nasional, Cuti/Izin, Off Day, Dispensasi & Cuti Approved).',
  },
  {
    id: 'dim_kalender',
    label: 'dim_kalender',
    group: 'dim',
    description: 'Agenda & rapat kalender yang sudah diurai per tanggal kemunculan (termasuk event berulang).',
  },
  {
    id: 'dim_akun',
    label: 'dim_akun',
    group: 'dim',
    description: 'Daftar akun pengguna aktif/non-aktif (hanya kolom non-sensitif: email, nama, role, picName, active).',
  },
];

export interface BuildDatasetParams {
  roleFilter: 'ALL' | OperationalRoleId;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  allWorkspaces: Record<OperationalRoleId, OutletStoreState>;
  inputLogs: InputLogEntry[];
  savedRecords?: SavedRecord[];
  calendarEvents?: CalendarEvent[];
  managedAccounts?: AccountProfile[];
  leaveRequests?: LeaveRequest[];
  availableDays: string[];
  today: string;
  dateFrom?: string;
  dateTo?: string;
  picFilter?: string;
  outletFilter?: string;
}

export interface BuiltDataset {
  generatedAtIso: string;
  periodStart: string;
  periodEnd: string;
  workingDaysCount: number;
  tables: Record<DatasetTableId, DatasetTable>;
  orderedTables: DatasetTable[];
}

export interface CsvExportOptions {
  delimiter: ',' | ';';
  decimalSeparator: '.' | ',';
  bom: boolean;
}

export type CsvPresetId = 'excel_id' | 'standard';

export const CSV_PRESET_OPTIONS: Record<CsvPresetId, CsvExportOptions> = {
  excel_id: { delimiter: ';', decimalSeparator: ',', bom: true },
  standard: { delimiter: ',', decimalSeparator: '.', bom: false },
};

const WEEKDAY_SHORT_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function getWeekdayShort(isoDate: string): string {
  const d = parseUtcDate(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  return WEEKDAY_SHORT_ID[d.getUTCDay()] || '';
}

export function calcDurationMinutes(fromTime: string, toTime: string): number {
  if (!fromTime || !toTime) return 0;
  const [fh, fm] = fromTime.split(':').map(Number);
  const [th, tm] = toTime.split(':').map(Number);
  if ([fh, fm, th, tm].some((n) => Number.isNaN(n))) return 0;
  const diff = th * 60 + tm - (fh * 60 + fm);
  return diff > 0 ? diff : 0;
}

export function classifyAgingBucket(pending: boolean, streak: number): string {
  if (!pending || streak <= 0) return '0_UPDATE';
  if (streak === 1) return '1_HARI';
  if (streak <= 3) return '2_3_HARI';
  if (streak <= 6) return '4_6_HARI';
  return '7_PLUS_KRITIS';
}

export function classifyWibInputWindow(timeStr: string): string {
  const clean = (timeStr || '').trim();
  if (!clean) return 'BELUM_INPUT';
  const match = /^(\d{2}):(\d{2})/.exec(clean);
  if (!match) return 'BELUM_INPUT';
  const mins = Number(match[1]) * 60 + Number(match[2]);
  if (mins >= 8 * 60 && mins < 11 * 60) return 'PAGI_08_11';
  if (mins >= 11 * 60 && mins < 15 * 60) return 'SIANG_11_15';
  if (mins >= 15 * 60 && mins <= 18 * 60) return 'SORE_15_18';
  return 'LUAR_JAM_KERJA';
}

export function isBackwardDateEdit(prevDate?: string, newDate?: string): boolean {
  const prev = (prevDate || '').trim();
  const next = (newDate || '').trim();
  if (!prev || !next) return false;
  if (prev.length !== next.length) return false;
  return next < prev;
}

function buildMonthWorkingDayIndexMap(days: string[]): Map<string, number> {
  const indexMap = new Map<string, number>();
  const monthsSeen = new Set(days.map((d) => d.slice(0, 7)));
  for (const monthKey of monthsSeen) {
    const mDays = buildMonthWorkingDays(monthKey);
    mDays.forEach((d, idx) => {
      indexMap.set(d, idx + 1);
    });
  }
  return indexMap;
}

export function buildDataset(params: BuildDatasetParams): BuiltDataset {
  const {
    roleFilter,
    roleConfigs,
    allWorkspaces,
    inputLogs,
    savedRecords = [],
    calendarEvents = [],
    managedAccounts = [],
    leaveRequests = [],
    availableDays,
    today,
    dateFrom,
    dateTo,
    picFilter = 'ALL',
    outletFilter = 'ALL',
  } = params;

  const baseWorkingDays = (
    availableDays.length > 0
      ? availableDays
      : buildMonthsWorkingDays(getSelectableMonths(today))
  )
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isSunday(d) && d <= today)
    .sort();

  const rawFrom = (dateFrom || '').trim();
  const rawTo = (dateTo || '').trim();
  const effFrom = rawFrom && rawTo && rawFrom > rawTo ? rawTo : rawFrom;
  const effTo = rawFrom && rawTo && rawFrom > rawTo ? rawFrom : rawTo;

  const evalDays = baseWorkingDays.filter(
    (d) => (!effFrom || d >= effFrom) && (!effTo || d <= effTo)
  );
  const evalDaysSet = new Set(evalDays);
  const maxEvalDay = evalDays[evalDays.length - 1] || '';
  const allDaysUpToMax = maxEvalDay
    ? baseWorkingDays.filter((d) => d <= maxEvalDay)
    : [];

  const targetRoles: OperationalRoleId[] =
    roleFilter === 'ALL' ? getOrderedRoleIds(roleConfigs) : [roleFilter];

  const monthWorkingDayIndexMap = buildMonthWorkingDayIndexMap(baseWorkingDays);

  // ==================== 1. dim_outlet & 2. dim_task ====================
  const dimOutletRows: Array<Record<string, DatasetCellValue>> = [];
  const dimTaskRows: Array<Record<string, DatasetCellValue>> = [];

  for (const rId of targetRoles) {
    const cfg = roleConfigs[rId];
    if (!cfg) continue;

    cfg.outlets.forEach((o, idx) => {
      if (picFilter !== 'ALL' && o.person !== picFilter) return;
      if (outletFilter !== 'ALL' && o.code !== outletFilter) return;
      dimOutletRows.push({
        role_id: rId,
        role_label: cfg.label,
        outlet_code: o.code,
        pic: o.person,
        urutan_outlet: idx + 1,
      });
    });

    cfg.tasks.forEach((t, idx) => {
      dimTaskRows.push({
        role_id: rId,
        role_label: cfg.label,
        task_key: t.key,
        task_label: t.label,
        short_label: t.shortLabel || t.label,
        tipe_input: getTaskInputType(t),
        formula_type: t.formulaType,
        tolerance_offset: getTaskTolerance(t),
        ref_task_key: t.refTaskKey || '',
        formula_note: t.formulaNote || '',
        jadwal_mode: t.scheduleMode || 'always',
        jadwal_detail: formatTaskScheduleLabel(t),
        urutan_tugas: idx + 1,
      });
    });
  }

  // Helper to check if a PIC is on personal Cuti/Off on a specific date (K6)
  const isPicPersonalLeaveOnDate = (rId: OperationalRoleId, picName: string, isoDate: string): boolean => {
    if (!isoDate || !picName) return false;
    const picUpper = picName.trim().toUpperCase();
    const cfg = roleConfigs[rId];
    const adj = cfg ? getAdjustmentForPersonDay(cfg.dayAdjustments, picUpper, isoDate) : undefined;
    if (adj && adj.scope === 'person') return true;
    return leaveRequests.some((lr) => {
      if (lr.status !== 'approved') return false;
      if (lr.requesterRole !== rId) return false;
      const lrPic = (lr.requesterPic || lr.requesterName || '').trim().toUpperCase();
      return lrPic === picUpper && lr.dateFrom <= isoDate && isoDate <= lr.dateTo;
    });
  };

  // Pre-index logs for K2 & K6 per-PIC daily stats and full revision counts
  const sortedAllScopedLogs = inputLogs
    .filter((log) => {
      if (roleFilter !== 'ALL' && log.roleId !== roleFilter) return false;
      if (picFilter !== 'ALL' && log.pic !== picFilter) return false;
      if (outletFilter !== 'ALL') {
        const outlets = log.outlet
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (!outlets.includes(outletFilter)) return false;
      }
      if (effFrom && log.day < effFrom) return false;
      if (effTo && log.day > effTo) return false;
      return true;
    })
    .sort((a, b) => a.clientTs.localeCompare(b.clientTs) || a.id.localeCompare(b.id));

  const revisionCountMap = new Map<string, number>();
  const picDayLogStats = new Map<
    string,
    { revisiCount: number; mundurCount: number; timesWib: string[]; cutiInputCount: number }
  >();

  const factInputLogRows: Array<Record<string, DatasetCellValue>> = sortedAllScopedLogs.map((log) => {
    const revKey = `${log.roleId}|${log.outlet}|${log.day}|${log.taskKey || log.actionType}`;
    const revisiKe = (revisionCountMap.get(revKey) || 0) + 1;
    revisionCountMap.set(revKey, revisiKe);

    const tglInputWib = toWibIsoDate(log.clientTs);
    const jamInputWib = toWibTimeString(log.clientTs);
    const inputWindow = classifyWibInputWindow(jamInputWib);
    const mundurFlag = log.action === 'edit' && isBackwardDateEdit(log.prevDate, log.newDate) ? 1 : 0;
    const isByNonAdmin = log.userRole !== 'admin';
    const cutiFlag =
      isByNonAdmin &&
      (isPicPersonalLeaveOnDate(log.roleId, log.pic, log.day) ||
        isPicPersonalLeaveOnDate(log.roleId, log.pic, tglInputWib))
        ? 1
        : 0;

    const picDayKey = `${log.roleId}|${log.pic.trim().toUpperCase()}|${log.day}`;
    const stat = picDayLogStats.get(picDayKey) || {
      revisiCount: 0,
      mundurCount: 0,
      timesWib: [],
      cutiInputCount: 0,
    };
    if (revisiKe > 1 || log.action === 'edit') stat.revisiCount += 1;
    if (mundurFlag === 1) stat.mundurCount += 1;
    if (jamInputWib) stat.timesWib.push(jamInputWib);
    if (cutiFlag === 1) stat.cutiInputCount += 1;
    picDayLogStats.set(picDayKey, stat);

    return {
      log_id: log.id,
      client_ts: log.clientTs,
      tanggal_input_wib: tglInputWib,
      jam_input_wib: jamInputWib,
      role_id: log.roleId,
      role_label: log.roleLabel,
      action_type: log.actionType,
      user_email: log.userEmail,
      user_name: log.userName,
      user_role: log.userRole,
      pic: log.pic,
      outlet: log.outlet,
      tanggal_kerja: log.day,
      bulan_kerja: log.day ? log.day.slice(0, 7) : '',
      task_key: log.taskKey || '',
      nilai_lama: log.prevDate || '',
      nilai_baru: log.newDate || '',
      catatan_lama: log.prevNote || '',
      catatan_baru: log.newNote || '',
      aksi: log.action || '',
      revisi_ke: revisiKe,
      item_count: Number(log.itemCount || 1),
      details: log.details,
      input_window_wib: inputWindow,
      is_mundur_tanggal: mundurFlag,
      is_input_saat_cuti: cutiFlag,
    };
  });

  // ==================== 3. fact_task_harian & 4. fact_pic_harian ====================
  const factTaskRows: Array<Record<string, DatasetCellValue>> = [];
  const factPicRows: Array<Record<string, DatasetCellValue>> = [];

  // Track MTTR resolution episodes (K1) per role|outlet and per role|pic
  const outletResolvedEpisodes = new Map<string, number[]>();
  const picResolvedEpisodes = new Map<string, number[]>();
  const outletMaxStreakEval = new Map<string, number>();

  for (const rId of targetRoles) {
    const cfg = roleConfigs[rId];
    const ws = allWorkspaces[rId];
    if (!cfg || !ws) continue;

    const scopedOutlets = cfg.outlets.filter(
      (o) =>
        (picFilter === 'ALL' || o.person === picFilter) &&
        (outletFilter === 'ALL' || o.code === outletFilter)
    );

    const allRolePersons = getPersonList(cfg.outlets);
    const avgOutletsPerPicInRole =
      allRolePersons.length > 0 ? cfg.outlets.length / allRolePersons.length : 1;

    // Precompute streak_pending & MTTR resolution episodes across chronological working days up to maxEvalDay
    for (const { code: outlet, person } of scopedOutlets) {
      const outletKey = `${rId}|${outlet}`;
      const picKey = `${rId}|${person}`;
      for (const task of cfg.tasks) {
        let streak = 0;
        const inputType = getTaskInputType(task);
        for (const d of allDaysUpToMax) {
          if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) continue;
          if (!isTaskActiveOnDay(task, d)) continue;
          const c = calcTask(ws, baseWorkingDays, cfg.tasks, outlet, d, task.key, today);
          if (c.pend) {
            streak += 1;
          } else {
            if (streak > 0 && evalDaysSet.has(d)) {
              const oArr = outletResolvedEpisodes.get(outletKey) || [];
              oArr.push(streak);
              outletResolvedEpisodes.set(outletKey, oArr);

              const pArr = picResolvedEpisodes.get(picKey) || [];
              pArr.push(streak);
              picResolvedEpisodes.set(picKey, pArr);
            }
            streak = 0;
          }
          if (!evalDaysSet.has(d)) continue;

          if (streak > (outletMaxStreakEval.get(outletKey) || 0)) {
            outletMaxStreakEval.set(outletKey, streak);
          }

          const tsDateWib = c.ts ? toWibIsoDate(c.ts) : '';
          const jamWib = c.ts ? toWibTimeString(c.ts) : '';
          const jedaNum =
            c.d && c.ts && c.source === 'own' && c.sourceDay && tsDateWib
              ? diffWorkingDays(tsDateWib, c.sourceDay)
              : null;
          const jedaInputHariKerja: DatasetCellValue = jedaNum !== null ? jedaNum : '';
          const isSameDay = c.source === 'own' && jedaNum === 0 ? 1 : 0;

          factTaskRows.push({
            role_id: rId,
            role_label: cfg.label,
            pic: person,
            outlet,
            task_key: task.key,
            task_label: task.label,
            tipe_input: inputType,
            formula_type: task.formulaType,
            tanggal: d,
            bulan: d.slice(0, 7),
            minggu_mulai: weekStartIso(d),
            hari: getWeekdayShort(d),
            hari_kerja_ke: monthWorkingDayIndexMap.get(d) || 0,
            tgl_update: c.d || '',
            rumus_tgl: c.rumus || '',
            selisih: c.pm,
            pending: c.pend ? 1 : 0,
            belum_input: c.d ? 0 : 1,
            streak_pending: streak,
            input_jam_wib: jamWib,
            jeda_input_hari_kerja: jedaInputHariKerja,
            backfill_hari: c.backfillDays || 0,
            sumber: c.source,
            sumber_hari: c.sourceDay || '',
            by_admin: c.byAdmin ? 1 : 0,
            keterangan: c.n || '',
            aging_bucket: classifyAgingBucket(c.pend, streak),
            input_window_wib: c.source === 'own' ? classifyWibInputWindow(jamWib) : 'BELUM_INPUT',
            is_same_day_input: isSameDay,
          });
        }
      }
    }

    // Build fact_pic_harian via calcRecap on each working day so pending & selisih
    // remain mathematically identical to Rekap/Ranking and fact_task_harian.
    const personList = getPersonList(scopedOutlets);
    for (const d of evalDays) {
      for (const person of personList) {
        if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) continue;
        const picOutlets = scopedOutlets
          .filter((o) => o.person === person)
          .map((o) => o.code);
        if (picOutlets.length === 0) continue;

        const activeTasksForDay = getActiveTasksForDay(cfg.tasks, d);
        let slotUpdate = 0;
        let slotPending = 0;
        let slotBelumInput = 0;
        let backfillSlot = 0;
        let sameDaySlot = 0;
        let ownSlot = 0;
        let sumSelisih = 0;
        const dayInputTimes: string[] = [];

        for (const outlet of picOutlets) {
          for (const task of activeTasksForDay) {
            const recap = calcRecap(
              ws,
              baseWorkingDays,
              cfg.tasks,
              outlet,
              person,
              task.key,
              d,
              today,
              d,
              cfg.dayAdjustments
            );
            const c = calcTask(ws, baseWorkingDays, cfg.tasks, outlet, d, task.key, today);
            sumSelisih += recap.avg;
            if (recap.pend > 0) {
              slotPending += 1;
            } else {
              slotUpdate += 1;
            }
            if (!c.d) {
              slotBelumInput += 1;
            }
            if (recap.backfillCount > 0) {
              backfillSlot += 1;
            }
            if (c.source === 'own' && c.ts) {
              ownSlot += 1;
              const tsDate = toWibIsoDate(c.ts);
              const tsTime = toWibTimeString(c.ts);
              if (tsTime) dayInputTimes.push(tsTime);
              if (c.sourceDay && tsDate && diffWorkingDays(tsDate, c.sourceDay) === 0) {
                sameDaySlot += 1;
              }
            }
          }
        }

        const totalSlot = picOutlets.length * activeTasksForDay.length;
        const compliancePct =
          totalSlot > 0 ? Number(((slotUpdate / totalSlot) * 100).toFixed(2)) : 0;
        const avgSelisih =
          totalSlot > 0 ? Number((sumSelisih / totalSlot).toFixed(4)) : 0;

        const logStat = picDayLogStats.get(`${rId}|${person.trim().toUpperCase()}|${d}`);
        const mergedTimes = [...dayInputTimes, ...(logStat?.timesWib || [])].sort();
        const firstInputWib = mergedTimes[0] || '';
        const lastInputWib = mergedTimes[mergedTimes.length - 1] || '';
        const onTimeInputPct =
          ownSlot > 0 ? Number(((sameDaySlot / ownSlot) * 100).toFixed(2)) : 0;
        const workloadIndex =
          avgOutletsPerPicInRole > 0
            ? Number((picOutlets.length / avgOutletsPerPicInRole).toFixed(2))
            : 1;

        const v = ws.visit[`${person}|${d}`];
        const allCountableEntries = getCountableVisitEntries(v);
        const vEntries = allCountableEntries.filter(
          (entry) => outletFilter === 'ALL' || (entry.outlet || '') === outletFilter
        );
        const visitOk =
          allCountableEntries.length > 0 && (outletFilter === 'ALL' || vEntries.length > 0) ? 1 : 0;
        const jumlahKunjungan = visitOk
          ? outletFilter === 'ALL'
            ? allCountableEntries.length
            : vEntries.length
          : 0;

        factPicRows.push({
          role_id: rId,
          role_label: cfg.label,
          pic: person,
          tanggal: d,
          bulan: d.slice(0, 7),
          minggu_mulai: weekStartIso(d),
          hari: getWeekdayShort(d),
          hari_kerja_ke: monthWorkingDayIndexMap.get(d) || 0,
          jumlah_outlet: picOutlets.length,
          jumlah_tugas: activeTasksForDay.length,
          total_slot: totalSlot,
          slot_update: slotUpdate,
          slot_pending: slotPending,
          slot_belum_input: slotBelumInput,
          compliance_pct: compliancePct,
          avg_selisih: avgSelisih,
          backfill_slot: backfillSlot,
          visit_ok: visitOk,
          jumlah_kunjungan: jumlahKunjungan,
          first_input_wib: firstInputWib,
          last_input_wib: lastInputWib,
          same_day_slot: sameDaySlot,
          on_time_input_pct: onTimeInputPct,
          revisi_count: logStat?.revisiCount || 0,
          mundur_tanggal_count: logStat?.mundurCount || 0,
          workload_index: workloadIndex,
        });
      }
    }
  }

  // Sort fact_task_harian cleanly by tanggal -> role -> pic -> outlet
  factTaskRows.sort(
    (a, b) =>
      String(a.tanggal).localeCompare(String(b.tanggal)) ||
      String(a.role_id).localeCompare(String(b.role_id)) ||
      String(a.pic).localeCompare(String(b.pic)) ||
      String(a.outlet).localeCompare(String(b.outlet)) ||
      String(a.task_key).localeCompare(String(b.task_key))
  );

  // ==================== 5. fact_kunjungan ====================
  const factKunjunganRows: Array<Record<string, DatasetCellValue>> = [];
  for (const rId of targetRoles) {
    const cfg = roleConfigs[rId];
    const ws = allWorkspaces[rId];
    if (!cfg || !ws) continue;
    const personList = getPersonList(cfg.outlets);
    for (const d of evalDays) {
      for (const person of personList) {
        if (picFilter !== 'ALL' && person !== picFilter) continue;
        const v = ws.visit[`${person}|${d}`];
        const rowsToEmit = getCountableVisitEntries(v);
        if (rowsToEmit.length === 0) continue;
        const totalToday = rowsToEmit.length;

        rowsToEmit.forEach((entry, idx) => {
          if (outletFilter !== 'ALL' && (entry.outlet || '') !== outletFilter) return;
          factKunjunganRows.push({
            role_id: rId,
            role_label: cfg.label,
            pic: person,
            tanggal: d,
            bulan: d.slice(0, 7),
            minggu_mulai: weekStartIso(d),
            hari: getWeekdayShort(d),
            urutan_kunjungan: idx + 1,
            outlet: entry.outlet || '',
            jam_mulai: entry.f || '',
            jam_selesai: entry.t || '',
            durasi_menit: calcDurationMinutes(entry.f, entry.t),
            kategori: classifyVisitCategory(entry.n || ''),
            keterangan: entry.n || '',
            total_kunjungan_hari_ini: totalToday,
          });
        });
      }
    }
  }

  // ==================== 7. fact_saved_record ====================
  const factSavedRecordRows: Array<Record<string, DatasetCellValue>> = savedRecords
    .filter((rec) => {
      if (roleFilter !== 'ALL' && rec.department !== roleFilter) return false;
      if (picFilter !== 'ALL' && rec.pic !== picFilter) return false;
      if (outletFilter !== 'ALL' && rec.outlet !== outletFilter) return false;
      if (effFrom && rec.date < effFrom) return false;
      if (effTo && rec.date > effTo) return false;
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.refCode.localeCompare(b.refCode))
    .map((rec) => ({
      record_id: rec.id,
      ref_code: rec.refCode,
      prefix: rec.prefix,
      yymm: rec.yymm,
      department: rec.department,
      tanggal: rec.date,
      bulan: rec.date ? rec.date.slice(0, 7) : '',
      pic: rec.pic,
      outlet: rec.outlet,
      summary: rec.summary,
      notes: rec.notes,
      created_by_email: rec.createdByEmail,
      created_by_name: rec.createdByName,
      created_at_iso: rec.createdAtIso || '',
      updated_at_iso: rec.updatedAtIso || '',
    }));

  // ==================== 8. fact_cuti_off ====================
  const factCutiOffRows: Array<Record<string, DatasetCellValue>> = leaveRequests
    .filter((lr) => {
      if (roleFilter !== 'ALL' && lr.requesterRole !== roleFilter) return false;
      const picUpper = (lr.requesterPic || lr.requesterName || '').trim().toUpperCase();
      if (picFilter !== 'ALL' && picUpper !== picFilter) return false;
      if (effFrom && lr.dateTo < effFrom) return false;
      if (effTo && lr.dateFrom > effTo) return false;
      return true;
    })
    .sort((a, b) => a.dateFrom.localeCompare(b.dateFrom) || a.id.localeCompare(b.id))
    .map((lr) => ({
      leave_id: lr.id,
      requester_email: lr.requesterEmail,
      requester_name: lr.requesterName,
      pic: (lr.requesterPic || lr.requesterName || '').trim().toUpperCase(),
      role_id: lr.requesterRole,
      role_label: getRoleDisplayLabel(lr.requesterRole, roleConfigs),
      leave_type: lr.leaveType,
      leave_type_label: LEAVE_TYPE_LABELS[lr.leaveType] || lr.leaveType,
      date_from: lr.dateFrom,
      date_to: lr.dateTo,
      bulan: lr.dateFrom ? lr.dateFrom.slice(0, 7) : '',
      working_days_count: lr.workingDaysCount,
      status: lr.status,
      status_label: LEAVE_STATUS_LABELS[lr.status] || lr.status,
      mengurangi_kpi: lr.status === 'approved' ? 1 : 0,
      reason: lr.reason || '',
      reviewed_by_email: lr.reviewedByEmail || '',
      reviewed_by_name: lr.reviewedByName || '',
      review_note: lr.reviewNote || '',
      reviewed_at_iso: lr.reviewedAtIso || '',
      created_at_iso: lr.createdAtIso || '',
    }));

  // ==================== 9. dim_day_adjustment ====================
  const dimDayAdjustmentRows: Array<Record<string, DatasetCellValue>> = [];
  for (const rId of targetRoles) {
    const cfg = roleConfigs[rId];
    if (!cfg) continue;
    for (const adj of cfg.dayAdjustments || []) {
      if (picFilter !== 'ALL' && adj.scope === 'person' && adj.pic !== picFilter) continue;
      if (effFrom && adj.dateTo < effFrom) continue;
      if (effTo && adj.dateFrom > effTo) continue;
      const isFromLeave = adj.id.startsWith('leave_');
      dimDayAdjustmentRows.push({
        adjustment_id: adj.id,
        sumber: isFromLeave ? 'CUTI_APPROVED' : 'MASTER_ADJUSTMENT',
        role_id: rId,
        role_label: cfg.label,
        scope: adj.scope,
        type: adj.type,
        type_label: DAY_ADJUSTMENT_TYPE_LABELS[adj.type] || adj.type,
        pic: adj.scope === 'person' ? adj.pic || '' : 'SEMUA_PIC',
        date_from: adj.dateFrom,
        date_to: adj.dateTo,
        note: adj.note || '',
      });
    }
  }

  // ==================== 10. dim_kalender & 11. fact_assign_kalender ====================
  const calStart = effFrom || evalDays[0] || baseWorkingDays[0] || today;
  const calEnd =
    effTo || evalDays[evalDays.length - 1] || baseWorkingDays[baseWorkingDays.length - 1] || today;
  const scopedEvents = calendarEvents.filter(
    (evt) => roleFilter === 'ALL' || evt.visibleTo.includes(roleFilter)
  );
  const expandedCal =
    calStart && calEnd && calStart <= calEnd
      ? expandCalendarEventsForRange(scopedEvents, calStart, calEnd)
      : [];

  const dimKalenderRows: Array<Record<string, DatasetCellValue>> = expandedCal.map((occ) => ({
    event_id: occ.event.id,
    occurrence_date: occ.occurrenceDate,
    bulan: occ.occurrenceDate.slice(0, 7),
    hari: getWeekdayShort(occ.occurrenceDate),
    start_time: occ.event.startTime,
    title: occ.event.title,
    event_type: occ.event.eventType || 'general',
    assign_scope: occ.event.assignScope || '',
    assigned_pic: occ.event.assignedPic || '',
    assigned_outlet: occ.event.assignedOutlet || '',
    visible_to: occ.event.visibleTo.join('|'),
    visible_to_count: occ.event.visibleTo.length,
    is_recurring: occ.isRecurring ? 1 : 0,
    repeat_freq: occ.event.repeatFreq || 'none',
    notes: occ.event.notes || '',
    created_by_email: occ.event.createdByEmail,
    created_by_name: occ.event.createdByName,
  }));

  const factAssignRows: Array<Record<string, DatasetCellValue>> = [];
  for (const occ of expandedCal) {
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
        const effResp = getEffectiveAssignResponse(evt, pic, d);
        const returnTime = effResp.returnTime || '';
        const durasi = calcDurationMinutes(evt.startTime, returnTime);
        const visitRecord = divWs?.visit?.[`${pic}|${d}`];
        const visitEntries = getCountableVisitEntries(visitRecord);
        const matchedVisit =
          visitEntries.length > 0
            ? outlet
              ? visitEntries.some((ve) => (ve.outlet || '').toUpperCase() === outlet.toUpperCase())
              : true
            : false;

        factAssignRows.push({
          event_id: evt.id,
          tanggal: d,
          bulan: d.slice(0, 7),
          hari: getWeekdayShort(d),
          jam_berangkat: evt.startTime,
          assign_scope: 'division',
          role_id: divRole,
          role_label: divCfg?.label || divRole,
          pic,
          outlet,
          judul_tugas: evt.title,
          status_assign: effResp.status,
          jam_pulang: returnTime,
          durasi_menit: durasi,
          tercatat_kunjungan: matchedVisit ? 1 : 0,
          alasan_batal: effResp.cancelReason || '',
          catatan: evt.notes || '',
          created_by_email: evt.createdByEmail,
          created_by_name: evt.createdByName,
        });
      }
    } else {
      const assignRole = (evt.assignedRole || 'stock_accounting') as OperationalRoleId;
      if (roleFilter !== 'ALL' && assignRole !== roleFilter) continue;
      const pic = (evt.assignedPicUpper || evt.assignedPic || '').trim().toUpperCase();
      if (picFilter !== 'ALL' && pic !== picFilter) continue;
      const roleCfg = roleConfigs[assignRole];
      const roleWs = allWorkspaces[assignRole];
      const effResp = getEffectiveAssignResponse(evt, pic, d);
      const returnTime = effResp.returnTime || '';
      const durasi = calcDurationMinutes(evt.startTime, returnTime);
      const visitRecord = pic ? roleWs?.visit?.[`${pic}|${d}`] : undefined;
      const visitEntries = getCountableVisitEntries(visitRecord);
      const matchedVisit =
        visitEntries.length > 0
          ? outlet
            ? visitEntries.some((ve) => (ve.outlet || '').toUpperCase() === outlet.toUpperCase())
            : true
          : false;

      factAssignRows.push({
        event_id: evt.id,
        tanggal: d,
        bulan: d.slice(0, 7),
        hari: getWeekdayShort(d),
        jam_berangkat: evt.startTime,
        assign_scope: 'pic',
        role_id: assignRole,
        role_label: roleCfg?.label || assignRole,
        pic,
        outlet,
        judul_tugas: evt.title,
        status_assign: effResp.status,
        jam_pulang: returnTime,
        durasi_menit: durasi,
        tercatat_kunjungan: matchedVisit ? 1 : 0,
        alasan_batal: effResp.cancelReason || '',
        catatan: evt.notes || '',
        created_by_email: evt.createdByEmail,
        created_by_name: evt.createdByName,
      });
    }
  }

  // ==================== 12. dim_akun (non-sensitive fields only) ====================
  const dimAkunRows: Array<Record<string, DatasetCellValue>> = managedAccounts
    .filter((acc) => {
      if (roleFilter !== 'ALL' && acc.role !== roleFilter && acc.role !== 'admin') return false;
      if (picFilter !== 'ALL' && acc.picName !== picFilter) return false;
      return true;
    })
    .map((acc) => ({
      email: acc.email,
      nama: acc.name,
      role: acc.role,
      pic_name: acc.picName || '',
      active: acc.active ? 1 : 0,
    }));

  // ==================== 13. fact_kpi_periode_pic (K1 + K2 + K4 + K5) ====================
  const firstEvalDay = evalDays[0] || '';
  const prevEvalDays =
    firstEvalDay && evalDays.length > 0
      ? baseWorkingDays.filter((d) => d < firstEvalDay).slice(-evalDays.length)
      : [];

  const factKpiPeriodePicRows: Array<Record<string, DatasetCellValue>> = [];
  const factCakupanOutletRows: Array<Record<string, DatasetCellValue>> = [];

  for (const rId of targetRoles) {
    const cfg = roleConfigs[rId];
    const ws = allWorkspaces[rId];
    if (!cfg || !ws) continue;

    // Role-wide total slots for workload share (K4)
    const allRolePersons = getPersonList(cfg.outlets);
    const rawSlotsByPerson = new Map<string, number>();
    let roleTotalActiveSlots = 0;
    for (const p of allRolePersons) {
      const pOutlets = cfg.outlets.filter((o) => o.person === p);
      let pSlots = 0;
      for (const d of evalDays) {
        if (getAdjustmentForPersonDay(cfg.dayAdjustments, p, d)) continue;
        pSlots += pOutlets.length * getActiveTasksForDay(cfg.tasks, d).length;
      }
      rawSlotsByPerson.set(p, pSlots);
      roleTotalActiveSlots += pSlots;
    }
    const avgRolePersonSlots =
      allRolePersons.length > 0 ? roleTotalActiveSlots / allRolePersons.length : 0;

    const scopedPersons = allRolePersons.filter((p) => picFilter === 'ALL' || p === picFilter);
    for (const person of scopedPersons) {
      const picOutlets = cfg.outlets
        .filter(
          (o) => o.person === person && (outletFilter === 'ALL' || o.code === outletFilter)
        )
        .map((o) => o.code);
      if (picOutlets.length === 0) continue;

      let effDays = 0;
      let adjDays = 0;
      let totalSlot = 0;
      let slotUpdate = 0;
      let slotPending = 0;
      let slotBlank = 0;
      let sumSelisih = 0;
      let pendingKritis7Plus = 0;
      let ownCount = 0;
      let sameDayCount = 0;
      let backfillCount = 0;
      const windowCounts: Record<string, number> = {};

      for (const d of evalDays) {
        if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) {
          adjDays += 1;
          continue;
        }
        effDays += 1;
        const activeTasks = getActiveTasksForDay(cfg.tasks, d);
        for (const outlet of picOutlets) {
          for (const t of activeTasks) {
            const c = calcTask(ws, baseWorkingDays, cfg.tasks, outlet, d, t.key, today);
            totalSlot += 1;
            sumSelisih += c.pm;
            if (c.pend) slotPending += 1;
            else slotUpdate += 1;
            if (!c.d) slotBlank += 1;
            if (c.source === 'own' && c.ts) {
              ownCount += 1;
              const tsDate = toWibIsoDate(c.ts);
              const tsTime = toWibTimeString(c.ts);
              const win = classifyWibInputWindow(tsTime);
              if (win !== 'BELUM_INPUT') {
                windowCounts[win] = (windowCounts[win] || 0) + 1;
              }
              const jeda = c.sourceDay && tsDate ? diffWorkingDays(tsDate, c.sourceDay) : 0;
              if (jeda === 0) sameDayCount += 1;
              if ((c.backfillDays || 0) > 0 || jeda > 0) backfillCount += 1;
            }
          }
        }
      }

      // Count critical pending (>=7 streak) from factTaskRows for this PIC on maxEvalDay (or across evalDays)
      for (const tr of factTaskRows) {
        if (tr.role_id === rId && tr.pic === person && tr.tanggal === maxEvalDay) {
          if (Number(tr.streak_pending || 0) >= 7) pendingKritis7Plus += 1;
        }
      }

      // Previous period comparison (K5)
      let prevTotalSlot = 0;
      let prevSlotUpdate = 0;
      let prevSumSelisih = 0;
      let prevKunjungan = 0;
      for (const pd of prevEvalDays) {
        const pv = ws.visit[`${person}|${pd}`];
        const pvEntries = getCountableVisitEntries(pv).filter(
          (e) => outletFilter === 'ALL' || (e.outlet || '') === outletFilter
        );
        prevKunjungan += pvEntries.length;
        if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, pd)) continue;
        const activeTasks = getActiveTasksForDay(cfg.tasks, pd);
        for (const outlet of picOutlets) {
          for (const t of activeTasks) {
            const c = calcTask(ws, baseWorkingDays, cfg.tasks, outlet, pd, t.key, today);
            prevTotalSlot += 1;
            prevSumSelisih += c.pm;
            if (!c.pend) prevSlotUpdate += 1;
          }
        }
      }

      let curKunjungan = 0;
      let curVisitMins = 0;
      for (const d of evalDays) {
        const v = ws.visit[`${person}|${d}`];
        const entries = getCountableVisitEntries(v).filter(
          (e) => outletFilter === 'ALL' || (e.outlet || '') === outletFilter
        );
        curKunjungan += entries.length;
        for (const e of entries) {
          curVisitMins += calcDurationMinutes(e.f, e.t);
        }
      }

      const compliancePct =
        totalSlot > 0 ? Number(((slotUpdate / totalSlot) * 100).toFixed(2)) : 0;
      const prevCompliancePct =
        prevTotalSlot > 0 ? Number(((prevSlotUpdate / prevTotalSlot) * 100).toFixed(2)) : 0;
      const deltaCompliancePct =
        prevTotalSlot > 0 ? Number((compliancePct - prevCompliancePct).toFixed(2)) : 0;

      const avgSelisih = totalSlot > 0 ? Number((sumSelisih / totalSlot).toFixed(4)) : 0;
      const prevAvgSelisih =
        prevTotalSlot > 0 ? Number((prevSumSelisih / prevTotalSlot).toFixed(4)) : 0;
      const deltaAvgSelisih =
        prevTotalSlot > 0 ? Number((avgSelisih - prevAvgSelisih).toFixed(4)) : 0;

      const resolvedList = picResolvedEpisodes.get(`${rId}|${person}`) || [];
      const mttrHari =
        resolvedList.length > 0
          ? Number(
              (resolvedList.reduce((s, x) => s + x, 0) / resolvedList.length).toFixed(2)
            )
          : 0;

      const sameDayPct = ownCount > 0 ? Number(((sameDayCount / ownCount) * 100).toFixed(2)) : 0;
      const backfillPct = ownCount > 0 ? Number(((backfillCount / ownCount) * 100).toFixed(2)) : 0;

      let totalRevisi = 0;
      let totalMundur = 0;
      for (const lr of factInputLogRows) {
        if (
          lr.role_id === rId &&
          String(lr.pic).trim().toUpperCase() === person.trim().toUpperCase()
        ) {
          if (Number(lr.revisi_ke || 1) > 1 || lr.aksi === 'edit') totalRevisi += 1;
          if (Number(lr.is_mundur_tanggal || 0) === 1) totalMundur += 1;
        }
      }

      const dominantWindow =
        Object.entries(windowCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'BELUM_INPUT';

      const fullPicSlots = rawSlotsByPerson.get(person) || totalSlot;
      const workloadSharePct =
        roleTotalActiveSlots > 0
          ? Number(((fullPicSlots / roleTotalActiveSlots) * 100).toFixed(2))
          : 0;
      const workloadIdx =
        avgRolePersonSlots > 0 ? Number((fullPicSlots / avgRolePersonSlots).toFixed(2)) : 1;
      const workloadBonus = Math.max(-8, Math.min(8, (workloadIdx - 1) * 8));
      const workloadAdjustedKpi = Number(
        Math.max(0, Math.min(100, compliancePct + (totalSlot > 0 ? workloadBonus : 0))).toFixed(2)
      );

      const trenPerforma =
        prevTotalSlot === 0
          ? 'AWAL_PERIODE'
          : deltaCompliancePct >= 2
            ? 'NAIK'
            : deltaCompliancePct <= -2
              ? 'TURUN'
              : 'STABIL';

      factKpiPeriodePicRows.push({
        role_id: rId,
        role_label: cfg.label,
        pic: person,
        periode_mulai: evalDays[0] || effFrom || '',
        periode_selesai: maxEvalDay || effTo || '',
        jumlah_outlet: picOutlets.length,
        hari_kerja_efektif: effDays,
        hari_cuti_off: adjDays,
        total_slot: totalSlot,
        workload_share_pct: workloadSharePct,
        workload_index: workloadIdx,
        slot_update: slotUpdate,
        slot_pending: slotPending,
        slot_blank: slotBlank,
        compliance_pct: compliancePct,
        prev_compliance_pct: prevCompliancePct,
        delta_compliance_pct: deltaCompliancePct,
        avg_selisih: avgSelisih,
        prev_avg_selisih: prevAvgSelisih,
        delta_avg_selisih: deltaAvgSelisih,
        mttr_hari_kerja: mttrHari,
        pending_kritis_7plus: pendingKritis7Plus,
        same_day_input_pct: sameDayPct,
        backfill_pct: backfillPct,
        total_revisi: totalRevisi,
        mundur_tanggal_count: totalMundur,
        jam_input_dominan: dominantWindow,
        total_kunjungan: curKunjungan,
        prev_kunjungan: prevKunjungan,
        delta_kunjungan: curKunjungan - prevKunjungan,
        durasi_kunjungan_menit: curVisitMins,
        workload_adjusted_kpi: workloadAdjustedKpi,
        tren_performa: trenPerforma,
      });
    }

    // ==================== 14. fact_cakupan_kunjungan_outlet (K1 + K3 + K5) ====================
    const scopedOutlets = cfg.outlets.filter(
      (o) =>
        (picFilter === 'ALL' || o.person === picFilter) &&
        (outletFilter === 'ALL' || o.code === outletFilter)
    );

    for (const { code: outlet, person } of scopedOutlets) {
      let totalSlot = 0;
      let slotPending = 0;
      let slotUpdate = 0;
      const dailyPendingCount = new Map<string, number>();

      for (const d of evalDays) {
        if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, d)) continue;
        let pendToday = 0;
        for (const t of getActiveTasksForDay(cfg.tasks, d)) {
          const c = calcTask(ws, baseWorkingDays, cfg.tasks, outlet, d, t.key, today);
          totalSlot += 1;
          if (c.pend) {
            slotPending += 1;
            pendToday += 1;
          } else {
            slotUpdate += 1;
          }
        }
        dailyPendingCount.set(d, pendToday);
      }

      let prevSlot = 0;
      let prevUpd = 0;
      for (const pd of prevEvalDays) {
        if (getAdjustmentForPersonDay(cfg.dayAdjustments, person, pd)) continue;
        for (const t of getActiveTasksForDay(cfg.tasks, pd)) {
          const c = calcTask(ws, baseWorkingDays, cfg.tasks, outlet, pd, t.key, today);
          prevSlot += 1;
          if (!c.pend) prevUpd += 1;
        }
      }

      // Scan visits in period & historical last visit up to maxEvalDay
      let visitCount = 0;
      let visitMins = 0;
      const visitDaysInEval: string[] = [];
      for (const d of evalDays) {
        const v = ws.visit[`${person}|${d}`];
        const matching = getCountableVisitEntries(v).filter(
          (e) => (e.outlet || '').toUpperCase() === outlet.toUpperCase()
        );
        if (matching.length > 0) {
          visitCount += matching.length;
          visitDaysInEval.push(d);
          for (const e of matching) {
            visitMins += calcDurationMinutes(e.f, e.t);
          }
        }
      }

      let lastVisitDate = '';
      for (const d of allDaysUpToMax) {
        const v = ws.visit[`${person}|${d}`];
        const hasMatch = getCountableVisitEntries(v).some(
          (e) => (e.outlet || '').toUpperCase() === outlet.toUpperCase()
        );
        if (hasMatch) lastVisitDate = d;
      }

      const daysSinceLastVisit =
        lastVisitDate && maxEvalDay
          ? diffWorkingDays(maxEvalDay, lastVisitDate)
          : evalDays.length;

      // H-1 vs H+1 pending impact around visit days (K3)
      const activeEvalDaysForPerson = evalDays.filter((d) => dailyPendingCount.has(d));
      const h1Deltas: number[] = [];
      for (const vDay of visitDaysInEval) {
        const idx = activeEvalDaysForPerson.indexOf(vDay);
        if (idx < 0) continue;
        const prevDay = idx > 0 ? activeEvalDaysForPerson[idx - 1] : vDay;
        const nextDay =
          idx < activeEvalDaysForPerson.length - 1 ? activeEvalDaysForPerson[idx + 1] : vDay;
        const beforePend = dailyPendingCount.get(prevDay) ?? 0;
        const afterPend = dailyPendingCount.get(nextDay) ?? 0;
        h1Deltas.push(afterPend - beforePend);
      }
      const avgH1Delta =
        h1Deltas.length > 0
          ? Number((h1Deltas.reduce((s, x) => s + x, 0) / h1Deltas.length).toFixed(2))
          : 0;

      const compliancePct =
        totalSlot > 0 ? Number(((slotUpdate / totalSlot) * 100).toFixed(2)) : 0;
      const prevCompliancePct =
        prevSlot > 0 ? Number(((prevUpd / prevSlot) * 100).toFixed(2)) : 0;
      const deltaCompliancePct =
        prevSlot > 0 ? Number((compliancePct - prevCompliancePct).toFixed(2)) : 0;

      const outletKey = `${rId}|${outlet}`;
      const maxStreak = outletMaxStreakEval.get(outletKey) || 0;
      const resolvedOutlet = outletResolvedEpisodes.get(outletKey) || [];
      const outletMttr =
        resolvedOutlet.length > 0
          ? Number(
              (resolvedOutlet.reduce((s, x) => s + x, 0) / resolvedOutlet.length).toFixed(2)
            )
          : 0;
      const rasioMenitPending =
        slotPending > 0 ? Number((visitMins / slotPending).toFixed(2)) : visitMins;

      factCakupanOutletRows.push({
        role_id: rId,
        role_label: cfg.label,
        outlet,
        pic: person,
        total_slot: totalSlot,
        slot_pending: slotPending,
        compliance_pct: compliancePct,
        prev_compliance_pct: prevCompliancePct,
        delta_compliance_pct: deltaCompliancePct,
        max_streak_pending: maxStreak,
        aging_terparah: classifyAgingBucket(maxStreak > 0, maxStreak),
        mttr_hari_kerja: outletMttr,
        jumlah_kunjungan: visitCount,
        total_durasi_menit: visitMins,
        tgl_kunjungan_terakhir: lastVisitDate,
        hari_sejak_kunjungan: daysSinceLastVisit,
        blind_spot_flag: visitCount === 0 ? 1 : 0,
        rasio_menit_per_pending: rasioMenitPending,
        dampak_h1_pending_delta: avgH1Delta,
      });
    }
  }

  // ==================== 15. fact_rekonsiliasi_anomali (K6 + K2) ====================
  const factAnomaliRows: Array<Record<string, DatasetCellValue>> = [];
  const seenAnomaliKeys = new Set<string>();
  const pushAnomali = (row: {
    key: string;
    tanggal: string;
    role_id: string;
    role_label: string;
    pic: string;
    outlet: string;
    jenis_anomali: string;
    tingkat_keparahan: 'TINGGI' | 'SEDANG';
    referensi: string;
    detail_anomali: string;
  }) => {
    if (seenAnomaliKeys.has(row.key)) return;
    seenAnomaliKeys.add(row.key);
    factAnomaliRows.push({
      anomali_id: row.key,
      tanggal: row.tanggal,
      bulan: row.tanggal ? row.tanggal.slice(0, 7) : '',
      role_id: row.role_id,
      role_label: row.role_label,
      pic: row.pic,
      outlet: row.outlet,
      jenis_anomali: row.jenis_anomali,
      tingkat_keparahan: row.tingkat_keparahan,
      referensi: row.referensi,
      detail_anomali: row.detail_anomali,
    });
  };

  // (a) Assign Kalender anomalies: completed without visit OR overdue assigned without returnTime
  for (const ar of factAssignRows) {
    const d = String(ar.tanggal || '');
    if (!d || d > today) continue;
    const status = String(ar.status_assign || '');
    const hasVisit = Number(ar.tercatat_kunjungan || 0) === 1;
    if (status === 'completed' && !hasVisit) {
      pushAnomali({
        key: `asg_novisit_${ar.event_id}_${d}_${ar.pic}`,
        tanggal: d,
        role_id: String(ar.role_id),
        role_label: String(ar.role_label),
        pic: String(ar.pic),
        outlet: String(ar.outlet || '-'),
        jenis_anomali: 'ASSIGN_TANPA_KUNJUNGAN',
        tingkat_keparahan: 'TINGGI',
        referensi: String(ar.judul_tugas || ar.event_id),
        detail_anomali: `Assign berstatus SELESAI (pulang ${ar.jam_pulang || '-'}) tetapi tidak tercatat di Kunjungan outlet ${ar.outlet || '-'}.`,
      });
    } else if (status === 'assigned' && d < today) {
      pushAnomali({
        key: `asg_overdue_${ar.event_id}_${d}_${ar.pic}`,
        tanggal: d,
        role_id: String(ar.role_id),
        role_label: String(ar.role_label),
        pic: String(ar.pic),
        outlet: String(ar.outlet || '-'),
        jenis_anomali: 'ASSIGN_BELUM_LAPOR_PULANG',
        tingkat_keparahan: 'TINGGI',
        referensi: String(ar.judul_tugas || ar.event_id),
        detail_anomali: `Tanggal penugasan (${d}) sudah lewat namun PIC belum mengisi jam pulang atau alasan batal.`,
      });
    }
  }

  // (b) Overlapping visit intervals & manual visits without returnTime + own workspace input during Cuti/Off
  for (const rId of targetRoles) {
    const cfg = roleConfigs[rId];
    const ws = allWorkspaces[rId];
    if (!cfg || !ws) continue;
    const persons = getPersonList(cfg.outlets).filter(
      (p) => picFilter === 'ALL' || p === picFilter
    );

    for (const d of evalDays) {
      for (const person of persons) {
        const v = ws.visit[`${person}|${d}`];
        const allEntries = getVisitEntries(v).filter(
          (e) => outletFilter === 'ALL' || (e.outlet || '') === outletFilter
        );

        // Missing return time on past manual visit
        if (d < today) {
          allEntries.forEach((e, idx) => {
            if (!e.assignEventId && e.f && !e.t) {
              pushAnomali({
                key: `visit_noret_${rId}_${person}_${d}_${e.id || idx}`,
                tanggal: d,
                role_id: rId,
                role_label: cfg.label,
                pic: person,
                outlet: e.outlet || '-',
                jenis_anomali: 'KUNJUNGAN_TANPA_JAM_PULANG',
                tingkat_keparahan: 'SEDANG',
                referensi: `Mulai ${e.f}`,
                detail_anomali: `Kunjungan manual mulai ${e.f} WIB di ${e.outlet || '(tanpa outlet)'} belum diisi jam pulang.`,
              });
            }
          });
        }

        // Overlapping visit intervals on same day
        const timed = allEntries.filter((e) => e.f && e.t && e.t > e.f);
        for (let i = 0; i < timed.length; i++) {
          for (let j = i + 1; j < timed.length; j++) {
            const a = timed[i];
            const b = timed[j];
            if (a.f < b.t && b.f < a.t) {
              pushAnomali({
                key: `visit_overlap_${rId}_${person}_${d}_${i}_${j}`,
                tanggal: d,
                role_id: rId,
                role_label: cfg.label,
                pic: person,
                outlet: `${a.outlet || '-'} & ${b.outlet || '-'}`,
                jenis_anomali: 'JAM_KUNJUNGAN_BENTROK',
                tingkat_keparahan: 'TINGGI',
                referensi: `${a.f}-${a.t} vs ${b.f}-${b.t}`,
                detail_anomali: `Jadwal kunjungan bentrok pada hari yang sama: ${a.outlet || '-'} (${a.f}–${a.t}) bertabrakan dengan ${b.outlet || '-'} (${b.f}–${b.t}).`,
              });
            }
          }
        }

        // Non-admin workspace entry submitted while PIC is on personal Cuti/Off
        const picOutlets = cfg.outlets
          .filter(
            (o) => o.person === person && (outletFilter === 'ALL' || o.code === outletFilter)
          )
          .map((o) => o.code);
        for (const outlet of picOutlets) {
          for (const t of cfg.tasks) {
            const rawEnt = ws.ent[outlet]?.[`${d}|${t.key}`];
            if (!rawEnt || rawEnt.byAdmin || !rawEnt.ts) continue;
            const tsDate = toWibIsoDate(rawEnt.ts);
            const onLeaveDay = isPicPersonalLeaveOnDate(rId, person, d);
            const onLeaveSubmit = isPicPersonalLeaveOnDate(rId, person, tsDate);
            if (onLeaveDay || onLeaveSubmit) {
              pushAnomali({
                key: `cuti_ent_${rId}_${outlet}_${d}_${t.key}`,
                tanggal: onLeaveDay ? d : tsDate,
                role_id: rId,
                role_label: cfg.label,
                pic: person,
                outlet,
                jenis_anomali: 'INPUT_SAAT_CUTI_OFF',
                tingkat_keparahan: 'SEDANG',
                referensi: t.label,
                detail_anomali: `Terdapat input tugas "${t.label}" (jam ${toWibTimeString(rawEnt.ts)} WIB) saat PIC tercatat status Cuti/Off.`,
              });
            }
          }
        }
      }
    }
  }

  // (c) Log-based anomalies: backward date edits & input during Cuti/Off
  for (const lr of factInputLogRows) {
    if (Number(lr.is_mundur_tanggal || 0) === 1) {
      pushAnomali({
        key: `mundur_${lr.log_id}`,
        tanggal: String(lr.tanggal_kerja || lr.tanggal_input_wib),
        role_id: String(lr.role_id),
        role_label: String(lr.role_label),
        pic: String(lr.pic),
        outlet: String(lr.outlet),
        jenis_anomali: 'MUNDUR_TANGGAL_UPDATE',
        tingkat_keparahan: 'SEDANG',
        referensi: String(lr.task_key || lr.action_type),
        detail_anomali: `Tanggal update dimundurkan dari ${lr.nilai_lama} menjadi ${lr.nilai_baru} oleh ${lr.user_name} (${lr.jam_input_wib} WIB).`,
      });
    }
    if (Number(lr.is_input_saat_cuti || 0) === 1) {
      pushAnomali({
        key: `cuti_log_${lr.log_id}`,
        tanggal: String(lr.tanggal_kerja || lr.tanggal_input_wib),
        role_id: String(lr.role_id),
        role_label: String(lr.role_label),
        pic: String(lr.pic),
        outlet: String(lr.outlet),
        jenis_anomali: 'INPUT_SAAT_CUTI_OFF',
        tingkat_keparahan: 'SEDANG',
        referensi: String(lr.action_type),
        detail_anomali: `Aktivitas ${lr.action_type} tercatat oleh ${lr.user_name} pada saat jadwal Cuti/Off (${lr.details}).`,
      });
    }
  }

  factAnomaliRows.sort(
    (a, b) =>
      String(b.tanggal).localeCompare(String(a.tanggal)) ||
      String(a.tingkat_keparahan).localeCompare(String(b.tingkat_keparahan)) ||
      String(a.pic).localeCompare(String(b.pic))
  );

  const metaById = Object.fromEntries(DATASET_TABLE_DEFINITIONS.map((d) => [d.id, d])) as Record<
    DatasetTableId,
    DatasetTableMeta
  >;

  const tables: Record<DatasetTableId, DatasetTable> = {
    fact_task_harian: {
      id: 'fact_task_harian',
      label: 'fact_task_harian',
      group: 'fact',
      description: metaById.fact_task_harian.description,
      columns: [
        'role_id',
        'role_label',
        'pic',
        'outlet',
        'task_key',
        'task_label',
        'tipe_input',
        'formula_type',
        'tanggal',
        'bulan',
        'minggu_mulai',
        'hari',
        'hari_kerja_ke',
        'tgl_update',
        'rumus_tgl',
        'selisih',
        'pending',
        'belum_input',
        'streak_pending',
        'input_jam_wib',
        'jeda_input_hari_kerja',
        'backfill_hari',
        'sumber',
        'sumber_hari',
        'by_admin',
        'keterangan',
        'aging_bucket',
        'input_window_wib',
        'is_same_day_input',
      ],
      rows: factTaskRows,
    },
    fact_pic_harian: {
      id: 'fact_pic_harian',
      label: 'fact_pic_harian',
      group: 'fact',
      description: metaById.fact_pic_harian.description,
      columns: [
        'role_id',
        'role_label',
        'pic',
        'tanggal',
        'bulan',
        'minggu_mulai',
        'hari',
        'hari_kerja_ke',
        'jumlah_outlet',
        'jumlah_tugas',
        'total_slot',
        'slot_update',
        'slot_pending',
        'slot_belum_input',
        'compliance_pct',
        'avg_selisih',
        'backfill_slot',
        'visit_ok',
        'jumlah_kunjungan',
        'first_input_wib',
        'last_input_wib',
        'same_day_slot',
        'on_time_input_pct',
        'revisi_count',
        'mundur_tanggal_count',
        'workload_index',
      ],
      rows: factPicRows,
    },
    fact_kpi_periode_pic: {
      id: 'fact_kpi_periode_pic',
      label: 'fact_kpi_periode_pic',
      group: 'fact',
      description: metaById.fact_kpi_periode_pic.description,
      columns: [
        'role_id',
        'role_label',
        'pic',
        'periode_mulai',
        'periode_selesai',
        'jumlah_outlet',
        'hari_kerja_efektif',
        'hari_cuti_off',
        'total_slot',
        'workload_share_pct',
        'workload_index',
        'slot_update',
        'slot_pending',
        'slot_blank',
        'compliance_pct',
        'prev_compliance_pct',
        'delta_compliance_pct',
        'avg_selisih',
        'prev_avg_selisih',
        'delta_avg_selisih',
        'mttr_hari_kerja',
        'pending_kritis_7plus',
        'same_day_input_pct',
        'backfill_pct',
        'total_revisi',
        'mundur_tanggal_count',
        'jam_input_dominan',
        'total_kunjungan',
        'prev_kunjungan',
        'delta_kunjungan',
        'durasi_kunjungan_menit',
        'workload_adjusted_kpi',
        'tren_performa',
      ],
      rows: factKpiPeriodePicRows,
    },
    fact_cakupan_kunjungan_outlet: {
      id: 'fact_cakupan_kunjungan_outlet',
      label: 'fact_cakupan_kunjungan_outlet',
      group: 'fact',
      description: metaById.fact_cakupan_kunjungan_outlet.description,
      columns: [
        'role_id',
        'role_label',
        'outlet',
        'pic',
        'total_slot',
        'slot_pending',
        'compliance_pct',
        'prev_compliance_pct',
        'delta_compliance_pct',
        'max_streak_pending',
        'aging_terparah',
        'mttr_hari_kerja',
        'jumlah_kunjungan',
        'total_durasi_menit',
        'tgl_kunjungan_terakhir',
        'hari_sejak_kunjungan',
        'blind_spot_flag',
        'rasio_menit_per_pending',
        'dampak_h1_pending_delta',
      ],
      rows: factCakupanOutletRows,
    },
    fact_rekonsiliasi_anomali: {
      id: 'fact_rekonsiliasi_anomali',
      label: 'fact_rekonsiliasi_anomali',
      group: 'fact',
      description: metaById.fact_rekonsiliasi_anomali.description,
      columns: [
        'anomali_id',
        'tanggal',
        'bulan',
        'role_id',
        'role_label',
        'pic',
        'outlet',
        'jenis_anomali',
        'tingkat_keparahan',
        'referensi',
        'detail_anomali',
      ],
      rows: factAnomaliRows,
    },
    fact_kunjungan: {
      id: 'fact_kunjungan',
      label: 'fact_kunjungan',
      group: 'fact',
      description: metaById.fact_kunjungan.description,
      columns: [
        'role_id',
        'role_label',
        'pic',
        'tanggal',
        'bulan',
        'minggu_mulai',
        'hari',
        'urutan_kunjungan',
        'outlet',
        'jam_mulai',
        'jam_selesai',
        'durasi_menit',
        'kategori',
        'keterangan',
        'total_kunjungan_hari_ini',
      ],
      rows: factKunjunganRows,
    },
    fact_input_log: {
      id: 'fact_input_log',
      label: 'fact_input_log',
      group: 'fact',
      description: metaById.fact_input_log.description,
      columns: [
        'log_id',
        'client_ts',
        'tanggal_input_wib',
        'jam_input_wib',
        'role_id',
        'role_label',
        'action_type',
        'user_email',
        'user_name',
        'user_role',
        'pic',
        'outlet',
        'tanggal_kerja',
        'bulan_kerja',
        'task_key',
        'nilai_lama',
        'nilai_baru',
        'catatan_lama',
        'catatan_baru',
        'aksi',
        'revisi_ke',
        'item_count',
        'details',
        'input_window_wib',
        'is_mundur_tanggal',
        'is_input_saat_cuti',
      ],
      rows: factInputLogRows,
    },
    fact_cuti_off: {
      id: 'fact_cuti_off',
      label: 'fact_cuti_off',
      group: 'fact',
      description: metaById.fact_cuti_off.description,
      columns: [
        'leave_id',
        'requester_email',
        'requester_name',
        'pic',
        'role_id',
        'role_label',
        'leave_type',
        'leave_type_label',
        'date_from',
        'date_to',
        'bulan',
        'working_days_count',
        'status',
        'status_label',
        'mengurangi_kpi',
        'reason',
        'reviewed_by_email',
        'reviewed_by_name',
        'review_note',
        'reviewed_at_iso',
        'created_at_iso',
      ],
      rows: factCutiOffRows,
    },
    fact_assign_kalender: {
      id: 'fact_assign_kalender',
      label: 'fact_assign_kalender',
      group: 'fact',
      description: metaById.fact_assign_kalender.description,
      columns: [
        'event_id',
        'tanggal',
        'bulan',
        'hari',
        'jam_berangkat',
        'assign_scope',
        'role_id',
        'role_label',
        'pic',
        'outlet',
        'judul_tugas',
        'status_assign',
        'jam_pulang',
        'durasi_menit',
        'tercatat_kunjungan',
        'alasan_batal',
        'catatan',
        'created_by_email',
        'created_by_name',
      ],
      rows: factAssignRows,
    },
    fact_saved_record: {
      id: 'fact_saved_record',
      label: 'fact_saved_record',
      group: 'fact',
      description: metaById.fact_saved_record.description,
      columns: [
        'record_id',
        'ref_code',
        'prefix',
        'yymm',
        'department',
        'tanggal',
        'bulan',
        'pic',
        'outlet',
        'summary',
        'notes',
        'created_by_email',
        'created_by_name',
        'created_at_iso',
        'updated_at_iso',
      ],
      rows: factSavedRecordRows,
    },
    dim_outlet: {
      id: 'dim_outlet',
      label: 'dim_outlet',
      group: 'dim',
      description: metaById.dim_outlet.description,
      columns: ['role_id', 'role_label', 'outlet_code', 'pic', 'urutan_outlet'],
      rows: dimOutletRows,
    },
    dim_task: {
      id: 'dim_task',
      label: 'dim_task',
      group: 'dim',
      description: metaById.dim_task.description,
      columns: [
        'role_id',
        'role_label',
        'task_key',
        'task_label',
        'short_label',
        'tipe_input',
        'formula_type',
        'tolerance_offset',
        'ref_task_key',
        'formula_note',
        'jadwal_mode',
        'jadwal_detail',
        'urutan_tugas',
      ],
      rows: dimTaskRows,
    },
    dim_day_adjustment: {
      id: 'dim_day_adjustment',
      label: 'dim_day_adjustment',
      group: 'dim',
      description: metaById.dim_day_adjustment.description,
      columns: [
        'adjustment_id',
        'sumber',
        'role_id',
        'role_label',
        'type',
        'type_label',
        'scope',
        'pic',
        'date_from',
        'date_to',
        'note',
      ],
      rows: dimDayAdjustmentRows,
    },
    dim_kalender: {
      id: 'dim_kalender',
      label: 'dim_kalender',
      group: 'dim',
      description: metaById.dim_kalender.description,
      columns: [
        'event_id',
        'occurrence_date',
        'bulan',
        'hari',
        'start_time',
        'title',
        'event_type',
        'assign_scope',
        'assigned_pic',
        'assigned_outlet',
        'visible_to',
        'visible_to_count',
        'is_recurring',
        'repeat_freq',
        'notes',
        'created_by_email',
        'created_by_name',
      ],
      rows: dimKalenderRows,
    },
    dim_akun: {
      id: 'dim_akun',
      label: 'dim_akun',
      group: 'dim',
      description: metaById.dim_akun.description,
      columns: ['email', 'nama', 'role', 'pic_name', 'active'],
      rows: dimAkunRows,
    },
  };

  const orderedTables = DATASET_TABLE_DEFINITIONS.map((def) => tables[def.id]);

  return {
    generatedAtIso: new Date().toISOString(),
    periodStart: evalDays[0] || effFrom || '',
    periodEnd: maxEvalDay || effTo || '',
    workingDaysCount: evalDays.length,
    tables,
    orderedTables,
  };
}

export function datasetTableToCsv(
  table: DatasetTable,
  options: CsvExportOptions = CSV_PRESET_OPTIONS.excel_id
): string {
  const { delimiter, decimalSeparator, bom } = options;
  const headerLine = table.columns
    .map((c) => escapeCsvCell(c, { delimiter, decimalSeparator }))
    .join(delimiter);
  const bodyLines = table.rows.map((row) =>
    table.columns
      .map((col) => escapeCsvCell(row[col] ?? '', { delimiter, decimalSeparator }))
      .join(delimiter)
  );
  const csv = [headerLine, ...bodyLines].join('\r\n');
  return bom ? `\uFEFF${csv}` : csv;
}

export function datasetTableToTsv(table: DatasetTable): string {
  const cleanCell = (val: DatasetCellValue | undefined): string =>
    String(val ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  const header = table.columns.map(cleanCell).join('\t');
  const body = table.rows.map((row) =>
    table.columns.map((col) => cleanCell(row[col])).join('\t')
  );
  return [header, ...body].join('\n');
}

export function datasetTableToJson(table: DatasetTable): string {
  return JSON.stringify(
    {
      tableId: table.id,
      description: table.description,
      rowCount: table.rows.length,
      columns: table.columns,
      rows: table.rows,
    },
    null,
    2
  );
}

export function buildDatasetReadme(
  dataset: BuiltDataset,
  includedIds: DatasetTableId[],
  options: CsvExportOptions
): string {
  const lines: string[] = [
    'UPDATE HARIAN OUTLET — PAKET DATASET MENTAH (STAR SCHEMA)',
    '==========================================================',
    `Dibuat pada    : ${dataset.generatedAtIso}`,
    `Periode data   : ${dataset.periodStart || '-'} s.d. ${dataset.periodEnd || '-'} (${dataset.workingDaysCount} hari kerja)`,
    `Format CSV     : delimiter "${options.delimiter}", pemisah desimal "${options.decimalSeparator}", UTF-8 BOM ${options.bom ? 'aktif' : 'nonaktif'}`,
    '',
    'ATURAN DATA:',
    '- Semua tanggal menggunakan format ISO YYYY-MM-DD (kecuali entri tugas bulanan YYYY-MM).',
    '- Semua nilai numerik murni angka (tanpa simbol "+", "%", atau "x").',
    '- Kolom flag biner menggunakan 1 (ya) / 0 (tidak).',
    '- Jam input menggunakan zona waktu WIB tetap (UTC+7).',
    '',
    'DAFTAR TABEL YANG DISERTAKAN:',
  ];

  for (const id of includedIds) {
    const t = dataset.tables[id];
    if (!t) continue;
    lines.push(`- ${t.id}.csv (${t.rows.length} baris, ${t.columns.length} kolom)`);
    lines.push(`  Deskripsi : ${t.description}`);
    lines.push(`  Kolom     : ${t.columns.join(', ')}`);
  }

  return `${lines.join('\r\n')}\r\n`;
}

// ==================== PURE-TS STORE-MODE ZIP BUILDER ====================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const utf8Encoder = new TextEncoder();

function encodeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const wib = new Date(date.getTime() + 7 * 3600 * 1000);
  const year = Math.max(1980, wib.getUTCFullYear());
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const hours = wib.getUTCHours();
  const mins = wib.getUTCMinutes();
  const secs = Math.floor(wib.getUTCSeconds() / 2);
  const dosTime = (hours << 11) | (mins << 5) | secs;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

export interface ZipEntryInput {
  name: string;
  content: string | Uint8Array;
  mtime?: Date;
}

export function buildZip(entries: ZipEntryInput[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = utf8Encoder.encode(entry.name);
    const dataBytes =
      typeof entry.content === 'string'
        ? utf8Encoder.encode(entry.content)
        : entry.content;
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;
    const { dosTime, dosDate } = encodeDosDateTime(entry.mtime || new Date());

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression method 0 (STORE)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central directory header (46 bytes + filename)
    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cv.setUint16(10, 0, true); // compression method 0 (STORE)
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra length
    cv.setUint16(32, 0, true); // comment length
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, localOffset, true);
    cdHeader.set(nameBytes, 46);

    centralParts.push(cdHeader);
    localOffset += localHeader.length + dataBytes.length;
  }

  const centralDirSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, localOffset, true);
  ev.setUint16(20, 0, true);

  const totalSize = localOffset + centralDirSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);

  return out;
}

export function downloadBinaryFile(
  filename: string,
  bytes: Uint8Array,
  mimeType: string = 'application/zip'
) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
