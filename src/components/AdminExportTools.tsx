import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Database,
  Download,
  Eye,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ChangeEvent, useCallback, useMemo, useRef, useState } from 'react';
import {
  AccountProfile,
  AdminResetSecurityRecord,
  CalendarEvent,
  FullUserResetSummary,
  InputLogEntry,
  LeaveRequest,
  OperationalRoleId,
  OutletStoreState,
  RoleConfig,
  SavedRecord,
} from '../types/outlet';
import { CSV_PRESET_OPTIONS } from '../utils/exportDataset';
import {
  EXPORT_REPORT_OPTIONS,
  ExportPeriod,
  ExportReportId,
  buildExportReport,
  buildMonthOptions,
  buildWeekOptions,
  reportTableToCsv,
  reportTableToJson,
  reportTableToTsv,
} from '../utils/exportReports';
import { XlsxSheetInput, downloadXlsxWorkbook } from '../utils/exportXlsx';
import { fetchAllInputLogs } from '../utils/fetchAllInputLogs';
import { ML_MODULE_DEFINITIONS, MlModuleId } from '../utils/mlInsights';
import {
  DEFAULT_START,
  buildMonthsWorkingDays,
  currentMonthKey,
  downloadTextFile,
  fmtDate,
  fmtDateLong,
  fmtMonth,
  getOrderedOperationalRoles,
  getOrderedRoleIds,
  getPeopleMap,
  getPersonList,
  nearestWorkingDay,
  todayIso,
  yesterdayIso,
} from '../utils/outletLogic';
import { AdminDatasetPanel } from './AdminDatasetPanel';
import { AdminPivotBuilderPanel } from './AdminPivotBuilderPanel';
import { AdminFullResetSection } from './admin/AdminFullResetSection';
import { ConfirmModal } from './ConfirmModal';
import { MlInsightsPanel } from './MlInsightsPanel';
import { DateRangeFilterPopover } from './records/DateRangeFilterPopover';

interface AdminExportToolsProps {
  config: RoleConfig;
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  store: OutletStoreState;
  allWorkspaces: Record<OperationalRoleId, OutletStoreState>;
  inputLogs: InputLogEntry[];
  savedRecords?: SavedRecord[];
  calendarEvents?: CalendarEvent[];
  leaveRequests?: LeaveRequest[];
  managedAccounts?: AccountProfile[];
  days: string[];
  activeMonth: string;
  selectableMonths: string[];
  selectedDay: string;
  alwaysExpanded?: boolean;
  isPrimaryAdmin?: boolean;
  resetSecurity?: AdminResetSecurityRecord | null;
  onImportStore: (incoming: OutletStoreState) => Promise<void>;
  onResetAllData: () => Promise<void>;
  onSaveResetPassword?: (newPassword: string) => Promise<void>;
  onResetAllUserInputData?: (onProgress?: (step: string) => void) => Promise<FullUserResetSummary>;
  onOpenAdminTasks?: () => void;
}

type DirectoryEntry =
  | {
      id: string;
      kind: 'report';
      category: string;
      label: string;
      description: string;
      period: ExportPeriod;
      reportId: ExportReportId;
    }
  | {
      id: string;
      kind: 'ml';
      category: string;
      label: string;
      description: string;
      mlModuleId: MlModuleId;
    }
  | {
      id: string;
      kind: 'pivot' | 'dataset' | 'executive_bundle' | 'backup' | 'reset' | 'reset_all';
      category: string;
      label: string;
      description: string;
    };

interface DirectoryCategory {
  id: string;
  title: string;
  items: DirectoryEntry[];
}

