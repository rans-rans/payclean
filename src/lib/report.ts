import type { WorkBook } from 'xlsx';
import type { CompareResult, Difference, Person } from './compare';
import { termsLabel, KIND_LABELS } from './mapping';

const money = (n: number | null | undefined) =>
  n == null || Number.isNaN(n) ? '' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));
const esc = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ') || '—';

function table(head: string[], rows: unknown[][]): string {
  if (!rows.length) return '_None._\n';
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`),
  ].join('\n') + '\n';
}

const who = (p: Person) => p.name || '(no name)';
const idOf = (p: Person) => p.id || '—';
const pairId = (d: Difference) => (d.pair.a.id === d.pair.b.id || !d.pair.b.id ? idOf(d.pair.a) : `${idOf(d.pair.a)} / ${idOf(d.pair.b)}`);

export function groupBy<T>(list: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}

export function buildMarkdown(r: CompareResult, aiSection = ''): string {
  const out: string[] = [];
  const byField = groupBy(r.diffs.filter((d) => d.kind !== 'id'), (d) => d.field);
  const idChanges = r.pairs.filter((p) => p.method !== 'id' && r.idField && p.a.id !== p.b.id);
  const employeesWithDiffs = new Set(r.diffs.map((d) => d.pair)).size;
  const byMethod = (m: string) => r.pairs.filter((p) => p.method === m).length;
  const gross = r.fields.find((f) => f.role === 'gross')?.label;
  const net = r.fields.find((f) => f.role === 'net')?.label;
  const totalOf = (label?: string) => r.totals.find((t) => t.field === label);

  out.push('# Payroll Comparison Report\n');
  out.push(`**File A:** ${r.fileA} — sheet “${r.sheetA}”  \n**File B:** ${r.fileB} — sheet “${r.sheetB}”  \n_Generated ${new Date().toLocaleString()}_\n`);

  if (aiSection.trim()) out.push(aiSection.trim() + '\n');

  out.push('## 1. Summary\n');
  const summary: unknown[][] = [
    ['Employees in File A', r.countA],
    ['Employees in File B', r.countB],
    ['Matched', `${r.pairs.length} (by Staff ID: ${byMethod('id')}, by other identifier: ${byMethod('identifier')}, by name: ${byMethod('name')})`],
    ['Only in File A', r.onlyA.length],
    ['Only in File B', r.onlyB.length],
    ['Matched employees with differences', employeesWithDiffs],
    ['Individual differences found', r.diffs.length],
    [`Rounding differences ignored (≤ ${r.options.tolerance})`, r.ignoredRounding],
  ];
  for (const label of [gross, net]) {
    const t = totalOf(label);
    if (t) summary.push([`Total ${label} (A → B)`, `${money(t.totalA)} → ${money(t.totalB)} (${signed(t.totalB - t.totalA)})`]);
  }
  out.push(table(['Metric', 'Value'], summary));

  if (byField.size) {
    out.push('\n### Differences by field\n');
    out.push(
      table(
        ['Field', 'Employees affected', 'Net change (B − A)'],
        [...byField].map(([f, ds]) => [f, ds.length, ds[0].kind === 'number' ? signed(ds.reduce((s, d) => s + (d.delta ?? 0), 0)) : '—']),
      ),
    );
  }

  out.push('\n## 2. Totals\n');
  out.push(
    table(
      ['Field', 'Total A', 'Total B', 'Difference', 'Matched-only A', 'Matched-only B'],
      r.totals.map((t) => [t.field, money(t.totalA), money(t.totalB), signed(t.totalB - t.totalA), money(t.matchedA), money(t.matchedB)]),
    ),
  );

  if (r.idField) {
    out.push('\n## 3. Same person, different Staff ID\n');
    out.push('_Employees whose Staff IDs do not match but were linked by another identifier or by name. Check these carefully._\n\n');
    out.push(
      table(
        ['ID in A', 'ID in B', 'Name in A', 'Name in B', 'Matched on', 'Confidence'],
        idChanges.map((p) => [idOf(p.a), idOf(p.b), who(p.a), who(p.b), p.via ?? p.method, `${Math.round(p.confidence * 100)}%`]),
      ),
    );
  }

  out.push(`\n## 4. Only in File A (${r.onlyA.length}) — missing from B\n`);
  out.push(table(['Row', 'Staff ID', 'Name'], r.onlyA.map((p) => [p.rowNo, idOf(p), who(p)])));
  out.push(`\n## 5. Only in File B (${r.onlyB.length}) — new in B\n`);
  out.push(table(['Row', 'Staff ID', 'Name'], r.onlyB.map((p) => [p.rowNo, idOf(p), who(p)])));

  const textFields = [...byField].filter(([, ds]) => ds[0].kind !== 'number');
  const numFields = [...byField].filter(([, ds]) => ds[0].kind === 'number');

  out.push('\n## 6. Pay differences\n');
  if (!numFields.length) out.push('_None._\n');
  for (const [field, ds] of numFields) {
    const total = ds.reduce((s, d) => s + (d.delta ?? 0), 0);
    const sorted = [...ds].sort((x, y) => Math.abs(y.delta ?? 0) - Math.abs(x.delta ?? 0));
    out.push(`\n### ${field} — ${ds.length} employee(s), net change ${signed(total)}\n`);
    out.push(
      table(
        ['Staff ID', 'Name', 'File A', 'File B', 'Difference', 'Note'],
        sorted.map((d) => [pairId(d), who(d.pair.a), d.aNum != null ? money(d.aNum) : d.a, d.bNum != null ? money(d.bNum) : d.b, d.delta != null ? signed(d.delta) : '', d.note ?? '']),
      ),
    );
  }

  out.push('\n## 7. Name, identity and detail differences\n');
  if (!textFields.length) out.push('_None._\n');
  for (const [field, ds] of textFields) {
    out.push(`\n### ${field} (${ds.length})\n`);
    out.push(table(['Staff ID', 'Name', 'File A', 'File B', 'Note'], ds.map((d) => [pairId(d), who(d.pair.a), d.a, d.b, d.note ?? ''])));
  }

  out.push('\n## 8. Calculation checks (Gross − Total deductions = Net)\n');
  if (!(r.fields.some((f) => f.role === 'gross') && r.fields.some((f) => f.role === 'deductions') && r.fields.some((f) => f.role === 'net'))) {
    out.push('_Skipped: mark the Gross, Total deductions and Net fields in the column mapping to enable this check._\n');
  } else {
    out.push(
      table(
        ['File', 'Row', 'Staff ID', 'Name', 'Gross', 'Deductions', 'Net shown', 'Net expected', 'Off by'],
        r.calcIssues.map((c) => [c.person.side, c.person.rowNo, idOf(c.person), who(c.person), money(c.gross), money(c.deductions), money(c.net), money(c.expected), signed(c.net - c.expected)]),
      ),
    );
  }

  out.push('\n## 9. Duplicates within a file\n');
  out.push(table(['File', 'Field', 'Value', 'Rows / people'], r.duplicates.map((d) => [d.side, d.field, d.value, d.people.map((p) => `#${p.rowNo} ${idOf(p)} ${who(p)}`).join('; ')])));

  out.push('\n## 10. What was compared\n');
  out.push(
    table(
      ['Field', 'Type', 'File A column(s)', 'File B column(s)'],
      r.fields.map((f) => [f.label + (f.role !== 'none' ? ` (${f.role})` : ''), KIND_LABELS[f.kind], termsLabel(f.a), termsLabel(f.b)]),
    ),
  );
  out.push(`\n**Not compared — File A columns:** ${r.unmappedA.length ? r.unmappedA.join(', ') : 'none'}  \n`);
  out.push(`**Not compared — File B columns:** ${r.unmappedB.length ? r.unmappedB.slice(0, 60).join(', ') + (r.unmappedB.length > 60 ? `, … (+${r.unmappedB.length - 60} more)` : '') : 'none'}\n`);
  out.push('\n## 11. Employee index — all changes per person\n');
  const perPerson = groupBy(r.diffs, (d) => `${d.pair.a.id}\u0000${d.pair.b.id}\u0000${d.pair.a.rowNo}`);
  out.push(
    table(
      ['Staff ID', 'Name', 'Changed fields'],
      [...perPerson.values()].map((ds) => [
        pairId(ds[0]),
        who(ds[0].pair.a),
        ds.map((d) => (d.delta != null ? `${d.field} (${signed(d.delta)})` : d.field)).join(', '),
      ]),
    ),
  );
  out.push(`\n_Settings: amounts within ±${r.options.tolerance} treated as equal; blank amounts ${r.options.blankAsZero ? 'treated as 0' : 'kept blank'}; name match threshold ${Math.round(r.options.nameThreshold * 100)}%._\n`);
  return out.join('\n');
}

