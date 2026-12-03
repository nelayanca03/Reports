import { Globe, ImagePlus, Trash2, X } from 'lucide-react';
import { ChangeEvent, useRef, useState } from 'react';
import { compressAppLogoFile } from '../../utils/profilePhoto';

interface AdminFaviconSectionProps {
  appLogoDataUrl: string;
  onUpdateAppLogo: (logoDataUrl: string | null) => Promise<void>;
  onFeedback?: (message: string | null) => void;
}

export function AdminFaviconSection({
  appLogoDataUrl,
  onUpdateAppLogo,
  onFeedback,
}: AdminFaviconSectionProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setErrorMsg(null);
    onFeedback?.(null);
    try {
      const compressed = await compressAppLogoFile(file);
      await onUpdateAppLogo(compressed);
      onFeedback?.(
        'Logo tab browser (favicon) berhasil diperbarui dan langsung berlaku untuk semua user.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui logo tab browser.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!appLogoDataUrl || busy) return;
    setBusy(true);
    setErrorMsg(null);
    onFeedback?.(null);
    try {
      await onUpdateAppLogo(null);
      onFeedback?.('Logo tab browser berhasil dihapus dan dikembalikan ke ikon default.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus logo tab browser.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Logo Tab Browser (Favicon Website)
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Logo yang diunggah akan tampil di ikon tab browser di sebelah tulisan{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Update Harian Outlet
            </span>{' '}
            untuk seluruh user yang membuka aplikasi ini.
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-center">
        {/* Live Browser Tab Preview */}
        <div className="rounded-xl border border-slate-200 bg-slate-100 p-3 dark:border-slate-700 dark:bg-slate-950">
          <div className="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
            Pratinjau Tab Browser
          </div>
          <div className="inline-flex min-w-[230px] items-center justify-between gap-3 rounded-t-lg border border-b-0 border-slate-300 bg-white px-3 py-2 shadow-xs dark:border-slate-700 dark:bg-slate-800">
            <div className="flex min-w-0 items-center gap-2">
              {appLogoDataUrl ? (
                <img
                  src={appLogoDataUrl}
                  alt="Logo Tab Browser"
                  className="h-4 w-4 shrink-0 rounded-xs object-contain"
                />
              ) : (
                <Globe className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
              )}
              <span className="truncate text-xs font-medium text-slate-800 dark:text-slate-100">
                Update Harian Outlet
              </span>
            </div>
            <X className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </div>
        </div>

        {/* Upload / Remove Actions */}
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon"
              onChange={handleFileChange}
              className="hidden"
              aria-label="Unggah logo tab browser"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <ImagePlus className="h-4 w-4" />
              <span>
                {busy
                  ? 'Menyimpan...'
                  : appLogoDataUrl
                    ? 'Ganti Logo Tab Browser'
                    : 'Upload Logo Tab Browser'}
              </span>
            </button>

            {appLogoDataUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={handleRemove}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Hapus Logo</span>
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Disarankan gambar persegi (PNG transparan / WebP / JPG) agar tampil tajam di tab browser.
          </p>
          {errorMsg && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400">{errorMsg}</p>
          )}
        </div>
      </div>
    </div>
  );
}