function buildReportDirectoryRows(activeMonthLabel: string, roleLabel: string): DirectoryCategory[][] {
  const toReportItem = (category: string, id: ExportReportId): DirectoryEntry => {
    const opt = EXPORT_REPORT_OPTIONS.find((o) => o.id === id) || EXPORT_REPORT_OPTIONS[0];
    return {
      id: `report:${opt.id}`,
      kind: 'report',
      category,
      label: opt.label,
      description: opt.description,
      period: opt.period,
      reportId: opt.id,
    };
  };

  const toMlItem = (category: string, mlModuleId: MlModuleId, customLabel?: string): DirectoryEntry => {
    const def = ML_MODULE_DEFINITIONS.find((m) => m.id === mlModuleId) || ML_MODULE_DEFINITIONS[0];
    return {
      id: `ml:${def.id}`,
      kind: 'ml',
      category,
      label: customLabel || def.title,
      description: def.subtitle,
      mlModuleId: def.id,
    };
  };

  const operationalRow: DirectoryCategory[] = [
    {
      id: 'harian',
      title: 'Laporan Harian',
      items: [
        toReportItem('Laporan Harian', 'harian_pending'),
        toReportItem('Laporan Harian', 'harian_belum_input'),
        toReportItem('Laporan Harian', 'harian_pic_summary'),
        toReportItem('Laporan Harian', 'harian_detail'),
        toReportItem('Laporan Harian', 'harian_backfill_rapel'),
        toReportItem('Laporan Harian', 'harian_audit_log'),
      ],
    },
    {
      id: 'mingguan',
      title: 'Laporan Mingguan',
      items: [
        toReportItem('Laporan Mingguan', 'mingguan_matrix'),
        toReportItem('Laporan Mingguan', 'mingguan_outlet_health'),
        toReportItem('Laporan Mingguan', 'mingguan_visit'),
        toReportItem('Laporan Mingguan', 'mingguan_leaderboard'),
      ],
    },
    {
      id: 'bulanan',
      title: 'Laporan Bulanan',
      items: [
        toReportItem('Laporan Bulanan', 'bulanan_kpi'),
        toReportItem('Laporan Bulanan', 'bulanan_all_tasks'),
        toReportItem('Laporan Bulanan', 'bulanan_matrix_kalender'),
        toReportItem('Laporan Bulanan', 'bulanan_sla_task'),
        toReportItem('Laporan Bulanan', 'bulanan_visit_category'),
        toReportItem('Laporan Bulanan', 'bulanan_cuti_adjustment'),
        toReportItem('Laporan Bulanan', 'bulanan_assign_realisasi'),
        toReportItem('Laporan Bulanan', 'bulanan_saved_records'),
      ],
    },
    {
      id: 'dataset_cadangan',
      title: 'Dataset & Cadangan',
      items: [
        {
          id: 'tool:pivot',
          kind: 'pivot',
          category: 'Dataset & Cadangan',
          label: 'Studio Olah Data & Pivot Kustom',
          description:
            'Matriks Pivot 2D (Baris × Kolom), Group-By Multi-Metrik, & Filter Kondisi kustom dari seluruh tabel data.',
        },
        {
          id: 'tool:dataset',
          kind: 'dataset',
          category: 'Dataset & Cadangan',
          label: 'Dataset Star-Schema (12 Tabel)',
          description:
            'Unduh Workbook XLSX Multi-Sheet, Paket ZIP CSV, JSON, atau Salin TSV untuk Excel, Power BI, Looker Studio, atau Python.',
        },
        {
          id: 'tool:executive_bundle',
          kind: 'executive_bundle',
          category: 'Dataset & Cadangan',
          label: 'Unduh Paket Eksekutif (.xlsx 7 Sheet)',
          description:
            '1-Klik bundel KPI PIC, Semua Tugas, Matriks Kalender, Analisis SLA Tugas, Frekuensi Kunjungan, Cuti & Assign Kalender.',
        },
        {
          id: 'tool:backup',
          kind: 'backup',
          category: 'Dataset & Cadangan',
          label: 'Cadangan & Pulihkan Data (JSON)',
          description: `Unduh atau impor kembali cadangan penuh data entri harian dan kunjungan untuk ${roleLabel}.`,
        },
        {
          id: 'tool:reset',
          kind: 'reset',
          category: 'Dataset & Cadangan',
          label: `Reset Data Bulan ${activeMonthLabel}`,
          description: `Hapus seluruh entri harian dan kunjungan pada bulan ${activeMonthLabel} untuk ${roleLabel}.`,
        },
        {
          id: 'tool:reset_all',
          kind: 'reset_all',
          category: 'Dataset & Cadangan',
          label: 'Reset Semua Data Input User',
          description:
            'Hapus permanen seluruh data yang sudah diinput oleh user di semua divisi dan semua bulan (dilindungi password Admin).',
        },
      ],
    },
  ];

  const analyticsRow: DirectoryCategory[] = [
    {
      id: 'ml_action',
      title: 'Tren & Action Plan',
      items: [
        toMlItem('Tren & Action Plan', 'action_plan', 'Auto-Action List & Briefing Prioritas'),
        toMlItem('Tren & Action Plan', 'period_trend', 'Tren Performa Lintas Periode'),
      ],
    },
    {
      id: 'ml_risk',
      title: 'Prediksi Risiko',
      items: [
        toMlItem('Prediksi Risiko', 'risk_forecast', 'Prediksi Risiko PENDING'),
        toMlItem('Prediksi Risiko', 'eom_readiness', 'Kesiapan Closing Akhir Bulan (EOM)'),
        toMlItem('Prediksi Risiko', 'dependency_bottleneck', 'Deteksi Efek Domino Antar Tugas'),
      ],
    },
    {
      id: 'ml_performance',
      title: 'Performa PIC & Outlet',
      items: [
        toMlItem('Performa PIC & Outlet', 'backfill_anomaly', 'Deteksi Anomali & Pola Backfill'),
        toMlItem('Performa PIC & Outlet', 'outlet_clustering', 'Klasterisasi Kesehatan Outlet (K-Means)'),
        toMlItem('Performa PIC & Outlet', 'pic_kpi_forecast', 'Proyeksi Ranking & Target KPI PIC'),
      ],
    },
    {
      id: 'ml_visit',
      title: 'Optimasi Kunjungan',
      items: [
        toMlItem('Optimasi Kunjungan', 'visit_planner', 'Rekomendasi Prioritas Kunjungan Outlet'),
        toMlItem('Optimasi Kunjungan', 'visit_effectiveness', 'Efektivitas & Kategori Audit Kunjungan'),
      ],
    },
  ];

  return [operationalRow, analyticsRow];
}

