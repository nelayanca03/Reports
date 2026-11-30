import { Check, Plus, RotateCcw, Save, ShieldCheck, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../../firebase';
import {
  AccountProfile,
  LeaveApprovalFlowConfig,
  OperationalRoleId,
  RoleConfig,
} from '../../types/outlet';
import {
  DEFAULT_LEAVE_APPROVER_EMAILS,
  DEFAULT_LEAVE_APPROVER_NAMES,
  getRoleDisplayLabel,
} from '../../utils/outletLogic';

interface AdminLeaveApprovalFlowSectionProps {
  accounts: AccountProfile[];
  approvalFlow: LeaveApprovalFlowConfig | null;
  roleConfigs?: Record<OperationalRoleId, RoleConfig>;
  busy: boolean;
  onSaveApprovalFlow: (input: {
    approverEmails: string[];
    approverNames: string[];
  }) => Promise<void>;
  onFeedback: (message: string) => void;
}

export function AdminLeaveApprovalFlowSection({
  accounts,
  approvalFlow,
  roleConfigs,
  busy,
  onSaveApprovalFlow,
  onFeedback,
}: AdminLeaveApprovalFlowSectionProps) {
  const persistedEmails =
    approvalFlow && approvalFlow.approverEmails.length > 0
      ? approvalFlow.approverEmails
      : DEFAULT_LEAVE_APPROVER_EMAILS;
  const persistedNames = approvalFlow ? approvalFlow.approverNames : DEFAULT_LEAVE_APPROVER_NAMES;

  const [draftEmails, setDraftEmails] = useState<string[] | null>(null);
  const [draftNames, setDraftNames] = useState<string[] | null>(null);
  const [newNameRule, setNewNameRule] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const selectedEmails = draftEmails ?? persistedEmails;
  const approverNames = draftNames ?? persistedNames;

  const activeAccounts = accounts.filter((a) => a.active);

  const toggleEmail = (email: string) => {
    const clean = email.trim().toLowerCase();
    setDraftEmails((prev) => {
      const current = prev ?? persistedEmails;
      return current.includes(clean)
        ? current.filter((e) => e !== clean)
        : [...current, clean].sort();
    });
  };

  const handleAddNameRule = (e: FormEvent) => {
    e.preventDefault();
    const clean = newNameRule.trim().toUpperCase().slice(0, 80);
    if (!clean) return;
    if (!approverNames.includes(clean)) {
      setDraftNames((prev) => [...(prev ?? persistedNames), clean].sort());
    }
    setNewNameRule('');
  };

  const handleAddManualEmail = (e: FormEvent) => {
    e.preventDefault();
    const clean = manualEmail.trim().toLowerCase().slice(0, 120);
    if (!clean || !clean.includes('@')) return;
    if (!selectedEmails.includes(clean)) {
      setDraftEmails((prev) => [...(prev ?? persistedEmails), clean].sort());
    }
    setManualEmail('');
  };

  const handleResetDefault = () => {
    const carinaEmails = activeAccounts
      .filter((a) => {
        const em = a.email.toLowerCase();
        const nm = a.name.toUpperCase();
        const pn = (a.picName || '').toUpperCase();
        return nm.includes('CARINA') || pn.includes('CARINA') || em.startsWith('carina');
      })
      .map((a) => a.email.toLowerCase());
    setDraftEmails(Array.from(new Set([BOOTSTRAPPED_ADMIN_EMAIL, ...carinaEmails])).sort());
    setDraftNames([...DEFAULT_LEAVE_APPROVER_NAMES]);
  };

  const handleSave = async () => {
    if (selectedEmails.length === 0 && approverNames.length === 0) {
      onFeedback('MINIMAL HARUS ADA 1 USER ATAU NAMA APPROVER CUTI.');
      return;
    }
    setSaving(true);
    try {
      await onSaveApprovalFlow({
        approverEmails: selectedEmails,
        approverNames,
      });
      setDraftEmails(null);
      setDraftNames(null);
      onFeedback('PENGATURAN APPROVAL FLOW CUTI/OFF BERHASIL DISIMPAN.');
    } finally {
      setSaving(false);
    }
  };

  const isDisabled = busy || saving;

  return (
    <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400">
            <ShieldCheck className="h-4.5 w-4.5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Approval Flow User · Cuti / Off
            </h3>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Tentukan user mana saja yang berwenang menyetujui atau menolak pengajuan Cuti/Off. Pengajuan cuti baru akan tampil di Kalender semua user dan mengurangi hari efektif KPI hanya setelah disetujui oleh salah satu approver di bawah ini.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isDisabled}
            onClick={handleResetDefault}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Default (CARINA &amp; Owner)</span>
          </button>
          <button
            type="button"
            disabled={isDisabled}
            onClick={handleSave}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Approval Flow'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
        {/* Left: Pick from Registered Active Users */}
        <div className="p-5 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pilih User Approver ({selectedEmails.length} email dipilih)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Centang akun aktif yang diberi wewenang menyetujui pengajuan Cuti/Off.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
            {activeAccounts.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada akun aktif terdaftar.
              </div>
            ) : (
              activeAccounts.map((acc) => {
                const emailLower = acc.email.toLowerCase();
                const isCheckedByEmail = selectedEmails.includes(emailLower);
                const picUpper = (acc.picName || '').trim().toUpperCase();
                const nameUpper = (acc.name || '').trim().toUpperCase();
                const matchedByName = approverNames.some(
                  (rule) =>
                    (picUpper && picUpper === rule) ||
                    (nameUpper && (nameUpper === rule || nameUpper.includes(rule))) ||
                    emailLower.split('@')[0].toUpperCase().startsWith(rule)
                );
                return (
                  <label
                    key={acc.id}
                    className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isCheckedByEmail}
                        disabled={isDisabled}
                        onChange={() => toggleEmail(emailLower)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {acc.name}
                          {acc.picName && acc.picName.toUpperCase() !== acc.name.toUpperCase()
                            ? ` (${acc.picName})`
                            : ''}
                        </div>
                        <div className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                          {acc.email} · {getRoleDisplayLabel(acc.role, roleConfigs)}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      {isCheckedByEmail || matchedByName ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                          <Check className="h-3.5 w-3.5" />
                          <span>Approver</span>
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">User biasa</span>
                      )}
                    </div>
                  </label>
                );
              })
            )}
          </div>

          <form onSubmit={handleAddManualEmail} className="mt-4 flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1">
              <label
                htmlFor="manual-approver-email"
                className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Tambah Email Approver Manual
              </label>
              <input
                id="manual-approver-email"
                type="email"
                value={manualEmail}
                onChange={(e) => setManualEmail(e.target.value)}
                placeholder="approver@gmail.com"
                className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={isDisabled || !manualEmail.trim()}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Tambah Email</span>
            </button>
          </form>

          {selectedEmails.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {selectedEmails.map((em) => (
                <span
                  key={em}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <span>{em}</span>
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => toggleEmail(em)}
                    aria-label={`Hapus approver ${em}`}
                    className="text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Right: Name / PIC Approver Rules */}
        <div className="p-5 lg:col-span-5">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Aturan Berdasarkan Nama / PIC ({approverNames.length})
          </h4>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            User aktif yang Nama atau PIC-nya cocok dengan daftar ini (contoh: CARINA) otomatis memiliki hak approve Cuti/Off meskipun alamat emailnya berubah.
          </p>

          <form onSubmit={handleAddNameRule} className="mt-4 flex items-end gap-2">
            <div className="flex-1">
              <label
                htmlFor="approver-name-rule"
                className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400"
              >
                Nama / PIC Approver
              </label>
              <input
                id="approver-name-rule"
                type="text"
                maxLength={80}
                value={newNameRule}
                onChange={(e) => setNewNameRule(e.target.value.toUpperCase())}
                placeholder="CONTOH: CARINA"
                className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium uppercase text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={isDisabled || !newNameRule.trim()}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Tambah</span>
            </button>
          </form>

          <div className="mt-3 space-y-2">
            {approverNames.length === 0 ? (
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Belum ada aturan nama. Hanya email yang dicentang di kiri yang dapat menyetujui cuti.
              </p>
            ) : (
              approverNames.map((nameRule) => (
                <div
                  key={nameRule}
                  className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <span>{nameRule}</span>
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() =>
                      setDraftNames((prev) =>
                        (prev ?? persistedNames).filter((n) => n !== nameRule)
                      )
                    }
                    aria-label={`Hapus aturan nama ${nameRule}`}
                    className="text-slate-400 transition-colors hover:text-red-600 dark:hover:text-red-400"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
