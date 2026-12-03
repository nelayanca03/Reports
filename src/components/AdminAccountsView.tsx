import { Camera, CheckCircle2, Edit3, Plus, Trash2, XCircle } from 'lucide-react';
import { ChangeEvent, FormEvent, useMemo, useRef, useState } from 'react';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../firebase';
import { AccountProfile, AccountRole, OperationalRoleId, RecordPrefix, RoleConfig } from '../types/outlet';
import {
  formatYymmFromIsoDate,
  getOrderedOperationalRoles,
  getRoleDisplayLabel,
  getRoleRefPrefix,
  isValidRecordPrefix,
  normalizeRecordPrefix,
  todayIso,
} from '../utils/outletLogic';
import { compressProfilePhotoFile, getProfileInitials } from '../utils/profilePhoto';
import { ConfirmModal } from './ConfirmModal';

interface AdminAccountsViewProps {
  accounts: AccountProfile[];
  roleConfigs: Record<OperationalRoleId, RoleConfig>;
  isPrimaryAdmin: boolean;
  onSaveAccount: (input: {
    email: string;
    name: string;
    role: AccountRole;
    picName: string;
    refPrefix?: RecordPrefix;
    photoDataUrl?: string | null;
    active: boolean;
  }) => Promise<void>;
  onDeleteAccount: (accountId: string) => Promise<void>;
}

