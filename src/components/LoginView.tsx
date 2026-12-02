import {
  AlertCircle,
  ArrowRight,
  ClipboardCheck,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react';
import { AuthStatus } from '../hooks/useAuthAndRoleData';

interface LoginViewProps {
  authStatus: AuthStatus;
  userEmail: string | null;
  authError: string | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function LoginView({
  authStatus,
  userEmail,
  authError,
  theme,
  onToggleTheme,
  onSignIn,
  onSignOut,
}: LoginViewProps) {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 px-4 py-6 sm:px-6 sm:py-8 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4">
        <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100">
          Update Harian Outlet
        </span>
        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-500" />
              <span>Mode Terang</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-slate-500" />
              <span>Mode Gelap</span>
            </>
          )}
        </button>
      </header>

      <main className="mx-auto my-8 w-full max-w-md page-transition-fade">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-100 bg-slate-100/60 px-6 py-6 sm:px-8 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="mb-3.5 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-blue-700 text-white dark:bg-blue-600">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div className="text-xs font-semibold text-blue-700 dark:text-blue-400">
              Dashboard Operasional
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Update Harian Outlet
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Pemantauan progres tugas harian outlet, jadwal kalender operasional, rekap ketepatan waktu, dan log kunjungan lapangan.
            </p>
          </div>

          <div className="p-6 sm:p-8">
            {authStatus === 'loading' ? (
              <div className="space-y-4 py-6 text-center">
                <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-blue-700 dark:border-slate-700 dark:border-t-blue-500" />
                <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
                  Memeriksa sesi akun...
                </div>
              </div>
            ) : authStatus === 'unregistered' ? (
              <div className="space-y-5">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400">
                    <AlertCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      Akun Belum Terdaftar
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      Email{' '}
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-200">
                        {userEmail}
                      </span>{' '}
                      belum terdaftar pada daftar pengguna aktif.
                    </p>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Silakan hubungi administrator untuk mengaktifkan akses akun Google Anda ke dalam Update Harian Outlet.
                </p>

                <button
                  type="button"
                  onClick={onSignOut}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Keluar &amp; Ganti Akun</span>
                </button>
              </div>
            ) : authStatus === 'inactive' ? (
              <div className="space-y-5">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
                    <AlertCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      Akses Akun Dinonaktifkan
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      Akun{' '}
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-200">
                        {userEmail}
                      </span>{' '}
                      saat ini berstatus nonaktif.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onSignOut}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Keluar &amp; Ganti Akun</span>
                </button>
              </div>
            ) : (
              <div className="space-y-5">
                {authError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs leading-relaxed text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
                    {authError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={onSignIn}
                  className="group flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <svg
                    className="h-4 w-4 shrink-0"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M21.35 11.1h-9.18v2.73h5.51c-.24 1.27-.98 2.34-2.09 3.06v2.54h3.38c1.98-1.82 3.12-4.51 3.12-7.71 0-.54-.05-1.08-.14-1.62z" />
                    <path d="M12.17 21c2.84 0 5.22-.94 6.96-2.57l-3.38-2.54c-.94.63-2.15 1.01-3.58 1.01-2.75 0-5.08-1.86-5.91-4.36H2.77v2.62A10.49 10.49 0 0 0 12.17 21z" />
                    <path d="M6.26 12.54a6.28 6.28 0 0 1 0-4.08V5.84H2.77a10.5 10.5 0 0 0 0 9.32l3.49-2.62z" />
                    <path d="M12.17 5.1c1.55 0 2.94.53 4.03 1.58l3.02-3.02C17.38 1.95 15 1 12.17 1A10.49 10.49 0 0 0 2.77 5.84l3.49 2.62c.83-2.5 3.16-4.36 5.91-4.36z" />
                  </svg>
                  <span>Masuk dengan Google</span>
                  <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
                </button>

                <div className="flex flex-wrap items-center justify-center gap-2 border-t border-slate-100 pt-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <span>Input Harian</span>
                  <span aria-hidden="true">·</span>
                  <span>Kalender</span>
                  <span aria-hidden="true">·</span>
                  <span>Kunjungan</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-4xl text-center text-xs text-slate-400 dark:text-slate-500">
        Update Harian Outlet
      </footer>
    </div>
  );
}

