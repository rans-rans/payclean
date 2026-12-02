import { cellText, isBlank, type Cell, type SheetData } from './excel';
import type { FieldMap, Term } from './mapping';

export interface CompareOptions {
  tolerance: number; // amounts differing by <= this are treated as equal (rounding)
  blankAsZero: boolean; // treat empty amount cells as 0
  nameThreshold: number; // 0..1 similarity needed to match people by name
  flagNameOrder: boolean; // report names that only differ in word order
}

export const DEFAULT_OPTIONS: CompareOptions = {
  tolerance: 0.05,
  blankAsZero: true,
  nameThreshold: 0.85,
  flagNameOrder: false,
};

export interface Person {
  side: 'A' | 'B';
  row: Cell[];
  rowNo: number; // 1-based position among data rows
  id: string;
  name: string;
}

export type MatchMethod = 'id' | 'identifier' | 'name';

export interface Pair {
  a: Person;
  b: Person;
  method: MatchMethod;
  via?: string; // which identifier / similarity
  confidence: number;
}

export interface Difference {
  field: string;
  kind: FieldMap['kind'];
  pair: Pair;
  a: string;
  b: string;
  aNum?: number | null;
  bNum?: number | null;
  delta?: number;
  note?: string;
}

export interface CalcIssue {
  person: Person;
  gross: number;
  deductions: number;
  net: number;
  expected: number;
}

export interface Duplicate {
  side: 'A' | 'B';
  field: string;
  value: string;
  people: Person[];
}

export interface FieldTotal {
  field: string;
  totalA: number;
  totalB: number;
  matchedA: number;
  matchedB: number;
}

export interface CompareResult {
  fileA: string;
  fileB: string;
  sheetA: string;
  sheetB: string;
  countA: number;
  countB: number;
  pairs: Pair[];
  onlyA: Person[];
  onlyB: Person[];
  diffs: Difference[];
  ignoredRounding: number;
  calcIssues: CalcIssue[];
  duplicates: Duplicate[];
  totals: FieldTotal[];
  fields: FieldMap[];
  unmappedA: string[];
  unmappedB: string[];
  options: CompareOptions;
  nameField?: string;
  idField?: string;
}

// ---------- value helpers ----------

export function parseNum(c: Cell): number | null {
  if (c == null) return null;
  if (typeof c === 'number') return c;
  if (typeof c === 'boolean') return null;
  let s = c.trim();
  if (/^[\s\-–—]*$/.test(s)) return 0;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/GH[S₵]|₵|GHC|\$|€|£|,|\s/gi, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  const n = parseFloat(s);
  return neg ? -n : n;
}

const colIndex = (sheet: SheetData) => {
  const m = new Map<string, number>();
  for (const c of sheet.columns) m.set(c.name, c.index);
  return m;
};

function numValue(row: Cell[], terms: Term[], idx: Map<string, number>, blankAsZero: boolean) {
  let sum = 0;
  let any = false;
  let bad = false;
  for (const t of terms) {
    const c = row[idx.get(t.column) ?? -1] ?? null;
    if (c == null || (typeof c === 'string' && c.trim() === '')) continue;
    const n = parseNum(c);
    if (n == null || Number.isNaN(n)) {
      bad = true;
      continue;
    }
    any = true;
    sum += t.subtract ? -n : n;
  }
  if (bad && !any) return { num: NaN, blank: false };
  if (!any) return { num: blankAsZero ? 0 : null, blank: true };
  return { num: Math.round(sum * 100) / 100, blank: false };
}

function textValue(row: Cell[], terms: Term[], idx: Map<string, number>) {
  return terms
    .map((t) => row[idx.get(t.column) ?? -1] ?? null)
    .filter((c) => !isBlank(c))
    .map(cellText)
    .join(' ');
}

export const normId = (s: string) => s.toUpperCase().replace(/\s+/g, '').replace(/\.0+$/, '');
export const normIdent = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const normText = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[.,;:]+$/, '').trim();

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'rev', 'prof', 'hon', 'sir', 'madam', 'alhaji', 'hajia', 'nana']);
export function nameTokens(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z]+/)
    .filter((t) => t && !TITLES.has(t));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

const ratio = (a: string, b: string) => (a || b ? 1 - levenshtein(a, b) / Math.max(a.length, b.length) : 1);

/** 0..1 similarity of two person names, tolerant to word order, titles, missing middle names, typos. */
export function nameSimilarity(x: string, y: string): number {
  const a = nameTokens(x);
  const b = nameTokens(y);
  if (!a.length || !b.length) return 0;
  const sa = [...a].sort().join(' ');
  const sb = [...b].sort().join(' ');
  if (sa === sb) return 1;
  let score = ratio(sa, sb);
  // Each token of the shorter name finds its best partner in the longer one.
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const avg = short.reduce((s, t) => s + Math.max(...long.map((u) => ratio(t, u))), 0) / short.length;
  if (short.length >= 2) score = Math.max(score, avg * (0.9 + 0.1 * (short.length / long.length)));
  return Math.min(score, 0.999);
}