export function AdminAccountsView({
  accounts,
  roleConfigs,
  isPrimaryAdmin,
  onSaveAccount,
  onDeleteAccount,
}: AdminAccountsViewProps) {
  const orderedRoles = useMemo(() => getOrderedOperationalRoles(roleConfigs), [roleConfigs]);
  const accPrefix = getRoleRefPrefix('accounting', roleConfigs);

  const presetPrefixes = useMemo(() => {
    const list: Array<{ value: string; label: string }> = [];
    const seen = new Set<string>();
    const addPreset = (value: string, label: string) => {
      if (seen.has(value)) return;
      seen.add(value);
      list.push({ value, label });
    };
    addPreset(accPrefix, `${accPrefix} (${getRoleDisplayLabel('accounting', roleConfigs)})`);
    for (const r of orderedRoles) {
      addPreset(r.refPrefix, `${r.refPrefix} (${r.label})`);
    }
    return list;
  }, [accPrefix, orderedRoles, roleConfigs]);

  const previewYymm = useMemo(() => {
    try {
      return formatYymmFromIsoDate(todayIso());
    } catch {
      return '2611';
    }
  }, []);

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<AccountRole>('stock_accounting');
  const [refPrefix, setRefPrefix] = useState<RecordPrefix>(accPrefix);
  const [customPrefixMode, setCustomPrefixMode] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState<string>('');
  const [photoChanged, setPhotoChanged] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [active, setActive] = useState(true);
  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AccountProfile | null>(null);
  const photoFileRef = useRef<HTMLInputElement | null>(null);

  const normalizedRefPrefix = normalizeRecordPrefix(refPrefix);
  const isAccountingPrefixValid = role !== 'accounting' || isValidRecordPrefix(normalizedRefPrefix);

  const resetForm = () => {
    setEmail('');
    setName('');
    setRole('stock_accounting');
    setRefPrefix(accPrefix);
    setCustomPrefixMode(false);
    setPhotoDataUrl('');
    setPhotoChanged(false);
    setPhotoError(null);
    setActive(true);
    setEditingEmail(null);
  };

  const handlePhotoFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      const compressed = await compressProfilePhotoFile(file);
      setPhotoDataUrl(compressed);
      setPhotoChanged(true);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Gagal memproses foto profil.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim().toUpperCase();
    if (!cleanEmail || !cleanName) return;
    const effectiveRole: AccountRole =
      cleanEmail === BOOTSTRAPPED_ADMIN_EMAIL ? 'admin' : role;
    if (effectiveRole === 'admin' && !isPrimaryAdmin) return;
    if (effectiveRole === 'accounting' && !isValidRecordPrefix(normalizedRefPrefix)) {
      setFeedback(
        'Prefix Kode Ref harus 2–6 karakter huruf kapital/angka dan diawali huruf (contoh: ACC, SA, GL, FIN).'
      );
      return;
    }

    setBusy(true);
    try {
      await onSaveAccount({
        email: cleanEmail,
        name: cleanName,
        role: effectiveRole,
        picName: effectiveRole === 'admin' ? '' : cleanName,
        ...(effectiveRole === 'accounting' ? { refPrefix: normalizedRefPrefix } : {}),
        ...(photoChanged || !editingEmail
          ? { photoDataUrl: photoDataUrl || null }
          : {}),
        active: cleanEmail === BOOTSTRAPPED_ADMIN_EMAIL ? true : active,
      });
      setFeedback(
        editingEmail
          ? `User ${cleanName} (${cleanEmail}) berhasil diperbarui.`
          : `User ${cleanName} (${cleanEmail}) berhasil didaftarkan dan siap dipilih di Pengaturan PIC ke Outlet.`
      );
      resetForm();
    } finally {
      setBusy(false);
    }
  };

  const handleStartEdit = (acc: AccountProfile) => {
    if (!isPrimaryAdmin && acc.role === 'admin') return;
    const resolvedPrefix = acc.refPrefix || accPrefix;
    const matchesPreset = presetPrefixes.some((p) => p.value === resolvedPrefix);
    setEditingEmail(acc.email);
    setEmail(acc.email);
    setName((acc.name || acc.picName || '').toUpperCase());
    setRole(acc.role);
    setRefPrefix(resolvedPrefix);
    setCustomPrefixMode(acc.role === 'accounting' && !matchesPreset);
    setPhotoDataUrl(acc.photoDataUrl || '');
    setPhotoChanged(false);
    setPhotoError(null);
    setActive(acc.active);
    setFeedback(null);
  };

  const handleToggleActive = async (acc: AccountProfile) => {
    if (acc.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) return;
    if (!isPrimaryAdmin && acc.role === 'admin') return;
    const cleanName = (acc.name || acc.picName || '').trim().toUpperCase();
    setBusy(true);
    try {
      await onSaveAccount({
        email: acc.email,
        name: cleanName,
        role: acc.role,
        picName: acc.role === 'admin' ? '' : (acc.picName || cleanName).trim().toUpperCase(),
        ...(acc.role === 'accounting' && acc.refPrefix ? { refPrefix: acc.refPrefix } : {}),
        active: !acc.active,
      });
      setFeedback(
        `Status user ${acc.name} (${acc.email}) diubah menjadi ${!acc.active ? 'Aktif' : 'Nonaktif'}.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleQuickRoleChange = async (acc: AccountProfile, nextRole: AccountRole) => {
    if (acc.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) return;
    if (nextRole === acc.role) return;
    if (!isPrimaryAdmin && (acc.role === 'admin' || nextRole === 'admin')) return;
    const cleanName = (acc.name || acc.picName || '').trim().toUpperCase();
    setBusy(true);
    try {
      await onSaveAccount({
        email: acc.email,
        name: cleanName,
        role: nextRole,
        picName: nextRole === 'admin' ? '' : (acc.picName || cleanName).trim().toUpperCase(),
        ...(nextRole === 'accounting' ? { refPrefix: acc.refPrefix || accPrefix } : {}),
        active: acc.active,
      });
      setFeedback(
        `Role user ${acc.name} (${acc.email}) diubah menjadi ${getRoleDisplayLabel(nextRole, roleConfigs)}.`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Add / Edit Account Form */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {editingEmail ? `Edit User (${editingEmail})` : 'Daftarkan User Baru'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Daftarkan alamat Gmail ke Nama / Username dan Role. User aktif yang terdaftar di sini otomatis muncul pada dropdown Nama PIC di menu 5. Pengaturan PIC ke Outlet.
            </p>
          </div>
          {editingEmail && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-slate-500 underline hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              Batal Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
          <div className={role === 'accounting' ? 'lg:col-span-3' : 'lg:col-span-4'}>
            <label
              htmlFor="acc-email"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Email Google (Gmail)
            </label>
            <input
              id="acc-email"
              type="email"
              required
              disabled={Boolean(editingEmail)}
              value={email}
              onChange={(e) => {
                const nextEmail = e.target.value;
                setEmail(nextEmail);
                if (nextEmail.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) {
                  setRole('admin');
                  setActive(true);
                }
              }}
              placeholder="nama@gmail.com"
              className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 disabled:opacity-60 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="acc-name"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Nama / Username
            </label>
            <input
              id="acc-name"
              type="text"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              placeholder="CONTOH: PETER / CHARLES"
              className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div className={role === 'accounting' ? 'lg:col-span-2' : 'lg:col-span-3'}>
            <label
              htmlFor="acc-role"
              className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Role / Divisi
            </label>
            <select
              id="acc-role"
              value={email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL ? 'admin' : role}
              disabled={
                editingEmail?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL ||
                email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
              }
              onChange={(e) => {
                const nextRole = e.target.value as AccountRole;
                setRole(nextRole);
                if (nextRole === 'accounting' && !isValidRecordPrefix(refPrefix)) {
                  setRefPrefix(accPrefix);
                  setCustomPrefixMode(false);
                }
              }}
              className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900 disabled:opacity-60 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {orderedRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
              {isPrimaryAdmin && <option value="admin">Admin</option>}
            </select>
          </div>

          {role === 'accounting' && (
            <div className="lg:col-span-2">
              <label
                htmlFor="acc-prefix"
                className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Prefix Kode Ref
              </label>
              <select
                id="acc-prefix"
                value={
                  customPrefixMode
                    ? '__CUSTOM__'
                    : presetPrefixes.some((p) => p.value === normalizedRefPrefix)
                      ? normalizedRefPrefix
                      : '__CUSTOM__'
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__CUSTOM__') {
                    setCustomPrefixMode(true);
                  } else {
                    setCustomPrefixMode(false);
                    setRefPrefix(val);
                  }
                }}
                className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {presetPrefixes.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
                <option value="__CUSTOM__">Kustom (Ketik Sendiri)...</option>
              </select>
              {customPrefixMode && (
                <div className="mt-1.5 space-y-1">
                  <input
                    id="acc-prefix-custom"
                    type="text"
                    maxLength={6}
                    value={refPrefix}
                    onChange={(e) => setRefPrefix(normalizeRecordPrefix(e.target.value))}
                    placeholder="CONTOH: FIN"
                    className="min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <p
                    className={`text-[11px] ${
                      isAccountingPrefixValid
                        ? 'text-slate-500 dark:text-slate-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {isAccountingPrefixValid
                      ? `Contoh: ${normalizedRefPrefix}${previewYymm}0001`
                      : '2–6 huruf/angka, diawali huruf.'}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="flex items-end lg:col-span-2">
            <button
              type="submit"
              disabled={busy || photoBusy || !email.trim() || !name.trim() || !isAccountingPrefixValid}
              className="flex min-h-[42px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>{editingEmail ? 'Simpan' : 'Tambah User'}</span>
            </button>
          </div>

          <div className="sm:col-span-2 lg:col-span-12">
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
              {photoDataUrl ? (
                <img
                  src={photoDataUrl}
                  alt="Preview foto profil"
                  className="h-11 w-11 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-xs font-bold text-blue-700 dark:border-blue-900 dark:bg-blue-950/70 dark:text-blue-300"
                >
                  {getProfileInitials(name, email)}
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Foto Profil User (Tampil di Kiri Atas)
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Hanya Admin yang dapat mengubah foto profil user. Format PNG/JPG/WEBP, otomatis dikompresi persegi.
                </p>
                {photoError && (
                  <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                    {photoError}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={photoFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handlePhotoFileSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busy || photoBusy}
                  onClick={() => photoFileRef.current?.click()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{photoBusy ? 'Memproses...' : photoDataUrl ? 'Ganti Foto' : 'Pilih Foto'}</span>
                </button>
                {photoDataUrl && (
                  <button
                    type="button"
                    disabled={busy || photoBusy}
                    onClick={() => {
                      setPhotoDataUrl('');
                      setPhotoChanged(true);
                      setPhotoError(null);
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:border-red-900/60 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Hapus Foto</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>
      </section>

      {/* Accounts Table */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Daftar User Terdaftar ({accounts.length})
          </h3>
          {isPrimaryAdmin && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Ubah dropdown Role untuk mengatur divisi atau mengangkat role Admin
            </span>
          )}
        </div>

        {accounts.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Belum ada user terdaftar.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <th className="px-5 py-3">Nama / Username</th>
                  <th className="px-4 py-3">Email Google</th>
                  <th className="px-4 py-3">Role / Divisi</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {accounts.map((acc) => {
                  const isOwner = acc.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
                  const canModifyRow = !isOwner && (isPrimaryAdmin || acc.role !== 'admin');
                  return (
                    <tr
                      key={acc.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                    >
                      <td className="px-5 py-3.5 font-semibold text-slate-900 dark:text-slate-100">
                        <div className="flex items-center gap-2.5">
                          {acc.photoDataUrl ? (
                            <img
                              src={acc.photoDataUrl}
                              alt={`Foto profil ${acc.name}`}
                              className="h-8 w-8 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                            />
                          ) : (
                            <div
                              aria-hidden="true"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-[11px] font-bold text-blue-700 dark:border-blue-900 dark:bg-blue-950/70 dark:text-blue-300"
                            >
                              {getProfileInitials(acc.name, acc.email)}
                            </div>
                          )}
                          <span>{acc.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                        {acc.email}
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                        <div className="flex flex-wrap items-center gap-2">
                          {isOwner ? (
                            <span className="font-semibold text-blue-700 dark:text-blue-400">
                              Admin Utama
                            </span>
                          ) : canModifyRow ? (
                            <select
                              aria-label={`Ubah role ${acc.email}`}
                              disabled={busy}
                              value={acc.role}
                              onChange={(e) =>
                                handleQuickRoleChange(acc, e.target.value as AccountRole)
                              }
                              className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                            >
                              {orderedRoles.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.label}
                                </option>
                              ))}
                              {isPrimaryAdmin && <option value="admin">Admin</option>}
                            </select>
                          ) : (
                            <span>{getRoleDisplayLabel(acc.role, roleConfigs)}</span>
                          )}
                          {acc.role !== 'admin' && (
                            <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              Ref:{' '}
                              {acc.role === 'accounting' && acc.refPrefix
                                ? acc.refPrefix
                                : getRoleRefPrefix(acc.role, roleConfigs)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          disabled={!canModifyRow || busy}
                          onClick={() => handleToggleActive(acc)}
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold disabled:cursor-default ${
                            acc.active
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {acc.active ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>AKTIF</span>
                            </>
                          ) : (
                            <>
                              <XCircle className="h-3.5 w-3.5" />
                              <span>NONAKTIF</span>
                            </>
                          )}
                        </button>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {(isOwner || canModifyRow) && (
                            <button
                              type="button"
                              onClick={() => handleStartEdit(acc)}
                              aria-label={`Edit akun ${acc.email}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                          )}
                          {canModifyRow && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(acc)}
                              aria-label={`Hapus akun ${acc.email}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title={`Hapus user ${pendingDelete?.name || pendingDelete?.email}?`}
        description="Pengguna ini tidak akan lagi dapat masuk ke aplikasi setelah akunnya dihapus."
        confirmLabel="Ya, Hapus User"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (pendingDelete) {
            await onDeleteAccount(pendingDelete.id);
            setFeedback(`User ${pendingDelete.name} (${pendingDelete.email}) telah dihapus.`);
            setPendingDelete(null);
          }
        }}
      />
    </div>
  );
}
