import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Filter,
  Layers,
  RotateCcw,
  Sparkles,
  Table2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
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
import {
  CSV_PRESET_OPTIONS,
  DatasetCellValue,
  DatasetTableId,
  buildDataset,
} from '../utils/exportDataset';
import { downloadXlsxWorkbook } from '../utils/exportXlsx';
import {
  buildMonthsWorkingDays,
  currentMonthKey,
  downloadTextFile,
  escapeCsvCell,
  fmtMonth,
  getOrderedOperationalRoles,
  getOrderedRoleIds,
  getPeopleMap,
  getPersonList,
  todayIso,
} from '../utils/outletLogic';
import { DateRangeFilterPopover } from './records/DateRangeFilterPopover';

export interface AdminPivotBuilderPanelProps {
  activeRoleId: OperationalRoleId;
  activeMonth: string;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  allWorkspaces: Record<OperationalRoleId, OutletStoreState>;
  inputLogs: InputLogEntry[];
  savedRecords: SavedRecord[];
  calendarEvents: CalendarEvent[];
  managedAccounts: AccountProfile[];
  leaveRequests: LeaveRequest[];
  selectableMonths: string[];
  days: string[];
}

type StudioMode = 'pivot' | 'groupby' | 'query';

type PivotMetricId =
  | 'count'
  | 'pct_update'
  | 'sum_pending'
  | 'sum_update'
  | 'sum_blank'
  | 'sum_numeric'
  | 'avg_numeric'
  | 'min_numeric'
  | 'max_numeric';

type QueryOperator = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains';

interface TableSourceConfig {
  id: DatasetTableId;
  label: string;
  defaultRowDim: string;
  defaultColDim: string;
  defaultNumericCol: string;
  dimensionCols: string[];
  numericCols: string[];
}

const STUDIO_TABLE_SOURCES: TableSourceConfig[] = [
  {
    id: 'fact_task_harian',
    label: 'Observasi Tugas Harian (fact_task_harian)',
    defaultRowDim: 'pic',
    defaultColDim: 'task_label',
    defaultNumericCol: 'selisih',
    dimensionCols: [
      'pic',
      'outlet',
      'task_label',
      'task_key',
      'role_label',
      'tanggal',
      'minggu_mulai',
      'bulan',
      'hari',
      'tipe_input',
      'formula_type',
      'sumber',
      'aging_bucket',
      'input_window_wib',
    ],
    numericCols: [
      'selisih',
      'pending',
      'belum_input',
      'streak_pending',
      'backfill_hari',
      'is_same_day_input',
      'hari_kerja_ke',
      'by_admin',
    ],
  },
  {
    id: 'fact_pic_harian',
    label: 'Ringkasan Harian PIC (fact_pic_harian)',
    defaultRowDim: 'pic',
    defaultColDim: 'minggu_mulai',
    defaultNumericCol: 'compliance_pct',
    dimensionCols: ['pic', 'role_label', 'tanggal', 'minggu_mulai', 'bulan', 'hari'],
    numericCols: [
      'compliance_pct',
      'total_slot',
      'slot_update',
      'slot_pending',
      'slot_belum_input',
      'avg_selisih',
      'backfill_slot',
      'same_day_slot',
      'on_time_input_pct',
      'revisi_count',
      'mundur_tanggal_count',
      'workload_index',
      'jumlah_kunjungan',
    ],
  },
  {
    id: 'fact_kunjungan',
    label: 'Kunjungan Lapangan (fact_kunjungan)',
    defaultRowDim: 'pic',
    defaultColDim: 'kategori',
    defaultNumericCol: 'durasi_menit',
    dimensionCols: [
      'pic',
      'outlet',
      'kategori',
      'role_label',
      'tanggal',
      'minggu_mulai',
      'bulan',
      'hari',
    ],
    numericCols: ['durasi_menit', 'urutan_kunjungan', 'total_kunjungan_hari_ini'],
  },
  {
    id: 'fact_cuti_off',
    label: 'Pengajuan Cuti / Off (fact_cuti_off)',
    defaultRowDim: 'pic',
    defaultColDim: 'leave_type_label',
    defaultNumericCol: 'working_days_count',
    dimensionCols: [
      'pic',
      'role_label',
      'leave_type_label',
      'status_label',
      'bulan',
      'reviewed_by_name',
    ],
    numericCols: ['working_days_count', 'mengurangi_kpi'],
  },
  {
    id: 'fact_assign_kalender',
    label: 'Penugasan Assign Kalender (fact_assign_kalender)',
    defaultRowDim: 'pic',
    defaultColDim: 'status_assign',
    defaultNumericCol: 'durasi_menit',
    dimensionCols: [
      'pic',
      'outlet',
      'judul_tugas',
      'status_assign',
      'assign_scope',
      'role_label',
      'tanggal',
      'bulan',
      'hari',
    ],
    numericCols: ['durasi_menit', 'tercatat_kunjungan'],
  },
  {
    id: 'fact_input_log',
    label: 'Audit Log Aktivitas & Revisi (fact_input_log)',
    defaultRowDim: 'pic',
    defaultColDim: 'action_type',
    defaultNumericCol: 'revisi_ke',
    dimensionCols: [
      'pic',
      'outlet',
      'user_name',
      'role_label',
      'action_type',
      'aksi',
      'task_key',
      'tanggal_kerja',
      'tanggal_input_wib',
      'input_window_wib',
    ],
    numericCols: ['revisi_ke', 'item_count', 'is_mundur_tanggal', 'is_input_saat_cuti'],
  },
  {
    id: 'fact_saved_record',
    label: 'Dokumen Update Daily SA/GL (fact_saved_record)',
    defaultRowDim: 'pic',
    defaultColDim: 'outlet',
    defaultNumericCol: 'yymm',
    dimensionCols: ['pic', 'outlet', 'prefix', 'department', 'tanggal', 'bulan', 'created_by_name'],
    numericCols: [],
  },
  {
    id: 'fact_kpi_periode_pic',
    label: 'KPI Periode PIC, Beban & Tren (fact_kpi_periode_pic)',
    defaultRowDim: 'pic',
    defaultColDim: 'tren_performa',
    defaultNumericCol: 'workload_adjusted_kpi',
    dimensionCols: ['pic', 'role_label', 'tren_performa', 'jam_input_dominan'],
    numericCols: [
      'compliance_pct',
      'workload_adjusted_kpi',
      'workload_share_pct',
      'workload_index',
      'delta_compliance_pct',
      'avg_selisih',
      'mttr_hari_kerja',
      'pending_kritis_7plus',
      'same_day_input_pct',
      'backfill_pct',
      'total_revisi',
      'mundur_tanggal_count',
      'total_kunjungan',
      'durasi_kunjungan_menit',
      'hari_kerja_efektif',
      'hari_cuti_off',
    ],
  },
  {
    id: 'fact_cakupan_kunjungan_outlet',
    label: 'Cakupan Kunjungan & Blind-Spot Outlet (fact_cakupan_kunjungan_outlet)',
    defaultRowDim: 'outlet',
    defaultColDim: 'aging_terparah',
    defaultNumericCol: 'hari_sejak_kunjungan',
    dimensionCols: ['outlet', 'pic', 'role_label', 'aging_terparah'],
    numericCols: [
      'blind_spot_flag',
      'hari_sejak_kunjungan',
      'jumlah_kunjungan',
      'total_durasi_menit',
      'rasio_menit_per_pending',
      'dampak_h1_pending_delta',
      'slot_pending',
      'compliance_pct',
      'delta_compliance_pct',
      'max_streak_pending',
      'mttr_hari_kerja',
    ],
  },
  {
    id: 'fact_rekonsiliasi_anomali',
    label: 'Audit Rekonsiliasi & Anomali Silang (fact_rekonsiliasi_anomali)',
    defaultRowDim: 'pic',
    defaultColDim: 'jenis_anomali',
    defaultNumericCol: '',
    dimensionCols: [
      'pic',
      'outlet',
      'role_label',
      'jenis_anomali',
      'tingkat_keparahan',
      'tanggal',
      'bulan',
    ],
    numericCols: [],
  },
];