function describeNameChange(a: string, b: string, sim: number): string {
  if (!a || !b) return !a ? 'Missing in A' : 'Missing in B';
  if (sim === 1) return 'Word order only';
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  const setA = new Set(ta);
  const setB = new Set(tb);
  const pctTxt = `${Math.round(sim * 100)}% similar`;
  if (tb.every((t) => setA.has(t))) return `Name part removed in B: ${ta.filter((t) => !setB.has(t)).join(' ')}`;
  if (ta.every((t) => setB.has(t))) return `Name part added in B: ${tb.filter((t) => !setA.has(t)).join(' ')}`;
  if (sim >= 0.85) return `Spelling (${pctTxt})`;
  return `Different name (${pctTxt}) — check`;
}

// ---------- main ----------

export function compare(
  sheetA: SheetData,
  sheetB: SheetData,
  fields: FieldMap[],
  options: CompareOptions,
  meta: { fileA: string; fileB: string; unmappedA: string[]; unmappedB: string[] },
): CompareResult {
  const idxA = colIndex(sheetA);
  const idxB = colIndex(sheetB);
  const idField = fields.find((f) => f.kind === 'id');
  const nameField = fields.find((f) => f.kind === 'name');
  const identFields = fields.filter((f) => f.kind === 'identifier');
  if (!idField && !nameField && !identFields.length) {
    throw new Error('Map at least one Staff ID, Employee name or Identifier field so employees can be matched.');
  }

  const people = (sheet: SheetData, side: 'A' | 'B', idx: Map<string, number>): Person[] =>
    sheet.rows.map((row, i) => ({
      side,
      row,
      rowNo: i + 1,
      id: idField ? textValue(row, idField[side === 'A' ? 'a' : 'b'], idx) : '',
      name: nameField ? textValue(row, nameField[side === 'A' ? 'a' : 'b'], idx) : '',
    }));
  // Ignore rows that have neither an ID nor a name (stray notes, signatures, etc.)
  const keep = (p: Person) => !!(p.id || p.name) || (!idField && !nameField);
  const listA = people(sheetA, 'A', idxA).filter(keep);
  const listB = people(sheetB, 'B', idxB).filter(keep);

  const pairs: Pair[] = [];
  const freeA = new Set(listA);
  const freeB = new Set(listB);
  const link = (a: Person, b: Person, method: MatchMethod, confidence: number, via?: string) => {
    pairs.push({ a, b, method, confidence, via });
    freeA.delete(a);
    freeB.delete(b);
  };

  // 1. Staff ID
  if (idField) {
    const byId = new Map<string, Person[]>();
    for (const b of listB) if (b.id) byId.set(normId(b.id), [...(byId.get(normId(b.id)) ?? []), b]);
    for (const a of listA) {
      if (!a.id) continue;
      const cand = (byId.get(normId(a.id)) ?? []).find((b) => freeB.has(b));
      if (cand) link(a, cand, 'id', 1);
    }
  }

  // 2. Secondary identifiers (SSNIT no., Ghana card, account …)
  for (const f of identFields) {
    const byVal = new Map<string, Person>();
    for (const b of freeB) {
      const v = normIdent(textValue(b.row, f.b, idxB));
      if (v.length >= 5 && !byVal.has(v)) byVal.set(v, b);
    }
    for (const a of [...freeA]) {
      const v = normIdent(textValue(a.row, f.a, idxA));
      const b = v.length >= 5 ? byVal.get(v) : undefined;
      if (b && freeB.has(b)) link(a, b, 'identifier', 0.95, f.label);
    }
  }

  // 3. Fuzzy name (best mutual matches first)
  if (nameField) {
    const cands: { a: Person; b: Person; s: number }[] = [];
    for (const a of freeA)
      for (const b of freeB) {
        const s = nameSimilarity(a.name, b.name);
        if (s >= options.nameThreshold) cands.push({ a, b, s });
      }
    cands.sort((x, y) => y.s - x.s);
    for (const c of cands) if (freeA.has(c.a) && freeB.has(c.b)) link(c.a, c.b, 'name', c.s, `${Math.round(c.s * 100)}% name match`);
  }

  // ---- differences ----
  const diffs: Difference[] = [];
  let ignoredRounding = 0;
  for (const pair of pairs) {
    for (const f of fields) {
      if (f.kind === 'id') {
        if (pair.method !== 'id' && normId(pair.a.id) !== normId(pair.b.id)) {
          diffs.push({ field: f.label, kind: f.kind, pair, a: pair.a.id || '(blank)', b: pair.b.id || '(blank)', note: 'Staff ID differs' });
        }
        continue;
      }
      if (f.kind === 'number') {
        const va = numValue(pair.a.row, f.a, idxA, options.blankAsZero);
        const vb = numValue(pair.b.row, f.b, idxB, options.blankAsZero);
        const an = va.num;
        const bn = vb.num;
        if (an == null && bn == null) continue;
        if (an == null || bn == null || Number.isNaN(an) || Number.isNaN(bn)) {
          const sa = an == null ? '(blank)' : Number.isNaN(an) ? textValue(pair.a.row, f.a, idxA) : String(an);
          const sb = bn == null ? '(blank)' : Number.isNaN(bn) ? textValue(pair.b.row, f.b, idxB) : String(bn);
          if (sa !== sb) diffs.push({ field: f.label, kind: f.kind, pair, a: sa, b: sb, aNum: an, bNum: bn, note: 'Not a number / blank' });
          continue;
        }
        const d = Math.round((bn - an) * 100) / 100;
        if (d === 0) continue;
        if (Math.abs(d) <= options.tolerance + 1e-9) {
          ignoredRounding++;
          continue;
        }
        diffs.push({
          field: f.label, kind: f.kind, pair, a: String(an), b: String(bn), aNum: an, bNum: bn, delta: d,
          note: va.blank ? 'Blank in A' : vb.blank ? 'Blank in B' : undefined,
        });
        continue;
      }
      const ta = textValue(pair.a.row, f.a, idxA);
      const tb = textValue(pair.b.row, f.b, idxB);
      if (f.kind === 'name') {
        if (normText(ta) === normText(tb)) continue;
        const sim = nameSimilarity(ta, tb);
        if (sim === 1 && !options.flagNameOrder) continue;
        diffs.push({ field: f.label, kind: f.kind, pair, a: ta || '(blank)', b: tb || '(blank)', note: describeNameChange(ta, tb, sim) });
      } else if (f.kind === 'identifier') {
        if (normIdent(ta) === normIdent(tb)) continue;
        diffs.push({ field: f.label, kind: f.kind, pair, a: ta || '(blank)', b: tb || '(blank)', note: !ta ? 'Missing in A' : !tb ? 'Missing in B' : undefined });
      } else {
        if (normText(ta) === normText(tb)) continue;
        diffs.push({ field: f.label, kind: f.kind, pair, a: ta || '(blank)', b: tb || '(blank)' });
      }
    }
  }

  // ---- totals ----
  const numFields = fields.filter((f) => f.kind === 'number');
  const sumOf = (list: Person[], f: FieldMap, side: 'a' | 'b') =>
    list.reduce((s, p) => {
      const v = numValue(p.row, f[side], side === 'a' ? idxA : idxB, true).num;
      return s + (v != null && !Number.isNaN(v) ? v : 0);
    }, 0);
  const totals: FieldTotal[] = numFields.map((f) => ({
    field: f.label,
    totalA: sumOf(listA, f, 'a'),
    totalB: sumOf(listB, f, 'b'),
    matchedA: sumOf(pairs.map((p) => p.a), f, 'a'),
    matchedB: sumOf(pairs.map((p) => p.b), f, 'b'),
  }));

  // ---- arithmetic: gross − deductions = net ----
  const calcIssues: CalcIssue[] = [];
  const g = fields.find((f) => f.role === 'gross');
  const dd = fields.find((f) => f.role === 'deductions');
  const n = fields.find((f) => f.role === 'net');
  if (g && dd && n) {
    for (const [list, side, idx] of [[listA, 'a', idxA], [listB, 'b', idxB]] as const) {
      for (const p of list) {
        const gv = numValue(p.row, g[side], idx, true).num;
        const dv = numValue(p.row, dd[side], idx, true).num;
        const nv = numValue(p.row, n[side], idx, true).num;
        if ([gv, dv, nv].some((v) => v == null || Number.isNaN(v))) continue;
        const expected = Math.round((gv! - dv!) * 100) / 100;
        if (Math.abs(expected - nv!) > Math.max(options.tolerance, 0.01) + 1e-9) {
          calcIssues.push({ person: p, gross: gv!, deductions: dv!, net: nv!, expected });
        }
      }
    }
  }

  // ---- duplicates ----
  const duplicates: Duplicate[] = [];
  const dupCheck = (f: FieldMap | undefined, kindNorm: (s: string) => string) => {
    if (!f) return;
    for (const [list, side, idx] of [[listA, 'A', idxA], [listB, 'B', idxB]] as const) {
      const m = new Map<string, Person[]>();
      for (const p of list) {
        const v = kindNorm(textValue(p.row, f[side === 'A' ? 'a' : 'b'], idx));
        if (v.length < 2) continue;
        m.set(v, [...(m.get(v) ?? []), p]);
      }
      for (const [value, ps] of m) if (ps.length > 1) duplicates.push({ side, field: f.label, value, people: ps });
    }
  };
  dupCheck(idField, normId);
  for (const f of identFields) dupCheck(f, normIdent);
  if (nameField) dupCheck(nameField, (s) => nameTokens(s).sort().join(' '));

  return {
    fileA: meta.fileA,
    fileB: meta.fileB,
    sheetA: sheetA.name,
    sheetB: sheetB.name,
    countA: listA.length,
    countB: listB.length,
    pairs,
    onlyA: [...freeA],
    onlyB: [...freeB],
    diffs,
    ignoredRounding,
    calcIssues,
    duplicates,
    totals,
    fields,
    unmappedA: meta.unmappedA,
    unmappedB: meta.unmappedB,
    options,
    idField: idField?.label,
    nameField: nameField?.label,
  };
}
