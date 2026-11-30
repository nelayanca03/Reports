import {
  AlertTriangle,
  BellRing,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  MapPin,
  Users,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { CalendarEvent } from '../types/outlet';
import {
  AssignNotificationItem,
  ROLE_LABELS,
  fmtDateTimeWithSeconds,
  fmtDateWeekdayLong,
} from '../utils/outletLogic';
import { formatAssignDivisionTargetShort } from './kalender/calendarUtils';

interface AssignNotificationBannerProps {
  notifications: AssignNotificationItem[];
  isAdmin?: boolean;
  onDismiss: (eventId: string, occurrenceDate?: string) => Promise<void>;
  onOpenEvent: (event: CalendarEvent, occurrenceDate: string) => void;
}

export function AssignNotificationBanner({
  notifications,
  isAdmin = false,
  onDismiss,
  onOpenEvent,
}: AssignNotificationBannerProps) {
  const [readStampMap, setReadStampMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('outlet_read_assign_notifs_v2');
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({});
  const [closingAll, setClosingAll] = useState(false);
  const [adminMinimized, setAdminMinimized] = useState(false);

  const canCloseItem = (item: AssignNotificationItem) => isAdmin || item.canDismiss;

  const getItemStamp = (item: AssignNotificationItem) =>
    isAdmin
      ? `admin|${item.key}|${(item.pendingPics || []).join(',')}|${item.event.startTime}`
      : `${item.event.id}|${item.occurrenceDate}|${item.event.createdAtIso || item.event.date}|${item.event.startTime}`;

  const markReadLocally = (itemsToMark: AssignNotificationItem[]) => {
    const dismissible = itemsToMark.filter((item) => canCloseItem(item));
    if (dismissible.length === 0) return;
    setReadStampMap((prev) => {
      const next = { ...prev };
      for (const item of dismissible) {
        next[item.key] = getItemStamp(item);
      }
      try {
        localStorage.setItem('outlet_read_assign_notifs_v2', JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  // Non-admin overdue "Isi Jam Pulang" warnings can NEVER be hidden locally;
  // Admin overdue warnings are reminder-only so Admin can close ("Tutup") them locally.
  const visibleNotifications = notifications.filter((item) => {
    if (!canCloseItem(item)) return true;
    return readStampMap[item.key] !== getItemStamp(item);
  });

  if (visibleNotifications.length === 0) return null;

  const overdueItems = visibleNotifications.filter((item) => item.category === 'isi_jam_pulang');
  const dismissibleItems = visibleNotifications.filter((item) => canCloseItem(item));
  const hasOverdue = overdueItems.length > 0;

  const handleDismissOne = async (item: AssignNotificationItem) => {
    if (!canCloseItem(item)) return;
    markReadLocally([item]);
    // Admin warning is a local reminder only — do not mutate the user's Firestore assign notification state
    if (isAdmin) return;
    if (busyKeys[item.key]) return;
    setBusyKeys((prev) => ({ ...prev, [item.key]: true }));
    try {
      await onDismiss(item.event.id, item.occurrenceDate);
    } catch {
      // Already marked as read locally so dismissible banner stays closed while date is still current/future
    } finally {
      setBusyKeys((prev) => {
        const next = { ...prev };
        delete next[item.key];
        return next;
      });
    }
  };

  const handleDismissAll = async () => {
    const targets = [...dismissibleItems];
    if (targets.length === 0) return;
    markReadLocally(targets);
    if (isAdmin) return;
    if (closingAll) return;
    setClosingAll(true);
    try {
      for (const item of targets) {
        try {
          await onDismiss(item.event.id, item.occurrenceDate);
        } catch {
          // Continue syncing remaining items
        }
      }
    } finally {
      setClosingAll(false);
    }
  };

  if (isAdmin && adminMinimized) {
    return (
      <aside
        role="alert"
        aria-live="polite"
        aria-label="Warning isi jam pulang"
        className="fixed top-3 left-1/2 z-40 -translate-x-1/2"
      >
        <button
          type="button"
          onClick={() => setAdminMinimized(false)}
          className="inline-flex items-center gap-2 rounded-full border border-rose-500 bg-rose-700 px-4 py-2 text-xs font-bold text-white shadow-lg transition-colors hover:bg-rose-800 dark:border-rose-400 dark:bg-rose-600 dark:hover:bg-rose-500"
        >
          <AlertTriangle className="h-4 w-4 animate-pulse" />
          <span>Warning Isi Jam Pulang ({visibleNotifications.length})</span>
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </aside>
    );
  }

  const headerTitle = isAdmin
    ? `Warning Isi Jam Pulang (${visibleNotifications.length})`
    : hasOverdue && dismissibleItems.length > 0
      ? `Warning Isi Jam Pulang (${overdueItems.length}) · Penugasan (${dismissibleItems.length})`
      : hasOverdue
        ? `Warning Isi Jam Pulang (${overdueItems.length})`
        : `Penugasan Baru (${visibleNotifications.length})`;

  const headerSubtitle = isAdmin
    ? 'Reminder untuk Admin · Penugasan lewat tanggal yang belum diisi jam pulang oleh user'
    : hasOverdue
      ? 'Penugasan lewat tanggal tidak dapat ditutup sampai Anda mengisi jam pulang'
      : 'Diurutkan dari terbaru · Dapat ditutup selama tanggal penugasan belum terlewat';

  return (
    <aside
      role="alert"
      aria-live="assertive"
      aria-label={isAdmin ? 'Warning isi jam pulang untuk Admin' : 'Notifikasi penugasan'}
      className={`fixed top-3 left-1/2 z-40 w-[min(620px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl border-2 bg-white shadow-2xl dark:bg-slate-900 ${
        hasOverdue || isAdmin
          ? 'border-rose-600 dark:border-rose-500'
          : 'border-blue-600 dark:border-blue-500'
      }`}
    >
      <div
        className={`flex items-center justify-between gap-3 px-4 py-2.5 text-white ${
          hasOverdue || isAdmin
            ? 'bg-rose-700 dark:bg-rose-600'
            : 'bg-blue-700 dark:bg-blue-600'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/15">
            {hasOverdue || isAdmin ? (
              <AlertTriangle className="h-4 w-4 animate-pulse" />
            ) : (
              <BellRing className="h-4 w-4 animate-pulse" />
            )}
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-wide uppercase">{headerTitle}</div>
            <div
              className={`truncate text-[11px] ${
                hasOverdue || isAdmin ? 'text-rose-100' : 'text-blue-100'
              }`}
            >
              {headerSubtitle}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setAdminMinimized(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/30 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/20"
            >
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Perkecil</span>
            </button>
          )}
          {dismissibleItems.length > 1 && (
            <button
              type="button"
              disabled={closingAll}
              onClick={handleDismissAll}
              className="shrink-0 rounded-lg border border-white/30 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/20 disabled:opacity-50"
            >
              {closingAll ? 'Menutup...' : 'Tutup Semua'}
            </button>
          )}
        </div>
      </div>

      <div className="max-h-[42vh] divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
        {visibleNotifications.map((item) => {
          const evt = item.event;
          const isOverdue = item.category === 'isi_jam_pulang';
          const isBusy = Boolean(busyKeys[item.key]) || closingAll;
          const itemDismissible = canCloseItem(item);
          const divisionBadgeLabel =
            item.groupedDivisions && item.groupedDivisions.length > 0
              ? formatAssignDivisionTargetShort(item.groupedDivisions)
              : evt.assignScope === 'division'
                ? `Divisi ${
                    evt.assignedDivision
                      ? ROLE_LABELS[evt.assignedDivision] || evt.assignedDivision
                      : ''
                  }`
                : '';
          const pendingPics = item.pendingPics || [];
          const visiblePendingPics = pendingPics.slice(0, 5);
          const remainingPicCount = Math.max(0, pendingPics.length - visiblePendingPics.length);

          return (
            <div
              key={item.key}
              className={`flex items-start justify-between gap-3 px-4 py-3 transition-colors ${
                isOverdue
                  ? 'bg-rose-50/50 hover:bg-rose-50/90 dark:bg-rose-950/20 dark:hover:bg-rose-950/35'
                  : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {isOverdue && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-rose-800 uppercase dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-300">
                      <AlertTriangle className="h-3 w-3" />
                      Isi Jam Pulang
                    </span>
                  )}
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {evt.title}
                  </span>
                  {divisionBadgeLabel && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                      <Users className="h-3 w-3" />
                      {divisionBadgeLabel}
                    </span>
                  )}
                  {evt.assignedOutlet && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                      <MapPin className="h-3 w-3" />
                      {evt.assignedOutlet}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <CalendarIcon
                      className={`h-3.5 w-3.5 ${
                        isOverdue
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-blue-400'
                      }`}
                    />
                    {fmtDateWeekdayLong(item.occurrenceDate)}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums">
                    <Clock
                      className={`h-3.5 w-3.5 ${
                        isOverdue
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-blue-400'
                      }`}
                    />
                    {evt.startTime} WIB
                  </span>
                </div>

                {isAdmin && pendingPics.length > 0 && (
                  <p
                    title={pendingPics.join(', ')}
                    className="text-xs font-medium text-rose-800 dark:text-rose-300"
                  >
                    Belum isi jam pulang: {visiblePendingPics.join(', ')}
                    {remainingPicCount > 0 ? ` +${remainingPicCount} lainnya` : ''}
                  </p>
                )}

                {!isAdmin && isOverdue && (
                  <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                    Tanggal penugasan sudah terlewat. Wajib isi jam pulang (atau tandai Tidak Jadi
                    Pergi) di kalender.
                  </p>
                )}

                {evt.notes && (
                  <p className="line-clamp-2 text-xs text-slate-600 dark:text-slate-400">
                    {evt.notes}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Dari: {evt.createdByName || 'Admin'}</span>
                  {evt.createdAtIso && (
                    <span className="font-mono tabular-nums">
                      · {fmtDateTimeWithSeconds(evt.createdAtIso)}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {itemDismissible ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleDismissOne(item)}
                    title={
                      isAdmin
                        ? 'Tutup reminder ini di tampilan Admin'
                        : 'Tutup notifikasi ini (aktif selama tanggal penugasan belum lewat)'
                    }
                    aria-label={`Tutup notifikasi ${evt.title}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-red-800 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Tutup</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Tanggal penugasan sudah lewat. Isi jam pulang terlebih dahulu untuk menghilangkan warning ini."
                    aria-label={`Notifikasi ${evt.title} tidak dapat ditutup sebelum isi jam pulang`}
                    className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-400 opacity-75 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-500"
                  >
                    <Lock className="h-3 w-3" />
                    <span>Tutup</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onOpenEvent(evt, item.occurrenceDate)}
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                    isOverdue && !isAdmin
                      ? 'bg-rose-700 text-white hover:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500'
                      : isAdmin
                        ? 'bg-rose-100 text-rose-800 hover:bg-rose-200 dark:bg-rose-950/70 dark:text-rose-200 dark:hover:bg-rose-900/70'
                        : 'bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60'
                  }`}
                >
                  {isOverdue && !isAdmin ? 'Isi Jam Pulang' : 'Buka Kalender'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
