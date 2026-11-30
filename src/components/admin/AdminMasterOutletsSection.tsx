import { Building2, Plus, Search, Trash2 } from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { OperationalRoleId, RoleConfig } from '../../types/outlet';
import { getMasterOutletOptions } from '../../utils/outletLogic';
import { ConfirmModal } from '../ConfirmModal';

interface AdminMasterOutletsSectionProps {
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  busy: boolean;
  onSaveMasterOutlets: (nextMasterOutlets: string[]) => Promise<void>;
  onFeedback: (message: string) => void;
}

export function AdminMasterOutletsSection({
  roleConfigs,
  busy,
  onSaveMasterOutlets,
  onFeedback,
}: AdminMasterOutletsSectionProps) {
  const [newOutletCode, setNewOutletCode] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const allMasterOptions = useMemo(() => getMasterOutletOptions(roleConfigs), [roleConfigs]);

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    if (!q) return allMasterOptions;
    return allMasterOptions.filter((opt) => opt.code.includes(q));
  }, [allMasterOptions, searchQuery]);

  const handleAddMasterOutlet = async (e: FormEvent) => {
    e.preventDefault();
    const cleanCode = newOutletCode.trim().toUpperCase().slice(0, 40);
    if (!cleanCode) return;

    const existingCodes = allMasterOptions.map((o) => o.code);
    if (existingCodes.includes(cleanCode)) {
      onFeedback(`OUTLET "${cleanCode}" SUDAH TERDAFTAR DI MASTER OUTLET.`);
      return;
    }
    if (existingCodes.length >= 150) {
      onFeedback('MAKSIMAL 150 MASTER OUTLET SUDAH TERCAPAI.');
      return;
    }

    const nextList = [...existingCodes, cleanCode].sort((a, b) => a.localeCompare(b));
    await onSaveMasterOutlets(nextList);
    setNewOutletCode('');
    onFeedback(`OUTLET "${cleanCode}" BERHASIL DITAMBAHKAN KE MASTER OUTLET.`);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const codeToRemove = pendingDelete;
    const nextList = allMasterOptions
      .map((o) => o.code)
      .filter((c) => c !== codeToRemove);
    await onSaveMasterOutlets(nextList);
    setPendingDelete(null);
    onFeedback(`OUTLET "${codeToRemove}" DIHAPUS DARI MASTER OUTLET.`);
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400">
            <Building2 className="h-4.5 w-4.5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Master Outlet ({allMasterOptions.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Daftar induk kode/nama outlet (contoh: RESTO, DLS, NKPM). Outlet yang didaftarkan di sini otomatis menjadi pilihan dropdown pada Pengaturan PIC ke Outlet, Kalender, dan Kunjungan.
            </p>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleAddMasterOutlet}
        className="flex flex-wrap items-end gap-3 border-b border-slate-200 bg-slate-50/60 p-5 dark:border-slate-800 dark:bg-slate-800/30"
      >
        <div className="min-w-[220px] flex-1">
          <label
            htmlFor="master-outlet-code"
            className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
          >
            Kode / Nama Outlet Baru (Otomatis Huruf Kapital)
          </label>
          <input
            id="master-outlet-code"
            type="text"
            required
            maxLength={40}
            value={newOutletCode}
            onChange={(e) => setNewOutletCode(e.target.value.toUpperCase())}
            placeholder="CONTOH: RESTO, DLS, NKPM"
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <button
          type="submit"
          disabled={busy || !newOutletCode.trim()}
          className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          <Plus className="h-4 w-4" />
          <span>Tambah Outlet</span>
        </button>

        <div className="relative min-w-[200px]">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value.toUpperCase())}
            placeholder="CARI OUTLET..."
            aria-label="Cari Master Outlet"
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </form>

      {filteredOptions.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {allMasterOptions.length === 0
            ? 'Belum ada Master Outlet. Tambahkan outlet pertama Anda di atas.'
            : 'Tidak ada outlet yang cocok dengan pencarian.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                <th className="w-14 px-5 py-3">#</th>
                <th className="px-4 py-3">Kode / Nama Outlet</th>
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredOptions.map((opt, index) => (
                <tr
                  key={opt.code}
                  className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                >
                  <td className="px-5 py-3 font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">
                    {index + 1}
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100">
                    {opt.code}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPendingDelete(opt.code)}
                      title={`Hapus master outlet ${opt.code}`}
                      aria-label={`Hapus master outlet ${opt.code}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={`Hapus Master Outlet "${pendingDelete}"?`}
        description="Outlet akan dihapus dari Master Outlet dan dilepas dari penugasan PIC terkait. Data riwayat input sebelumnya tetap tersimpan."
        confirmLabel="Ya, Hapus"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </section>
  );
}
