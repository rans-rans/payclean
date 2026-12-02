
export type Cell = string | number | boolean | null;

export interface Column {
  index: number;
  name: string;
  letter: string;
  sample: string;
}

export interface SheetData {
  name: string;
  hidden: boolean;
  grid: Cell[][];
  headerRow: number; // 0-based index into grid
  columns: Column[];
  rows: Cell[][]; // data rows only (blank, total and repeated-header rows removed)
}

export interface Workbook {
  fileName: string;
  sizeBytes: number;
  sheets: SheetData[];
  best: number; // index of the sheet most likely to hold the payroll
}

export const ACCEPTED_EXTENSIONS = '.xlsx,.xls,.xlsm,.xlsb,.ods,.csv';

const KEYWORDS =
  /name|staff|employee|emp\b|id\b|no\.?$|basic|salary|allow|tax|paye|net|gross|ssnit|ssf|tier|pension|deduct|pay|account|branch|grade|loan|relief|emolument/i;

export function isBlank(c: Cell): boolean {
  if (c == null) return true;
  if (typeof c === 'string') return /^[\s\-–—]*$/.test(c);
  return false;
}

export function cellText(c: Cell): string {
  if (c == null) return '';
  if (typeof c === 'number') return Number.isInteger(c) ? String(c) : String(+c.toFixed(6));
  return String(c).replace(/\s+/g, ' ').trim();
}

/** Spreadsheet column letter for a 0-based index: 0 → A, 25 → Z, 26 → AA. */
function letter(i: number) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function headerScore(row: Cell[]): number {
  let s = 0;
  for (const c of row) {
    if (typeof c !== 'string' || isBlank(c)) continue;
    const t = c.trim();
    if (t.length > 60 || /^-?[\d,.\s]+$/.test(t)) continue;
    s += 1;
    if (KEYWORDS.test(t)) s += 2;
    if (/^(grand\s*)?total\b/i.test(t)) s -= 3;
  }
  return s;
}

/** Picks the row (within the first 30) that looks most like a header row. */
export function detectHeaderRow(grid: Cell[][]): number {
  let best = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < Math.min(30, grid.length); i++) {
    const s = headerScore(grid[i]);
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  }
  return best;
}

const TOTAL_RE = /^(grand\s*)?(sub-?)?totals?\b|\btotal\b.*\bemployees?\b/i;

/** Builds columns and data rows for a sheet given a header row. */
export function buildSheet(name: string, hidden: boolean, grid: Cell[][], headerRow: number): SheetData {
  const header = grid[headerRow] ?? [];
  const body = grid.slice(headerRow + 1);
  const width = Math.max(header.length, ...body.slice(0, 2000).map((r) => r.length), 0);

  // Data rows: reasonably filled (vs. a typical row), not a total row, not a repeated header.
  const headerTexts = new Set(header.filter((c) => !isBlank(c)).map((c) => cellText(c).toLowerCase()));
  // Zeros don't count: template rows are often pre-filled with 0s and a serial number.
  const fill = (r: Cell[]) => r.reduce<number>((n, c) => n + (isBlank(c) || c === 0 ? 0 : 1), 0);
  const hasText = (r: Cell[]) => r.some((c) => typeof c === 'string' && !isBlank(c) && !/^\s*-?[\d,.]+\s*$/.test(c));
  const fills = body.map(fill).filter((n) => n >= 2).sort((x, y) => x - y);
  const median = fills.length ? fills[Math.floor(fills.length / 2)] : 2;
  const minFill = Math.max(2, Math.floor(median * 0.35));
  const rows = body.filter((r) => {
    if (fill(r) < minFill || !hasText(r)) return false;
    const filled = r.filter((c) => !isBlank(c));
    if (r.slice(0, 5).some((c) => typeof c === 'string' && TOTAL_RE.test(c.trim()))) return false;
    const same = filled.filter((c) => headerTexts.has(cellText(c).toLowerCase())).length;
    return same < filled.length / 2;
  });

  const columns: Column[] = [];
  const used = new Map<string, number>();
  for (let c = 0; c < width; c++) {
    let colName = cellText(header[c] ?? null);
    const values = rows.map((r) => r[c] ?? null).filter((v) => !isBlank(v));
    if (!colName) {
      // Keep unlabeled columns only if they are substantially populated.
      if (rows.length === 0 || values.length / rows.length < 0.3) continue;
      colName = `Column ${letter(c)}`;
    }
    const n = used.get(colName.toLowerCase()) ?? 0;
    used.set(colName.toLowerCase(), n + 1);
    if (n > 0) colName = `${colName} (col ${letter(c)})`;
    columns.push({ index: c, name: colName, letter: letter(c), sample: values.slice(0, 3).map(cellText).join(' | ') });
  }

  return { name, hidden, grid, headerRow, columns, rows };
}

function sheetScore(s: SheetData): number {
  const kw = s.columns.filter((c) => KEYWORDS.test(c.name)).length;
  return s.rows.length * Math.min(s.columns.length, 25) * (1 + kw / 5) * (s.hidden ? 0.1 : 1);
}

export interface RawSheet {
  name: string;
  hidden: boolean;
  grid: Cell[][];
}

export function prepareWorkbook(fileName: string, sizeBytes: number, raw: RawSheet[]): Workbook {
  const sheets = raw.map((r) => buildSheet(r.name, r.hidden, r.grid, detectHeaderRow(r.grid)));
  if (sheets.length === 0) throw new Error(`"${fileName}" has no readable data.`);
  let best = 0;
  sheets.forEach((s, i) => {
    if (sheetScore(s) > sheetScore(sheets[best])) best = i;
  });
  return { fileName, sizeBytes, sheets, best };
}

/** Reads a file in a Web Worker (which holds the SheetJS parser) so the page stays responsive and loads fast. */
export function parseWorkbookInWorker(file: File): Promise<Workbook> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./excel.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ ok: boolean; sheets?: RawSheet[]; error?: string }>) => {
      worker.terminate();
      if (e.data.ok) {
        try {
          resolve(prepareWorkbook(file.name, file.size, e.data.sheets!));
        } catch (err) {
          reject(err);
        }
      } else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'Could not read the file.'));
    };
    file.arrayBuffer().then((buf) => worker.postMessage(buf, [buf]), reject);
  });
}
