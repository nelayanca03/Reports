import { Plus, RotateCcw, Save, ShieldCheck, Tag, Trash2 } from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { AccountProfile, OperationalRoleId, RoleConfig } from '../../types/outlet';
import {
  DEFAULT_ROLE_CONFIGS,
  DEFAULT_ROLE_REF_PREFIXES,
  formatYymmFromIsoDate,
  getOrderedOperationalRoles,
  getRoleDisplayLabel,
  getRoleRefPrefix,
  isBuiltInRoleId,
  isValidRecordPrefix,
  isValidRoleId,
  normalizeRecordPrefix,
  slugifyRoleId,
  suggestPrefixFromRoleLabel,
  todayIso,
} from '../../utils/outletLogic';
import { ConfirmModal } from '../ConfirmModal';

interface AdminMasterRolesSectionProps {
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  accounts: AccountProfile[];
  busy: boolean;
  onSaveRoleConfig: (roleId: OperationalRoleId, nextConfig: RoleConfig) => Promise<void>;
  onCreateRole: (input: {
    label: string;
    refPrefix: string;
    roleId?: string;
  }) => Promise<OperationalRoleId>;
  onDeleteCustomRole: (roleId: OperationalRoleId) => Promise<void>;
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
  onCreateRole,
  onDeleteCustomRole,
  onFeedback,
}: AdminMasterRolesSectionProps) {
  const [drafts, setDrafts] = useState<Partial<Record<OperationalRoleId, RoleDraft>>>({});
  const [savingRoleId, setSavingRoleId] = useState<OperationalRoleId | null>(null);

  // New Role creation form state
  const [newLabel, setNewLabel] = useState('');
  const [newPrefix, setNewPrefix] = useState('');
  const [prefixTouched, setPrefixTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Confirm delete modal for custom roles
  const [pendingDelete, setPendingDelete] = useState<{
    roleId: OperationalRoleId;
    label: string;
  } | null>(null);

  const orderedRoles = useMemo(() => getOrderedOperationalRoles(roleConfigs), [roleConfigs]);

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
    for (const r of orderedRoles) {
      const val = drafts[r.id]?.refPrefix ?? getRoleRefPrefix(r.id, roleConfigs);
      const norm = normalizeRecordPrefix(val, '');
      if (isValidRecordPrefix(norm)) {
        counts.set(norm, (counts.get(norm) || 0) + 1);
      }
    }
    return counts;
  }, [drafts, orderedRoles, roleConfigs]);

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

  const derivedRoleId = useMemo(() => slugifyRoleId(newLabel), [newLabel]);
  const cleanNewLabel = newLabel.trim().slice(0, 60);
  const cleanNewPrefix = newPrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const isNewLabelValid = cleanNewLabel.length >= 2 && cleanNewLabel.length <= 60;
  const isNewRoleIdValid = isValidRoleId(derivedRoleId);
  const isNewRoleIdDuplicate =
    Boolean(derivedRoleId) && orderedRoles.some((r) => r.id === derivedRoleId);
  const isNewPrefixValid = isValidRecordPrefix(cleanNewPrefix);
  const isNewPrefixShared =
    isNewPrefixValid && (prefixCounts.get(cleanNewPrefix) || 0) > 0;
  const canCreateRole =
    !busy &&
    !creating &&
    isNewLabelValid &&
    isNewRoleIdValid &&
    !isNewRoleIdDuplicate &&
    isNewPrefixValid &&
    orderedRoles.length < 30;

  const handleCreateRole = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!isNewLabelValid) {
      setFormError('Nama Role minimal 2 karakter.');
      return;
    }
    if (!isNewRoleIdValid) {
      setFormError(
        'Nama Role menghasilkan kode ID tidak valid. Gunakan huruf dan angka (bukan "Admin" atau "All").'
      );
      return;
    }
    if (isNewRoleIdDuplicate) {
      setFormError(`Role dengan kode "${derivedRoleId}" sudah terdaftar.`);
      return;
    }
    if (!isNewPrefixValid) {
      setFormError(
        'Prefix Kode Ref harus 2–6 karakter huruf kapital/angka dan diawali huruf (contoh: TAX, FIN, WH).'
      );
      return;
    }

    setCreating(true);
    try {
      const createdId = await onCreateRole({
        label: cleanNewLabel,
        refPrefix: cleanNewPrefix,
        roleId: derivedRoleId,
      });
      setNewLabel('');
      setNewPrefix('');
      setPrefixTouched(false);
      onFeedback(
        `Role baru "${cleanNewLabel}" (${createdId}) berhasil ditambahkan · Prefix Kode Ref: ${cleanNewPrefix} (contoh: ${cleanNewPrefix}${previewYymm}0001).`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menambahkan role baru.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveRole = async (roleId: OperationalRoleId) => {
    const cfg = roleConfigs[roleId] || DEFAULT_ROLE_CONFIGS[roleId];
    if (!cfg) return;
    const current = getCurrentValues(roleId);
    const cleanLabel = current.label.trim().slice(0, 60);
    const cleanPrefix = current.refPrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

    if (cleanLabel.length < 2) {
      onFeedback('Nama Role minimal 2 karakter.');
      return;
    }
    if (!isValidRecordPrefix(cleanPrefix)) {
      onFeedback(
        'Prefix Kode Ref harus 2–6 karakter huruf kapital/angka dan diawali huruf (contoh: SA, GL, ACC, TAX, FIN).'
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
    if (!isBuiltInRoleId(roleId)) return;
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
    <div className="space-y-5">
      {/* Add New Role Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <Plus className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <span>Tambah Role Baru &amp; Prefix Kode Referensi</span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Tambahkan divisi/role operasional baru beserta prefix kode referensi otomatisnya. Role yang ditambahkan langsung tersedia pada pendaftaran User, Pengaturan PIC ke Outlet, Daftar Tugas, Kalender, dan Workspace Sidebar.
          </p>
        </div>

        {formError && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {formError}
          </div>
        )}

        <form
          onSubmit={handleCreateRole}
          className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12"
        >
          <div className="lg:col-span-4">
            <label
              htmlFor="new-role-label"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Nama Role / Divisi Baru
            </label>
            <input
              id="new-role-label"
              type="text"
              required
              maxLength={60}
              disabled={busy || creating}
              value={newLabel}
              onChange={(e) => {
                const val = e.target.value;
                setNewLabel(val);
                setFormError(null);
                if (!prefixTouched) {
                  setNewPrefix(suggestPrefixFromRoleLabel(val));
                }
              }}
              placeholder="Contoh: Tax & Audit / Finance"
              className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />
            {newLabel.trim().length > 0 && (
              <p
                className={`mt-1 text-[11px] ${
                  isNewRoleIdDuplicate || !isNewRoleIdValid
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isNewRoleIdDuplicate
                  ? `Kode role "${derivedRoleId}" sudah terdaftar.`
                  : !isNewRoleIdValid
                    ? 'Gunakan minimal 2 huruf/angka (selain Admin/All).'
                    : `Kode ID Role: ${derivedRoleId}`}
              </p>
            )}
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="new-role-prefix"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Prefix Kode Referensi
            </label>
            <input
              id="new-role-prefix"
              type="text"
              required
              maxLength={6}
              disabled={busy || creating}
              value={newPrefix}
              onChange={(e) => {
                setPrefixTouched(true);
                setFormError(null);
                setNewPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
              }}
              placeholder="Contoh: TAX / FIN"
              className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-semibold uppercase text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />
            {newPrefix.length > 0 && !isNewPrefixValid ? (
              <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                2–6 huruf/angka, diawali huruf.
              </p>
            ) : isNewPrefixShared ? (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                Prefix sama dengan role lain (nomor urut dipakai bersama).
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                2–6 huruf kapital/angka (mis. TAX, FIN, WH)
              </p>
            )}
          </div>

          <div className="lg:col-span-3">
            <div className="mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              Pratinjau Kode Referensi
            </div>
            <div className="flex min-h-[42px] items-center rounded-lg border border-slate-200 bg-slate-50/70 px-3 font-mono text-sm font-semibold text-blue-800 tabular-nums dark:border-slate-700 dark:bg-slate-800/60 dark:text-blue-400">
              {isNewPrefixValid ? `${cleanNewPrefix}${previewYymm}0001` : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
              Otomatis urut per bulan
            </p>
          </div>

          <div className="flex items-start sm:items-end lg:col-span-2 lg:pb-5">
            <button
              type="submit"
              disabled={!canCreateRole}
              className="flex min-h-[42px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>{creating ? 'Menyimpan...' : 'Tambah Role'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Master Roles Table */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <Tag className="h-4 w-4 text-blue-700 dark:text-blue-400" />
              <span>2. Master Role &amp; Prefix Kode Referensi ({orderedRoles.length})</span>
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
              {orderedRoles.map((roleMeta) => {
                const roleId = roleMeta.id;
                const builtIn = isBuiltInRoleId(roleId);
                const cfg = roleConfigs[roleId] || DEFAULT_ROLE_CONFIGS[roleId];
                const { savedLabel, savedPrefix, label, refPrefix } = getCurrentValues(roleId);
                const cleanLabel = label.trim();
                const cleanPrefix = refPrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
                const isLabelValid = cleanLabel.length >= 2 && cleanLabel.length <= 60;
                const isPrefixValid = isValidRecordPrefix(cleanPrefix);
                const isDirty = cleanLabel !== savedLabel || cleanPrefix !== savedPrefix;
                const isNonDefault =
                  builtIn &&
                  (savedLabel !== DEFAULT_ROLE_CONFIGS[roleId].label ||
                    savedPrefix !== DEFAULT_ROLE_REF_PREFIXES[roleId]);
                const isDuplicatePrefix =
                  isPrefixValid && (prefixCounts.get(cleanPrefix) || 0) > 1;
                const isRowBusy = busy || savingRoleId === roleId;

                const registeredUsersCount = accounts.filter((a) => a.role === roleId).length;
                const activeUsersCount = accounts.filter(
                  (a) => a.active && a.role === roleId
                ).length;
                const outletsCount = cfg?.outlets?.length || 0;
                const tasksCount = cfg?.tasks?.length || 0;

                return (
                  <tr
                    key={roleId}
                    className="align-top transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/25"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {roleId}
                        </span>
                        {!builtIn && (
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                            Kustom
                          </span>
                        )}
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
                        placeholder={builtIn ? DEFAULT_ROLE_CONFIGS[roleId].label : savedLabel}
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
                            refPrefix: e.target.value
                              .toUpperCase()
                              .replace(/[^A-Z0-9]/g, '')
                              .slice(0, 6),
                          })
                        }
                        placeholder={builtIn ? DEFAULT_ROLE_REF_PREFIXES[roleId] : savedPrefix}
                        className="min-h-[38px] w-32 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-sm font-semibold uppercase text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                      />
                      {!isPrefixValid ? (
                        <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                          2–6 huruf/angka, diawali huruf.
                        </p>
                      ) : isDuplicatePrefix ? (
                        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                          Prefix sama dengan role lain (nomor urut dipakai bersama).
                        </p>
                      ) : builtIn ? (
                        <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                          Default: {DEFAULT_ROLE_REF_PREFIXES[roleId]}
                        </p>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                          Role tambahan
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

                        {!builtIn && (
                          <button
                            type="button"
                            disabled={isRowBusy || registeredUsersCount > 0}
                            onClick={() => setPendingDelete({ roleId, label: savedLabel })}
                            title={
                              registeredUsersCount > 0
                                ? `Tidak bisa dihapus: masih dipakai oleh ${registeredUsersCount} akun user.`
                                : `Hapus role kustom ${savedLabel}`
                            }
                            aria-label={`Hapus role ${savedLabel}`}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:border-red-200 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400 dark:hover:border-red-900 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Hapus</span>
                          </button>
                        )}
                      </div>
                      {!builtIn && registeredUsersCount > 0 && (
                        <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
                          Pindahkan {registeredUsersCount} user dulu untuk menghapus
                        </p>
                      )}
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
          Aturan Prefix Kode Referensi: gunakan 2–6 karakter huruf kapital/angka dan diawali huruf (contoh: <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">SA</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">GL</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">ACC</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">TAX</span>, <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">FIN</span>). Untuk akun dengan role <span className="font-semibold text-slate-700 dark:text-slate-300">{getRoleDisplayLabel('accounting', roleConfigs)}</span>, Admin juga dapat mengatur prefix khusus per akun pada menu <span className="font-semibold text-slate-700 dark:text-slate-300">4. User</span>.
        </div>
      </section>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={`Hapus role "${pendingDelete?.label}"?`}
        description="Konfigurasi master role ini akan dihapus dari daftar role operasional. Data tersimpan lama dengan kode referensi sebelumnya tetap aman tersimpan."
        confirmLabel="Ya, Hapus Role"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          setSavingRoleId(target.roleId);
          try {
            await onDeleteCustomRole(target.roleId);
            onFeedback(`Role kustom "${target.label}" (${target.roleId}) berhasil dihapus.`);
          } catch (err) {
            onFeedback(err instanceof Error ? err.message : 'Gagal menghapus role kustom.');
          } finally {
            setSavingRoleId(null);
          }
        }}
      />
    </div>
  );
}
