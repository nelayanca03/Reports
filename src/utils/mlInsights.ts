import {
  CalculatedTask,
  InputLogEntry,
  OperationalRoleId,
  OutletStoreState,
  RoleConfig,
  TaskDefinition,
} from '../types/outlet';
import {
  buildMonthWorkingDays,
  buildMonthsWorkingDays,
  calcTask,
  diffDays,
  escapeCsv,
  fmtDate,
  fmtDateLong,
  getEffectiveWorkingDaysForPerson,
  getOrderedOperationalRoles,
  getOrderedRoleIds,
  getPersonList,
  getSelectableMonths,
  getCountableVisitEntries,
  getTaskInputType,
  isSunday,
  isTaskActiveOnDay,
  parseUtcDate,
  shiftIsoDays,
} from './outletLogic';

export type MlModuleGroup = 'risk' | 'performance' | 'visit' | 'action';

export type MlModuleId =
  | 'action_plan'
  | 'risk_forecast'
  | 'eom_readiness'
  | 'pic_kpi_forecast'
  | 'visit_planner';

export interface MlModuleDefinition {
  id: MlModuleId;
  code: string;
  group: MlModuleGroup;
  groupLabel: string;
  title: string;
  shortTitle: string;
  subtitle: string;
  methodNote: string;
}

export const ML_MODULE_DEFINITIONS: MlModuleDefinition[] = [
  {
    id: 'action_plan',
    code: '01',
    group: 'action',
    groupLabel: 'A. Action Plan Prioritas',
    title: 'Auto-Action List & Briefing Prioritas Harian',
    shortTitle: 'Action Plan ML',
    subtitle: 'Gabungan sinyal risiko pending, kesiapan closing, dan urgensi kunjungan menjadi daftar tindak lanjut siap eksekusi.',
    methodNote: 'Multi-Signal Prioritization (Risiko Pending + EOM + Rapel + Kunjungan)',
  },
  {
    id: 'risk_forecast',
    code: '02',
    group: 'risk',
    groupLabel: 'B. Prediksi Risiko & Closing',
    title: 'Prediksi Risiko PENDING Hari Kerja Berikutnya',
    shortTitle: 'Risiko PENDING',
    subtitle: 'Memprediksi outlet & tugas yang paling berisiko jatuh PENDING pada hari kerja berikutnya.',
    methodNote: 'EWMA Trend + Regresi Linear + Pola Hari Kerja + Sinyal Dependensi',
  },
  {
    id: 'eom_readiness',
    code: '03',
    group: 'risk',
    groupLabel: 'B. Prediksi Risiko & Closing',
    title: 'Prediksi Kesiapan Closing Akhir Bulan (EOM)',
    shortTitle: 'Kesiapan Closing',
    subtitle: 'Proyeksi penyelesaian seluruh tugas bulanan, mingguan, dan harian sebelum tutup buku.',
    methodNote: 'Velocity Projection vs Sisa Hari Kerja Bulan Berjalan',
  },
  {
    id: 'pic_kpi_forecast',
    code: '04',
    group: 'performance',
    groupLabel: 'C. Proyeksi Target KPI PIC',
    title: 'Proyeksi Ranking & Simulasi Target Minimal KPI PIC',
    shortTitle: 'Proyeksi KPI PIC',
    subtitle: 'Memproyeksikan kepatuhan akhir periode tiap PIC dan target slot harian agar tembus target aman.',
    methodNote: 'Weighted Compliance Forecast + Target Gap Solver',
  },
  {
    id: 'visit_planner',
    code: '05',
    group: 'visit',
    groupLabel: 'D. Prioritas Kunjungan Lapangan',
    title: 'Rekomendasi Prioritas Kunjungan Outlet',
    shortTitle: 'Prioritas Kunjungan',
    subtitle: 'Urutan outlet paling mendesak untuk dikunjungi berdasarkan risiko tugas & jarak kunjungan terakhir.',
    methodNote: 'Composite Visit Urgency Index (Risk × Visit Recency × Chronic Lag)',
  },
];

export type MlCellTone = 'danger' | 'warn' | 'ok' | 'neutral';

export interface MlTableRow {
  key: string;
  tone?: MlCellTone;
  cells: Array<string | number>;
}

export interface MlModuleResult {
  id: MlModuleId;
  columns: string[];
  rows: MlTableRow[];
  filename: string;
  subtitle: string;
  takeaways: string[];
}

export interface MlRoleCoverage {
  roleId: OperationalRoleId;
  label: string;
  taskCount: number;
  outletCount: number;
  picCount: number;
  entryCount: number;
}

export interface MlOverviewStats {
  highRiskSlots: number;
  eomAtRiskOutlets: number;
  realtimeInputPct: number | null;
  p1ActionCount: number;
  evaluatedOutlets: number;
  evaluatedTasks: number;
}

export interface MlInsightsSuite {
  roleCoverage: MlRoleCoverage[];
  overview: MlOverviewStats;
  modules: Record<MlModuleId, MlModuleResult>;
  evaluationPeriodLabel: string;
}

export interface ComputeMlSuiteParams {
  roleFilter: 'ALL' | OperationalRoleId;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  allWorkspaces: Record<OperationalRoleId, OutletStoreState>;
  inputLogs: InputLogEntry[];
  availableDays: string[];
  today: string;
  dateFrom?: string;
  dateTo?: string;
  picFilter: string;
  outletFilter: string;
  kpiTargetPct: number;
}

const WEEKDAY_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