/** Small structured digest for the AI model to analyse (keeps the request small for big payrolls). */
export function buildDigest(r: CompareResult): string {
  const byField = groupBy(r.diffs, (d) => d.field);
  const cap = <T>(l: T[], n: number) => l.slice(0, n);
  const digest = {
    files: { A: `${r.fileA} / ${r.sheetA}`, B: `${r.fileB} / ${r.sheetB}` },
    counts: { A: r.countA, B: r.countB, matched: r.pairs.length, onlyA: r.onlyA.length, onlyB: r.onlyB.length, differences: r.diffs.length, roundingIgnored: r.ignoredRounding, tolerance: r.options.tolerance },
    matchedBy: { id: r.pairs.filter((p) => p.method === 'id').length, identifier: r.pairs.filter((p) => p.method === 'identifier').length, name: r.pairs.filter((p) => p.method === 'name').length },
    totals: r.totals.map((t) => ({ field: t.field, A: +t.totalA.toFixed(2), B: +t.totalB.toFixed(2), diff: +(t.totalB - t.totalA).toFixed(2) })),
    mapping: r.fields.map((f) => ({ field: f.label, kind: f.kind, A: termsLabel(f.a), B: termsLabel(f.b) })),
    idMismatches: cap(r.pairs.filter((p) => p.method !== 'id' && p.a.id !== p.b.id).map((p) => ({ A: `${p.a.id} ${p.a.name}`, B: `${p.b.id} ${p.b.name}`, via: p.via })), 60),
    onlyA: cap(r.onlyA.map((p) => `${p.id} ${p.name}`), 80),
    onlyB: cap(r.onlyB.map((p) => `${p.id} ${p.name}`), 80),
    differencesByField: [...byField].map(([field, ds]) => ({
      field,
      employees: ds.length,
      netChange: ds[0].kind === 'number' ? +ds.reduce((s, d) => s + (d.delta ?? 0), 0).toFixed(2) : undefined,
      examples: cap(
        [...ds].sort((x, y) => Math.abs(y.delta ?? 0) - Math.abs(x.delta ?? 0)),
        25,
      ).map((d) => ({ id: d.pair.a.id || d.pair.b.id, name: d.pair.a.name, A: d.a, B: d.b, diff: d.delta, note: d.note })),
    })),
    calcIssues: cap(r.calcIssues.map((c) => ({ file: c.person.side, id: c.person.id, name: c.person.name, gross: c.gross, ded: c.deductions, net: c.net, expected: c.expected })), 40),
    duplicates: cap(r.duplicates.map((d) => ({ file: d.side, field: d.field, value: d.value, people: d.people.map((p) => `${p.id} ${p.name}`) })), 40),
    notCompared: { A: r.unmappedA, B: cap(r.unmappedB, 60) },
  };
  return JSON.stringify(digest);
}

