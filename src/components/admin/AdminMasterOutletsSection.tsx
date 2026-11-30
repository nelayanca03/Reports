import { Building2, Plus, Search, Trash2 } from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { OperationalRoleId, RoleConfig } from '../../types/outlet';
import {
  OPERATIONAL_ROLES,
  ROLE_LABELS,
  getMasterOutletOptions,
} from '../../utils/outletLogic';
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

  const assignmentMap = useMemo(() => {
    const map = new Map<string, Array<{ roleId: OperationalRoleId; person: string }>>();
    for (const r of OPERATIONAL_ROLES) {
      const outlets = roleConfigs[r.id]?.outlets || [];
      for (const item of outlets) {
        const code = (item.code || '').trim().toUpperCase();
        const person = (item.person || '').trim().toUpperCase();
        if (!code) continue;
        const list = map.get(code) || [];
        list.push({ roleId: r.id, person });
        map.set(code, list);
      }
    }
    return map;
  }, [roleConfigs]);

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    if (!q) return allMasterOptions;
    return allMasterOptions.filter((opt) => {
      if (opt.code.includes(q)) return true;
      const assigned = assignmentMap.get(opt.code) || [];
      return assigned.some((a) => a.person.includes(q));
    });
  }, [allMasterOptions, assignmentMap, searchQuery]);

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
    onFeedback(`OUTLET "${codeToRemove}" DIHAPUS DARI KATALOG MASTER OUTLET.`);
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
              Daftar induk outlet (contoh: RESTO, NKPM, DLS) yang dapat digunakan pada Pengaturan PIC ke Outlet, Kalender Assign, dan Kunjungan.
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
            placeholder="CONTOH: RESTO, NKPM, DLS"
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
            placeholder="CARI OUTLET / PIC..."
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
          <table className="w-full min-w-[600px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                <th className="px-5 py-3">Kode / Nama Outlet</th>
                <th className="px-4 py-3">Penugasan PIC Saat Ini</th>
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredOptions.map((opt) => {
                const assigned = assignmentMap.get(opt.code) || [];
                const isAssigned = assigned.length > 0;
                return (
                  <tr
                    key={opt.code}
                    className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                  >
                    <td className="px-5 py-3 font-semibold text-slate-900 dark:text-slate-100">
                      {opt.code}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {isAssigned ? (
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          {assigned.map((a, idx) => (
                            <span key={`${a.roleId}_${a.person}_${idx}`}>
                              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                                {a.person}
                              </strong>{' '}
                              <span className="text-slate-400">({ROLE_LABELS[a.roleId]})</span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">
                          Belum diatur ke PIC
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        disabled={busy || isAssigned}
                        onClick={() => setPendingDelete(opt.code)}
                        title={
                          isAssigned
                            ? 'Lepas penugasan PIC terlebih dahulu di tab 4. Pengaturan PIC ke Outlet'
                            : `Hapus master outlet ${opt.code}`
                        }
                        aria-label={`Hapus master outlet ${opt.code}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={`Hapus Master Outlet "${pendingDelete}"?`}
        description="Outlet akan dihapus dari katalog Master Outlet. Data riwayat input sebelumnya tetap tersimpan."
        confirmLabel="Ya, Hapus"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </section>
  );
}
