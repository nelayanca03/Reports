import {
  CalendarOff,
  CheckCircle2,
  Clock,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import {
  AccountProfile,
  LeaveRequest,
  LeaveRequestStatus,
  LeaveRequestType,
  OperationalRoleId,
  RoleConfig,
} from '../types/outlet';
import {
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  fmtDateSlash,
  getRoleDisplayLabel,
  isSunday,
  shiftIsoDays,
  todayIso,
} from '../utils/outletLogic';
import { ConfirmModal } from './ConfirmModal';

interface LeaveRequestsViewProps {
  account: AccountProfile;
  currentUid: string;
  leaveRequests: LeaveRequest[];
  isLeaveApprover: boolean;
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  onCreateLeaveRequest: (input: {
    leaveType: LeaveRequestType;
    dateFrom: string;
    dateTo: string;
    reason: string;
  }) => Promise<string>;
  onReviewLeaveRequest: (
    requestId: string,
    decision: 'approved' | 'rejected' | 'cancelled',
    reviewNote?: string
  ) => Promise<void>;
  onCancelOwnLeaveRequest: (requestId: string) => Promise<void>;
  onDeleteLeaveRequest: (requestId: string) => Promise<void>;
}

const LEAVE_TYPE_OPTIONS: Array<{ value: LeaveRequestType; label: string }> = [
  { value: 'cuti', label: 'CUTI' },
  { value: 'off_day', label: 'OFF DAY' },
  { value: 'izin', label: 'IZIN' },
  { value: 'sakit', label: 'SAKIT' },
];

function countWorkingDaysBetween(fromIso: string, toIso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) return 0;
  if (toIso < fromIso) return 0;
  let count = 0;
  let cursor = fromIso;
  let guard = 0;
  while (cursor <= toIso && guard < 120) {
    if (!isSunday(cursor)) count += 1;
    cursor = shiftIsoDays(cursor, 1);
    guard += 1;
  }
  return count;
}

function statusTextClass(status: LeaveRequestStatus): string {
  if (status === 'approved') return 'text-emerald-700 dark:text-emerald-400';
  if (status === 'rejected') return 'text-red-600 dark:text-red-400';
  if (status === 'cancelled') return 'text-slate-500 dark:text-slate-400';
  return 'text-amber-700 dark:text-amber-400';
}

