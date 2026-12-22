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
import { CalendarEvent, OperationalRoleId, RoleConfig } from '../types/outlet';
import {
  AssignNotificationItem,
  AssignNotificationManualVisitRef,
  fmtDateTimeWithSeconds,
  fmtDateWeekdayLong,
  getRoleDisplayLabel,
} from '../utils/outletLogic';
import { formatAssignDivisionTargetShort } from './kalender/calendarUtils';

interface AssignNotificationBannerProps {
  notifications: AssignNotificationItem[];
  isAdmin?: boolean;
  sessionKey?: string;
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  onOpenEvent: (event: CalendarEvent, occurrenceDate: string) => void;
  onOpenManualVisit?: (visit: AssignNotificationManualVisitRef) => void;
}

export function AssignNotificationBanner({
  notifications,
  isAdmin = false,
  sessionKey = '',
  roleConfigs,
  onOpenEvent,
  onOpenManualVisit,
}: AssignNotificationBannerProps) {
  // Purely in-memory per login session: whenever any user or Admin enters/logs back in,
  // all active notifications reappear automatically.
  const [prevSessionKey, setPrevSessionKey] = useState<string>(sessionKey);
  const [sessionDismissedMap, setSessionDismissedMap] = useState<Record<string, string>>({});
  const [isMinimized, setIsMinimized] = useState(false);

  if (prevSessionKey !== sessionKey) {
    setPrevSessionKey(sessionKey);
    setSessionDismissedMap({});
    setIsMinimized(false);
  }

  // For Admin & Primary Admin (isAdmin): notifications can be closed ("Tutup" / "Tutup Semua")
  // or minimized/maximized ("Perkecil" / "Perbesar").
  // For non-Admin roles: any "Isi Jam Pulang" notification cannot be closed and cannot be minimized.
  const canCloseItem = (item: AssignNotificationItem) =>
    isAdmin ? true : item.category !== 'isi_jam_pulang' && item.canDismiss;

  const getItemStamp = (item: AssignNotificationItem) =>
    `${item.key}|${item.occurrenceDate}|${item.event.createdAtIso || item.event.date}|${item.event.startTime}`;

  const dismissForSession = (itemsToMark: AssignNotificationItem[]) => {
    const dismissible = itemsToMark.filter((item) => canCloseItem(item));
    if (dismissible.length === 0) return;
    setSessionDismissedMap((prev) => {
      const next = { ...prev };
      for (const item of dismissible) {
        next[item.key] = getItemStamp(item);
      }
      return next;
    });
  };

  const visibleNotifications = notifications.filter((item) => {
    if (!canCloseItem(item)) return true;
    return sessionDismissedMap[item.key] !== getItemStamp(item);
  });

  if (visibleNotifications.length === 0) return null;

  const isiJamPulangItems = visibleNotifications.filter(
    (item) => item.category === 'isi_jam_pulang'
  );
  const newAssignItems = visibleNotifications.filter((item) => item.category === 'new_assign');
  const dismissibleItems = visibleNotifications.filter((item) => canCloseItem(item));
  const hasIsiJamPulang = isiJamPulangItems.length > 0;
  const canMinimize = isAdmin || !hasIsiJamPulang;
  const effectiveIsMinimized = canMinimize && isMinimized;

  const headerTitle = isAdmin
    ? `Warning Isi Jam Pulang (${visibleNotifications.length})`
    : hasIsiJamPulang && newAssignItems.length > 0
      ? `Warning Isi Jam Pulang (${isiJamPulangItems.length}) · Penugasan (${newAssignItems.length})`
      : hasIsiJamPulang
        ? `Warning Isi Jam Pulang (${isiJamPulangItems.length})`
        : `Penugasan Baru (${visibleNotifications.length})`;

  const headerSubtitle = isAdmin
    ? 'User belum menginput jam pulang · Dapat diperkecil atau ditutup sementara'
    : hasIsiJamPulang
      ? 'Notifikasi isi jam pulang tidak dapat diperkecil atau ditutup sampai Anda mengisi jam pulang'
      : 'Diurutkan dari terdekat dengan hari ini · Dapat ditutup sementara selama tanggal belum terlewat';

  if (effectiveIsMinimized) {
    return (
      <aside
        role="alert"
        aria-live="polite"
        aria-label={headerTitle}
        className="fixed top-3 left-1/2 z-40 -translate-x-1/2"
      >
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className={`inline-flex items-center gap-2.5 rounded-xl border-2 px-4 py-2 text-xs font-bold text-white shadow-xl transition-colors whitespace-nowrap ${
            hasIsiJamPulang || isAdmin
              ? 'border-rose-400 bg-rose-700 hover:bg-rose-800 dark:border-rose-400 dark:bg-rose-600 dark:hover:bg-rose-500'
              : 'border-blue-400 bg-blue-700 hover:bg-blue-800 dark:border-blue-400 dark:bg-blue-600 dark:hover:bg-blue-500'
          }`}
        >
          {hasIsiJamPulang || isAdmin ? (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          ) : (
            <BellRing className="h-4 w-4 shrink-0" />
          )}
          <span>{headerTitle}</span>
          <span className="inline-flex items-center gap-1 rounded-md border border-white/30 bg-white/15 px-2 py-0.5 text-[11px] font-semibold">
            <ChevronDown className="h-3.5 w-3.5" />
            <span>Perbesar</span>
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      role="alert"
      aria-live="assertive"
      aria-label={isAdmin ? 'Warning isi jam pulang untuk Admin' : 'Notifikasi penugasan & kunjungan'}
      className={`fixed top-3 left-1/2 z-40 w-[min(620px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-2xl border-2 bg-white shadow-2xl dark:bg-slate-900 ${
        hasIsiJamPulang || isAdmin
          ? 'border-rose-600 dark:border-rose-500'
          : 'border-blue-600 dark:border-blue-500'
      }`}
    >
      <div
        className={`flex items-center justify-between gap-3 px-4 py-2.5 text-white ${
          hasIsiJamPulang || isAdmin
            ? 'bg-rose-700 dark:bg-rose-600'
            : 'bg-blue-700 dark:bg-blue-600'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/15">
            {hasIsiJamPulang || isAdmin ? (
              <AlertTriangle className="h-4 w-4" />
            ) : (
              <BellRing className="h-4 w-4" />
            )}
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-wide uppercase">{headerTitle}</div>
            <div
              className={`truncate text-[11px] ${
                hasIsiJamPulang || isAdmin ? 'text-rose-100' : 'text-blue-100'
              }`}
            >
              {headerSubtitle}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {canMinimize && (
            <button
              type="button"
              onClick={() => setIsMinimized(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/30 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/20 whitespace-nowrap"
            >
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Perkecil</span>
            </button>
          )}
          {dismissibleItems.length > 1 && (
            <button
              type="button"
              onClick={() => dismissForSession(dismissibleItems)}
              className="shrink-0 rounded-lg border border-white/30 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/20 whitespace-nowrap"
            >
              Tutup Semua
            </button>
          )}
        </div>
      </div>

      <div className="max-h-[42vh] divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
        {visibleNotifications.map((item) => {
          const evt = item.event;
          const isManualVisit = item.source === 'manual_visit' && Boolean(item.manualVisit);
          const isIsiJamPulang = item.category === 'isi_jam_pulang';
          const itemDismissible = canCloseItem(item);
          const divisionBadgeLabel =
            !isManualVisit && item.groupedDivisions && item.groupedDivisions.length > 0
              ? formatAssignDivisionTargetShort(item.groupedDivisions, roleConfigs)
              : !isManualVisit && evt.assignScope === 'division'
                ? `Divisi ${
                    evt.assignedDivision
                      ? getRoleDisplayLabel(evt.assignedDivision, roleConfigs)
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
                isIsiJamPulang
                  ? 'bg-rose-50/50 hover:bg-rose-50/90 dark:bg-rose-950/20 dark:hover:bg-rose-950/35'
                  : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {isIsiJamPulang && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-rose-800 uppercase dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-300">
                      <AlertTriangle className="h-3 w-3" />
                      Isi Jam Pulang
                    </span>
                  )}
                  {isManualVisit && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-teal-300 bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-teal-800 uppercase dark:border-teal-800 dark:bg-teal-950/70 dark:text-teal-300">
                      Kunjungan Manual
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
                        isIsiJamPulang
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-blue-400'
                      }`}
                    />
                    {fmtDateWeekdayLong(item.occurrenceDate)}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums">
                    <Clock
                      className={`h-3.5 w-3.5 ${
                        isIsiJamPulang
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-blue-400'
                      }`}
                    />
                    Pergi {evt.startTime} WIB
                  </span>
                </div>

                {!isAdmin && !isManualVisit && item.companionPics && item.companionPics.length > 0 && (
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-800 dark:text-blue-300">
                    <Users className="h-3.5 w-3.5 shrink-0" />
                    <span>Bersama: {item.companionPics.join(', ')}</span>
                  </p>
                )}

                {isAdmin && pendingPics.length > 0 && (
                  <p
                    title={pendingPics.join(', ')}
                    className="text-xs font-medium text-rose-800 dark:text-rose-300"
                  >
                    Belum isi jam pulang: {visiblePendingPics.join(', ')}
                    {remainingPicCount > 0 ? ` +${remainingPicCount} lainnya` : ''}
                  </p>
                )}

                {!isAdmin && isIsiJamPulang && !item.canDismiss && (
                  <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                    {isManualVisit
                      ? 'Tanggal kunjungan sudah terlewat. Wajib isi jam pulang di kalender atau menu Kunjungan.'
                      : 'Tanggal penugasan sudah terlewat. Wajib isi jam pulang (atau tandai Tidak Jadi Pergi) di kalender.'}
                  </p>
                )}

                {!isAdmin && isIsiJamPulang && item.canDismiss && isManualVisit && (
                  <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                    Jam pulang kunjungan hari ini belum diisi. Isi jam pulang setelah selesai
                    berkunjung.
                  </p>
                )}

                {evt.notes && (
                  <p className="line-clamp-2 text-xs text-slate-600 dark:text-slate-400">
                    {evt.notes}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {isManualVisit && item.manualVisit ? (
                    <>
                      <span>PIC: {item.manualVisit.person}</span>
                      <span>· {getRoleDisplayLabel(item.manualVisit.roleId, roleConfigs)}</span>
                    </>
                  ) : (
                    <>
                      <span>Dari: {evt.createdByName || 'Admin'}</span>
                      {evt.createdAtIso && (
                        <span className="font-mono tabular-nums">
                          · {fmtDateTimeWithSeconds(evt.createdAtIso)}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {itemDismissible ? (
                  <button
                    type="button"
                    onClick={() => dismissForSession([item])}
                    title={
                      isAdmin
                        ? 'Tutup reminder ini untuk sesi ini (muncul lagi saat login kembali)'
                        : 'Tutup sementara untuk sesi ini (muncul lagi saat login kembali)'
                    }
                    aria-label={`Tutup notifikasi ${evt.title}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-red-800 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Tutup</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Tanggal sudah lewat. Isi jam pulang terlebih dahulu untuk menghilangkan warning ini."
                    aria-label={`Notifikasi ${evt.title} tidak dapat ditutup sebelum isi jam pulang`}
                    className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-400 opacity-75 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-500"
                  >
                    <Lock className="h-3 w-3" />
                    <span>Tutup</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (isManualVisit && item.manualVisit && onOpenManualVisit) {
                      onOpenManualVisit(item.manualVisit);
                    } else {
                      onOpenEvent(evt, item.occurrenceDate);
                    }
                  }}
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                    isIsiJamPulang && !isAdmin
                      ? 'bg-rose-700 text-white hover:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500'
                      : isAdmin
                        ? 'bg-rose-100 text-rose-800 hover:bg-rose-200 dark:bg-rose-950/70 dark:text-rose-200 dark:hover:bg-rose-900/70'
                        : 'bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60'
                  }`}
                >
                  {isIsiJamPulang && !isAdmin ? 'Isi Jam Pulang' : 'Buka Kalender'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
