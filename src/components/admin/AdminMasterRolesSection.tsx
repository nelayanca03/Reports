import { RotateCcw, Save, ShieldCheck, Tag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { AccountProfile, OperationalRoleId, RoleConfig } from '../../types/outlet';
import {
  DEFAULT_ROLE_CONFIGS,
  DEFAULT_ROLE_REF_PREFIXES,
  OPERATIONAL_ROLES,
  formatYymmFromIsoDate,
  getRoleDisplayLabel,
  getRoleRefPrefix,
  isValidRecordPrefix,
  normalizeRecordPrefix,
  todayIso,
} from '../../utils/outletLogic';

interface AdminMasterRolesSectionProps {
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  accounts: AccountProfile[];
  busy: boolean;
  onSaveRoleConfig: (roleId: OperationalRoleId, nextConfig: RoleConfig) => Promise<void>;
  onFeedback: (message: string) => void;
}

interface RoleDraft {
  label: string;
  refPrefix: string;
}

export function AdminMasterRolesSection({
  roleConfigs,
  accounts,
  busy,
  onSaveRoleConfig,
  onFeedback,
}: AdminMasterRolesSectionProps) {
  const [drafts, setDrafts] = useState<Partial<Record<OperationalRoleId, RoleDraft>>>({});
  const [savingRoleId, setSavingRoleId] = useState<OperationalRoleId | null>(null);

  const previewYymm = useMemo(() => {
    try {
      return formatYymmFromIsoDate(todayIso());
    } catch {
      return '2611';
    }
  }, []);

  const getCurrentValues = (roleId: OperationalRoleId) => {
    const savedLabel = getRoleDisplayLabel(roleId, roleConfigs);
    const savedPrefix = getRoleRefPrefix(roleId, roleConfigs);
    const draft = drafts[roleId];
    return {
      savedLabel,
      savedPrefix,
      label: draft ? draft.label : savedLabel,
      refPrefix: draft ? draft.refPrefix : savedPrefix,
    };
  };

  const prefixCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of OPERATIONAL_ROLES) {
      const val = drafts[r.id]?.refPrefix ?? getRoleRefPrefix(r.id, roleConfigs);
      const norm = normalizeRecordPrefix(val);
      if (isValidRecordPrefix(norm)) {
        counts.set(norm, (counts.get(norm) || 0) + 1);
      }
    }
    return counts;
  }, [drafts, roleConfigs]);

  const updateDraft = (roleId: OperationalRoleId, patch: Partial<RoleDraft>) => {
    const current = getCurrentValues(roleId);
    setDrafts((prev) => ({
      ...prev,
      [roleId]: {
        label: patch.label !== undefined ? patch.label : current.label,
        refPrefix: patch.refPrefix !== undefined ? patch.refPrefix : current.refPrefix,
      },
    }));
  };

  const handleSaveRole = async (roleId: OperationalRoleId) => {
    const cfg = roleConfigs[roleId] || DEFAULT_ROLE_CONFIGS[roleId];
    const current = getCurrentValues(roleId);
    const cleanLabel = current.label.trim().slice(0, 60);
    const cleanPrefix = normalizeRecordPrefix(current.refPrefix);

    if (cleanLabel.length < 2) {
      onFeedback('Nama Role minimal 2 karakter.');
      return;
    }
    if (!isValidRecordPrefix(cleanPrefix)) {
      onFeedback(
        'Prefix Kode Ref harus 2–6 karakter huruf kapital/angka dan diawali huruf (contoh: SA, GL, ACC, STK, FIN).'
      );
      return;
    }

    setSavingRoleId(roleId);
    try {
      await onSaveRoleConfig(roleId, {
        ...cfg,
        label: cleanLabel,
        refPrefix: cleanPrefix,
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[roleId];
        return next;
      });
      onFeedback(
        `Master Role "${cleanLabel}" diperbarui · Prefix Kode Referensi baru: ${cleanPrefix} (contoh: ${cleanPrefix}${previewYymm}0001).`
      );
    } finally {
      setSavingRoleId(null);
    }
  };

  const handleResetDefault = async (roleId: OperationalRoleId) => {
    const cfg = roleConfigs[roleId] || DEFAULT_ROLE_CONFIGS[roleId];
    const defaultLabel = DEFAULT_ROLE_CONFIGS[roleId].label;
    const defaultPrefix = DEFAULT_ROLE_REF_PREFIXES[roleId];

    setSavingRoleId(roleId);
    try {
      await onSaveRoleConfig(roleId, {
        ...cfg,
        label: defaultLabel,
        refPrefix: defaultPrefix,
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[roleId];
        return next;
      });
      onFeedback(
        `Role dikembalikan ke pengaturan default: ${defaultLabel} (Prefix: ${defaultPrefix}).`
      );
    } finally {
      setSavingRoleId(null);
    }
  };

  const adminAccountsCount = accounts.filter((a) => a.active && a.role === 'admin').length;

  return (
    <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <Tag className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <span>2. Master Role &amp; Prefix Kode Referensi</span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Atur nama tampilan divisi/role dan ubah prefix kode referensi yang otomatis digunakan saat menyimpan Input Harian atau Update Daily. Perubahan prefix berlaku untuk data baru berikutnya; kode referensi data lama tetap permanen.
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
              <th className="px-5 py-3">Kode Role</th>
              <th className="px-4 py-3">Nama Role / Divisi</th>
              <th className="px-4 py-3">Prefix Kode Ref</th>
              <th className="px-4 py-3">Pratinjau Kode Ref Baru</th>
              <th className="px-5 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {OPERATIONAL_ROLES.map((roleMeta) => {
              const roleId = roleMeta.id;
              const cfg = roleConfigs[roleId] || DEFAULT_ROLE_CONFIGS[roleId];
              const { savedLabel, savedPrefix, label, refPrefix } = getCurrentValues(roleId);
              const cleanLabel = label.trim();
              const cleanPrefix = normalizeRecordPrefix(refPrefix);
              const isLabelValid = cleanLabel.length >= 2 && cleanLabel.length <= 60;
              const isPrefixValid = isValidRecordPrefix(cleanPrefix);
              const isDirty = cleanLabel !== savedLabel || cleanPrefix !== savedPrefix;
              const isNonDefault =
                savedLabel !== DEFAULT_ROLE_CONFIGS[roleId].label ||
                savedPrefix !== DEFAULT_ROLE_REF_PREFIXES[roleId];
              const isDuplicatePrefix =
                isPrefixValid && (prefixCounts.get(cleanPrefix) || 0) > 1;
              const isRowBusy = busy || savingRoleId === roleId;

              const activeUsersCount = accounts.filter((a) => a.active && a.role === roleId).length;
              const outletsCount = cfg.outlets.length;
              const tasksCount = cfg.tasks.length;

              return (
                <tr
                  key={roleId}
                  className="align-top transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/25"
                >
                  <td className="px-5 py-4">
                    <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {roleId}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {activeUsersCount} user · {outletsCount} outlet · {tasksCount} tugas
                    </div>
                  </td>

                  <td className="px-4 py-3.5">
                    <input
                      type="text"
                      aria-label={`Nama role ${roleId}`}
                      maxLength={60}
                      disabled={isRowBusy}
                      value={label}
                      onChange={(e) => updateDraft(roleId, { label: e.target.value })}
                      placeholder={DEFAULT_ROLE_CONFIGS[roleId].label}
                      className="min-h-[38px] w-full min-w-[180px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                    />
                    {!isLabelValid && (
                      <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                        Minimal 2 karakter.
                      </p>
                    )}
                  </td>

                  <td className="px-4 py-3.5">
                    <input
                      type="text"
                      aria-label={`Prefix kode referensi ${roleId}`}
                      maxLength={6}
                      disabled={isRowBusy}
                      value={refPrefix}
                      onChange={(e) =>
                        updateDraft(roleId, {
                          refPrefix: normalizeRecordPrefix(e.target.value),
                        })
                      }
                      placeholder={DEFAULT_ROLE_REF_PREFIXES[roleId]}
                      className="min-h-[38px] w-32 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-sm font-semibold uppercase text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                    />
                    {!isPrefixValid ? (
                      <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                        2–6 huruf/angka, diawali huruf.
                      </p>
                    ) : isDuplicatePrefix ? (
                      <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                        Prefix sama dengan role lain (nomor urut akan dipakai bersama).
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                        Default: {DEFAULT_ROLE_REF_PREFIXES[roleId]}
                      </p>
                    )}
                  </td>

                  <td className="px-4 py-4">
                    <div className="font-mono text-xs font-semibold text-blue-800 tabular-nums dark:text-blue-400">
                      {isPrefixValid ? `${cleanPrefix}${previewYymm}0001` : '—'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Format: [PREFIX][YYMM][URUT]
                    </div>
                  </td>

                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={isRowBusy || !isDirty || !isLabelValid || !isPrefixValid}
                        onClick={() => void handleSaveRole(roleId)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{savingRoleId === roleId ? 'Menyimpan...' : 'Simpan'}</span>
                      </button>

                      {isNonDefault && (
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => void handleResetDefault(roleId)}
                          title={`Kembalikan ke default (${DEFAULT_ROLE_CONFIGS[roleId].label} / ${DEFAULT_ROLE_REF_PREFIXES[roleId]})`}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}

            {/* Read-only Admin role reference row */}
            <tr className="bg-slate-50/50 dark:bg-slate-800/20">
              <td className="px-5 py-3.5">
                <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <ShieldCheck className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
                  <span>admin</span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {adminAccountsCount} admin aktif
                </div>
              </td>
              <td className="px-4 py-3.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Admin (Akses Penuh)
              </td>
              <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                Mengikuti Workspace Role aktif
              </td>
              <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                Otomatis sesuai divisi yang dipilih di Sidebar
              </td>
              <td className="px-5 py-3.5 text-right text-[11px] font-medium text-slate-400 dark:text-slate-500">
                Role Sistem
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3 text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-400">
        Aturan Prefix Kode Referensi: gunakan 2–6 karakter huruf kapital/angka dan diawali huruf (contoh: <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">SA</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">GL</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">ACC</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">STK</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">FIN</span>). Untuk akun dengan role <span className="font-semibold text-slate-700 dark:text-slate-300">{getRoleDisplayLabel('accounting', roleConfigs)}</span>, Admin juga dapat mengatur prefix khusus per akun pada menu <span className="font-semibold text-slate-700 dark:text-slate-300">4. User</span>.
      </div>
    </section>
  );
}