export function LeaveRequestsView({
  account,
  currentUid,
  leaveRequests,
  isLeaveApprover,
  roleConfigs,
  onCreateLeaveRequest,
  onReviewLeaveRequest,
  onCancelOwnLeaveRequest,
  onDeleteLeaveRequest,
}: LeaveRequestsViewProps) {
  const isAdmin = account.role === 'admin';
  const today = todayIso();

  const [leaveType, setLeaveType] = useState<LeaveRequestType>('cuti');
  const [dateFrom, setDateFrom] = useState<string>(today);
  const [dateTo, setDateTo] = useState<string>(today);
  const [reason, setReason] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'mine' | 'approved' | 'all'>(
    isLeaveApprover ? 'all' : 'mine'
  );
  const [statusFilter, setStatusFilter] = useState<'all' | LeaveRequestStatus>('all');
  const [pendingDelete, setPendingDelete] = useState<LeaveRequest | null>(null);

  const previewWorkingDays = useMemo(
    () => countWorkingDaysBetween(dateFrom, dateTo),
    [dateFrom, dateTo]
  );

  const myEmailLower = (account.email || '').trim().toLowerCase();

  const myRequests = useMemo(
    () =>
      leaveRequests.filter(
        (r) =>
          (currentUid && r.requesterUid === currentUid) ||
          r.requesterEmail.toLowerCase() === myEmailLower
      ),
    [leaveRequests, currentUid, myEmailLower]
  );

  const pendingQueue = useMemo(
    () => leaveRequests.filter((r) => r.status === 'pending'),
    [leaveRequests]
  );

  const approvedList = useMemo(
    () =>
      leaveRequests
        .filter((r) => r.status === 'approved')
        .sort((a, b) => b.dateFrom.localeCompare(a.dateFrom)),
    [leaveRequests]
  );

  const displayedHistory = useMemo(() => {
    let base =
      activeTab === 'mine'
        ? myRequests
        : activeTab === 'approved'
          ? approvedList
          : leaveRequests;
    if (activeTab === 'all' && statusFilter !== 'all') {
      base = base.filter((r) => r.status === statusFilter);
    }
    return base;
  }, [activeTab, myRequests, approvedList, leaveRequests, statusFilter]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!dateFrom || !dateTo || dateTo < dateFrom) {
      setFeedback({ type: 'err', text: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' });
      return;
    }
    if (previewWorkingDays < 1) {
      setFeedback({
        type: 'err',
        text: 'Rentang tanggal harus mencakup minimal 1 hari kerja (Senin–Sabtu).',
      });
      return;
    }

    setSubmitting(true);
    try {
      await onCreateLeaveRequest({
        leaveType,
        dateFrom,
        dateTo,
        reason: reason.trim().toUpperCase(),
      });
      setReason('');
      setFeedback({
        type: 'ok',
        text: 'Pengajuan Cuti/Off terkirim dengan status MENUNGGU APPROVAL. Akan tampil di Kalender dan memotong hari efektif KPI setelah disetujui atasan.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengirim pengajuan cuti.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (
    req: LeaveRequest,
    decision: 'approved' | 'rejected'
  ) => {
    setBusyId(req.id);
    setFeedback(null);
    try {
      await onReviewLeaveRequest(req.id, decision, reviewNotes[req.id] || '');
      setReviewNotes((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
      setFeedback({
        type: 'ok',
        text:
          decision === 'approved'
            ? `Pengajuan ${LEAVE_TYPE_LABELS[req.leaveType]} ${req.requesterPic} (${fmtDateSlash(req.dateFrom)}) DISETUJUI — langsung tampil di Kalender semua user dan mengurangi hari efektif KPI.`
            : `Pengajuan ${LEAVE_TYPE_LABELS[req.leaveType]} ${req.requesterPic} DITOLAK.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memproses approval.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelOwn = async (req: LeaveRequest) => {
    setBusyId(req.id);
    setFeedback(null);
    try {
      await onCancelOwnLeaveRequest(req.id);
      setFeedback({
        type: 'ok',
        text: `Pengajuan ${LEAVE_TYPE_LABELS[req.leaveType]} tanggal ${fmtDateSlash(req.dateFrom)} dibatalkan.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membatalkan pengajuan.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 text-xs font-medium underline"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <section className="grid grid-cols-2 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-4 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Pengajuan Saya
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {myRequests.length}
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Menunggu Approval
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {myRequests.filter((r) => r.status === 'pending').length}
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Cuti Disetujui (Semua)
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {approvedList.length}
          </div>
        </div>
        <div className="px-4 py-3.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {isLeaveApprover ? 'Antrian Perlu Approve' : 'Status Akses'}
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-blue-700 dark:text-blue-400">
            {isLeaveApprover ? pendingQueue.length : 'PEMOHON'}
          </div>
        </div>
      </section>

      {/* Form Pengajuan Cuti / Off */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400">
              <CalendarOff className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Ajukan Cuti / Off
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Selama masih berstatus <strong>Menunggu Approval</strong>, pengajuan belum tampil di Kalender dan belum mengurangi hari efektif KPI. Begitu disetujui atasan, otomatis tampil di Kalender semua user dan mengurangi hari efektif KPI Anda.
              </p>
            </div>
          </div>
          <div className="text-right text-xs text-slate-500 dark:text-slate-400">
            <div>
              Pemohon: <strong className="text-slate-900 dark:text-slate-100">{account.name}</strong>
            </div>
            <div>
              {getRoleDisplayLabel(account.role, roleConfigs)}
              {account.picName ? ` · PIC ${account.picName}` : ''}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-12 dark:border-slate-800">
          <div className="lg:col-span-2">
            <label
              htmlFor="leave-type"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Jenis Pengajuan
            </label>
            <select
              id="leave-type"
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value as LeaveRequestType)}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {LEAVE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="leave-from"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Tanggal Mulai
            </label>
            <input
              id="leave-from"
              type="date"
              required
              value={dateFrom}
              onChange={(e) => {
                const next = e.target.value;
                setDateFrom(next);
                if (!dateTo || dateTo < next) {
                  setDateTo(next);
                }
              }}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="leave-to"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Tanggal Selesai
            </label>
            <input
              id="leave-to"
              type="date"
              required
              min={dateFrom}
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-4">
            <label
              htmlFor="leave-reason"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Alasan / Keterangan (Otomatis Kapital)
            </label>
            <input
              id="leave-reason"
              type="text"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value.toUpperCase())}
              placeholder="CONTOH: CUTI TAHUNAN / KEPERLUAN KELUARGA"
              className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-col justify-end lg:col-span-2">
            <div className="mb-1 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
              {previewWorkingDays} hari kerja (Sen–Sab)
            </div>
            <button
              type="submit"
              disabled={submitting || previewWorkingDays < 1}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{submitting ? 'Mengirim...' : 'Ajukan Cuti'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Approval Queue (Approvers Only) */}
      {isLeaveApprover && (
        <section className="rounded-xl border border-amber-200 bg-white dark:border-amber-900/60 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/70 px-5 py-3.5 dark:border-amber-900/50 dark:bg-amber-950/30">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4.5 w-4.5 text-amber-700 dark:text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Antrian Approval Cuti / Off ({pendingQueue.length} menunggu)
              </h3>
            </div>
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Anda terdaftar sebagai Approver Cuti/Off
            </span>
          </div>

          {pendingQueue.length === 0 ? (
            <div className="px-5 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Tidak ada pengajuan Cuti/Off yang menunggu persetujuan saat ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendingQueue.map((req) => {
                const isBusy = busyId === req.id;
                return (
                  <div
                    key={req.id}
                    className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        <span>{req.requesterPic}</span>
                        <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                          ({req.requesterName} · {getRoleDisplayLabel(req.requesterRole, roleConfigs)})
                        </span>
                        <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                          · {LEAVE_TYPE_LABELS[req.leaveType]}
                        </span>
                      </div>
                      <div className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {req.dateFrom === req.dateTo
                          ? fmtDateSlash(req.dateFrom)
                          : `${fmtDateSlash(req.dateFrom)} s.d. ${fmtDateSlash(req.dateTo)}`}{' '}
                        · <strong>{req.workingDaysCount} hari kerja</strong>
                      </div>
                      {req.reason && (
                        <div className="text-xs text-slate-600 dark:text-slate-400">
                          Alasan: {req.reason}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        maxLength={300}
                        disabled={isBusy}
                        value={reviewNotes[req.id] || ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({
                            ...prev,
                            [req.id]: e.target.value.toUpperCase(),
                          }))
                        }
                        placeholder="CATATAN APPROVER (OPSIONAL)..."
                        aria-label={`Catatan approver untuk ${req.requesterPic}`}
                        className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs uppercase text-slate-900 focus:border-blue-600 focus:outline-none sm:w-56 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleReview(req, 'approved')}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Setujui</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleReview(req, 'rejected')}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-900/50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Tolak</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* History & Approved Calendar List */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('mine')}
              className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                activeTab === 'mine'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Pengajuan Saya ({myRequests.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('approved')}
              className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                activeTab === 'approved'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Cuti Disetujui ({approvedList.length})
            </button>
            {(isLeaveApprover || isAdmin) && (
              <button
                type="button"
                onClick={() => setActiveTab('all')}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  activeTab === 'all'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Semua Pengajuan ({leaveRequests.length})
              </button>
            )}
          </div>

          {activeTab === 'all' && (isLeaveApprover || isAdmin) && (
            <select
              aria-label="Filter status pengajuan"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | LeaveRequestStatus)}
              className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="all">Semua Status</option>
              <option value="pending">Menunggu Approval</option>
              <option value="approved">Disetujui</option>
              <option value="rejected">Ditolak</option>
              <option value="cancelled">Dibatalkan</option>
            </select>
          )}
        </div>

        {displayedHistory.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Belum ada data pengajuan cuti/off pada tab ini.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <th className="px-5 py-3">User / PIC</th>
                  <th className="px-4 py-3">Jenis</th>
                  <th className="px-4 py-3">Tanggal</th>
                  <th className="px-4 py-3">Alasan &amp; Catatan</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {displayedHistory.map((req) => {
                  const isOwnPending =
                    req.status === 'pending' &&
                    ((currentUid && req.requesterUid === currentUid) ||
                      req.requesterEmail.toLowerCase() === myEmailLower);
                  return (
                    <tr
                      key={req.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                    >
                      <td className="px-5 py-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {req.requesterPic}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {req.requesterName} · {getRoleDisplayLabel(req.requesterRole, roleConfigs)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {LEAVE_TYPE_LABELS[req.leaveType]}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        <div>
                          {req.dateFrom === req.dateTo
                            ? fmtDateSlash(req.dateFrom)
                            : `${fmtDateSlash(req.dateFrom)} – ${fmtDateSlash(req.dateTo)}`}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {req.workingDaysCount} hr kerja
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                        <div>{req.reason || '—'}</div>
                        {req.reviewedByName && (
                          <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                            Diproses oleh {req.reviewedByName}
                            {req.reviewNote ? ` · ${req.reviewNote}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${statusTextClass(
                            req.status
                          )}`}
                        >
                          {req.status === 'pending' && <Clock className="h-3.5 w-3.5" />}
                          {req.status === 'approved' && <CheckCircle2 className="h-3.5 w-3.5" />}
                          {(req.status === 'rejected' || req.status === 'cancelled') && (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          <span>{LEAVE_STATUS_LABELS[req.status]}</span>
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {isOwnPending && (
                            <button
                              type="button"
                              disabled={busyId === req.id}
                              onClick={() => handleCancelOwn(req)}
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                            >
                              Batalkan
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={busyId === req.id}
                              onClick={() => setPendingDelete(req)}
                              aria-label={`Hapus pengajuan ${req.requesterPic}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={`Hapus pengajuan cuti ${pendingDelete?.requesterPic}?`}
        description="Data pengajuan cuti ini akan dihapus permanen. Jika sebelumnya sudah disetujui, cuti ini juga akan hilang dari Kalender dan perhitungan KPI."
        confirmLabel="Ya, Hapus"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          setBusyId(pendingDelete.id);
          try {
            await onDeleteLeaveRequest(pendingDelete.id);
            setFeedback({ type: 'ok', text: 'Pengajuan cuti telah dihapus.' });
            setPendingDelete(null);
          } finally {
            setBusyId(null);
          }
        }}
      />
    </div>
  );
}
