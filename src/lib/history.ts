// Reports kept in this browser (localStorage) so they can be re-opened in the Report viewer.

export interface SavedReport {
  id: string;
  title: string;
  source: 'generated' | 'imported';
  savedAt: string; // ISO date
  md: string;
}

const KEY = 'payclean.history';
const MAX_ITEMS = 30;

export function titleOf(md: string, fallback: string): string {
  const h = md.match(/^\s{0,3}#{1,2}\s+(.+?)\s*#*\s*$/m);
  // Strip bold/italic/code markers but keep underscores inside words (e.g. file names).
  return (h?.[1] ?? fallback).replace(/[*`]/g, '').replace(/(^|\s)_+|_+(\s|$)/g, '$1$2').trim() || fallback;
}

export function listReports(): SavedReport[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function write(list: SavedReport[]): SavedReport[] {
  // Drop the oldest entries until it fits in the browser's storage quota.
  let items = list.slice(0, MAX_ITEMS);
  while (items.length) {
    try {
      localStorage.setItem(KEY, JSON.stringify(items));
      return items;
    } catch {
      items = items.slice(0, -1);
    }
  }
  try { localStorage.removeItem(KEY); } catch {}
  return [];
}

/** Saves a report (newest first). Re-saving identical content just moves it to the top. */
export function saveReport(md: string, source: SavedReport['source'], fallbackTitle: string): SavedReport {
  const item: SavedReport = {
    id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: titleOf(md, fallbackTitle),
    source,
    savedAt: new Date().toISOString(),
    md,
  };
  write([item, ...listReports().filter((r) => r.md !== md)]);
  return item;
}

export function deleteReport(id: string): SavedReport[] {
  return write(listReports().filter((r) => r.id !== id));
}

export function clearReports(): void {
  try { localStorage.removeItem(KEY); } catch {}
}