export function AdminExportTools({
  config,
  roleConfigs,
  store,
  allWorkspaces,
  inputLogs,
  savedRecords = [],
  calendarEvents = [],
  leaveRequests = [],
  managedAccounts = [],
  days,
  activeMonth,
  selectableMonths,
  selectedDay,
  alwaysExpanded = false,
  isPrimaryAdmin = false,
  resetSecurity = null,
  onImportStore,
  onResetAllData,
  onSaveResetPassword,
  onResetAllUserInputData,
  onOpenAdminTasks,
}: AdminExportToolsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [expanded, setExpanded] = useState(alwaysExpanded);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [hasNavigatedDirectory, setHasNavigatedDirectory] = useState(false);
  const [directorySearch, setDirectorySearch] = useState<string>('');
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);
  const [serverLogs, setServerLogs] = useState<InputLogEntry[] | null>(null);
  const [serverLogsLoading, setServerLogsLoading] = useState(false);
  const [serverLogsProgress, setServerLogsProgress] = useState(0);
  const [serverLogsTruncated, setServerLogsTruncated] = useState(false);

  const effectiveInputLogs = serverLogs ?? inputLogs;

  const handleLoadAllLogs = useCallback(async () => {
    setServerLogsLoading(true);
    setServerLogsProgress(0);
    try {
      const res = await fetchAllInputLogs((count) => setServerLogsProgress(count));
      setServerLogs(res.logs);
      setServerLogsTruncated(res.truncated);
      setFeedback({
        type: 'ok',
        message: `${res.logs.length} log input berhasil dimuat dari server${res.truncated ? ' (batas maksimal 20.000 tercapai)' : ''}.`,
      });
    } catch {
      setFeedback({
        type: 'err',
        message: 'Gagal memuat seluruh log input dari server.',
      });
    } finally {
      setServerLogsLoading(false);
    }
  }, []);

  const today = todayIso();
  const defaultDay = nearestWorkingDay(days, yesterdayIso());
  const activeMonthLabel = fmtMonth(`${activeMonth}-01`);

  const directoryRows = useMemo(
    () => buildReportDirectoryRows(activeMonthLabel, config.label),
    [activeMonthLabel, config.label]
  );

  const allEntries = useMemo(
    () => directoryRows.flatMap((row) => row.flatMap((cat) => cat.items)),
    [directoryRows]
  );

  const selectedEntry = useMemo(
    () => (selectedEntryId ? allEntries.find((e) => e.id === selectedEntryId) ?? null : null),
    [allEntries, selectedEntryId]
  );

  const filteredDirectoryRows = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    if (!q) return directoryRows;
    return directoryRows
      .map((row) =>
        row
          .map((cat) => {
            const catMatches = cat.title.toLowerCase().includes(q);
            const matchedItems = catMatches
              ? cat.items
              : cat.items.filter(
                  (item) =>
                    item.label.toLowerCase().includes(q) ||
                    item.description.toLowerCase().includes(q)
                );
            return { ...cat, items: matchedItems };
          })
          .filter((cat) => cat.items.length > 0)
      )
      .filter((row) => row.length > 0);
  }, [directoryRows, directorySearch]);

  const [period, setPeriod] = useState<ExportPeriod>('harian');
  const [reportId, setReportId] = useState<ExportReportId>('harian_pending');
  const [roleFilter, setRoleFilter] = useState<'ALL' | OperationalRoleId>(config.roleId);
  const [dateMode, setDateMode] = useState<'single' | 'range'>('single');
  const [targetDay, setTargetDay] = useState<string>(selectedDay || defaultDay);
  const [rangeFrom, setRangeFrom] = useState<string>(days[0] || today);
  const [rangeTo, setRangeTo] = useState<string>(today);
  const [selectedWeekKey, setSelectedWeekKey] = useState<string>('');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>('');
  const [picFilter, setPicFilter] = useState<string>('ALL');
  const [outletFilter, setOutletFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UPDATE' | 'PENDING'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [previewPage, setPreviewPage] = useState<number>(1);
  const [previewPageSize, setPreviewPageSize] = useState<number>(15);
  const [sortColIdx, setSortColIdx] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [copiedReportTsv, setCopiedReportTsv] = useState<boolean>(false);
  const [prevConfigRoleId, setPrevConfigRoleId] = useState<OperationalRoleId>(config.roleId);
  const [prevActiveMonth, setPrevActiveMonth] = useState<string>(activeMonth);

  const scopedDays = useMemo(
    () => buildMonthsWorkingDays(selectableMonths),
    [selectableMonths]
  );

  const weekOptions = useMemo(() => buildWeekOptions(scopedDays), [scopedDays]);
  const monthOptions = useMemo(() => buildMonthOptions(scopedDays), [scopedDays]);

  if (prevConfigRoleId !== config.roleId) {
    setPrevConfigRoleId(config.roleId);
    setRoleFilter(config.roleId);
    setPreviewPage(1);
  }

  if (prevActiveMonth !== activeMonth) {
    setPrevActiveMonth(activeMonth);
    const curMonth = currentMonthKey(today);
    const nextDay =
      activeMonth === curMonth
        ? nearestWorkingDay(days, yesterdayIso())
        : activeMonth < curMonth
          ? days[days.length - 1] || today
          : days[0] || today;
    setTargetDay(nextDay);
    setRangeFrom(days[0] || today);
    setRangeTo(
      activeMonth === curMonth
        ? today
        : activeMonth < curMonth
          ? days[days.length - 1] || today
          : days[0] || today
    );
    if (monthOptions.some((m) => m.key === activeMonth)) {
      setSelectedMonthKey(activeMonth);
    }
    const matchingWeek =
      weekOptions.find((w) => w.days.includes(today) && activeMonth === curMonth) ||
      weekOptions.find((w) => w.days.some((d) => d.slice(0, 7) === activeMonth));
    if (matchingWeek) {
      setSelectedWeekKey(matchingWeek.key);
    }
    setPreviewPage(1);
  }

  const effectiveTargetDay =
    scopedDays.length > 0 && !scopedDays.includes(targetDay)
      ? nearestWorkingDay(scopedDays, yesterdayIso())
      : targetDay;

  const activeWeekOption = useMemo(() => {
    const found = weekOptions.find((w) => w.key === selectedWeekKey);
    if (found) return found;
    return (
      weekOptions.find((w) => w.days.includes(today) || w.days.includes(defaultDay)) ||
      weekOptions[weekOptions.length - 1]
    );
  }, [weekOptions, selectedWeekKey, today, defaultDay]);

  const activeMonthOption = useMemo(() => {
    const found = monthOptions.find((m) => m.key === selectedMonthKey);
    if (found) return found;
    return (
      monthOptions.find((m) => m.key === activeMonth) ||
      monthOptions.find((m) => m.key === today.slice(0, 7)) ||
      monthOptions[0]
    );
  }, [monthOptions, selectedMonthKey, activeMonth, today]);

  const effectiveWeekKey = activeWeekOption?.key || '';
  const effectiveMonthKey = activeMonthOption?.key || '';

  const handleOpenEntry = (entry: DirectoryEntry) => {
    setFeedback(null);
    setSortColIdx(null);
    if (entry.kind === 'report') {
      setPeriod(entry.period);
      setReportId(entry.reportId);
      const meta = EXPORT_REPORT_OPTIONS.find((o) => o.id === entry.reportId);
      if (!meta?.supportsStatusFilter) setStatusFilter('ALL');
      setPreviewPage(1);
    }
    setHasNavigatedDirectory(true);
    setSelectedEntryId(entry.id);
  };

  const handleBackToDirectory = () => {
    setFeedback(null);
    setHasNavigatedDirectory(true);
    setSelectedEntryId(null);
  };

  const { picOptions, outletOptions, effectivePicFilter } = useMemo(() => {
    const rIds =
      roleFilter === 'ALL' ? getOrderedRoleIds(roleConfigs) : [roleFilter];
    const pics = new Set<string>();
    const outlets = new Set<string>();
    for (const rId of rIds) {
      const cfg = roleConfigs[rId];
      if (!cfg) continue;
      for (const p of getPersonList(cfg.outlets)) {
        pics.add(p);
      }
    }
    const validPic = picFilter !== 'ALL' && pics.has(picFilter) ? picFilter : 'ALL';
    for (const rId of rIds) {
      const cfg = roleConfigs[rId];
      if (!cfg) continue;
      const pMap = getPeopleMap(cfg.outlets);
      if (validPic !== 'ALL') {
        for (const o of pMap[validPic] || []) {
          outlets.add(o);
        }
      } else {
        for (const item of cfg.outlets) {
          outlets.add(item.code);
        }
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

  const activeReportMeta =
    EXPORT_REPORT_OPTIONS.find((o) => o.id === reportId) || EXPORT_REPORT_OPTIONS[0];

  const effectiveDateMode = period === 'mingguan' ? 'single' : dateMode;

  const report = useMemo(() => {
    if (selectedEntry?.kind !== 'report') {
      return { columns: [], rows: [], filename: '', subtitle: '' };
    }
    return buildExportReport({
      reportId,
      roleFilter,
      roleConfigs,
      allWorkspaces,
      inputLogs: effectiveInputLogs,
      leaveRequests,
      calendarEvents,
      savedRecords,
      availableDays: scopedDays,
      today,
      targetDay: effectiveTargetDay,
      dateMode: effectiveDateMode,
      rangeFrom,
      rangeTo,
      weekOption: activeWeekOption,
      monthOption: activeMonthOption,
      picFilter: effectivePicFilter,
      outletFilter: effectiveOutletFilter,
      statusFilter,
      searchQuery,
    });
  }, [
    selectedEntry?.kind,
    reportId,
    roleFilter,
    roleConfigs,
    allWorkspaces,
    effectiveInputLogs,
    leaveRequests,
    calendarEvents,
    savedRecords,
    scopedDays,
    today,
    effectiveTargetDay,
    effectiveDateMode,
    rangeFrom,
    rangeTo,
    activeWeekOption,
    activeMonthOption,
    effectivePicFilter,
    effectiveOutletFilter,
    statusFilter,
    searchQuery,
  ]);

  const sortedReportRows = useMemo(() => {
    if (sortColIdx === null || sortColIdx < 0 || sortColIdx >= report.columns.length) {
      return report.rows;
    }
    const idx = sortColIdx;
    return [...report.rows].sort((a, b) => {
      const va = a.cells[idx];
      const vb = b.cells[idx];
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      const sa = String(va ?? '');
      const sb = String(vb ?? '');
      return sortDir === 'asc'
        ? sa.localeCompare(sb, 'id', { numeric: true })
        : sb.localeCompare(sa, 'id', { numeric: true });
    });
  }, [report.rows, report.columns.length, sortColIdx, sortDir]);

  const reportSummaryStats = useMemo(() => {
    let updateCount = 0;
    let pendingCount = 0;
    for (const r of sortedReportRows) {
      if (r.status === 'UPDATE') updateCount += 1;
      else if (r.status === 'PENDING') pendingCount += 1;
    }
    const total = sortedReportRows.length;
    return {
      total,
      updateCount,
      pendingCount,
      hasStatusCounts: updateCount > 0 || pendingCount > 0,
      updatePct: total > 0 ? Math.round((updateCount / total) * 100) : 0,
      pendingPct: total > 0 ? Math.round((pendingCount / total) * 100) : 0,
    };
  }, [sortedReportRows]);

  const effectivePageSize = previewPageSize <= 0 ? Math.max(1, sortedReportRows.length) : previewPageSize;
  const totalPreviewPages = Math.max(1, Math.ceil(sortedReportRows.length / effectivePageSize));
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const previewStart = sortedReportRows.length === 0 ? 0 : (safePreviewPage - 1) * effectivePageSize;
  const previewEnd = Math.min(previewStart + effectivePageSize, sortedReportRows.length);
  const previewRows = sortedReportRows.slice(previewStart, previewEnd);

  const hasSubFilters =
    effectivePicFilter !== 'ALL' ||
    effectiveOutletFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    Boolean(searchQuery.trim()) ||
    sortColIdx !== null;

  const handleResetFilters = () => {
    setPicFilter('ALL');
    setOutletFilter('ALL');
    setStatusFilter('ALL');
    setSearchQuery('');
    setSortColIdx(null);
    setPreviewPage(1);
  };

  const handleToggleSortCol = (colIdx: number) => {
    if (sortColIdx === colIdx) {
      if (sortDir === 'asc') {
        setSortDir('desc');
      } else {
        setSortColIdx(null);
      }
    } else {
      setSortColIdx(colIdx);
      setSortDir('asc');
    }
    setPreviewPage(1);
  };

  const handleDownloadPreviewXlsx = () => {
    if (sortedReportRows.length === 0) return;
    downloadXlsxWorkbook(report.filename, [
      {
        name: activeReportMeta.label,
        columns: report.columns,
        rows: sortedReportRows.map((r) => r.cells),
      },
    ]);
    setFeedback({
      type: 'ok',
      message: `${activeReportMeta.label} (${sortedReportRows.length} baris) berhasil diunduh ke XLSX.`,
    });
  };

  const handleDownloadPreviewCsv = (presetKey: 'excel_id' | 'standard') => {
    if (sortedReportRows.length === 0) return;
    const preset = CSV_PRESET_OPTIONS[presetKey];
    const presetLabel =
      presetKey === 'excel_id' ? 'Excel Indonesia (;)' : 'CSV Standar (,)';
    const csvContent = reportTableToCsv(report.columns, sortedReportRows, {
      delimiter: preset.delimiter,
      bom: preset.bom,
    });
    const csvFilename = report.filename.replace(/\.xlsx$/i, '') + '.csv';
    downloadTextFile(csvFilename, csvContent, 'text/csv;charset=utf-8');
    setFeedback({
      type: 'ok',
      message: `${activeReportMeta.label} (${sortedReportRows.length} baris) berhasil diunduh ke CSV (${presetLabel}).`,
    });
  };

  const handleDownloadPreviewJson = () => {
    if (sortedReportRows.length === 0) return;
    const jsonContent = reportTableToJson(report.columns, sortedReportRows, {
      reportId,
      subtitle: report.subtitle,
    });
    const jsonFilename = report.filename.replace(/\.xlsx$/i, '') + '.json';
    downloadTextFile(jsonFilename, jsonContent, 'application/json;charset=utf-8');
    setFeedback({
      type: 'ok',
      message: `${activeReportMeta.label} (${sortedReportRows.length} baris) berhasil diunduh ke JSON.`,
    });
  };

  const handleCopyPreviewTsv = async () => {
    if (sortedReportRows.length === 0) return;
    const tsvContent = reportTableToTsv(report.columns, sortedReportRows);
    try {
      await navigator.clipboard.writeText(tsvContent);
      setCopiedReportTsv(true);
      setTimeout(() => setCopiedReportTsv(false), 2500);
      setFeedback({
        type: 'ok',
        message: `${activeReportMeta.label} (${sortedReportRows.length} baris) disalin ke clipboard (siap paste ke Excel / Google Sheets / WhatsApp).`,
      });
    } catch {
      setFeedback({
        type: 'err',
        message: 'Gagal menyalin tabel ke clipboard.',
      });
    }
  };

  const handleDownloadExecutiveBundleXlsx = () => {
    const bundleReportIds: { id: ExportReportId; sheetName: string }[] = [
      { id: 'bulanan_kpi', sheetName: 'Scorecard KPI PIC' },
      { id: 'bulanan_all_tasks', sheetName: 'Rekap Semua Tugas' },
      { id: 'bulanan_matrix_kalender', sheetName: 'Matriks Kalender' },
      { id: 'bulanan_sla_task', sheetName: 'Analisis SLA Tugas' },
      { id: 'bulanan_visit_category', sheetName: 'Frekuensi Kunjungan' },
      { id: 'bulanan_cuti_adjustment', sheetName: 'Cuti & Adjustment' },
      { id: 'bulanan_assign_realisasi', sheetName: 'Audit Assign Kalender' },
    ];

    const sheets: XlsxSheetInput[] = bundleReportIds.map(({ id, sheetName }) => {
      const built = buildExportReport({
        reportId: id,
        roleFilter: 'ALL',
        roleConfigs,
        allWorkspaces,
        inputLogs: effectiveInputLogs,
        leaveRequests,
        calendarEvents,
        savedRecords,
        availableDays: scopedDays,
        today,
        targetDay: effectiveTargetDay,
        dateMode: 'single',
        rangeFrom,
        rangeTo,
        weekOption: activeWeekOption,
        monthOption: activeMonthOption,
        picFilter: 'ALL',
        outletFilter: 'ALL',
        statusFilter: 'ALL',
        searchQuery: '',
      });
      return {
        name: sheetName,
        columns: built.columns,
        rows: built.rows.map((r) => r.cells),
      };
    });

    const mKey = activeMonthOption?.key || activeMonth;
    downloadXlsxWorkbook(`paket-eksekutif-semua-divisi-${mKey}.xlsx`, sheets);
    setFeedback({
      type: 'ok',
      message: `Paket Eksekutif Lengkap (${sheets.length} sheet: KPI PIC, Rekap Tugas, Matriks Kalender, SLA Tugas, Kunjungan, Cuti & Assign) periode ${mKey} berhasil diunduh ke XLSX.`,
    });
  };

  const totalEntriesCount = Object.values(store.ent).reduce(
    (sum, outletMap) => sum + Object.keys(outletMap).length,
    0
  );
  const totalVisitsCount = Object.values(store.visit).filter((v) => v.ok).length;

  const handleExportJson = () => {
    downloadTextFile(
      `backup-${config.roleId}-${today}.json`,
      JSON.stringify(store, null, 2),
      'application/json;charset=utf-8'
    );
    setFeedback({ type: 'ok', message: `Cadangan JSON ${config.label} berhasil diunduh.` });
  };

  const handleFileImport = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        if (!parsed || typeof parsed !== 'object' || !parsed.ent || !parsed.visit) {
          setFeedback({
            type: 'err',
            message: 'Format file JSON tidak valid. Pastikan file berasal dari ekspor Update Harian Outlet.',
          });
          return;
        }
        await onImportStore({
          ent: parsed.ent,
          visit: parsed.visit,
          start: typeof parsed.start === 'string' && parsed.start ? parsed.start : DEFAULT_START,
        });
        setFeedback({ type: 'ok', message: `Data cadangan berhasil dipulihkan ke ${config.label}.` });
      } catch {
        setFeedback({ type: 'err', message: 'Gagal membaca atau menyimpan file JSON.' });
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  const filterGridColsClass = activeReportMeta.supportsStatusFilter
    ? 'lg:grid-cols-6'
    : 'lg:grid-cols-5';

  const content = (
    <div className="space-y-5">
      {/* DIRECTORY INDEX VIEW */}
      {!selectedEntry && (
        <section
          className={`rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 ${
            hasNavigatedDirectory ? 'page-transition-detail-back' : ''
          }`}
        >
          {/* Top Header + Search Bar */}
          <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Laporan & Ekspor
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {totalEntriesCount} entri harian · {totalVisitsCount} kunjungan tercatat · Pilih laporan atau alat ekspor di bawah ini
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
                placeholder="Cari laporan..."
                aria-label="Cari laporan"
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
              {directorySearch && (
                <button
                  type="button"
                  onClick={() => setDirectorySearch('')}
                  aria-label="Hapus pencarian"
                  className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {feedback && (
            <div className="px-6 pt-4">
              <div
                role="status"
                className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
                  feedback.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300'
                }`}
              >
                <span>{feedback.message}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="text-xs font-medium underline"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {/* Categorized Multi-Column Directory */}
          <div className="px-6 py-6">
            {filteredDirectoryRows.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Tidak ada laporan yang cocok dengan &ldquo;{directorySearch}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={() => setDirectorySearch('')}
                  className="mt-3 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  Tampilkan semua laporan
                </button>
              </div>
            ) : (
              <div className="space-y-8">
                {filteredDirectoryRows.map((row, rowIdx) => (
                  <div
                    key={rowIdx}
                    className={
                      rowIdx > 0
                        ? 'border-t border-slate-100 pt-7 dark:border-slate-800'
                        : ''
                    }
                  >
                    <div className="grid grid-cols-1 gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
                      {row.map((category) => (
                        <div key={category.id}>
                          <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                            {category.title}
                          </h2>
                          <ul className="mt-3 list-disc space-y-2.5 pl-5 marker:text-slate-400 dark:marker:text-slate-500">
                            {category.items.map((item) => (
                              <li key={item.id}>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEntry(item)}
                                  title={item.description}
                                  className={`text-left text-sm leading-snug transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                                    item.kind === 'reset_all'
                                      ? 'font-medium text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300'
                                      : 'text-blue-700 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-300'
                                  }`}
                                >
                                  {item.label}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* FOCUSED REPORT / TOOL DETAIL VIEW */}
      {selectedEntry && (
        <div key={selectedEntry.id} className="page-transition-detail-in space-y-5">
          {/* Back & Breadcrumb Header */}
          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={handleBackToDirectory}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                  <span>Daftar Laporan</span>
                </button>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  /
                </span>
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  {selectedEntry.category}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  /
                </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {selectedEntry.label}
                </span>
              </div>

              <div className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {totalEntriesCount} entri · {totalVisitsCount} kunjungan tercatat
              </div>
            </div>

            <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {selectedEntry.label}
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {selectedEntry.description}
              </p>
            </div>
          </div>

          {feedback && (
            <div
              role="status"
              className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300'
              }`}
            >
              <span>{feedback.message}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-xs font-medium underline"
              >
                Tutup
              </button>
            </div>
          )}

          {/* 1. OPERATIONAL REPORT VIEW */}
          {selectedEntry.kind === 'report' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              {/* Filter Controls */}
              <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/35">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Filter & Ganti Cepat Laporan
                    </span>
                    <select
                      aria-label="Ganti cepat jenis laporan"
                      value={reportId}
                      onChange={(e) => {
                        const nextId = e.target.value as ExportReportId;
                        const foundEntry = allEntries.find(
                          (item) => item.kind === 'report' && item.reportId === nextId
                        );
                        if (foundEntry) handleOpenEntry(foundEntry);
                      }}
                      className="min-h-[30px] rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-blue-700 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-blue-400"
                    >
                      {EXPORT_REPORT_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          [{opt.period.toUpperCase()}] {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {period === 'bulanan' && (
                      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
                        <button
                          type="button"
                          onClick={() => {
                            setDateMode('single');
                            setPreviewPage(1);
                          }}
                          className={`min-h-[28px] whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            dateMode === 'single'
                              ? 'bg-blue-700 text-white dark:bg-blue-600'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
                          }`}
                        >
                          Per Bulan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDateMode('range');
                            setPreviewPage(1);
                          }}
                          className={`min-h-[28px] whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            dateMode === 'range'
                              ? 'bg-blue-700 text-white dark:bg-blue-600'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
                          }`}
                        >
                          Range Tanggal
                        </button>
                      </div>
                    )}
                    {hasSubFilters && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Reset Filter & Urutan</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${filterGridColsClass}`}>
                  <div>
                    <label
                      htmlFor="export-role-filter"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Workspace Role
                    </label>
                    <select
                      id="export-role-filter"
                      value={roleFilter}
                      onChange={(e) => {
                        setRoleFilter(e.target.value as 'ALL' | OperationalRoleId);
                        setPreviewPage(1);
                      }}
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

                  {period === 'harian' && (
                    <DateRangeFilterPopover
                      id="export-harian-date-filter"
                      label="Tanggal / Range Tanggal"
                      today={today}
                      maxDate={today}
                      allowClear={false}
                      dateExact={effectiveDateMode === 'single' ? effectiveTargetDay : ''}
                      dateFrom={effectiveDateMode === 'range' ? rangeFrom : ''}
                      dateTo={effectiveDateMode === 'range' ? rangeTo : ''}
                      onSelectSingleDate={(iso) => {
                        setDateMode('single');
                        setTargetDay(iso);
                        setPreviewPage(1);
                      }}
                      onSelectDateRange={(start, end) => {
                        setDateMode('range');
                        setRangeFrom(start);
                        setRangeTo(end);
                        setPreviewPage(1);
                      }}
                    />
                  )}

                  {period === 'mingguan' && (
                    <div>
                      <label
                        htmlFor="export-time-filter"
                        className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                      >
                        Pilih Minggu
                      </label>
                      <select
                        id="export-time-filter"
                        value={effectiveWeekKey}
                        onChange={(e) => {
                          setSelectedWeekKey(e.target.value);
                          setPreviewPage(1);
                        }}
                        className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {weekOptions.map((w) => (
                          <option key={w.key} value={w.key}>
                            {w.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {period === 'bulanan' && effectiveDateMode === 'single' && (
                    <div>
                      <label
                        htmlFor="export-time-filter"
                        className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                      >
                        Pilih Bulan
                      </label>
                      <select
                        id="export-time-filter"
                        value={effectiveMonthKey}
                        onChange={(e) => {
                          setSelectedMonthKey(e.target.value);
                          setPreviewPage(1);
                        }}
                        className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {monthOptions.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {period === 'bulanan' && effectiveDateMode === 'range' && (
                    <DateRangeFilterPopover
                      id="export-bulanan-range-filter"
                      label="Range Tanggal"
                      today={today}
                      maxDate={today}
                      allowClear={false}
                      dateExact={rangeFrom && rangeFrom === rangeTo ? rangeFrom : ''}
                      dateFrom={rangeFrom !== rangeTo ? rangeFrom : ''}
                      dateTo={rangeFrom !== rangeTo ? rangeTo : ''}
                      onSelectSingleDate={(iso) => {
                        setRangeFrom(iso);
                        setRangeTo(iso);
                        setPreviewPage(1);
                      }}
                      onSelectDateRange={(start, end) => {
                        setRangeFrom(start);
                        setRangeTo(end);
                        setPreviewPage(1);
                      }}
                    />
                  )}

                  <div>
                    <label
                      htmlFor="export-pic-filter"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Nama PIC
                    </label>
                    <select
                      id="export-pic-filter"
                      value={effectivePicFilter}
                      onChange={(e) => {
                        setPicFilter(e.target.value);
                        setPreviewPage(1);
                      }}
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
                      htmlFor="export-outlet-filter"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Outlet
                    </label>
                    <select
                      id="export-outlet-filter"
                      value={effectiveOutletFilter}
                      onChange={(e) => {
                        setOutletFilter(e.target.value);
                        setPreviewPage(1);
                      }}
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

                  {activeReportMeta.supportsStatusFilter && (
                    <div>
                      <label
                        htmlFor="export-status-filter"
                        className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                      >
                        Filter Status
                      </label>
                      <select
                        id="export-status-filter"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value as 'ALL' | 'UPDATE' | 'PENDING');
                          setPreviewPage(1);
                        }}
                        className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="ALL">Semua Status</option>
                        <option value="UPDATE">Hanya UPDATE</option>
                        <option value="PENDING">Hanya PENDING</option>
                      </select>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="export-search-filter"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Cari Kata Kunci
                    </label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        id="export-search-filter"
                        type="text"
                        value={searchQuery}
                        onChange={(e) => {
                          setSearchQuery(e.target.value);
                          setPreviewPage(1);
                        }}
                        placeholder="Cari di preview..."
                        className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white pr-2.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Preview Header, Quick Summary Bar & Multi-Format Export */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Eye className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Pratinjau Data (Klik header kolom untuk mengurutkan)
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      <span>{report.subtitle}</span>
                      <span>·</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {reportSummaryStats.total} baris × {report.columns.length} kolom
                      </span>
                      {reportSummaryStats.hasStatusCounts && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            UPDATE: {reportSummaryStats.updateCount} ({reportSummaryStats.updatePct}%)
                          </span>
                          <span>·</span>
                          <span className="font-semibold text-red-600 dark:text-red-400">
                            PENDING: {reportSummaryStats.pendingCount} ({reportSummaryStats.pendingPct}%)
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(reportId === 'harian_audit_log' || reportId === 'harian_backfill_rapel') &&
                    serverLogs === null && (
                      <button
                        type="button"
                        disabled={serverLogsLoading}
                        onClick={() => void handleLoadAllLogs()}
                        className="inline-flex min-h-[36px] items-center whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        {serverLogsLoading
                          ? `Memuat log (${serverLogsProgress})...`
                          : 'Muat Seluruh Log Server'}
                      </button>
                    )}

                  <select
                    aria-label="Baris per halaman"
                    value={previewPageSize}
                    onChange={(e) => {
                      setPreviewPageSize(Number(e.target.value));
                      setPreviewPage(1);
                    }}
                    className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value={15}>15 baris / hal</option>
                    <option value={50}>50 baris / hal</option>
                    <option value={100}>100 baris / hal</option>
                    <option value={0}>Tampilkan Semua</option>
                  </select>

                  <button
                    type="button"
                    disabled={sortedReportRows.length === 0}
                    onClick={handleDownloadPreviewXlsx}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:bg-blue-600 dark:hover:bg-blue-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span>Unduh XLSX ({sortedReportRows.length})</span>
                  </button>

                  <button
                    type="button"
                    disabled={sortedReportRows.length === 0}
                    onClick={() => handleDownloadPreviewCsv('excel_id')}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span>CSV (;)</span>
                  </button>

                  <button
                    type="button"
                    disabled={sortedReportRows.length === 0}
                    onClick={() => handleDownloadPreviewCsv('standard')}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span>CSV (,)</span>
                  </button>

                  <button
                    type="button"
                    disabled={sortedReportRows.length === 0}
                    onClick={handleDownloadPreviewJson}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <FileCode className="h-3.5 w-3.5 shrink-0" />
                    <span>JSON</span>
                  </button>

                  <button
                    type="button"
                    disabled={sortedReportRows.length === 0}
                    onClick={() => void handleCopyPreviewTsv()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {copiedReportTsv ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{copiedReportTsv ? 'Tersalin!' : 'Salin Tabel'}</span>
                  </button>
                </div>
              </div>

              {/* Preview Table */}
              <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                {sortedReportRows.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    Tidak ada data yang sesuai dengan filter saat ini.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/90 font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                          {report.columns.map((col, cIdx) => {
                            const isSorted = sortColIdx === cIdx;
                            return (
                              <th key={`${col}-${cIdx}`} className="px-3.5 py-2.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleToggleSortCol(cIdx)}
                                  className="inline-flex items-center gap-1 font-semibold hover:text-blue-700 dark:hover:text-blue-400"
                                >
                                  <span>{col}</span>
                                  {isSorted ? (
                                    sortDir === 'asc' ? (
                                      <ArrowUp className="h-3 w-3 text-blue-700 dark:text-blue-400" />
                                    ) : (
                                      <ArrowDown className="h-3 w-3 text-blue-700 dark:text-blue-400" />
                                    )
                                  ) : (
                                    <ArrowUpDown className="h-3 w-3 opacity-35" />
                                  )}
                                </button>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {previewRows.map((row) => (
                          <tr
                            key={row.key}
                            className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                          >
                            {row.cells.map((cell, cIdx) => {
                              const text = String(cell ?? '');
                              const isPendingCell =
                                text === 'PENDING' || text.startsWith('PENDING (');
                              const isUpdateCell =
                                text === 'UPDATE' || text.startsWith('UPDATE (');
                              return (
                                <td
                                  key={cIdx}
                                  className={`px-3.5 py-2.5 whitespace-nowrap tabular-nums ${
                                    isPendingCell
                                      ? 'font-semibold text-red-600 dark:text-red-400'
                                      : isUpdateCell
                                        ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                        : 'text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {text}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {totalPreviewPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/20">
                    <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      Preview baris {previewStart + 1}–{previewEnd} dari {sortedReportRows.length} (Hal {safePreviewPage}/{totalPreviewPages})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safePreviewPage <= 1}
                        onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <button
                        type="button"
                        disabled={safePreviewPage >= totalPreviewPages}
                        onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 2. STUDIO OLAH DATA & PIVOT KUSTOM VIEW */}
          {selectedEntry.kind === 'pivot' && (
            <AdminPivotBuilderPanel
              activeRoleId={config.roleId}
              activeMonth={activeMonth}
              roleConfigs={roleConfigs}
              allWorkspaces={allWorkspaces}
              inputLogs={effectiveInputLogs}
              savedRecords={savedRecords}
              calendarEvents={calendarEvents}
              leaveRequests={leaveRequests}
              managedAccounts={managedAccounts}
              selectableMonths={selectableMonths}
              days={days}
            />
          )}

          {/* 3. FOCUSED ML MODULE VIEW */}
          {selectedEntry.kind === 'ml' && (
            <MlInsightsPanel
              key={selectedEntry.mlModuleId}
              focusedModuleId={selectedEntry.mlModuleId}
              activeRoleId={config.roleId}
              activeMonth={activeMonth}
              roleConfigs={roleConfigs}
              allWorkspaces={allWorkspaces}
              inputLogs={effectiveInputLogs}
              selectableMonths={selectableMonths}
              days={days}
              serverLogsLoaded={serverLogs !== null}
              serverLogsLoading={serverLogsLoading}
              serverLogsProgress={serverLogsProgress}
              onLoadAllLogs={handleLoadAllLogs}
              onOpenAdminTasks={onOpenAdminTasks}
            />
          )}

          {/* 4. RAW DATASET VIEW */}
          {selectedEntry.kind === 'dataset' && (
            <AdminDatasetPanel
              activeRoleId={config.roleId}
              activeMonth={activeMonth}
              roleConfigs={roleConfigs}
              allWorkspaces={allWorkspaces}
              inputLogs={effectiveInputLogs}
              savedRecords={savedRecords}
              calendarEvents={calendarEvents}
              leaveRequests={leaveRequests}
              managedAccounts={managedAccounts}
              selectableMonths={selectableMonths}
              days={days}
              serverLogsLoaded={serverLogs !== null}
              serverLogsLoading={serverLogsLoading}
              serverLogsProgress={serverLogsProgress}
              serverLogsTruncated={serverLogsTruncated}
              onLoadAllLogs={handleLoadAllLogs}
            />
          )}

          {/* 4b. EXECUTIVE BUNDLE 7-SHEET XLSX VIEW */}
          {selectedEntry.kind === 'executive_bundle' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-2xl">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Unduh Paket Eksekutif (.xlsx 7 Sheet)
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    Bundel lengkap 7 laporan utama seluruh divisi dalam satu file Microsoft Excel (.xlsx): Scorecard KPI PIC, Rekap Semua Tugas, Matriks Kalender Bulanan, Analisis SLA Tugas, Frekuensi Kunjungan per Kategori, Rekap Cuti & Adjustment Hari Kerja, serta Audit Assign Kalender vs Realisasi Kunjungan.
                  </p>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label
                      htmlFor="exec-bundle-month"
                      className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Pilih Periode Bulan
                    </label>
                    <select
                      id="exec-bundle-month"
                      value={effectiveMonthKey}
                      onChange={(e) => setSelectedMonthKey(e.target.value)}
                      className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {monthOptions.map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadExecutiveBundleXlsx}
                    className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    <FileSpreadsheet className="h-4 w-4 shrink-0" />
                    <span>Unduh Paket Eksekutif (.xlsx 7 Sheet)</span>
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* 5. BACKUP JSON VIEW */}
          {selectedEntry.kind === 'backup' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Cadangan Data JSON · {config.label}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Ekspor atau impor seluruh data entri harian dan kunjungan untuk role {config.label}.
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <FileJson className="h-4 w-4 shrink-0" />
                  <span>Ekspor Cadangan JSON</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Upload className="h-4 w-4 shrink-0" />
                  <span>Impor Cadangan JSON</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleFileImport}
                  className="hidden"
                />
              </div>
            </section>
          )}

          {/* 6. RESET DATA BULAN VIEW */}
          {selectedEntry.kind === 'reset' && (
            <>
              <section className="rounded-xl border border-red-200 bg-white p-5 dark:border-red-900/60 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-red-700 dark:text-red-400">
                      Reset Data Bulan {activeMonthLabel} · {config.label}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Menghapus seluruh entri harian dan catatan kunjungan pada bulan {activeMonthLabel} untuk role {config.label}. Bulan lainnya tetap aman.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(true)}
                    className="flex min-h-[42px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" />
                    <span>Hapus Data {activeMonthLabel}</span>
                  </button>
                </div>
              </section>

              <ConfirmModal
                open={confirmResetOpen}
                title={`Hapus data ${config.label} bulan ${activeMonthLabel}?`}
                description={`Seluruh catatan update harian outlet dan log kunjungan untuk ${config.label} pada bulan ${activeMonthLabel} akan dihapus permanen. Data bulan lain tidak terpengaruh.`}
                confirmLabel="Ya, Hapus Data Bulan Ini"
                destructive
                onCancel={() => setConfirmResetOpen(false)}
                onConfirm={async () => {
                  await onResetAllData();
                  setConfirmResetOpen(false);
                  setFeedback({
                    type: 'ok',
                    message: `Data ${config.label} bulan ${activeMonthLabel} berhasil dihapus.`,
                  });
                }}
              />
            </>
          )}

          {/* 7. RESET SEMUA DATA INPUT USER (PASSWORD PROTECTED) */}
          {selectedEntry.kind === 'reset_all' && onSaveResetPassword && onResetAllUserInputData && (
            <AdminFullResetSection
              isPrimaryAdmin={isPrimaryAdmin}
              resetSecurity={resetSecurity}
              onSaveResetPassword={onSaveResetPassword}
              onResetAllUserInputData={onResetAllUserInputData}
              onResetCompleted={() => {
                setServerLogs(null);
                setServerLogsTruncated(false);
              }}
            />
          )}
        </div>
      )}
    </div>
  );

  if (alwaysExpanded) {
    return content;
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
      >
        <div className="flex items-center gap-2.5">
          <Database className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400" />
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pusat Olah Data, Pivot, Ekspor Laporan & Cadangan JSON (Khusus Admin)
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {totalEntriesCount} entri harian · {totalVisitsCount} kunjungan tercatat · Periode {fmtDate(days[0])} – {fmtDateLong(days[days.length - 1])}
            </div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400">
          <span>{expanded ? 'Tutup' : 'Buka Alat Ekspor'}</span>
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-slate-200 p-5 dark:border-slate-800">{content}</div>
      )}
    </div>
  );
}
