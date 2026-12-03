import { CalendarDays, Download, HardDrive, Lock, Menu, Moon, Sun } from 'lucide-react';
import { AccountProfile, AppView, FirebaseStorageStats } from '../types/outlet';
import { fmtMonth, formatStorageBytes } from '../utils/outletLogic';
import { getProfileInitials } from '../utils/profilePhoto';

interface TopBarProps {
  account?: AccountProfile;
  activeView: AppView;
  roleLabel: string;
  isAdmin: boolean;
  activeMonth: string;
  selectableMonths: string[];
  isActivePeriodOpen?: boolean;
  onChangeMonth: (monthKey: string) => void;
  firebaseStorage: FirebaseStorageStats | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenMobileMenu: () => void;
  onQuickExportXlsx: () => void;
  isViewPending?: boolean;
}

const VIEW_TITLES: Record<AppView, string> = {
  calendar: 'Kalender',
  leave: 'Cuti / Off',
  input: 'Input Harian',
  rekap: 'Rekap & Ranking',
  kunj: 'Kunjungan Outlet',
  export: 'Data & Ekspor',
  admin_tasks: 'Master',
  admin_accounts: 'Master',
  admin_logs: 'Log History Penginputan',
};

export function TopBar({
  account,
  activeView,
  roleLabel,
  isAdmin,
  activeMonth,
  selectableMonths,
  isActivePeriodOpen = true,
  onChangeMonth,
  firebaseStorage,
  theme,
  onToggleTheme,
  onOpenMobileMenu,
  onQuickExportXlsx,
  isViewPending = false,
}: TopBarProps) {
  const isAdminView =
    activeView === 'admin_tasks' ||
    activeView === 'admin_accounts' ||
    activeView === 'admin_logs';

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-sm sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Buka menu navigasi"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 lg:hidden dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <Menu className="h-5 w-5" />
        </button>

        {account && (
          <div className="shrink-0 lg:hidden">
            {account.photoDataUrl ? (
              <img
                src={account.photoDataUrl}
                alt={`Foto profil ${account.name}`}
                className="h-8 w-8 rounded-full border border-slate-200 object-cover dark:border-slate-700"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-[11px] font-bold text-blue-700 dark:border-blue-900 dark:bg-blue-950/70 dark:text-blue-300"
              >
                {getProfileInitials(account.name, account.email)}
              </div>
            )}
          </div>
        )}

        <div className="flex min-w-0 items-center gap-2 text-sm">
          <span className="hidden text-slate-400 sm:inline dark:text-slate-500">
            {isAdminView ? 'Administrasi' : roleLabel}
          </span>
          <span className="hidden text-slate-300 sm:inline dark:text-slate-700" aria-hidden="true">
            /
          </span>
          <h1
            key={activeView}
            className="topbar-title-enter truncate font-semibold text-slate-900 dark:text-slate-100"
          >
            {VIEW_TITLES[activeView]}
          </h1>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {!isAdminView && activeView !== 'calendar' && activeView !== 'leave' && (
          <div className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
            <label htmlFor="topbar-month-select" className="sr-only">
              Pilih Bulan Kerja
            </label>
            <select
              id="topbar-month-select"
              value={activeMonth}
              onChange={(e) => onChangeMonth(e.target.value)}
              className="bg-transparent pr-1 font-medium text-slate-800 focus:outline-none dark:text-slate-100"
            >
              {selectableMonths.map((mKey) => (
                <option
                  key={mKey}
                  value={mKey}
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
                  {fmtMonth(`${mKey}-01`)}
                </option>
              ))}
            </select>
            {!isActivePeriodOpen && (
              <span
                title="Periode bulan ini sedang ditutup (Close Period) oleh Admin"
                className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/70 dark:text-red-300"
              >
                <Lock className="h-2.5 w-2.5" />
                <span>Closed</span>
              </span>
            )}
          </div>
        )}

        {isAdmin && firebaseStorage && (
          <div
            title={`Estimasi storage Firestore: terpakai ~${formatStorageBytes(firebaseStorage.usedBytes)} dari ${formatStorageBytes(firebaseStorage.limitBytes)} (${firebaseStorage.totalDocs} dokumen)`}
            className="hidden h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700 md:inline-flex dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <HardDrive className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
            <span className="whitespace-nowrap">
              Sisa Storage:{' '}
              <strong className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {formatStorageBytes(firebaseStorage.remainingBytes)}
              </strong>
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
          title={theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {isAdmin &&
          !isAdminView &&
          activeView !== 'calendar' &&
          activeView !== 'leave' &&
          activeView !== 'export' && (
          <button
            type="button"
            onClick={onQuickExportXlsx}
            className="flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>Ekspor XLSX</span>
          </button>
        )}
      </div>

      {isViewPending && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-blue-600/15 dark:bg-blue-400/15"
        >
          <div className="route-progress-indicator h-full w-1/3 rounded-full bg-blue-600 dark:bg-blue-400" />
        </div>
      )}
    </header>
  );
}