/** Excel export. SheetJS is loaded on first use so it stays out of the page's startup bundle. */
export async function buildWorkbook(r: CompareResult): Promise<WorkBook> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const add = (name: string, rows: Record<string, unknown>[]) =>
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Result: 'None' }]), name);
  add(
    'Differences',
    r.diffs.map((d) => ({
      'Staff ID (A)': d.pair.a.id, 'Staff ID (B)': d.pair.b.id, 'Name (A)': d.pair.a.name, 'Name (B)': d.pair.b.name,
      Field: d.field, 'File A': d.aNum ?? d.a, 'File B': d.bNum ?? d.b, Difference: d.delta ?? '',
      Note: d.note ?? '', 'Matched by': d.pair.via ?? d.pair.method,
    })),
  );
  add('Only in A', r.onlyA.map((p) => ({ Row: p.rowNo, 'Staff ID': p.id, Name: p.name })));
  add('Only in B', r.onlyB.map((p) => ({ Row: p.rowNo, 'Staff ID': p.id, Name: p.name })));
  add('ID mismatches', r.pairs.filter((p) => p.method !== 'id').map((p) => ({ 'ID in A': p.a.id, 'ID in B': p.b.id, 'Name in A': p.a.name, 'Name in B': p.b.name, 'Matched on': p.via ?? p.method })));
  add('Totals', r.totals.map((t) => ({ Field: t.field, 'Total A': t.totalA, 'Total B': t.totalB, Difference: +(t.totalB - t.totalA).toFixed(2) })));
  add('Calculation issues', r.calcIssues.map((c) => ({ File: c.person.side, Row: c.person.rowNo, 'Staff ID': c.person.id, Name: c.person.name, Gross: c.gross, Deductions: c.deductions, Net: c.net, Expected: c.expected })));
  add('Duplicates', r.duplicates.map((d) => ({ File: d.side, Field: d.field, Value: d.value, People: d.people.map((p) => `${p.id} ${p.name}`).join('; ') })));
  return wb;
}
