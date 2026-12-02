<script lang="ts">
  import type { SheetData } from './excel';
  import { KIND_LABELS, uid, unmappedColumns, type FieldMap, type Kind, type Term } from './mapping';

  let {
    fields = $bindable([]),
    sheetA,
    sheetB,
    disabled = false,
  }: { fields: FieldMap[]; sheetA: SheetData; sheetB: SheetData; disabled?: boolean } = $props();

  const kinds = Object.keys(KIND_LABELS) as Kind[];
  const samples = (s: SheetData) => new Map(s.columns.map((c) => [c.name, c.sample]));
  const samplesA = $derived(samples(sheetA));
  const samplesB = $derived(samples(sheetB));
  const freeA = $derived(unmappedColumns(sheetA, fields, 'a'));
  const freeB = $derived(unmappedColumns(sheetB, fields, 'b'));

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  function addTerm(f: FieldMap, side: 'a' | 'b', column: string) {
    if (!column || f[side].some((t) => t.column === column)) return;
    f[side] = [...f[side], { column }];
  }
  function removeTerm(f: FieldMap, side: 'a' | 'b', i: number) {
    f[side] = f[side].filter((_, j) => j !== i);
  }
  function toggleSign(t: Term) {
    t.subtract = !t.subtract;
  }
  function addField(colA = '', colB = '') {
    fields = [...fields, { uid: uid(), label: colA || colB || 'New field', kind: 'number', role: 'none', a: colA ? [{ column: colA }] : [], b: colB ? [{ column: colB }] : [] }];
  }
  function addFromA(col: string) {
    addField(col, freeB.find((c) => norm(c) === norm(col)) ?? '');
  }
  function addFromB(col: string) {
    addField(freeA.find((c) => norm(c) === norm(col)) ?? '', col);
  }
  function remove(i: number) {
    fields = fields.filter((_, j) => j !== i);
  }
  function move(i: number, d: number) {
    const j = i + d;
    if (j < 0 || j >= fields.length) return;
    const copy = [...fields];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    fields = copy;
  }
  const incomplete = $derived(fields.filter((f) => !f.a.length || !f.b.length).length);
</script>