function mean(nums: number[]): number {
  if (!nums.length) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function ewma(nums: number[], alpha = 0.35): number {
  if (!nums.length) return 0;
  let s = nums[0];
  for (let i = 1; i < nums.length; i++) {
    s = alpha * nums[i] + (1 - alpha) * s;
  }
  return s;
}

function linearSlope(nums: number[]): number {
  const n = nums.length;
  if (n <= 1) return 0;
  const xMean = (n - 1) / 2;
  const yMean = mean(nums);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - xMean;
    num += dx * (nums[i] - yMean);
    den += dx * dx;
  }
  return den === 0 ? 0 : num / den;
}

function getNextWorkingDay(isoDate: string): string {
  const next = shiftIsoDays(isoDate, 1);
  return isSunday(next) ? shiftIsoDays(next, 1) : next;
}

function suggestAuditCategory(tasks: TaskDefinition[], problemTaskKeys: string[]): string {
  const labels = problemTaskKeys
    .map((k) => tasks.find((t) => t.key === k))
    .filter((t): t is TaskDefinition => Boolean(t));

  const joined = labels.map((t) => `${t.key} ${t.label}`.toLowerCase()).join(' ');
  const hasMonthTask = labels.some((t) => getTaskInputType(t) === 'month');

  if (joined.includes('memo') || joined.includes('discrep') || hasMonthTask) {
    return 'Pengecekkan Discrepancy';
  }
  if (
    joined.includes('konv') ||
    joined.includes('bt') ||
    joined.includes('stock') ||
    joined.includes('opname')
  ) {
    return 'Stock Opname';
  }
  if (
    joined.includes('ham') ||
    joined.includes('bm') ||
    joined.includes('barang masuk') ||
    joined.includes('invent')
  ) {
    return 'Pengecekkan Inventory';
  }
  if (joined.includes('asset') || joined.includes('aset') || joined.includes('gl')) {
    return 'Pengecekkan Asset';
  }
  if (joined.includes('jual') || joined.includes('sales')) {
    return 'Pengecekkan Inventory';
  }
  return 'Stock Opname';
}

interface SlotObs {
  roleId: OperationalRoleId;
  roleLabel: string;
  pic: string;
  outlet: string;
  task: TaskDefinition;
  days: string[];
  calcs: CalculatedTask[];
  latest: CalculatedTask;
  avgPm: number;
  ewmaPm: number;
  slope: number;
  pendingRate: number;
  backfillRate: number;
  riskProbPct: number;
  riskLevel: 'Tinggi' | 'Sedang' | 'Rendah';
  projectedNextPm: number;
  driverText: string;
  nextAction: string;
}