const PIVOT_METRIC_LABELS: Record<PivotMetricId, string> = {
  count: 'Jumlah Baris / Frekuensi (Count)',
  pct_update: '% Kepatuhan Tugas (Update %)',
  sum_pending: 'Total Slot Pending',
  sum_update: 'Total Slot Update',
  sum_blank: 'Total Belum Input Murni (Blank)',
  sum_numeric: 'Total Penjumlahan (Sum)',
  avg_numeric: 'Rata-rata (Average)',
  min_numeric: 'Nilai Terkecil (Min)',
  max_numeric: 'Nilai Terbesar (Max)',
};

export function AdminPivotBuilderPanel({
  activeRoleId,
  activeMonth,
  roleConfigs,
  allWorkspaces,
  inputLogs,
  savedRecords,
  calendarEvents,
  managedAccounts,
  leaveRequests,
  selectableMonths,
  days,
}: AdminPivotBuilderPanelProps) {
  const today = todayIso();
  const curMonth = currentMonthKey(today);

  const scopedDays = useMemo(
    () => buildMonthsWorkingDays(selectableMonths),
    [selectableMonths]
  );

  const defaultFrom = days[0] || scopedDays[0] || today;
  const defaultTo =
    activeMonth === curMonth
      ? today
      : activeMonth < curMonth
        ? days[days.length - 1] || today
        : days[0] || today;

  // Global Scope Filters
  const [roleFilter, setRoleFilter] = useState<'ALL' | OperationalRoleId>('ALL');
  const [picFilter, setPicFilter] = useState<string>('ALL');
  const [outletFilter, setOutletFilter] = useState<string>('ALL');
  const [periodPreset, setPeriodPreset] = useState<string>(activeMonth);
  const [dateFrom, setDateFrom] = useState<string>(defaultFrom);
  const [dateTo, setDateTo] = useState<string>(defaultTo);

  // Studio Controls
  const [studioMode, setStudioMode] = useState<StudioMode>('pivot');
  const [sourceTableId, setSourceTableId] = useState<DatasetTableId>('fact_task_harian');
  const [rowDim, setRowDim] = useState<string>('pic');
  const [colDim, setColDim] = useState<string>('task_label');
  const [subGroupDim, setSubGroupDim] = useState<string>('NONE');
  const [pivotMetric, setPivotMetric] = useState<PivotMetricId>('pct_update');
  const [numericCol, setNumericCol] = useState<string>('selisih');

  // Custom Query Controls
  const [filterCol, setFilterCol] = useState<string>('ALL');
  const [filterOp, setFilterOp] = useState<QueryOperator>('eq');
  const [filterVal, setFilterVal] = useState<string>('');
  const [hiddenCols, setHiddenCols] = useState<string[]>([]);
  const [sortCol, setSortCol] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [copiedFeedback, setCopiedFeedback] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [prevActiveMonth, setPrevActiveMonth] = useState<string>(activeMonth);
  if (prevActiveMonth !== activeMonth) {
    setPrevActiveMonth(activeMonth);
    setPeriodPreset(activeMonth);
    setDateFrom(defaultFrom);
    setDateTo(defaultTo);
  }

  const { picOptions, outletOptions, effectivePicFilter } = useMemo(() => {
    const rIds =
      roleFilter === 'ALL' ? getOrderedRoleIds(roleConfigs) : [roleFilter];
    const pics = new Set<string>();
    const outlets = new Set<string>();
    for (const rId of rIds) {
      const cfg = roleConfigs[rId];
      if (!cfg) continue;
      for (const p of getPersonList(cfg.outlets)) pics.add(p);
    }
    const validPic = picFilter !== 'ALL' && pics.has(picFilter) ? picFilter : 'ALL';
    for (const rId of rIds) {
      const cfg = roleConfigs[rId];
      if (!cfg) continue;
      const pMap = getPeopleMap(cfg.outlets);
      if (validPic !== 'ALL') {
        for (const o of pMap[validPic] || []) outlets.add(o);
      } else {
        for (const item of cfg.outlets) outlets.add(item.code);
      }
    }
    return {
      picOptions: Array.from(pics).sort(),
      outletOptions: Array.from(outlets).sort(),
      effectivePicFilter: validPic,
    };
  }, [roleConfigs, roleFilter, picFilter]);

  const effectiveOutletFilter =
    outletFilter !== 'ALL' && !outletOptions.includes(outletFilter) ? 'ALL' : outletFilter;

  const dataset = useMemo(
    () =>
      buildDataset({
        roleFilter,
        roleConfigs,
        allWorkspaces,
        inputLogs,
        savedRecords,
        calendarEvents,
        managedAccounts,
        leaveRequests,
        availableDays: scopedDays,
        today,
        dateFrom,
        dateTo,
        picFilter: effectivePicFilter,
        outletFilter: effectiveOutletFilter,
      }),
    [
      roleFilter,
      roleConfigs,
      allWorkspaces,
      inputLogs,
      savedRecords,
      calendarEvents,
      managedAccounts,
      leaveRequests,
      scopedDays,
      today,
      dateFrom,
      dateTo,
      effectivePicFilter,
      effectiveOutletFilter,
    ]
  );

  const sourceConfig =
    STUDIO_TABLE_SOURCES.find((s) => s.id === sourceTableId) || STUDIO_TABLE_SOURCES[0];
  const rawTable = dataset.tables[sourceConfig.id];

  const effRowDim = sourceConfig.dimensionCols.includes(rowDim)
    ? rowDim
    : sourceConfig.defaultRowDim;
  const effColDim = sourceConfig.dimensionCols.includes(colDim)
    ? colDim
    : sourceConfig.defaultColDim;
  const effNumericCol =
    sourceConfig.numericCols.includes(numericCol)
      ? numericCol
      : sourceConfig.defaultNumericCol || sourceConfig.numericCols[0] || '';

  const handleSelectSourceTable = (nextId: DatasetTableId) => {
    const nextCfg = STUDIO_TABLE_SOURCES.find((s) => s.id === nextId) || STUDIO_TABLE_SOURCES[0];
    setSourceTableId(nextId);
    setRowDim(nextCfg.defaultRowDim);
    setColDim(nextCfg.defaultColDim);
    setSubGroupDim('NONE');
    setNumericCol(nextCfg.defaultNumericCol);
    if (nextId !== 'fact_task_harian' && ['pct_update', 'sum_pending', 'sum_update', 'sum_blank'].includes(pivotMetric)) {
      setPivotMetric(nextCfg.numericCols.length > 0 ? 'sum_numeric' : 'count');
    }
    setFilterCol('ALL');
    setFilterVal('');
    setHiddenCols([]);
    setSortCol('');
  };

  const applyPreset = (preset: {
    mode: StudioMode;
    tableId: DatasetTableId;
    row: string;
    col?: string;
    subGroup?: string;
    metric?: PivotMetricId;
    numCol?: string;
  }) => {
    setStudioMode(preset.mode);
    setSourceTableId(preset.tableId);
    setRowDim(preset.row);
    if (preset.col) setColDim(preset.col);
    setSubGroupDim(preset.subGroup || 'NONE');
    if (preset.metric) setPivotMetric(preset.metric);
    if (preset.numCol) setNumericCol(preset.numCol);
    setSortCol('');
  };

  // Filtered base rows when a condition filter is active
  const filteredBaseRows = useMemo(() => {
    const rows = rawTable.rows;
    if (filterCol === 'ALL' || !filterVal.trim()) return rows;
    const targetText = filterVal.trim().toLowerCase();
    const targetNum = Number(filterVal.trim());
    const isTargetNum = !Number.isNaN(targetNum);

    return rows.filter((r) => {
      const cell = r[filterCol];
      const cellStr = String(cell ?? '').toLowerCase();
      const cellNum = typeof cell === 'number' ? cell : Number(cellStr);
      const bothNumeric = isTargetNum && !Number.isNaN(cellNum) && cellStr !== '';

      switch (filterOp) {
        case 'eq':
          return bothNumeric ? cellNum === targetNum : cellStr === targetText;
        case 'neq':
          return bothNumeric ? cellNum !== targetNum : cellStr !== targetText;
        case 'gt':
          return bothNumeric ? cellNum > targetNum : cellStr > targetText;
        case 'gte':
          return bothNumeric ? cellNum >= targetNum : cellStr >= targetText;
        case 'lt':
          return bothNumeric ? cellNum < targetNum : cellStr < targetText;
        case 'lte':
          return bothNumeric ? cellNum <= targetNum : cellStr <= targetText;
        case 'contains':
        default:
          return cellStr.includes(targetText);
      }
    });
  }, [rawTable.rows, filterCol, filterOp, filterVal]);

  // Compute Output Table (Columns + Rows + Summary Footer) depending on StudioMode
  const processedResult = useMemo((): {
    title: string;
    columns: string[];
    rows: Array<Array<string | number>>;
    footerRow?: Array<string | number>;
  } => {
    //Helper to aggregate a bucket of rows for Pivot
    const aggregateBucket = (bucket: Array<Record<string, DatasetCellValue>>): number => {
      if (bucket.length === 0) return 0;
      if (pivotMetric === 'count') return bucket.length;
      if (pivotMetric === 'pct_update') {
        if (sourceConfig.id === 'fact_pic_harian') {
          const sumUpd = bucket.reduce((s, r) => s + Number(r.slot_update || 0), 0);
          const sumTot = bucket.reduce((s, r) => s + Number(r.total_slot || 0), 0);
          return sumTot > 0 ? Number(((sumUpd / sumTot) * 100).toFixed(1)) : 0;
        }
        const pend = bucket.reduce((s, r) => s + (Number(r.pending || 0) > 0 ? 1 : 0), 0);
        return Number((((bucket.length - pend) / bucket.length) * 100).toFixed(1));
      }
      if (pivotMetric === 'sum_pending') {
        if (sourceConfig.id === 'fact_pic_harian') {
          return bucket.reduce((s, r) => s + Number(r.slot_pending || 0), 0);
        }
        return bucket.reduce((s, r) => s + (Number(r.pending || 0) > 0 ? 1 : 0), 0);
      }
      if (pivotMetric === 'sum_update') {
        if (sourceConfig.id === 'fact_pic_harian') {
          return bucket.reduce((s, r) => s + Number(r.slot_update || 0), 0);
        }
        return bucket.reduce((s, r) => s + (Number(r.pending || 0) === 0 ? 1 : 0), 0);
      }
      if (pivotMetric === 'sum_blank') {
        if (sourceConfig.id === 'fact_pic_harian') {
          return bucket.reduce((s, r) => s + Number(r.slot_belum_input || 0), 0);
        }
        return bucket.reduce((s, r) => s + (Number(r.belum_input || 0) > 0 ? 1 : 0), 0);
      }

      const nums = bucket
        .map((r) => Number(r[effNumericCol]))
        .filter((n) => Number.isFinite(n));
      if (nums.length === 0) return 0;
      if (pivotMetric === 'sum_numeric') {
        return Number(nums.reduce((a, b) => a + b, 0).toFixed(2));
      }
      if (pivotMetric === 'avg_numeric') {
        return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
      }
      if (pivotMetric === 'min_numeric') {
        return Math.min(...nums);
      }
      if (pivotMetric === 'max_numeric') {
        return Math.max(...nums);
      }
      return bucket.length;
    };

    if (studioMode === 'pivot') {
      const rowKeysSet = new Set<string>();
      const colKeysSet = new Set<string>();
      const cellBuckets = new Map<string, Array<Record<string, DatasetCellValue>>>();
      const rowBuckets = new Map<string, Array<Record<string, DatasetCellValue>>>();
      const colBuckets = new Map<string, Array<Record<string, DatasetCellValue>>>();

      for (const r of filteredBaseRows) {
        const rVal = String(r[effRowDim] || '(KOSONG)');
        const cVal = String(r[effColDim] || '(KOSONG)');
        rowKeysSet.add(rVal);
        colKeysSet.add(cVal);

        const cellKey = `${rVal}|||${cVal}`;
        const cellArr = cellBuckets.get(cellKey) || [];
        cellArr.push(r);
        cellBuckets.set(cellKey, cellArr);

        const rArr = rowBuckets.get(rVal) || [];
        rArr.push(r);
        rowBuckets.set(rVal, rArr);

        const cArr = colBuckets.get(cVal) || [];
        cArr.push(r);
        colBuckets.set(cVal, cArr);
      }

      const rowKeys = Array.from(rowKeysSet).sort((a, b) => a.localeCompare(b));
      const colKeys = Array.from(colKeysSet).sort((a, b) => a.localeCompare(b));
      const summaryHeader =
        pivotMetric === 'pct_update' || pivotMetric === 'avg_numeric'
          ? 'RATA-RATA BARIS'
          : 'TOTAL BARIS';
      const columns = [effRowDim.toUpperCase(), ...colKeys, summaryHeader];

      const matrixRows: Array<Array<string | number>> = rowKeys.map((rk) => {
        const cells: Array<string | number> = [rk];
        for (const ck of colKeys) {
          const bucket = cellBuckets.get(`${rk}|||${ck}`) || [];
          cells.push(bucket.length === 0 ? 0 : aggregateBucket(bucket));
        }
        const rBucket = rowBuckets.get(rk) || [];
        cells.push(aggregateBucket(rBucket));
        return cells;
      });

      const footerLabel =
        pivotMetric === 'pct_update' || pivotMetric === 'avg_numeric'
          ? 'RATA-RATA KESELURUHAN'
          : 'GRAND TOTAL';
      const footerRow: Array<string | number> | undefined =
        filteredBaseRows.length > 0
          ? [
              footerLabel,
              ...colKeys.map((ck) => aggregateBucket(colBuckets.get(ck) || [])),
              aggregateBucket(filteredBaseRows),
            ]
          : undefined;

      return {
        title: `Matriks Pivot: ${effRowDim} × ${effColDim} (${PIVOT_METRIC_LABELS[pivotMetric]})`,
        columns,
        rows: matrixRows,
        footerRow,
      };
    }

    if (studioMode === 'groupby') {
      const hasSub =
        subGroupDim !== 'NONE' &&
        subGroupDim !== effRowDim &&
        sourceConfig.dimensionCols.includes(subGroupDim);
      const groupMap = new Map<string, Array<Record<string, DatasetCellValue>>>();

      for (const r of filteredBaseRows) {
        const k1 = String(r[effRowDim] || '(KOSONG)');
        const k2 = hasSub ? String(r[subGroupDim] || '(KOSONG)') : '';
        const key = hasSub ? `${k1}|||${k2}` : k1;
        const arr = groupMap.get(key) || [];
        arr.push(r);
        groupMap.set(key, arr);
      }

      const dimHeaders = hasSub
        ? [effRowDim.toUpperCase(), subGroupDim.toUpperCase()]
        : [effRowDim.toUpperCase()];

      if (sourceConfig.id === 'fact_task_harian') {
        const columns = [
          ...dimHeaders,
          'TOTAL_SLOT',
          'SLOT_UPDATE',
          'SLOT_PENDING',
          'BELUM_INPUT_MURNI',
          'KEPATUHAN_%',
          'RATA_SELISIH',
          'STREAK_MAKS',
          'TOTAL_BACKFILL',
        ];
        const rows: Array<Array<string | number>> = [];
        for (const [key, bucket] of groupMap.entries()) {
          const parts = hasSub ? key.split('|||') : [key];
          const total = bucket.length;
          const pend = bucket.reduce((s, r) => s + (Number(r.pending || 0) > 0 ? 1 : 0), 0);
          const upd = total - pend;
          const blank = bucket.reduce((s, r) => s + (Number(r.belum_input || 0) > 0 ? 1 : 0), 0);
          const pct = total > 0 ? Number(((upd / total) * 100).toFixed(1)) : 0;
          const avgPm =
            total > 0
              ? Number((bucket.reduce((s, r) => s + Number(r.selisih || 0), 0) / total).toFixed(2))
              : 0;
          const maxStreak = bucket.reduce(
            (m, r) => Math.max(m, Number(r.streak_pending || 0)),
            0
          );
          const bf = bucket.reduce((s, r) => s + (Number(r.backfill_hari || 0) > 0 ? 1 : 0), 0);
          rows.push([...parts, total, upd, pend, blank, pct, avgPm, maxStreak, bf]);
        }
        return {
          title: `Group-By Observasi Tugas: ${dimHeaders.join(' + ')}`,
          columns,
          rows,
        };
      }

      if (sourceConfig.id === 'fact_kunjungan') {
        const columns = [
          ...dimHeaders,
          'TOTAL_KUNJUNGAN',
          'OUTLET_UNIK',
          'HARI_KUNJUNGAN',
          'TOTAL_DURASI_MENIT',
          'RATA_DURASI_MENIT',
        ];
        const rows: Array<Array<string | number>> = [];
        for (const [key, bucket] of groupMap.entries()) {
          const parts = hasSub ? key.split('|||') : [key];
          const count = bucket.length;
          const uniqueOutlets = new Set(bucket.map((r) => String(r.outlet || '')).filter(Boolean)).size;
          const uniqueDays = new Set(bucket.map((r) => String(r.tanggal || '')).filter(Boolean)).size;
          const totalMins = bucket.reduce((s, r) => s + Number(r.durasi_menit || 0), 0);
          const avgMins = count > 0 ? Number((totalMins / count).toFixed(1)) : 0;
          rows.push([...parts, count, uniqueOutlets, uniqueDays, totalMins, avgMins]);
        }
        return {
          title: `Group-By Kunjungan Lapangan: ${dimHeaders.join(' + ')}`,
          columns,
          rows,
        };
      }

      if (sourceConfig.id === 'fact_cuti_off') {
        const columns = [
          ...dimHeaders,
          'JUMLAH_PENGAJUAN',
          'TOTAL_HARI_KERJA',
          'DISETUJUI_POTONG_KPI_HARI',
          'MENUNGGU_APPROVAL_HARI',
          'DITOLAK_BATAL_HARI',
        ];
        const rows: Array<Array<string | number>> = [];
        for (const [key, bucket] of groupMap.entries()) {
          const parts = hasSub ? key.split('|||') : [key];
          const count = bucket.length;
          const totalDays = bucket.reduce((s, r) => s + Number(r.working_days_count || 0), 0);
          const approvedDays = bucket
            .filter((r) => r.status === 'approved')
            .reduce((s, r) => s + Number(r.working_days_count || 0), 0);
          const pendingDays = bucket
            .filter((r) => r.status === 'pending')
            .reduce((s, r) => s + Number(r.working_days_count || 0), 0);
          const otherDays = totalDays - approvedDays - pendingDays;
          rows.push([...parts, count, totalDays, approvedDays, pendingDays, otherDays]);
        }
        return {
          title: `Group-By Cuti / Off: ${dimHeaders.join(' + ')}`,
          columns,
          rows,
        };
      }

      // Generic Group-By for other tables
      const hasNum = Boolean(effNumericCol);
      const columns = hasNum
        ? [
            ...dimHeaders,
            'JUMLAH_BARIS',
            `TOTAL_${effNumericCol.toUpperCase()}`,
            `RATA_${effNumericCol.toUpperCase()}`,
            `MIN_${effNumericCol.toUpperCase()}`,
            `MAX_${effNumericCol.toUpperCase()}`,
          ]
        : [...dimHeaders, 'JUMLAH_BARIS'];

      const rows: Array<Array<string | number>> = [];
      for (const [key, bucket] of groupMap.entries()) {
        const parts = hasSub ? key.split('|||') : [key];
        if (!hasNum) {
          rows.push([...parts, bucket.length]);
          continue;
        }
        const nums = bucket.map((r) => Number(r[effNumericCol])).filter((n) => Number.isFinite(n));
        const sum = nums.length > 0 ? Number(nums.reduce((a, b) => a + b, 0).toFixed(2)) : 0;
        const avg = nums.length > 0 ? Number((sum / nums.length).toFixed(2)) : 0;
        const min = nums.length > 0 ? Math.min(...nums) : 0;
        const max = nums.length > 0 ? Math.max(...nums) : 0;
        rows.push([...parts, bucket.length, sum, avg, min, max]);
      }

      return {
        title: `Group-By ${sourceConfig.label}: ${dimHeaders.join(' + ')}`,
        columns,
        rows,
      };
    }

    // Mode 3: Custom Query & Column Selector
    const visibleColumns = rawTable.columns.filter((c) => !hiddenCols.includes(c));
    const safeColumns = visibleColumns.length > 0 ? visibleColumns : rawTable.columns;
    const rows = filteredBaseRows.map((r) => safeColumns.map((col) => r[col] ?? ''));
    return {
      title: `Filter & Seleksi Kolom: ${sourceConfig.label}`,
      columns: safeColumns,
      rows,
    };
  }, [
    studioMode,
    sourceConfig,
    rawTable,
    filteredBaseRows,
    effRowDim,
    effColDim,
    subGroupDim,
    pivotMetric,
    effNumericCol,
    hiddenCols,
  ]);

  // Apply interactive column sort to processedResult.rows
  const sortedRows = useMemo(() => {
    const colIdx = processedResult.columns.indexOf(sortCol);
    if (colIdx < 0) return processedResult.rows;
    const copy = [...processedResult.rows];
    copy.sort((a, b) => {
      const va = a[colIdx];
      const vb = b[colIdx];
      const na = typeof va === 'number' ? va : Number(va);
      const nb = typeof vb === 'number' ? vb : Number(vb);
      const cmp =
        !Number.isNaN(na) && !Number.isNaN(nb) && String(va) !== '' && String(vb) !== ''
          ? na - nb
          : String(va ?? '').localeCompare(String(vb ?? ''));
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [processedResult.columns, processedResult.rows, sortCol, sortDir]);

  const handleSortHeader = (colName: string) => {
    if (sortCol === colName) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(colName);
      setSortDir('desc');
    }
  };

  const handlePeriodPresetChange = (val: string) => {
    setPeriodPreset(val);
    if (val === 'ALL') {
      setDateFrom(scopedDays[0] || today);
      setDateTo(today);
      return;
    }
    const mDays = scopedDays.filter((d) => d.slice(0, 7) === val);
    if (mDays.length > 0) {
      setDateFrom(mDays[0]);
      const cappedEnd =
        val === curMonth ? today : val < curMonth ? mDays[mDays.length - 1] : mDays[0];
      setDateTo(cappedEnd);
    }
  };

  const fileSlug = `${studioMode}-${sourceConfig.id}-${dataset.periodStart || dateFrom}_sd_${dataset.periodEnd || dateTo}`;

  const handleExportXlsx = () => {
    const allRows = processedResult.footerRow
      ? [...sortedRows, processedResult.footerRow]
      : sortedRows;
    downloadXlsxWorkbook(`olah-data-${fileSlug}.xlsx`, [
      {
        name: studioMode.toUpperCase(),
        columns: processedResult.columns,
        rows: allRows,
      },
    ]);
    setNotice(`Hasil olah data (${sortedRows.length} baris) berhasil diunduh ke Excel (.xlsx).`);
  };

  const handleExportCsv = (presetId: 'excel_id' | 'standard') => {
    const opts = CSV_PRESET_OPTIONS[presetId];
    const allRows = processedResult.footerRow
      ? [...sortedRows, processedResult.footerRow]
      : sortedRows;
    const headerLine = processedResult.columns
      .map((c) => escapeCsvCell(c, opts))
      .join(opts.delimiter);
    const bodyLines = allRows.map((r) =>
      r.map((cell) => escapeCsvCell(cell ?? '', opts)).join(opts.delimiter)
    );
    const rawCsv = [headerLine, ...bodyLines].join('\r\n');
    const content = opts.bom ? `\uFEFF${rawCsv}` : rawCsv;
    downloadTextFile(
      `olah-data-${fileSlug}.csv`,
      content,
      'text/csv;charset=utf-8'
    );
    setNotice(
      `Hasil olah data berhasil diunduh ke CSV (${presetId === 'excel_id' ? 'Excel Indonesia ;' : 'Standar ,'}).`
    );
  };

  const handleCopyTsv = async () => {
    const clean = (v: string | number) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
    const allRows = processedResult.footerRow
      ? [...sortedRows, processedResult.footerRow]
      : sortedRows;
    const tsv = [
      processedResult.columns.map(clean).join('\t'),
      ...allRows.map((r) => r.map(clean).join('\t')),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedFeedback(true);
      setNotice('Tabel berhasil disalin ke Clipboard! Langsung tekan Ctrl+V di Excel, Google Sheets, atau WhatsApp.');
      setTimeout(() => setCopiedFeedback(false), 2500);
    } catch {
      setNotice('Gagal menyalin otomatis. Silakan gunakan tombol Unduh XLSX atau CSV.');
    }
  };

  return (
    <div className="space-y-5">
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-medium underline"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Header & 1-Click Analytical Presets */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Studio Olah Data, Pivot Silang & Agregasi Kustom
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Olah seluruh data operasional langsung di browser tanpa rumus manual: buat matriks Pivot 2 dimensi (Baris × Kolom), rekap Group-By multi-metrik, atau filter kondisi kustom, lalu salin langsung ke Clipboard (Excel/Sheets) atau unduh ke XLSX dan CSV.
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setStudioMode('pivot')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                studioMode === 'pivot'
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>1. Matriks Pivot (Baris × Kolom)</span>
            </button>
            <button
              type="button"
              onClick={() => setStudioMode('groupby')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                studioMode === 'groupby'
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>2. Rekap Group-By Multi-Metrik</span>
            </button>
            <button
              type="button"
              onClick={() => setStudioMode('query')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                studioMode === 'query'
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>3. Filter & Seleksi Kolom</span>
            </button>
          </div>
        </div>

        {/* 1-Click Presets */}
        <div className="mt-4 border-t border-slate-100 pt-3.5 dark:border-slate-800">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span>Preset Olah Cepat (1-Klik):</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  mode: 'pivot',
                  tableId: 'fact_task_harian',
                  row: 'pic',
                  col: 'task_label',
                  metric: 'pct_update',
                })
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/50"
            >
              Pivot Kepatuhan: PIC × Tugas (%)
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  mode: 'pivot',
                  tableId: 'fact_task_harian',
                  row: 'outlet',
                  col: 'minggu_mulai',
                  metric: 'sum_pending',
                })
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/50"
            >
              Pivot Pending: Outlet × Minggu
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  mode: 'groupby',
                  tableId: 'fact_task_harian',
                  row: 'pic',
                  subGroup: 'outlet',
                })
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/50"
            >
              Group-By Multi-Metrik: PIC + Outlet
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  mode: 'pivot',
                  tableId: 'fact_kunjungan',
                  row: 'pic',
                  col: 'kategori',
                  metric: 'count',
                })
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/50"
            >
              Pivot Kunjungan: PIC × Kategori
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  mode: 'pivot',
                  tableId: 'fact_cuti_off',
                  row: 'pic',
                  col: 'leave_type_label',
                  metric: 'sum_numeric',
                  numCol: 'working_days_count',
                })
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/50"
            >
              Pivot Cuti/Off: PIC × Jenis Cuti (Hari)
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset({
                  mode: 'pivot',
                  tableId: 'fact_assign_kalender',
                  row: 'pic',
                  col: 'status_assign',
                  metric: 'count',
                })
              }
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-blue-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/50"
            >
              Pivot Assign Kalender: PIC × Status
            </button>
          </div>
        </div>
      </section>

      {/* Configuration & Scope Filter Panel */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Konfigurasi Sumber Data, Dimensi & Filter Periode
          </span>
          <div className="flex items-center gap-3">
            {roleFilter !== activeRoleId && (
              <button
                type="button"
                onClick={() => setRoleFilter(activeRoleId)}
                className="text-xs font-medium text-slate-600 hover:underline dark:text-slate-300"
              >
                Fokus {roleConfigs[activeRoleId]?.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setRoleFilter('ALL');
                setPicFilter('ALL');
                setOutletFilter('ALL');
                setPeriodPreset(activeMonth);
                setDateFrom(defaultFrom);
                setDateTo(defaultTo);
                setFilterCol('ALL');
                setFilterVal('');
                setHiddenCols([]);
                setSortCol('');
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset Semua</span>
            </button>
          </div>
        </div>

        {/* Row 1: Scope Filters (Role, PIC, Outlet, Month, Date Range) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label
              htmlFor="pivot-role"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Workspace Role
            </label>
            <select
              id="pivot-role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'ALL' | OperationalRoleId)}
              className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">Semua Role (Gabungan)</option>
              {getOrderedOperationalRoles(roleConfigs).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="pivot-pic"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Filter PIC
            </label>
            <select
              id="pivot-pic"
              value={effectivePicFilter}
              onChange={(e) => setPicFilter(e.target.value)}
              className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">Semua PIC ({picOptions.length})</option>
              {picOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="pivot-outlet"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Filter Outlet
            </label>
            <select
              id="pivot-outlet"
              value={effectiveOutletFilter}
              onChange={(e) => setOutletFilter(e.target.value)}
              className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="ALL">Semua Outlet ({outletOptions.length})</option>
              {outletOptions.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="pivot-month"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Periode Cepat
            </label>
            <select
              id="pivot-month"
              value={periodPreset}
              onChange={(e) => handlePeriodPresetChange(e.target.value)}
              className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {selectableMonths.map((m) => (
                <option key={m} value={m}>
                  {fmtMonth(`${m}-01`)}
                </option>
              ))}
              <option value="ALL">Semua Bulan Tersedia</option>
            </select>
          </div>

          <DateRangeFilterPopover
            id="pivot-date-range"
            label="Range Tanggal"
            align="right"
            today={today}
            maxDate={today}
            allowClear={false}
            dateExact={dateFrom && dateFrom === dateTo ? dateFrom : ''}
            dateFrom={dateFrom !== dateTo ? dateFrom : ''}
            dateTo={dateFrom !== dateTo ? dateTo : ''}
            onSelectSingleDate={(iso) => {
              setDateFrom(iso);
              setDateTo(iso);
            }}
            onSelectDateRange={(start, end) => {
              setDateFrom(start);
              setDateTo(end);
            }}
          />
        </div>

        {/* Row 2: Source Table + Mode-Specific Dimension/Metric Pickers */}
        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800">
          <div>
            <label
              htmlFor="pivot-source-table"
              className="mb-1 block text-[11px] font-semibold text-blue-700 dark:text-blue-400"
            >
              Sumber Tabel Data
            </label>
            <select
              id="pivot-source-table"
              value={sourceConfig.id}
              onChange={(e) => handleSelectSourceTable(e.target.value as DatasetTableId)}
              className="min-h-[38px] w-full rounded-lg border border-blue-200 bg-blue-50/40 px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-slate-100"
            >
              {STUDIO_TABLE_SOURCES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({dataset.tables[s.id]?.rows.length || 0} baris)
                </option>
              ))}
            </select>
          </div>

          {studioMode === 'pivot' && (
            <>
              <div>
                <label
                  htmlFor="pivot-row-dim"
                  className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Dimensi Baris (Row)
                </label>
                <select
                  id="pivot-row-dim"
                  value={effRowDim}
                  onChange={(e) => setRowDim(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {sourceConfig.dimensionCols.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="pivot-col-dim"
                  className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Dimensi Kolom (Column)
                </label>
                <select
                  id="pivot-col-dim"
                  value={effColDim}
                  onChange={(e) => setColDim(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {sourceConfig.dimensionCols.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="pivot-metric"
                  className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Rumus Nilai Sel (Value Metric)
                </label>
                <div className="flex gap-1.5">
                  <select
                    id="pivot-metric"
                    value={pivotMetric}
                    onChange={(e) => setPivotMetric(e.target.value as PivotMetricId)}
                    className="min-h-[38px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="count">{PIVOT_METRIC_LABELS.count}</option>
                    {(sourceConfig.id === 'fact_task_harian' ||
                      sourceConfig.id === 'fact_pic_harian') && (
                      <>
                        <option value="pct_update">{PIVOT_METRIC_LABELS.pct_update}</option>
                        <option value="sum_pending">{PIVOT_METRIC_LABELS.sum_pending}</option>
                        <option value="sum_update">{PIVOT_METRIC_LABELS.sum_update}</option>
                        <option value="sum_blank">{PIVOT_METRIC_LABELS.sum_blank}</option>
                      </>
                    )}
                    {sourceConfig.numericCols.length > 0 && (
                      <>
                        <option value="sum_numeric">{PIVOT_METRIC_LABELS.sum_numeric}</option>
                        <option value="avg_numeric">{PIVOT_METRIC_LABELS.avg_numeric}</option>
                        <option value="max_numeric">{PIVOT_METRIC_LABELS.max_numeric}</option>
                        <option value="min_numeric">{PIVOT_METRIC_LABELS.min_numeric}</option>
                      </>
                    )}
                  </select>

                  {['sum_numeric', 'avg_numeric', 'min_numeric', 'max_numeric'].includes(
                    pivotMetric
                  ) &&
                    sourceConfig.numericCols.length > 0 && (
                      <select
                        aria-label="Kolom Numerik"
                        value={effNumericCol}
                        onChange={(e) => setNumericCol(e.target.value)}
                        className="min-h-[38px] w-36 rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {sourceConfig.numericCols.map((nc) => (
                          <option key={nc} value={nc}>
                            {nc}
                          </option>
                        ))}
                      </select>
                    )}
                </div>
              </div>
            </>
          )}

          {studioMode === 'groupby' && (
            <>
              <div>
                <label
                  htmlFor="gb-primary"
                  className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Group Utama (Dimensi 1)
                </label>
                <select
                  id="gb-primary"
                  value={effRowDim}
                  onChange={(e) => setRowDim(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {sourceConfig.dimensionCols.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="gb-secondary"
                  className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  Sub-Group (Dimensi 2 Opsional)
                </label>
                <select
                  id="gb-secondary"
                  value={subGroupDim}
                  onChange={(e) => setSubGroupDim(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="NONE">— Tanpa Sub-Group —</option>
                  {sourceConfig.dimensionCols
                    .filter((c) => c !== effRowDim)
                    .map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                </select>
              </div>

              {sourceConfig.numericCols.length > 0 &&
                !['fact_task_harian', 'fact_kunjungan', 'fact_cuti_off'].includes(
                  sourceConfig.id
                ) && (
                  <div>
                    <label
                      htmlFor="gb-num"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Kolom Numerik Agregasi
                    </label>
                    <select
                      id="gb-num"
                      value={effNumericCol}
                      onChange={(e) => setNumericCol(e.target.value)}
                      className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {sourceConfig.numericCols.map((nc) => (
                        <option key={nc} value={nc}>
                          {nc}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
            </>
          )}

          {/* Optional Condition Filter (Available across all 3 modes!) */}
          <div className={studioMode === 'query' ? 'lg:col-span-3' : 'lg:col-span-4'}>
            <label
              htmlFor="cond-filter-col"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Filter Kondisi Baris (Where Clause) · {filteredBaseRows.length} dari{' '}
              {rawTable.rows.length} baris sumber aktif
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                id="cond-filter-col"
                value={filterCol}
                onChange={(e) => setFilterCol(e.target.value)}
                className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="ALL">— Tanpa Filter Kondisi —</option>
                {rawTable.columns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              {filterCol !== 'ALL' && (
                <>
                  <select
                    aria-label="Operator Filter"
                    value={filterOp}
                    onChange={(e) => setFilterOp(e.target.value as QueryOperator)}
                    className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="eq">= (Sama dengan)</option>
                    <option value="neq">!= (Tidak sama)</option>
                    <option value="contains">Mengandung teks</option>
                    <option value="gt">&gt; (Lebih besar)</option>
                    <option value="gte">&gt;= (Minimal)</option>
                    <option value="lt">&lt; (Lebih kecil)</option>
                    <option value="lte">&lt;= (Maksimal)</option>
                  </select>
                  <input
                    type="text"
                    value={filterVal}
                    onChange={(e) => setFilterVal(e.target.value)}
                    placeholder="Nilai filter..."
                    className="min-h-[38px] w-44 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </>
              )}

              {sourceConfig.id === 'fact_task_harian' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFilterCol('pending');
                      setFilterOp('eq');
                      setFilterVal('1');
                    }}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    Hanya Pending
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFilterCol('belum_input');
                      setFilterOp('eq');
                      setFilterVal('1');
                    }}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    Belum Input Murni
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFilterCol('backfill_hari');
                      setFilterOp('gt');
                      setFilterVal('0');
                    }}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    Ada Backfill (&gt;0)
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mode 3 Column Selector */}
        {studioMode === 'query' && (
          <div className="mt-4 border-t border-slate-100 pt-3.5 dark:border-slate-800">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Pilih Kolom yang Ditampilkan & Diekspor ({processedResult.columns.length}/
                {rawTable.columns.length})
              </span>
              <div className="flex gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => setHiddenCols([])}
                  className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  Tampilkan Semua
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {rawTable.columns.map((col) => {
                const isVisible = !hiddenCols.includes(col);
                return (
                  <button
                    key={col}
                    type="button"
                    onClick={() =>
                      setHiddenCols((prev) =>
                        prev.includes(col) ? prev.filter((x) => x !== col) : [...prev, col]
                      )
                    }
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                      isVisible
                        ? 'border-blue-300 bg-blue-50 font-semibold text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500'
                    }`}
                  >
                    {col}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Output Result Table + Multi-Format Export Toolbar */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {processedResult.title}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              Periode {dataset.periodStart || dateFrom} s.d. {dataset.periodEnd || dateTo} ·{' '}
              {sortedRows.length} baris hasil · {processedResult.columns.length} kolom (Klik judul kolom untuk mengurutkan)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={sortedRows.length === 0}
              onClick={() => void handleCopyTsv()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {copiedFeedback ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedFeedback ? 'Tersalin!' : 'Salin Tabel (Excel/Sheets)'}</span>
            </button>

            <button
              type="button"
              disabled={sortedRows.length === 0}
              onClick={handleExportXlsx}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Unduh XLSX</span>
            </button>

            <button
              type="button"
              disabled={sortedRows.length === 0}
              onClick={() => handleExportCsv('excel_id')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Unduh CSV</span>
            </button>

          </div>
        </div>

        <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
          {sortedRows.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Tidak ada baris data untuk kombinasi sumber data dan filter saat ini.
            </div>
          ) : (
            <div className="max-h-[540px] overflow-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800">
                  <tr className="border-b border-slate-200 font-mono text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200">
                    {processedResult.columns.map((col) => (
                      <th key={col} className="px-3.5 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSortHeader(col)}
                          className="inline-flex items-center gap-1 hover:text-blue-700 dark:hover:text-blue-400"
                        >
                          <span>{col}</span>
                          {sortCol === col ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="h-3 w-3 text-blue-700 dark:text-blue-400" />
                            ) : (
                              <ArrowDown className="h-3 w-3 text-blue-700 dark:text-blue-400" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {sortedRows.slice(0, 250).map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      {row.map((cell, cIdx) => {
                        const isNum = typeof cell === 'number';
                        const isLastSummaryCol =
                          studioMode === 'pivot' && cIdx === row.length - 1;
                        return (
                          <td
                            key={cIdx}
                            className={`px-3.5 py-2.5 whitespace-nowrap ${
                              isNum ? 'font-mono tabular-nums' : ''
                            } ${
                              cIdx === 0
                                ? 'font-semibold text-slate-900 dark:text-slate-100'
                                : isLastSummaryCol
                                  ? 'bg-blue-50/40 font-semibold text-blue-900 dark:bg-blue-950/30 dark:text-blue-300'
                                  : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {cell === '' || cell === undefined
                              ? '—'
                              : studioMode === 'pivot' &&
                                  pivotMetric === 'pct_update' &&
                                  cIdx > 0 &&
                                  isNum
                                ? `${cell}%`
                                : String(cell)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                {processedResult.footerRow && (
                  <tfoot className="sticky bottom-0 border-t-2 border-slate-300 bg-slate-100 font-mono text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                    <tr>
                      {processedResult.footerRow.map((cell, idx) => (
                        <td key={idx} className="px-3.5 py-2.5 whitespace-nowrap tabular-nums">
                          {idx > 0 &&
                          studioMode === 'pivot' &&
                          pivotMetric === 'pct_update' &&
                          typeof cell === 'number'
                            ? `${cell}%`
                            : String(cell)}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
