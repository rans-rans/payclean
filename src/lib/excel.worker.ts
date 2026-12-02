// Decodes spreadsheet files off the main thread. SheetJS is only loaded here, not in the page bundle.
import * as XLSX from 'xlsx';
import { isBlank, type Cell, type RawSheet } from './excel';

function toCell(v: unknown): Cell {
  if (v == null) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  return String(v);
}

function readGrids(buffer: ArrayBuffer): RawSheet[] {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true, dense: true });
  const out: RawSheet[] = [];
  wb.SheetNames.forEach((name, i) => {
    const raw = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
    const grid: Cell[][] = raw.map((r) => {
      const row = r.map(toCell);
      while (row.length && isBlank(row[row.length - 1])) row.pop();
      return row;
    });
    if (grid.some((r) => r.length)) out.push({ name, hidden: !!wb.Workbook?.Sheets?.[i]?.Hidden, grid });
  });
  return out;
}

self.onmessage = (e: MessageEvent<ArrayBuffer>) => {
  try {
    self.postMessage({ ok: true, sheets: readGrids(e.data) });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
