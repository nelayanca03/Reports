export const HALF_HOUR_SLOTS: string[] = Array.from({ length: 48 }, (_, i) => {
  const hh = String(Math.floor(i / 2)).padStart(2, '0');
  const mm = i % 2 === 0 ? '00' : '30';
  return `${hh}:${mm}`;
});

export const VISIT_REASON_OPTIONS = [
  'STOCK OPNAME',
  'PENGECEKKAN ASSET',
  'PENGECEKKAN DISCREPANCY',
  'PENGECEKKAN INVENTORY',
  'MEETING',
] as const;

export const CUSTOM_REASON_VALUE = '__custom__';

export function parseVisitNote(
  rawNote: string,
  isCustomActive?: boolean
): { category: string; customText: string } {
  if (isCustomActive) {
    return { category: CUSTOM_REASON_VALUE, customText: rawNote };
  }
  if (!rawNote) {
    return { category: '', customText: '' };
  }
  const upperRaw = rawNote.toUpperCase();
  for (const opt of VISIT_REASON_OPTIONS) {
    if (upperRaw === opt) {
      return { category: opt, customText: '' };
    }
    if (upperRaw.startsWith(`${opt} — `)) {
      return { category: opt, customText: rawNote.slice(opt.length + 3) };
    }
  }
  return { category: CUSTOM_REASON_VALUE, customText: rawNote };
}

export function composeVisitNote(category: string, customText: string): string {
  const upperCustom = customText.toUpperCase();
  if (!category || category === CUSTOM_REASON_VALUE) {
    return upperCustom.slice(0, 100);
  }
  const upperCategory = category.toUpperCase();
  if (upperCustom.trim()) {
    return `${upperCategory} — ${upperCustom}`.slice(0, 100);
  }
  return upperCategory.slice(0, 100);
}

export function makeVisitRowId(): string {
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}