export function computeMlInsightsSuite(params: ComputeMlSuiteParams): MlInsightsSuite {
  const {
    roleFilter,
    roleConfigs,
    allWorkspaces,
    availableDays,
    today,
    dateFrom,
    dateTo,
    picFilter,
    outletFilter,
    kpiTargetPct,
  } = params;

  const baseDays = (
    availableDays.length > 0 ? availableDays : buildMonthsWorkingDays(getSelectableMonths(today))
  ).filter((d) => !isSunday(d) && d <= today);

  const rawFrom = (dateFrom || '').trim();
  const rawTo = (dateTo || '').trim();
  const effFrom = rawFrom && rawTo && rawFrom > rawTo ? rawTo : rawFrom;
  const effTo = rawFrom && rawTo && rawFrom > rawTo ? rawFrom : rawTo;

  const evalDays = baseDays.filter(
    (d) => (!effFrom || d >= effFrom) && (!effTo || d <= effTo)
  );
  const safeEvalDays = evalDays.length > 0 ? evalDays : baseDays.slice(-14);
  const anchorDay = safeEvalDays[safeEvalDays.length - 1] || today;
  const nextWorkDay = getNextWorkingDay(anchorDay);
  const nextWeekdayDow = parseUtcDate(nextWorkDay).getUTCDay();
  const nextWeekdayLabel = WEEKDAY_ID[nextWeekdayDow] || 'Besok';

  const evaluationPeriodLabel =
    safeEvalDays.length > 0
      ? `${fmtDate(safeEvalDays[0])} – ${fmtDateLong(anchorDay)} (${safeEvalDays.length} hari kerja)`
      : fmtDateLong(today);

  const orderedOperationalRoles = getOrderedOperationalRoles(roleConfigs);
  const targetRoles: OperationalRoleId[] =
    roleFilter === 'ALL' ? getOrderedRoleIds(roleConfigs) : [roleFilter];
  const roleSlug = roleFilter === 'ALL' ? 'semua-role' : roleFilter;
  const targetKpi = clamp(kpiTargetPct || 90, 50, 100);

  // Role coverage summary across all operational roles (built-in + custom)
  const roleCoverage: MlRoleCoverage[] = orderedOperationalRoles.map((r) => {
    const cfg = roleConfigs[r.id];
    const ws = allWorkspaces[r.id];
    const entryCount = Object.values(ws?.ent || {}).reduce(
      (sum, m) => sum + Object.keys(m).length,
      0
    );
    return {
      roleId: r.id,
      label: cfg?.label || r.label,
      taskCount: cfg?.tasks?.length || 0,
      outletCount: cfg?.outlets?.length || 0,
      picCount: getPersonList(cfg?.outlets || []).length,
      entryCount,
    };
  });

  // Collect full slot observations dynamically for selected role(s)
  const slotObservations: SlotObs[] = [];
  const evalMonthKey = anchorDay.slice(0, 7);
  const monthAllWorkDays = buildMonthWorkingDays(evalMonthKey);
  const remainingMonthWorkDays = monthAllWorkDays.filter((d) => d > anchorDay).length;

  let totalOwnAll = 0;
  let totalRealtimeAll = 0;

  for (const rId of targetRoles) {
    const cfg = roleConfigs[rId];
    const ws = allWorkspaces[rId];
    if (!cfg || !ws || cfg.tasks.length === 0 || cfg.outlets.length === 0) continue;

    const allRoleDays = baseDays.length > 0 ? baseDays : safeEvalDays;

    for (const { code: outlet, person } of cfg.outlets) {
      if (picFilter !== 'ALL' && person !== picFilter) continue;
      if (outletFilter !== 'ALL' && outlet !== outletFilter) continue;

      const personEvalDays = getEffectiveWorkingDaysForPerson(
        safeEvalDays,
        cfg.dayAdjustments,
        person
      );
      if (personEvalDays.length === 0) continue;

      for (const task of cfg.tasks) {
        const taskEvalDays = personEvalDays.filter((d) => isTaskActiveOnDay(task, d));
        if (!taskEvalDays.length) continue;
        const calcs = taskEvalDays.map((d) =>
          calcTask(ws, allRoleDays.length ? allRoleDays : safeEvalDays, cfg.tasks, outlet, d, task.key, today)
        );
        if (!calcs.length) continue;
        const latest = calcs[calcs.length - 1];
        const pms = calcs.map((c) => c.pm);
        const avgPm = mean(pms);
        const ewmaPm = ewma(pms, 0.35);
        const slope = linearSlope(pms);
        const pendingRate = calcs.filter((c) => c.pend).length / calcs.length;

        const ownCalcs = calcs.filter((c) => c.source === 'own');
        const backfillCount = ownCalcs.filter((c) => (c.backfillDays || 0) > 0).length;
        const backfillRate = ownCalcs.length > 0 ? backfillCount / ownCalcs.length : 0;
        totalOwnAll += ownCalcs.length;
        totalRealtimeAll += ownCalcs.length - backfillCount;

        // Same-weekday historical pending rate
        const sameDowCalcs = calcs.filter(
          (_, i) => parseUtcDate(taskEvalDays[i]).getUTCDay() === nextWeekdayDow
        );
        const sameDowPendRate = sameDowCalcs.length
          ? sameDowCalcs.filter((c) => c.pend).length / sameDowCalcs.length
          : pendingRate;

        // Consecutive pending streak at the end
        let pendingStreak = 0;
        for (let i = calcs.length - 1; i >= 0; i--) {
          if (calcs[i].pend) pendingStreak++;
          else break;
        }

        // Upstream dependency lag if ref_task
        let refTaskLag = false;
        let refTaskLabel = '';
        if (task.formulaType === 'ref_task' && task.refTaskKey) {
          const refDef = cfg.tasks.find((t) => t.key === task.refTaskKey);
          if (refDef) {
            refTaskLabel = refDef.shortLabel || refDef.label;
            const refCalc = calcTask(
              ws,
              allRoleDays.length ? allRoleDays : safeEvalDays,
              cfg.tasks,
              outlet,
              anchorDay,
              refDef.key,
              today
            );
            if (refCalc.pend || refCalc.pm < 0) refTaskLag = true;
          }
        }

        // Logistic risk probability model
        const deficitWeight = latest.d ? clamp(-ewmaPm, -2, 6) * 0.65 : 2.6;
        const slopeWeight = clamp(-slope, -1.5, 2.5) * 0.9;
        const streakWeight = clamp(pendingStreak, 0, 5) * 0.42;
        const dowWeight = (sameDowPendRate - 0.35) * 1.3;
        const depWeight = refTaskLag ? 0.95 : 0;
        const backfillWeight = backfillRate * 0.8;
        const rawLogit =
          -0.85 +
          deficitWeight +
          slopeWeight +
          streakWeight +
          dowWeight +
          depWeight +
          backfillWeight +
          (latest.pend ? 0.75 : -0.45);

        const riskProbPct = Math.round(clamp(sigmoid(rawLogit) * 100, 5, 98));
        const riskLevel: 'Tinggi' | 'Sedang' | 'Rendah' =
          riskProbPct >= 65 ? 'Tinggi' : riskProbPct >= 40 ? 'Sedang' : 'Rendah';

        // Projected next working day (+/-)
        const projectedNextPm = Number((ewmaPm + slope).toFixed(1));

        // Plain-Indonesian dominant risk driver
        const drivers: string[] = [];
        if (!latest.d) {
          drivers.push('Belum ada input sama sekali');
        } else {
          if (pendingStreak >= 2) drivers.push(`Pending ${pendingStreak} hari beruntun`);
          if (slope <= -0.15) drivers.push(`Tren melambat (${slope.toFixed(2)}/hr)`);
          if (refTaskLag && refTaskLabel) drivers.push(`Terhambat tugas hulu: ${refTaskLabel}`);
          if (sameDowPendRate >= 0.6 && sameDowCalcs.length >= 2) {
            drivers.push(`Rawan pending tiap hari ${nextWeekdayLabel}`);
          }
          if (backfillRate >= 0.35) {
            drivers.push(`Sering input rapel (${Math.round(backfillRate * 100)}%)`);
          }
        }
        if (drivers.length === 0) {
          drivers.push(
            latest.pend
              ? `Skor terakhir (${latest.pm}) masih di bawah toleransi`
              : `Performa stabil (EWMA ${ewmaPm >= 0 ? `+${ewmaPm.toFixed(1)}` : ewmaPm.toFixed(1)})`
          );
        }

        const nextAction =
          !latest.d
            ? `Segera lakukan input perdana ${task.label}`
            : riskLevel === 'Tinggi'
              ? refTaskLag && refTaskLabel
                ? `Kejar ${refTaskLabel} dulu lalu update ${task.shortLabel || task.label}`
                : `Prioritaskan update ${task.shortLabel || task.label} sebelum akhir hari ${nextWeekdayLabel}`
              : riskLevel === 'Sedang'
                ? `Pantau ${task.shortLabel || task.label} agar tidak turun ke zona pending`
                : 'Pertahankan ritme input rutin';

        slotObservations.push({
          roleId: rId,
          roleLabel: cfg.label,
          pic: person,
          outlet,
          task,
          days: taskEvalDays,
          calcs,
          latest,
          avgPm,
          ewmaPm,
          slope,
          pendingRate,
          backfillRate,
          riskProbPct,
          riskLevel,
          projectedNextPm,
          driverText: drivers.slice(0, 2).join(' · '),
          nextAction,
        });
      }
    }
  }

  const globalRealtimePct =
    totalOwnAll > 0 ? Math.round((totalRealtimeAll / totalOwnAll) * 100) : null;

  // ==================== MODULE 1: RISK FORECAST ====================
  const riskSorted = [...slotObservations].sort(
    (a, b) => b.riskProbPct - a.riskProbPct || a.latest.pm - b.latest.pm
  );
  const highRiskCount = riskSorted.filter((s) => s.riskLevel === 'Tinggi').length;
  const riskModule: MlModuleResult = {
    id: 'risk_forecast',
    columns: [
      'Prioritas Risiko',
      'Probabilitas Pending',
      'Workspace Role',
      'PIC',
      'Outlet',
      'Tugas',
      'Tipe Input',
      'Skor (+/-) Terakhir',
      'Proyeksi (+/-) Besok',
      'Faktor Pemicu Utama',
      'Rekomendasi Langkah Selanjutnya',
    ],
    rows: riskSorted.map((s) => {
      const iType = getTaskInputType(s.task);
      const iLabel = iType === 'month' ? 'Bulanan' : iType === 'week' ? 'Mingguan' : 'Harian';
      return {
        key: `risk|${s.roleId}|${s.outlet}|${s.task.key}`,
        tone: s.riskLevel === 'Tinggi' ? 'danger' : s.riskLevel === 'Sedang' ? 'warn' : 'ok',
        cells: [
          s.riskLevel,
          `${s.riskProbPct}%`,
          s.roleLabel,
          s.pic,
          s.outlet,
          s.task.label,
          iLabel,
          s.latest.d ? (s.latest.pm > 0 ? `+${s.latest.pm}` : `${s.latest.pm}`) : 'Belum Input',
          s.projectedNextPm > 0 ? `+${s.projectedNextPm}` : `${s.projectedNextPm}`,
          s.driverText,
          s.nextAction,
        ],
      };
    }),
    filename: `ml-risiko-pending-${roleSlug}-${anchorDay}.xlsx`,
    subtitle: `Target Prediksi: ${fmtDateLong(nextWorkDay)} (${nextWeekdayLabel}) · Basis: ${evaluationPeriodLabel}`,
    takeaways: riskSorted.length
      ? [
          `${highRiskCount} dari ${riskSorted.length} slot tugas berisiko TINGGI jatuh PENDING pada hari kerja berikutnya.`,
          riskSorted[0]
            ? `Risiko tertinggi: ${riskSorted[0].outlet} (${riskSorted[0].pic}) — ${riskSorted[0].task.label} (${riskSorted[0].riskProbPct}%: ${riskSorted[0].driverText}).`
            : 'Tidak ada data.',
          `Target berikutnya (${nextWeekdayLabel}, ${fmtDate(nextWorkDay)}): fokuskan follow-up ke slot risiko ≥ 65% sebelum penutupan hari kerja.`,
        ]
      : ['Belum ada tugas/outlet aktif pada workspace role terpilih untuk diprediksi.'],
  };

  // ==================== MODULE 2: EOM READINESS ====================
  const outletGroupMap = new Map<string, SlotObs[]>();
  for (const s of slotObservations) {
    const k = `${s.roleId}|${s.outlet}`;
    const arr = outletGroupMap.get(k) || [];
    arr.push(s);
    outletGroupMap.set(k, arr);
  }

  const eomRecords: Array<{
    key: string;
    outletKey: string;
    tone: MlCellTone;
    statusOrder: number;
    readinessScore: number;
    cells: Array<string | number>;
  }> = [];

  for (const [k, slots] of outletGroupMap.entries()) {
    const first = slots[0];
    const monthlySlots = slots.filter((s) => getTaskInputType(s.task) === 'month');
    const periodicOrDailySlots = slots.filter((s) => getTaskInputType(s.task) !== 'month');

    const latestPendTasks = slots.filter((s) => s.latest.pend);
    const avgCurrentPm = mean(slots.map((s) => (s.latest.d ? s.latest.pm : -3)));
    const avgSlope = mean(slots.map((s) => s.slope));
    const projectedEomPm = Number(
      (avgCurrentPm + avgSlope * Math.min(remainingMonthWorkDays, 6)).toFixed(1)
    );

    const monthlySummary =
      monthlySlots.length > 0
        ? monthlySlots
            .map(
              (m) =>
                `${m.task.shortLabel || m.task.label}: ${m.latest.d ? m.latest.d.slice(0, 7) : 'Kosong'} (${m.latest.pend ? 'Pending' : 'Siap'})`
            )
            .join('; ')
        : `${periodicOrDailySlots.filter((x) => !x.latest.pend).length}/${periodicOrDailySlots.length} tugas update`;

    const maxDeficitDays = Math.max(
      0,
      ...slots.map((s) => (!s.latest.d ? 3 : s.latest.pm < 0 ? Math.abs(s.latest.pm) : 0))
    );
    const pacePerDay =
      remainingMonthWorkDays > 0
        ? (maxDeficitDays / remainingMonthWorkDays).toFixed(1)
        : String(maxDeficitDays);

    const anyMonthlyPend = monthlySlots.some((m) => m.latest.pend);
    let eomStatus: 'Siap Tepat Waktu' | 'Butuh Percepatan' | 'Berisiko Terlambat';
    let tone: MlCellTone;
    let statusOrder: number;
    if (
      latestPendTasks.length >= Math.ceil(slots.length * 0.5) ||
      projectedEomPm < -1 ||
      anyMonthlyPend
    ) {
      eomStatus = 'Berisiko Terlambat';
      tone = 'danger';
      statusOrder = 0;
    } else if (latestPendTasks.length > 0 || projectedEomPm < 0.2) {
      eomStatus = 'Butuh Percepatan';
      tone = 'warn';
      statusOrder = 1;
    } else {
      eomStatus = 'Siap Tepat Waktu';
      tone = 'ok';
      statusOrder = 2;
    }

    const readinessPct = Math.round(
      clamp(
        ((slots.length - latestPendTasks.length) / Math.max(1, slots.length)) * 75 +
          (projectedEomPm >= 0 ? 25 : 0),
        5,
        100
      )
    );

    eomRecords.push({
      key: `eom|${k}`,
      outletKey: k,
      tone,
      statusOrder,
      readinessScore: readinessPct,
      cells: [
        eomStatus,
        `${readinessPct}%`,
        first.roleLabel,
        first.pic,
        first.outlet,
        monthlySummary,
        `${latestPendTasks.length}/${slots.length}`,
        projectedEomPm > 0 ? `+${projectedEomPm}` : `${projectedEomPm}`,
        remainingMonthWorkDays > 0 ? `${remainingMonthWorkDays} hr kerja` : 'Akhir Bulan',
        maxDeficitDays > 0 ? `Kejar ${pacePerDay} hr kerja/hari` : 'Pertahankan ritme',
      ],
    });
  }

  eomRecords.sort((a, b) => a.statusOrder - b.statusOrder || a.readinessScore - b.readinessScore);
  const eomAtRiskOutlets = eomRecords.filter((r) => r.statusOrder === 0).length;

  const eomModule: MlModuleResult = {
    id: 'eom_readiness',
    columns: [
      'Status Proyeksi Closing',
      'Skor Kesiapan',
      'Workspace Role',
      'PIC',
      'Outlet',
      'Progres Tugas Bulanan / Kunci',
      'Tugas Masih Pending',
      'Proyeksi (+/-) Akhir Bulan',
      'Sisa Hari Kerja',
      'Target Kecepatan Kejar',
    ],
    rows: eomRecords.map(({ key, tone, cells }) => ({ key, tone, cells })),
    filename: `ml-kesiapan-closing-${roleSlug}-${evalMonthKey}.xlsx`,
    subtitle: `Periode Closing: ${evalMonthKey} · Sisa ${remainingMonthWorkDays} hari kerja setelah ${fmtDate(anchorDay)}`,
    takeaways: eomRecords.length
      ? [
          `${eomAtRiskOutlets} dari ${eomRecords.length} outlet berisiko terlambat saat closing bulan ${evalMonthKey}.`,
          `${eomRecords.filter((r) => r.statusOrder === 2).length} outlet diproyeksikan Siap Tepat Waktu tanpa perlu percepatan tambahan.`,
          remainingMonthWorkDays > 0
            ? `Masih tersisa ${remainingMonthWorkDays} hari kerja efektif untuk mengejar ketertinggalan outlet prioritas.`
            : 'Bulan evaluasi sudah berada di batas akhir periode kerja.',
        ]
      : ['Belum ada data outlet untuk proyeksi closing akhir bulan.'],
  };

  // ==================== MODULE 3: PIC KPI FORECAST & TARGET SIMULATOR ====================
  const picSlotsMap = new Map<string, SlotObs[]>();
  for (const s of slotObservations) {
    const k = `${s.roleId}|${s.pic}`;
    const arr = picSlotsMap.get(k) || [];
    arr.push(s);
    picSlotsMap.set(k, arr);
  }

  const picKpiList: Array<{
    key: string;
    roleLabel: string;
    pic: string;
    outletCount: number;
    currentCompliance: number;
    projectedCompliance: number;
    avgPm: number;
    pendingSlotsNow: number;
    neededPerDay: number;
    tone: MlCellTone;
    statusText: string;
    targetAdvice: string;
  }> = [];

  for (const [k, slots] of picSlotsMap.entries()) {
    const first = slots[0];
    const uniqueOutlets = new Set(slots.map((s) => s.outlet)).size;
    const totalCalcs = slots.flatMap((s) => s.calcs);
    const totalUpd = totalCalcs.filter((c) => !c.pend).length;
    const currentCompliance =
      totalCalcs.length > 0 ? Math.round((totalUpd / totalCalcs.length) * 100) : 0;

    // Recent weighted compliance (last 5 days vs earlier)
    const recentUpdRates = slots.map((s) => {
      const tail = s.calcs.slice(-5);
      return tail.length ? tail.filter((c) => !c.pend).length / tail.length : 0;
    });
    const recentCompliance = Math.round(mean(recentUpdRates) * 100);
    const projectedCompliance = Math.round(
      clamp(currentCompliance * 0.45 + recentCompliance * 0.55, 0, 100)
    );
    const avgPm = mean(totalCalcs.map((c) => c.pm));
    const pendingSlotsNow = slots.filter((s) => s.latest.pend).length;

    // Simulate how many slot-updates needed to reach targetKpi
    const totalProjectedSlots =
      slots.length * Math.max(1, safeEvalDays.length + remainingMonthWorkDays);
    const targetSuccessNeeded = Math.ceil((targetKpi / 100) * totalProjectedSlots);
    const currentSuccesses = totalUpd;
    const maxFutureSuccesses = slots.length * Math.max(1, remainingMonthWorkDays);
    const gapSuccesses = Math.max(0, targetSuccessNeeded - currentSuccesses);
    const neededPerDay =
      remainingMonthWorkDays > 0
        ? Math.min(slots.length, Math.ceil(gapSuccesses / remainingMonthWorkDays))
        : pendingSlotsNow;

    const meetsTarget = projectedCompliance >= targetKpi;
    const tone: MlCellTone = meetsTarget
      ? 'ok'
      : projectedCompliance >= targetKpi - 12
        ? 'warn'
        : 'danger';
    const statusText = meetsTarget
      ? `On-Track (≥ ${targetKpi}%)`
      : gapSuccesses <= maxFutureSuccesses
        ? 'Bisa Dikejar'
        : 'Butuh Intervensi Penuh';

    const targetAdvice = meetsTarget
      ? `Pertahankan ≥ ${Math.max(1, Math.ceil(slots.length * (targetKpi / 100)))} slot update/hari`
      : pendingSlotsNow > 0
        ? `Berikan target minimal ${neededPerDay} slot tugas/hari (bereskan ${Math.min(pendingSlotsNow, neededPerDay)} pending sekarang)`
        : `Jaga kepatuhan 100% selama ${Math.max(1, remainingMonthWorkDays)} hari ke depan`;

    picKpiList.push({
      key: `kpi|${k}`,
      roleLabel: first.roleLabel,
      pic: first.pic,
      outletCount: uniqueOutlets,
      currentCompliance,
      projectedCompliance,
      avgPm,
      pendingSlotsNow,
      neededPerDay,
      tone,
      statusText,
      targetAdvice,
    });
  }

  picKpiList.sort((a, b) => b.projectedCompliance - a.projectedCompliance || b.avgPm - a.avgPm);

  const picKpiModule: MlModuleResult = {
    id: 'pic_kpi_forecast',
    columns: [
      'Proyeksi Rank',
      'Status Target',
      'Workspace Role',
      'PIC',
      'Outlet',
      'Kepatuhan Saat Ini',
      'Proyeksi Akhir Periode',
      'Rata-rata (+/-)',
      'Slot Pending Saat Ini',
      `Simulasi Target Minimal (≥ ${targetKpi}%)`,
    ],
    rows: picKpiList.map((p, idx) => ({
      key: p.key,
      tone: p.tone,
      cells: [
        `#${idx + 1}`,
        p.statusText,
        p.roleLabel,
        p.pic,
        p.outletCount,
        `${p.currentCompliance}%`,
        `${p.projectedCompliance}%`,
        p.avgPm > 0 ? `+${p.avgPm.toFixed(2)}` : p.avgPm.toFixed(2),
        p.pendingSlotsNow,
        p.targetAdvice,
      ],
    })),
    filename: `ml-proyeksi-kpi-pic-${roleSlug}-${anchorDay}.xlsx`,
    subtitle: `Proyeksi ranking & simulasi target minimal kepatuhan ≥ ${targetKpi}%`,
    takeaways: picKpiList.length
      ? [
          `Peringkat #1 proyeksi: ${picKpiList[0].pic} (${picKpiList[0].roleLabel}) dengan proyeksi kepatuhan ${picKpiList[0].projectedCompliance}%.`,
          picKpiList.length > 1
            ? `PIC yang butuh dorongan utama: ${picKpiList[picKpiList.length - 1].pic} (proyeksi ${picKpiList[picKpiList.length - 1].projectedCompliance}% — ${picKpiList[picKpiList.length - 1].targetAdvice}).`
            : `Target KPI aktif disetel ke ≥ ${targetKpi}% (bisa diubah di panel filter untuk simulasi).`,
          `${picKpiList.filter((p) => p.projectedCompliance >= targetKpi).length} dari ${picKpiList.length} PIC diproyeksikan lolos target ${targetKpi}%.`,
        ]
      : ['Belum ada data PIC untuk proyeksi KPI.'],
  };

  // ==================== MODULE 4: SMART VISIT PLANNER ====================
  const visitPlanRows: Array<{
    key: string;
    tone: MlCellTone;
    urgency: number;
    outlet: string;
    pic: string;
    roleId: OperationalRoleId;
    suggestedCategory: string;
    daysSinceVisitText: string;
    reasonText: string;
    cells: Array<string | number>;
  }> = [];

  for (const [, slots] of outletGroupMap.entries()) {
    const first = slots[0];
    const ws = allWorkspaces[first.roleId];
    const cfg = roleConfigs[first.roleId];

    // Find latest visit date for this outlet across baseDays
    let lastVisitDay = '';
    const allDaysChrono = baseDays.length ? baseDays : safeEvalDays;
    for (let i = allDaysChrono.length - 1; i >= 0; i--) {
      const d = allDaysChrono[i];
      const v = ws.visit[`${first.pic}|${d}`];
      const entries = getCountableVisitEntries(v);
      if (entries.some((e) => e.outlet === first.outlet)) {
        lastVisitDay = d;
        break;
      }
    }

    const daysSinceVisit = lastVisitDay ? Math.max(0, diffDays(anchorDay, lastVisitDay)) : 45;
    const avgRiskProb = mean(slots.map((s) => s.riskProbPct));
    const pendingNowCount = slots.filter((s) => s.latest.pend).length;
    const problemKeys = slots
      .filter((s) => s.latest.pend || s.riskProbPct >= 60)
      .map((s) => s.task.key);

    // Composite Visit Urgency Score (0-100)
    const recencyScore = clamp((daysSinceVisit / 30) * 40, 0, 40);
    const taskSeverityScore = clamp(
      (avgRiskProb / 100) * 45 + (pendingNowCount / Math.max(1, slots.length)) * 15,
      0,
      60
    );
    const urgency = Math.round(clamp(recencyScore + taskSeverityScore, 5, 99));

    const priorityLabel =
      urgency >= 68 ? 'Mendesak' : urgency >= 44 ? 'Disarankan' : 'Terjadwal Aman';
    const tone: MlCellTone = urgency >= 68 ? 'danger' : urgency >= 44 ? 'warn' : 'ok';
    const suggestedCategory = suggestAuditCategory(cfg.tasks, problemKeys);
    const daysSinceText = lastVisitDay
      ? `${daysSinceVisit} hr lalu (${fmtDate(lastVisitDay)})`
      : 'Belum pernah dikunjungi';

    const reasons: string[] = [];
    if (!lastVisitDay) reasons.push('Belum ada riwayat kunjungan');
    else if (daysSinceVisit >= 14) reasons.push(`Jeda kunjungan ${daysSinceVisit} hari`);
    if (pendingNowCount > 0) reasons.push(`${pendingNowCount} tugas masih pending`);
    if (avgRiskProb >= 60) reasons.push(`Risiko ML ${Math.round(avgRiskProb)}%`);
    const reasonText = reasons.length ? reasons.join(' · ') : 'Pemantauan rutin berkala';

    visitPlanRows.push({
      key: `vp|${first.roleId}|${first.outlet}`,
      tone,
      urgency,
      outlet: first.outlet,
      pic: first.pic,
      roleId: first.roleId,
      suggestedCategory,
      daysSinceVisitText: daysSinceText,
      reasonText,
      cells: [
        priorityLabel,
        `${urgency}/100`,
        first.roleLabel,
        first.pic,
        first.outlet,
        daysSinceText,
        `${pendingNowCount}/${slots.length}`,
        suggestedCategory,
        reasonText,
      ],
    });
  }

  visitPlanRows.sort((a, b) => b.urgency - a.urgency);

  const visitPlannerModule: MlModuleResult = {
    id: 'visit_planner',
    columns: [
      'Prioritas Kunjungan',
      'Skor Urgensi',
      'Workspace Role',
      'PIC',
      'Outlet',
      'Kunjungan Terakhir',
      'Tugas Pending',
      'Rekomendasi Fokus Audit',
      'Alasan Rekomendasi ML',
    ],
    rows: visitPlanRows.map(({ key, tone, cells }) => ({ key, tone, cells })),
    filename: `ml-prioritas-kunjungan-${roleSlug}-${anchorDay}.xlsx`,
    subtitle: 'Rekomendasi jadwal kunjungan berdasarkan risiko tugas & jarak kunjungan terakhir',
    takeaways: visitPlanRows.length
      ? [
          `${visitPlanRows.filter((v) => v.urgency >= 68).length} outlet berstatus MENDESAK untuk dikunjungi.`,
          `Kunjungan prioritas #1: ${visitPlanRows[0].outlet} (${visitPlanRows[0].pic}) — fokus ${visitPlanRows[0].suggestedCategory} (${visitPlanRows[0].reasonText}).`,
          'Prioritaskan kunjungan fisik ke outlet yang memiliki tugas pending berulang dan jeda kunjungan terlama.',
        ]
      : ['Belum ada data outlet untuk perencana kunjungan.'],
  };

  // ==================== MODULE 5: AUTO-ACTION PLAN (SYNTHESIS) ====================
  const actionItems: Array<{
    key: string;
    tone: MlCellTone;
    score: number;
    priorityCode: 'P1 Kritis' | 'P2 Tinggi' | 'P3 Pantau';
    cells: Array<string | number>;
  }> = [];

  const eomByOutlet = new Map<string, (typeof eomRecords)[number]>();
  for (const e of eomRecords) eomByOutlet.set(e.outletKey, e);
  const visitByOutlet = new Map<string, (typeof visitPlanRows)[number]>();
  for (const v of visitPlanRows) visitByOutlet.set(`${v.roleId}|${v.outlet}`, v);

  for (const [, slots] of outletGroupMap.entries()) {
    const first = slots[0];
    const okKey = `${first.roleId}|${first.outlet}`;
    const eom = eomByOutlet.get(okKey);
    const visit = visitByOutlet.get(okKey);

    const topRiskSlot = [...slots].sort((a, b) => b.riskProbPct - a.riskProbPct)[0];
    const pendingSlots = slots.filter((s) => s.latest.pend);
    const urgentVisit = Boolean(visit && visit.urgency >= 68);
    const avgBackfillPct = Math.round(mean(slots.map((s) => s.backfillRate)) * 100);
    const highBackfill = avgBackfillPct >= 30;
    const eomPenalty = eom ? (eom.statusOrder === 0 ? 25 : eom.statusOrder === 1 ? 12 : 0) : 0;

    const compositeScore = Math.round(
      (topRiskSlot?.riskProbPct || 0) * 0.45 +
        (visit?.urgency || 0) * 0.3 +
        eomPenalty +
        (highBackfill ? 10 : 0)
    );

    const priorityCode: 'P1 Kritis' | 'P2 Tinggi' | 'P3 Pantau' =
      compositeScore >= 68 || (eom?.statusOrder === 0 && pendingSlots.length > 0)
        ? 'P1 Kritis'
        : compositeScore >= 44 || pendingSlots.length > 0
          ? 'P2 Tinggi'
          : 'P3 Pantau';
    const tone: MlCellTone =
      priorityCode === 'P1 Kritis' ? 'danger' : priorityCode === 'P2 Tinggi' ? 'warn' : 'ok';

    const signals: string[] = [];
    if (topRiskSlot) {
      signals.push(
        `Risiko ${topRiskSlot.riskProbPct}% (${topRiskSlot.task.shortLabel || topRiskSlot.task.label})`
      );
    }
    if (eom && eom.statusOrder === 0) signals.push('Closing Berisiko Terlambat');
    else if (eom && eom.statusOrder === 1) signals.push('Closing Butuh Percepatan');
    if (urgentVisit && visit) signals.push(`Kunjungan mendesak (${visit.daysSinceVisitText})`);
    if (highBackfill) signals.push(`Rapel ${avgBackfillPct}%`);

    const focusItems =
      pendingSlots.length > 0
        ? pendingSlots
            .map((p) => p.task.shortLabel || p.task.label)
            .slice(0, 3)
            .join(', ')
        : topRiskSlot
          ? topRiskSlot.task.label
          : '-';

    const actionSteps: string[] = [];
    if (pendingSlots.length > 0 && topRiskSlot) {
      actionSteps.push(topRiskSlot.nextAction);
    } else {
      actionSteps.push('Pertahankan update tepat waktu');
    }
    if (urgentVisit && visit) {
      actionSteps.push(`Jadwalkan ${visit.suggestedCategory}`);
    }

    const impactEstimate =
      pendingSlots.length > 0
        ? `Menutup ${pendingSlots.length} tugas pending & mencegah penumpukan closing`
        : 'Menjaga skor kepatuhan outlet tetap di zona hijau';

    actionItems.push({
      key: `act|${okKey}`,
      tone,
      score: compositeScore,
      priorityCode,
      cells: [
        priorityCode,
        first.roleLabel,
        first.pic,
        first.outlet,
        focusItems,
        signals.join(' · ') || 'Normal',
        actionSteps.join(' + '),
        impactEstimate,
      ],
    });
  }

  actionItems.sort((a, b) => b.score - a.score);
  const p1ActionCount = actionItems.filter((a) => a.priorityCode === 'P1 Kritis').length;

  const actionPlanModule: MlModuleResult = {
    id: 'action_plan',
    columns: [
      'Prioritas',
      'Workspace Role',
      'PIC',
      'Outlet',
      'Fokus Tugas',
      'Sinyal Gabungan ML',
      'Rekomendasi Aksi Selanjutnya',
      'Proyeksi Dampak',
    ],
    rows: actionItems.map(({ key, tone, cells }) => ({ key, tone, cells })),
    filename: `ml-action-plan-prioritas-${roleSlug}-${anchorDay}.xlsx`,
    subtitle: `Daftar aksi terprioritas untuk ${nextWeekdayLabel}, ${fmtDateLong(nextWorkDay)} lintas tugas & kunjungan`,
    takeaways: actionItems.length
      ? [
          `${p1ActionCount} outlet masuk prioritas P1 Kritis yang perlu tindakan langsung hari kerja berikutnya.`,
          actionItems[0]
            ? `Fokus utama #1: ${actionItems[0].cells[3]} (${actionItems[0].cells[2]}) — ${actionItems[0].cells[6]}.`
            : 'Semua outlet terkendali.',
          'Gunakan tombol Unduh XLSX untuk membagikan daftar tindak lanjut harian ini ke tim PIC.',
        ]
      : [
          'Belum ada data tugas/outlet pada role terpilih. Tambahkan tugas & outlet di menu Kelola Tugas & Outlet.',
        ],
  };

  return {
    roleCoverage,
    overview: {
      highRiskSlots: highRiskCount,
      eomAtRiskOutlets,
      realtimeInputPct: globalRealtimePct,
      p1ActionCount,
      evaluatedOutlets: outletGroupMap.size,
      evaluatedTasks: new Set(slotObservations.map((s) => `${s.roleId}|${s.task.key}`)).size,
    },
    modules: {
      action_plan: actionPlanModule,
      risk_forecast: riskModule,
      eom_readiness: eomModule,
      pic_kpi_forecast: picKpiModule,
      visit_planner: visitPlannerModule,
    },
    evaluationPeriodLabel,
  };
}

export function mlTableToCsv(columns: string[], rows: MlTableRow[]): string {
  const lines = [
    columns.map(escapeCsv).join(','),
    ...rows.map((r) => r.cells.map(escapeCsv).join(',')),
  ];
  return `\uFEFF${lines.join('\n')}`;
}
