import type { SheetData } from './excel';
import { isBlank } from './excel';

export type Kind = 'id' | 'name' | 'identifier' | 'text' | 'number';
export type Role = 'none' | 'gross' | 'deductions' | 'net';

export interface Term {
  column: string;
  subtract?: boolean;
}

export interface FieldMap {
  uid: string;
  label: string;
  kind: Kind;
  role: Role;
  a: Term[];
  b: Term[];
  note?: string;
}

export const KIND_LABELS: Record<Kind, string> = {
  id: 'Staff ID (match key)',
  name: 'Employee name',
  identifier: 'Identifier (SSNIT, card, account)',
  text: 'Text (branch, grade…)',
  number: 'Amount',
};

let counter = 0;
export const uid = () => `f${Date.now().toString(36)}${(counter++).toString(36)}`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

interface Rule {
  label: string;
  kind: Kind;
  role?: Role;
  re: RegExp;
  not?: RegExp;
}

// Ordered: more specific rules first. Each rule claims at most one column per file.
const RULES: Rule[] = [
  { label: 'Staff ID', kind: 'id', re: /^(staff|emp(loyee)?|personnel|payroll)\s*(id|no|number|code|#)\b|^id$|^(staff|emp)\s*no/ },
  { label: 'Employee name', kind: 'name', re: /name/, not: /ssnit|bank|branch|dep|account|first|last|sur/ },
  { label: 'SSNIT number', kind: 'identifier', re: /^ssnit( (no|num|number|#))?$|^social security (no|number)/ },
  { label: 'Ghana Card / NIA', kind: 'identifier', re: /ghana card|^nia|national id|\bnin\b/ },
  { label: 'TIN', kind: 'identifier', re: /\btin\b/ },
  { label: 'Bank account', kind: 'identifier', re: /^(bank )?acc(oun)?t( (no|num|number|#))?$|account (no|number)/ },
  { label: 'Branch', kind: 'text', re: /^branch|location|station/ },
  { label: 'Department', kind: 'text', re: /^dep(ar)?t/ },
  { label: 'Grade', kind: 'text', re: /grade|notch|^level/ },
  { label: 'Role / position', kind: 'text', re: /^(role|position|job title|designation|rank)$/ },
  { label: 'Basic salary', kind: 'number', re: /basic/, not: /annual|yearly/ },
  { label: 'Total allowances', kind: 'number', re: /total allow|^taxable allow|^allowances?$/ },
  { label: 'Non-taxable allowances', kind: 'number', re: /non ?tax(able)? allow/ },
  { label: 'Gross pay', kind: 'number', role: 'gross', re: /gross|total emolument|total earning/ },
  { label: 'SSNIT employee (Tier 1)', kind: 'number', re: /tier 1.*employee|^ssf 5 5|ssnit.*employee|^ssf$/ },
  { label: 'Tier 2 employee', kind: 'number', re: /tier 2.*employee/ },
  { label: 'Provident fund employee (Tier 3)', kind: 'number', re: /tier 3.*employee|provident.*employee|^pf 5%/ },
  { label: 'Tax relief', kind: 'number', re: /relief/ },
  { label: 'Taxable income', kind: 'number', re: /^taxable (income|salary|pay)/ },
  { label: 'Income tax (PAYE)', kind: 'number', re: /income tax|paye|payable tax|^tax$/ },
  { label: 'Loan', kind: 'number', re: /loan/ },
  { label: 'Other deductions', kind: 'number', re: /other ded/ },
  { label: 'Total deductions', kind: 'number', role: 'deductions', re: /total ded/ },
  { label: 'Net pay', kind: 'number', role: 'net', re: /^net/ },
  { label: 'SSNIT employer', kind: 'number', re: /tier 1.*employer|employer.*ssnit/ },
  { label: 'Tier 2 employer', kind: 'number', re: /tier 2.*employer|2nd tier/ },
  { label: 'Provident fund employer (Tier 3)', kind: 'number', re: /tier 3.*employer|provident.*employer|^p ?f 7 5/ },
];

function numericRatio(sheet: SheetData, colName: string): number {
  const col = sheet.columns.find((c) => c.name === colName);
  if (!col) return 0;
  const vals = sheet.rows.map((r) => r[col.index] ?? null).filter((v) => !isBlank(v));
  if (!vals.length) return 0;
  return vals.filter((v) => typeof v === 'number' || /^\s*-?[\d,]+(\.\d+)?\s*$/.test(String(v))).length / vals.length;
}

/** Offline, rule-based mapping between the columns of two sheets. */
export function ruleMapping(a: SheetData, b: SheetData): FieldMap[] {
  const usedA = new Set<string>();
  const usedB = new Set<string>();
  const out: FieldMap[] = [];
  const pick = (s: SheetData, used: Set<string>, r: Rule) =>
    s.columns.find((c) => !used.has(c.name) && r.re.test(norm(c.name)) && !(r.not && r.not.test(norm(c.name))));

  for (const r of RULES) {
    const ca = pick(a, usedA, r);
    const cb = pick(b, usedB, r);
    if (!ca || !cb) continue;
    usedA.add(ca.name);
    usedB.add(cb.name);
    out.push({ uid: uid(), label: r.label, kind: r.kind, role: r.role ?? 'none', a: [{ column: ca.name }], b: [{ column: cb.name }] });
  }

  // Any remaining columns with the same (normalised) name in both files.
  for (const ca of a.columns) {
    if (usedA.has(ca.name)) continue;
    const cb = b.columns.find((c) => !usedB.has(c.name) && norm(c.name) === norm(ca.name));
    if (!cb || /^(no|s ?n|#|column [a-z]+)$/.test(norm(ca.name))) continue;
    usedA.add(ca.name);
    usedB.add(cb.name);
    const kind: Kind = numericRatio(a, ca.name) > 0.8 && numericRatio(b, cb.name) > 0.8 ? 'number' : 'text';
    out.push({ uid: uid(), label: ca.name, kind, role: 'none', a: [{ column: ca.name }], b: [{ column: cb.name }] });
  }
  return out;
}

/** Cleans a mapping (e.g. from the AI model or localStorage) so it only references real columns. */
export function sanitizeMapping(raw: unknown, a: SheetData, b: SheetData): FieldMap[] {
  const fields = Array.isArray(raw) ? raw : [];
  const resolve = (s: SheetData, name: unknown) => {
    if (typeof name !== 'string') return null;
    return s.columns.find((c) => c.name === name) ?? s.columns.find((c) => norm(c.name) === norm(name)) ?? null;
  };
  const terms = (s: SheetData, list: unknown): Term[] =>
    (Array.isArray(list) ? list : [])
      .map((t: any): Term | null => {
        const col = resolve(s, typeof t === 'string' ? t : t?.column);
        return col ? { column: col.name, subtract: !!t?.subtract } : null;
      })
      .filter((t): t is Term => t !== null);
  const kinds: Kind[] = ['id', 'name', 'identifier', 'text', 'number'];
  const roles: Role[] = ['none', 'gross', 'deductions', 'net'];
  return fields
    .map((f: any) => ({
      uid: uid(),
      label: String(f?.label ?? '').trim() || 'Field',
      kind: kinds.includes(f?.kind) ? f.kind : 'text',
      role: roles.includes(f?.role) ? f.role : 'none',
      a: terms(a, f?.a),
      b: terms(b, f?.b),
      note: typeof f?.note === 'string' && f.note.trim() ? f.note.trim() : undefined,
    }))
    .filter((f) => f.a.length && f.b.length);
}

export function unmappedColumns(sheet: SheetData, fields: FieldMap[], side: 'a' | 'b'): string[] {
  const used = new Set(fields.flatMap((f) => f[side].map((t) => t.column)));
  return sheet.columns.map((c) => c.name).filter((n) => !used.has(n));
}

/** Stable signature of two layouts so a mapping can be remembered month to month. */
export function layoutSignature(a: SheetData, b: SheetData): string {
  const sig = (s: SheetData) => s.columns.map((c) => norm(c.name)).join('|');
  let h = 0;
  const str = sig(a) + '||' + sig(b);
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function termsLabel(terms: Term[]): string {
  return terms.map((t, i) => `${i === 0 ? (t.subtract ? '− ' : '') : t.subtract ? ' − ' : ' + '}${t.column}`).join('');
}
