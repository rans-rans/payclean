import type { SheetData } from './excel';

// ---------------- Column mapping ----------------

export const MAPPING_SYSTEM = `You are a payroll data analyst. You receive the column list of two payroll spreadsheets
(File A and File B) with a few sample values for each column. They usually come from different systems, so columns
are named, ordered, split or combined differently. Work out which columns hold the same information so that a
program can compare every employee field by field.

Rules:
- Use ONLY the exact column names given. Never invent columns.
- One field per real-world concept: Staff ID, employee name, SSNIT number, Ghana Card/NIA, TIN, bank account,
  branch, department, grade, role, basic salary, each allowance, gross pay, employee pension/SSNIT tiers,
  tax relief, taxable income, income tax/PAYE, loans, other deductions, total deductions, net pay,
  employer contributions, etc.
- A side may combine several columns: list them all; they are summed. Set "subtract": true on a column that must be
  subtracted (e.g. A "Tier 1 SSNIT Employer" = B "SSF 13%" minus B "2nd Tier 5%"). Use sample values to verify
  that the arithmetic really matches before proposing combined or subtracted columns.
- If one file has individual allowances and the other only a total, map the total to the sum of the individual
  columns (or to the other file's total column if it has one — prefer direct total-to-total).
- Prefer monthly figures over annual ones. Ignore row numbers, serial numbers, helper/lookup columns,
  per-branch index columns and columns that duplicate another already-mapped column.
- kind: "id" for the main staff identifier used to match people (exactly one if possible), "name" for the
  employee name (exactly one), "identifier" for SSNIT no./Ghana card/TIN/bank account numbers, "text" for other
  descriptive fields (branch, department, grade, role), "number" for any amount.
- role: "gross" for gross pay/total emoluments, "deductions" for total deductions, "net" for net pay,
  otherwise "none". At most one field per role.
- label: a short human-friendly field name. note: optional one-line explanation when the mapping is not obvious.
- Only include fields that exist in BOTH files.`;

export const MAPPING_SCHEMA = {
  type: 'object',
  properties: {
    fields: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          kind: { type: 'string', enum: ['id', 'name', 'identifier', 'text', 'number'] },
          role: { type: 'string', enum: ['none', 'gross', 'deductions', 'net'] },
          a: {
            type: 'array',
            items: { type: 'object', properties: { column: { type: 'string' }, subtract: { type: 'boolean' } }, required: ['column'] },
          },
          b: {
            type: 'array',
            items: { type: 'object', properties: { column: { type: 'string' }, subtract: { type: 'boolean' } }, required: ['column'] },
          },
          note: { type: 'string' },
        },
        required: ['label', 'kind', 'role', 'a', 'b'],
      },
    },
  },
  required: ['fields'],
};

function describe(label: string, s: SheetData): string {
  // Show the same few employees' values per column so the model can check arithmetic across columns.
  const sampleRows = s.rows.slice(0, 4);
  const lines = s.columns
    .filter((c) => sampleRows.some((r) => r[c.index] != null && String(r[c.index]).trim() !== '') || !c.name.startsWith('Column '))
    .slice(0, 150)
    .map((c) => `- "${c.name}": ${sampleRows.map((r) => JSON.stringify(r[c.index] ?? null)).join(', ')}`);
  return `### ${label} — sheet "${s.name}", ${s.rows.length} data rows\nColumn: sample values for data rows 1-4\n${lines.join('\n')}`;
}

export function buildMappingPrompt(a: SheetData, b: SheetData, extra: string): string {
  return [
    'Map the columns of these two payroll sheets.',
    extra.trim() ? `User notes: ${extra.trim()}` : '',
    describe('FILE A', a),
    describe('FILE B', b),
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---------------- Analysis ----------------

export const ANALYSIS_SYSTEM = `You are a senior payroll auditor. A program has ALREADY compared two payroll files exactly,
and you receive its results as JSON (counts, totals, differences grouped by field with the largest examples, staff
who appear in only one file, ID mismatches, calculation errors and duplicates). The full detailed tables are
appended to the report by the program, so do NOT reproduce them.

Write a concise executive analysis in GitHub-flavoured Markdown, starting with the heading "## AI Analysis", then:

### Key findings
3–8 bullets with the most important facts and numbers (use the figures given; never recompute or invent numbers).

### Likely explanations
Explain patterns, e.g. staff re-coded with new IDs, new hires/leavers, branch transfers, a rate change applied to
everyone (e.g. pension or tax), allowances restructured, rounding conventions, columns that mean different things.
Say clearly when something is a hypothesis.

### Red flags
Prioritised list using 🔴 High / 🟠 Medium / 🟡 Low with a one-line reason and the staff involved
(e.g. bank account changes, people paid in one file only, duplicated IDs/accounts, net pay that doesn't add up,
large unexplained changes).

### Recommended checks
Short numbered list of what the payroll officer should verify next.

Be specific and factual. No preamble, no closing remarks, no code fences.`;

export function buildAnalysisPrompt(digest: string, extra: string): string {
  return `${extra.trim() ? `User notes: ${extra.trim()}\n\n` : ''}Comparison results (JSON):\n${digest}`;
}
