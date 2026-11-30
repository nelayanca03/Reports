import { VisitEntry } from '../../types/outlet';

export const VISIT_TIME_SLOTS: string[] = Array.from({ length: 23 }, (_, i) => {
  const totalMinutes = 8 * 60 + i * 30;
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
});

export const HALF_HOUR_SLOTS: string[] = VISIT_TIME_SLOTS;

export function isValidVisitTimeSlot(value: string): boolean {
  return VISIT_TIME_SLOTS.includes((value || '').trim());
}

/**
 * Determines whether two visit time ranges for the same PIC on the same day overlap or reuse
 * the same start time. Back-to-back visits (e.g. 09:00-10:00 followed by 10:00-11:00) do NOT conflict.
 */
export function doVisitIntervalsConflict(
  a: { f: string; t: string },
  b: { f: string; t: string }
): boolean {
  const aFrom = (a.f || '').trim();
  const bFrom = (b.f || '').trim();
  if (!isValidVisitTimeSlot(aFrom) || !isValidVisitTimeSlot(bFrom)) return false;
  if (aFrom === bFrom) return true;

  const aToRaw = (a.t || '').trim();
  const bToRaw = (b.t || '').trim();
  const aTo = isValidVisitTimeSlot(aToRaw) && aToRaw >= aFrom ? aToRaw : '';
  const bTo = isValidVisitTimeSlot(bToRaw) && bToRaw >= bFrom ? bToRaw : '';

  const aHasSpan = Boolean(aTo && aTo > aFrom);
  const bHasSpan = Boolean(bTo && bTo > bFrom);

  if (aHasSpan && bHasSpan) {
    return aFrom < bTo && bFrom < aTo;
  }
  if (aHasSpan && !bHasSpan) {
    return bFrom >= aFrom && bFrom < aTo;
  }
  if (!aHasSpan && bHasSpan) {
    return aFrom >= bFrom && aFrom < bTo;
  }
  return false;
}

/**
 * Checks if a candidate "Dari jam" slot is locked by any other visit of the same PIC on the same day.
 */
export function isVisitFromSlotLocked(
  slot: string,
  otherEntries: Array<{ f: string; t: string }>
): boolean {
  const cleanSlot = (slot || '').trim();
  if (!isValidVisitTimeSlot(cleanSlot)) return false;
  return otherEntries.some((other) => {
    const oFrom = (other.f || '').trim();
    if (!isValidVisitTimeSlot(oFrom)) return false;
    if (cleanSlot === oFrom) return true;
    const oTo = (other.t || '').trim();
    if (isValidVisitTimeSlot(oTo) && oTo > oFrom) {
      return cleanSlot >= oFrom && cleanSlot < oTo;
    }
    return false;
  });
}

/**
 * Checks if a candidate "Ke jam" slot for a row starting at `rowFrom` would conflict with any other visit.
 */
export function isVisitToSlotLocked(
  slot: string,
  rowFrom: string,
  otherEntries: Array<{ f: string; t: string }>
): boolean {
  const cleanFrom = (rowFrom || '').trim();
  const cleanTo = (slot || '').trim();
  if (!isValidVisitTimeSlot(cleanFrom) || !isValidVisitTimeSlot(cleanTo)) return false;
  if (cleanTo < cleanFrom) return true;
  return otherEntries.some((other) =>
    doVisitIntervalsConflict({ f: cleanFrom, t: cleanTo }, other)
  );
}

/**
 * Returns the set of row IDs in `entries` that conflict in time with another row in `entries`
 * or with any external visit entry (e.g., an active calendar assign visit on the same day).
 */
export function findConflictingVisitRowIds(
  entries: VisitEntry[],
  externalEntries: VisitEntry[] = []
): Set<string> {
  const conflicts = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const rowA = entries[i];
    if (!isValidVisitTimeSlot(rowA.f)) continue;
    for (let j = i + 1; j < entries.length; j++) {
      const rowB = entries[j];
      if (!isValidVisitTimeSlot(rowB.f)) continue;
      if (doVisitIntervalsConflict(rowA, rowB)) {
        conflicts.add(rowA.id);
        conflicts.add(rowB.id);
      }
    }
    for (const ext of externalEntries) {
      if (!isValidVisitTimeSlot(ext.f)) continue;
      if (doVisitIntervalsConflict(rowA, ext)) {
        conflicts.add(rowA.id);
        break;
      }
    }
  }
  return conflicts;
}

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
