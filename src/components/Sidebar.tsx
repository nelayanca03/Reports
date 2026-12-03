import {
  BarChart3,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarOff,
  Camera,
  ClipboardEdit,
  Download,
  HardDrive,
  History,
  LogOut,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { ChangeEvent, useRef, useState } from 'react';
import {
  AccountProfile,
  AppView,
  FirebaseStorageStats,
  OperationalRoleId,
  RoleConfig,
} from '../types/outlet';
import {
  formatStorageBytes,
  getOrderedOperationalRoles,
  getRoleDisplayLabel,
} from '../utils/outletLogic';
import { compressAppLogoFile } from '../utils/profilePhoto';

interface SidebarProps {
  account: AccountProfile;
  appLogoDataUrl?: string;
  activeRoleId: OperationalRoleId;
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  onChangeRoleId: (roleId: OperationalRoleId) => void;
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onPrefetchView?: (view: AppView) => void;
  firebaseStorage: FirebaseStorageStats | null;
  pendingLeaveCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSignOut: () => void;
  onUpdateAppLogo?: (logoDataUrl: string | null) => Promise<void>;
}

const OPERATIONAL_NAV: Array<{
  id: AppView;
  label: string;
  icon: typeof ClipboardEdit;
}> = [
  { id: 'calendar', label: 'Kalender', icon: Calendar },
  { id: 'leave', label: 'Cuti/Off', icon: CalendarOff },
  { id: 'input', label: 'Input Harian', icon: ClipboardEdit },
  { id: 'rekap', label: 'Rekap & Ranking', icon: BarChart3 },
  { id: 'kunj', label: 'Kunjungan', icon: CalendarCheck },
  { id: 'export', label: 'Data & Ekspor', icon: Download },
];

const ADMIN_NAV: Array<{
  id: AppView;
  label: string;
  icon: typeof SlidersHorizontal;
}> = [
  { id: 'admin_tasks', label: 'Master', icon: SlidersHorizontal },
  { id: 'admin_logs', label: 'Log History', icon: History },
];

export function Sidebar({
  account,
  appLogoDataUrl = '',
  activeRoleId,
  roleConfigs,
  onChangeRoleId,
  activeView,
  onSelectView,
  onPrefetchView,
  firebaseStorage,
  pendingLeaveCount = 0,
  mobileOpen,
  onCloseMobile,
  onSignOut,
  onUpdateAppLogo,
}: SidebarProps) {
  const isAdmin = account.role === 'admin';
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);

  const handleLogoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUpdateAppLogo) return;
    setLogoError(null);
    setLogoBusy(true);
    try {
      const compressed = await compressAppLogoFile(file);
      await onUpdateAppLogo(compressed);
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Gagal memperbarui logo web.');
    } finally {
      setLogoBusy(false);
    }
  };

  const handleRemoveAppLogo = async () => {
    if (!onUpdateAppLogo || !appLogoDataUrl || logoBusy) return;
    setLogoError(null);
    setLogoBusy(true);
    try {
      await onUpdateAppLogo(null);
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Gagal menghapus logo web.');
    } finally {
      setLogoBusy(false);
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between border-r border-slate-200 bg-white px-4 py-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="space-y-5 overflow-y-auto">
        <div className="px-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative shrink-0">
                {appLogoDataUrl ? (
                  <img
                    src={appLogoDataUrl}
                    alt="Logo Update Harian Outlet"
                    className="h-10 w-10 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shadow-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/70 dark:text-blue-300"
                  >
                    <Building2 className="h-5 w-5" />
                  </div>
                )}

                {isAdmin && onUpdateAppLogo && (
                  <>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleLogoFileChange}
                      className="hidden"
                      aria-label="Unggah logo web"
                    />
                    <button
                      type="button"
                      disabled={logoBusy}
                      onClick={() => logoInputRef.current?.click()}
                      title="Ubah logo web (hanya Admin — tampil untuk semua user)"
                      aria-label="Ubah logo web"
                      className="absolute -right-1.5 -bottom-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-white bg-blue-700 text-white shadow-xs transition-colors hover:bg-blue-800 disabled:opacity-50 dark:border-slate-900 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      <Camera className="h-2.5 w-2.5" />
                    </button>
                  </>
                )}
              </div>

              <div className="min-w-0">
                <div className="truncate text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Update Harian Outlet
                </div>
                {isAdmin && onUpdateAppLogo && (
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <button
                      type="button"
                      disabled={logoBusy}
                      onClick={() => logoInputRef.current?.click()}
                      className="font-medium text-blue-700 hover:underline disabled:opacity-50 dark:text-blue-400"
                    >
                      {logoBusy ? 'Mengunggah...' : appLogoDataUrl ? 'Ganti Logo' : 'Upload Logo'}
                    </button>
                    {appLogoDataUrl && (
                      <>
                        <span aria-hidden="true" className="opacity-40">
                          ·
                        </span>
                        <button
                          type="button"
                          disabled={logoBusy}
                          onClick={handleRemoveAppLogo}
                          title="Hapus logo web"
                          aria-label="Hapus logo web"
                          className="inline-flex items-center gap-0.5 text-slate-400 transition-colors hover:text-red-600 disabled:opacity-50 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Hapus</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Tutup menu"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          {logoError && (
            <p className="mt-1.5 text-[11px] text-red-600 dark:text-red-400">{logoError}</p>
          )}
        </div>

        {/* Admin Workspace Switcher */}
        {isAdmin && (
          <div className="px-2">
            <label
              htmlFor="sidebar-role-switch"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Workspace Role
            </label>
            <select
              id="sidebar-role-switch"
              value={activeRoleId}
              onChange={(e) => onChangeRoleId(e.target.value as OperationalRoleId)}
              className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {getOrderedOperationalRoles(roleConfigs).map((r) => (
                <option key={r.id} value={r.id}>
                  {getRoleDisplayLabel(r.id, roleConfigs)}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Operational Navigation */}
        <nav className="space-y-1" aria-label="Navigasi operasional">
          {OPERATIONAL_NAV.filter((item) => (item.id !== 'rekap' && item.id !== 'export') || isAdmin).map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => onPrefetchView?.(item.id)}
                onFocus={() => onPrefetchView?.(item.id)}
                onClick={() => {
                  onSelectView(item.id);
                  onCloseMobile();
                }}
                className={`flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-all duration-200 ease-out whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  isActive
                    ? 'bg-blue-700 text-white shadow-xs dark:bg-blue-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="flex-1">{item.label}</span>
                {item.id === 'leave' && pendingLeaveCount > 0 && (
                  <span
                    className={`font-mono text-[11px] font-bold tabular-nums ${
                      isActive
                        ? 'text-white'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {pendingLeaveCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Admin Navigation */}
        {isAdmin && (
          <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
            <div className="px-3 pb-1.5 text-xs font-medium text-slate-400 dark:text-slate-500">
              Administrasi
            </div>
            <nav className="space-y-1" aria-label="Navigasi admin">
              {ADMIN_NAV.map((item) => {
                const Icon = item.icon;
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => onPrefetchView?.(item.id)}
                    onFocus={() => onPrefetchView?.(item.id)}
                    onClick={() => {
                      onSelectView(item.id);
                      onCloseMobile();
                    }}
                    className={`flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-all duration-200 ease-out whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600 ${
                      isActive
                        ? 'bg-blue-700 text-white shadow-xs dark:bg-blue-600'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        )}
      </div>

      {/* Bottom Storage & Account */}
      <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
        {isAdmin && firebaseStorage && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-800/60">
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <HardDrive className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
                <span>Sisa Firebase</span>
              </span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {formatStorageBytes(firebaseStorage.remainingBytes)}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
              <div
                className={`h-full rounded-full ${
                  firebaseStorage.usedPercent >= 90
                    ? 'bg-red-600 dark:bg-red-500'
                    : 'bg-blue-700 dark:bg-blue-500'
                }`}
                style={{ width: `${Math.max(2, Math.min(100, firebaseStorage.usedPercent))}%` }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
              <span>Terpakai ~{formatStorageBytes(firebaseStorage.usedBytes)}</span>
              <span>Kuota 1,00 GB</span>
            </div>
          </div>
        )}

        <div className="px-2">
          <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
            {account.name}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
            {getRoleDisplayLabel(account.role, roleConfigs)} · {account.email}
          </div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="mt-2.5 flex min-h-[38px] w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          <span>Keluar Akun</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      <div
        aria-hidden={!mobileOpen}
        className={`fixed inset-0 z-40 flex transition-[visibility] duration-250 lg:hidden ${
          mobileOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible'
        }`}
      >
        <div
          className={`fixed inset-0 bg-slate-950/50 transition-opacity duration-250 ease-out ${
            mobileOpen ? 'opacity-100' : 'opacity-0'
          }`}
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <div
          className={`relative z-50 h-full w-64 max-w-[82vw] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {sidebarContent}
        </div>
      </div>
    </>
  );
}
