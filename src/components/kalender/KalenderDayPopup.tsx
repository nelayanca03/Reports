import { Bell, CalendarOff, CheckCircle2, MapPin, Plus, Repeat, X, XCircle } from 'lucide-react';
import { OperationalRoleId, RoleConfig } from '../../types/outlet';
import {
  fmtDateWeekdayLong,
  getEffectiveAssignResponse,
  parseUtcDate,
} from '../../utils/outletLogic';
import {
  CalendarGridItem,
  WEEKDAY_UPPER,
  formatGridItemTitle,
  formatTimeAmPm,
} from './calendarUtils';

interface KalenderDayPopupProps {
  dayPopup: { date: string; top: number; left: number };
  today: string;
  isAdmin: boolean;
  viewerPicUpper: string;
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  popupItems: CalendarGridItem[];
  onClose: () => void;
  onJumpToDayView: (date: string) => void;
  onSelectItem: (item: CalendarGridItem) => void;
  onOpenCreateModal: (date: string) => void;
}

export function KalenderDayPopup({
  dayPopup,
  today,
  isAdmin,
  viewerPicUpper,
  roleConfigs,
  popupItems,
  onClose,
  onJumpToDayView,
  onSelectItem,
  onOpenCreateModal,
}: KalenderDayPopupProps) {
  const parsedDay = parseUtcDate(dayPopup.date);
  const weekdayLabel = WEEKDAY_UPPER[parsedDay.getUTCDay()] || '';
  const dayNumber = parsedDay.getUTCDate();
  const isPopupToday = dayPopup.date === today;

  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Daftar jadwal ${fmtDateWeekdayLong(dayPopup.date)}`}
        style={{ top: `${dayPopup.top}px`, left: `${dayPopup.left}px` }}
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 w-[min(300px,calc(100vw-24px))] rounded-2xl border border-slate-200 bg-white p-3.5 shadow-lg dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="relative flex flex-col items-center pb-2.5">
          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
            {weekdayLabel}
          </span>
          <button
            type="button"
            onClick={() => onJumpToDayView(dayPopup.date)}
            title="Buka tampilan Harian"
            className={`mt-1 inline-flex h-9 w-9 items-center justify-center rounded-full font-mono text-xl font-semibold tabular-nums transition-colors ${
              isPopupToday
                ? 'bg-blue-700 text-white dark:bg-blue-600'
                : 'text-slate-900 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {dayNumber}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup daftar jadwal hari ini"
            className="absolute top-0 right-0 flex h-7 w-7 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[260px] space-y-1 overflow-y-auto pr-0.5">
          {popupItems.map((item) => {
            const isLeave = item.kind === 'leave';
            const isAdjustment = item.kind === 'adjustment';
            const isAllDay = isLeave || isAdjustment;
            const isHolidayAdjustment =
              isAdjustment &&
              (item.adjustment.type === 'cuti_bersama' ||
                item.adjustment.type === 'libur_nasional');
            const isPersonal = item.kind === 'personal';
            const isVisit = item.kind === 'visit';
            const status =
              item.kind === 'assign'
                ? getEffectiveAssignResponse(
                    item.event,
                    isAdmin ? undefined : viewerPicUpper,
                    item.occurrenceDate
                  ).status
                : undefined;
            const dotColor = isHolidayAdjustment
              ? 'bg-rose-500 dark:bg-rose-400'
              : isAllDay
                ? 'bg-amber-500 dark:bg-amber-400'
                : isPersonal
                  ? 'bg-violet-600 dark:bg-violet-400'
                  : isVisit
                    ? 'bg-teal-600 dark:bg-teal-400'
                    : status === 'completed'
                      ? 'bg-emerald-600 dark:bg-emerald-400'
                      : status === 'cancelled'
                        ? 'bg-rose-500 dark:bg-rose-400'
                        : 'bg-blue-600 dark:bg-blue-400';

            return (
              <button
                key={item.key}
                type="button"
                title={formatGridItemTitle(item, roleConfigs)}
                onClick={() => onSelectItem(item)}
                className={`flex w-full items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs transition-colors ${
                  isHolidayAdjustment
                    ? 'border-rose-200 bg-rose-50/85 text-rose-950 hover:border-rose-300 hover:bg-rose-100/80 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-100 dark:hover:bg-rose-900/50'
                    : isAllDay
                      ? 'border-amber-200 bg-amber-50/85 text-amber-950 hover:border-amber-300 hover:bg-amber-100/80 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100 dark:hover:bg-amber-900/50'
                      : isVisit
                        ? 'border-teal-200/80 bg-teal-50/75 text-slate-900 hover:border-teal-300 hover:bg-teal-100/75 dark:border-teal-800/70 dark:bg-teal-950/40 dark:text-slate-100 dark:hover:bg-teal-900/50'
                        : 'border-transparent bg-slate-50/70 text-slate-900 hover:border-blue-200 hover:bg-blue-50/90 dark:bg-slate-800/50 dark:text-slate-100 dark:hover:border-blue-800/70 dark:hover:bg-blue-950/50'
                }`}
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
                {!isAllDay && (
                  <span
                    className={`shrink-0 font-mono text-[11px] font-semibold tabular-nums ${
                      isVisit
                        ? 'text-teal-800 dark:text-teal-300'
                        : 'text-blue-800 dark:text-blue-400'
                    }`}
                  >
                    {formatTimeAmPm(item.startTime)}
                  </span>
                )}
                <span
                  className={`min-w-0 flex-1 truncate ${
                    isAllDay
                      ? 'font-semibold'
                      : status === 'cancelled'
                        ? 'font-medium text-slate-400 line-through'
                        : 'font-medium'
                  }`}
                >
                  {formatGridItemTitle(item, roleConfigs)}
                </span>
                {isHolidayAdjustment ? (
                  <CalendarOff className="h-3 w-3 shrink-0 text-rose-700 dark:text-rose-300" />
                ) : isAllDay ? (
                  <CalendarOff className="h-3 w-3 shrink-0 text-amber-700 dark:text-amber-300" />
                ) : isPersonal ? (
                  item.isRecurring ? (
                    <Repeat className="h-3 w-3 shrink-0 text-violet-600 dark:text-violet-400" />
                  ) : (
                    <Bell className="h-3 w-3 shrink-0 text-violet-600 dark:text-violet-400" />
                  )
                ) : isVisit ? (
                  <MapPin className="h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400" />
                ) : status === 'completed' ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : status === 'cancelled' ? (
                  <XCircle className="h-3 w-3 shrink-0 text-rose-500 dark:text-rose-400" />
                ) : item.isRecurring ? (
                  <Repeat className="h-3 w-3 shrink-0 text-blue-600 dark:text-blue-400" />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 border-t border-slate-100 pt-2 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onOpenCreateModal(dayPopup.date)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isAdmin ? 'Buat Assign di Tanggal Ini' : 'Buat Reminder di Tanggal Ini'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