{#snippet terms(f: FieldMap, side: 'a' | 'b', sheet: SheetData, sampleMap: Map<string, string>)}
  <div class="terms">
    {#each f[side] as t, i (t.column)}
      <span class="chip" title={sampleMap.get(t.column) ? `e.g. ${sampleMap.get(t.column)}` : ''}>
        {#if i > 0 || t.subtract}
          <button type="button" class="sign" title="Toggle add / subtract" onclick={() => toggleSign(t)} {disabled}>{t.subtract ? '−' : '+'}</button>
        {/if}
        <span class="chip-text">{t.column}</span>
        <button type="button" class="x" title="Remove column" onclick={() => removeTerm(f, side, i)} {disabled}>×</button>
      </span>
    {/each}
    <select
      class="add"
      value=""
      {disabled}
      onchange={(e) => { addTerm(f, side, (e.currentTarget as HTMLSelectElement).value); (e.currentTarget as HTMLSelectElement).value = ''; }}
    >
      <option value="">{f[side].length ? '+ add (sum)' : '+ choose column'}</option>
      {#each sheet.columns as c}
        <option value={c.name}>{c.name}{c.sample ? ` — e.g. ${c.sample.slice(0, 40)}` : ''}</option>
      {/each}
    </select>
  </div>
{/snippet}

<div class="map-wrap">
  <table class="map">
    <thead>
      <tr>
        <th>Field</th>
        <th>Type</th>
        <th>File A column(s)</th>
        <th>File B column(s)</th>
        <th class="sr">Actions</th>
      </tr>
    </thead>
    <tbody>
      {#each fields as f, i (f.uid)}
        <tr class:warn={!f.a.length || !f.b.length}>
          <td class="label-cell">
            <input bind:value={f.label} {disabled} aria-label="Field name" />
            {#if f.note}<div class="note small muted">{f.note}</div>{/if}
          </td>
          <td>
            <select bind:value={f.kind} {disabled} aria-label="Field type">
              {#each kinds as k}<option value={k}>{KIND_LABELS[k]}</option>{/each}
            </select>
            {#if f.kind === 'number'}
              <select bind:value={f.role} {disabled} aria-label="Used for calculation check" class="role">
                <option value="none">—</option>
                <option value="gross">is Gross pay</option>
                <option value="deductions">is Total deductions</option>
                <option value="net">is Net pay</option>
              </select>
            {/if}
          </td>
          <td>{@render terms(f, 'a', sheetA, samplesA)}</td>
          <td>{@render terms(f, 'b', sheetB, samplesB)}</td>
          <td class="row-actions">
            <button type="button" class="icon" title="Move up" onclick={() => move(i, -1)} {disabled}>↑</button>
            <button type="button" class="icon" title="Move down" onclick={() => move(i, 1)} {disabled}>↓</button>
            <button type="button" class="icon danger-text" title="Remove field" onclick={() => remove(i)} {disabled}>✕</button>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<div class="map-foot">
  <button type="button" class="ghost" onclick={() => addField()} {disabled}>+ Add field</button>
  {#if incomplete}<span class="small warn-text">{incomplete} field(s) need a column on both sides and will be skipped.</span>{/if}
</div>

{#if freeA.length || freeB.length}
  <details class="unmapped">
    <summary class="small">Columns not being compared — A: {freeA.length}, B: {freeB.length} (click one to add it)</summary>
    <div class="unmapped-grid">
      <div>
        <div class="small muted">File A</div>
        {#each freeA as c}<button type="button" class="pill" onclick={() => addFromA(c)} {disabled} title={samplesA.get(c) ?? ''}>{c}</button>{/each}
      </div>
      <div>
        <div class="small muted">File B</div>
        {#each freeB as c}<button type="button" class="pill" onclick={() => addFromB(c)} {disabled} title={samplesB.get(c) ?? ''}>{c}</button>{/each}
      </div>
    </div>
  </details>
{/if}

<style>
  .map-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
  .map { width: 100%; border-collapse: collapse; font-size: 13px; }
  .map th { text-align: left; background: var(--surface-3); padding: 8px 10px; font-weight: 600; white-space: nowrap; }
  .map td { padding: 8px 10px; border-top: 1px solid var(--border); vertical-align: top; }
  .map tr.warn td { background: var(--warn-bg); }
  .label-cell { min-width: 160px; }
  .map input, .map select { font-size: 13px; padding: 6px 8px; }
  .map select { width: 100%; min-width: 150px; max-width: 190px; }
  .role { margin-top: 4px; }
  .terms { display: flex; flex-wrap: wrap; gap: 4px; min-width: 200px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 2px; background: var(--accent-soft); border: 1px solid var(--border); border-radius: 99px; padding: 2px 4px 2px 8px; max-width: 100%; }
  .chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
  .chip button { border: none; background: none; padding: 0 4px; font-size: 13px; line-height: 1; color: var(--muted); }
  .chip .sign { font-weight: 700; color: var(--accent); }
  .terms select.add { flex: 1 0 100%; width: 100%; max-width: 230px; color: var(--muted); }
  .row-actions { white-space: nowrap; }
  .icon { padding: 4px 8px; font-size: 12px; }
  .danger-text { color: var(--danger); }
  .note { margin-top: 4px; }
  .map-foot { display: flex; align-items: center; gap: 12px; margin-top: 10px; flex-wrap: wrap; }
  .warn-text { color: var(--warn-text); }
  .unmapped { margin-top: 12px; }
  .unmapped summary { cursor: pointer; color: var(--accent); }
  .unmapped-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 8px; }
  @media (max-width: 720px) { .unmapped-grid { grid-template-columns: 1fr; } }
  .pill { font-size: 12px; padding: 3px 9px; border-radius: 99px; margin: 3px 4px 0 0; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
