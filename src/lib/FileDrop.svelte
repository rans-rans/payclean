<script lang="ts">
  import { ACCEPTED_EXTENSIONS, buildSheet, cellText, parseWorkbookInWorker, type SheetData, type Workbook } from './excel';

  let {
    label,
    hint,
    workbook = $bindable(null),
    sheet = $bindable(null),
    disabled = false,
  }: {
    label: string;
    hint: string;
    workbook: Workbook | null;
    sheet: SheetData | null;
    disabled?: boolean;
  } = $props();

  let dragging = $state(false);
  let error = $state('');
  let loading = $state(false);
  let sheetIndex = $state(0);
  let input: HTMLInputElement;

  async function load(file: File | undefined) {
    if (!file) return;
    error = '';
    loading = true;
    try {
      const wb = await parseWorkbookInWorker(file);
      workbook = wb;
      sheetIndex = wb.best;
      sheet = wb.sheets[wb.best];
    } catch (e) {
      workbook = null;
      sheet = null;
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
      input.value = '';
    }
  }

  function chooseSheet(i: number) {
    if (!workbook) return;
    sheetIndex = i;
    sheet = workbook.sheets[i];
  }

  function setHeaderRow(n: number) {
    if (!workbook || !sheet || !Number.isFinite(n)) return;
    const idx = Math.min(Math.max(1, Math.round(n)), sheet.grid.length) - 1;
    const s = workbook.sheets[sheetIndex];
    const rebuilt = buildSheet(s.name, s.hidden, s.grid, idx);
    workbook = { ...workbook, sheets: workbook.sheets.map((x, i) => (i === sheetIndex ? rebuilt : x)) };
    sheet = rebuilt;
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    if (!disabled) load(e.dataTransfer?.files?.[0]);
  }

  const kb = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
  const previewCols = $derived(sheet ? sheet.columns.slice(0, 10) : []);
</script>

<div class="drop-wrap">
  <div class="drop-label">{label}</div>
  <button
    type="button"
    class="drop"
    class:dragging
    class:filled={workbook}
    disabled={disabled || loading}
    onclick={() => input.click()}
    ondragover={(e) => { e.preventDefault(); dragging = true; }}
    ondragleave={() => (dragging = false)}
    ondrop={onDrop}
  >
    {#if loading}
      <span class="spinner big"></span>
      <span class="muted">Reading workbook… large files can take a few seconds</span>
    {:else if workbook}
      <span class="file-icon" aria-hidden="true">📊</span>
      <span class="file-name">{workbook.fileName}</span>
      <span class="muted small">{kb(workbook.sizeBytes)} · {workbook.sheets.length} sheet{workbook.sheets.length === 1 ? '' : 's'}</span>
      <span class="link small">Click or drop to replace</span>
    {:else}
      <span class="file-icon" aria-hidden="true">⬆️</span>
      <span><strong>Drop Excel file here</strong> or click to browse</span>
      <span class="muted small">{hint}</span>
    {/if}
  </button>
  <input
    bind:this={input}
    type="file"
    accept={ACCEPTED_EXTENSIONS}
    hidden
    onchange={(e) => load((e.currentTarget as HTMLInputElement).files?.[0])}
  />
  {#if error}<div class="error small">{error}</div>{/if}

  {#if workbook && sheet}
    <div class="sheet-opts">
      <label class="opt">
        <span class="small muted">Sheet</span>
        <select value={sheetIndex} onchange={(e) => chooseSheet(+(e.currentTarget as HTMLSelectElement).value)} {disabled}>
          {#each workbook.sheets as s, i}
            <option value={i}>{s.name} — {s.rows.length} rows{i === workbook.best ? ' (auto-detected)' : ''}{s.hidden ? ' [hidden]' : ''}</option>
          {/each}
        </select>
      </label>
      <label class="opt narrow">
        <span class="small muted">Header row</span>
        <input type="number" min="1" value={sheet.headerRow + 1} onchange={(e) => setHeaderRow(+(e.currentTarget as HTMLInputElement).value)} {disabled} />
      </label>
    </div>
    <div class="small muted">{sheet.rows.length} data rows · {sheet.columns.length} columns detected</div>
    <details class="preview">
      <summary class="small">Preview first rows</summary>
      <div class="table-scroll">
        <table>
          <thead><tr>{#each previewCols as c}<th>{c.name}</th>{/each}</tr></thead>
          <tbody>
            {#each sheet.rows.slice(0, 4) as r}
              <tr>{#each previewCols as c}<td>{cellText(r[c.index] ?? null)}</td>{/each}</tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if sheet.columns.length > previewCols.length}<div class="small muted">…and {sheet.columns.length - previewCols.length} more columns</div>{/if}
    </details>
  {/if}
</div>

<style>
  .drop-wrap { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .drop-label { font-weight: 600; font-size: 14px; }
  .drop {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
    min-height: 150px; padding: 20px; text-align: center;
    border: 2px dashed var(--border-strong); border-radius: 12px;
    background: var(--surface-2); color: var(--text); font: inherit; cursor: pointer;
    transition: border-color .15s, background .15s;
  }
  .drop:hover:not(:disabled), .drop.dragging { border-color: var(--accent); background: var(--accent-soft); }
  .drop.filled { border-style: solid; border-color: var(--ok); }
  .drop:disabled { cursor: progress; }
  .file-icon { font-size: 28px; }
  .file-name { font-weight: 600; word-break: break-all; }
  .link { color: var(--accent); }
  .sheet-opts { display: flex; gap: 8px; }
  .opt { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
  .opt.narrow { flex: 0 0 96px; }
  .preview summary { cursor: pointer; color: var(--accent); }
  .table-scroll { overflow-x: auto; margin-top: 6px; border: 1px solid var(--border); border-radius: 8px; }
  table { border-collapse: collapse; font-size: 12px; }
  th, td { padding: 4px 8px; border-bottom: 1px solid var(--border); white-space: nowrap; text-align: left; max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
  th { background: var(--surface-3); }
  .spinner.big { width: 22px; height: 22px; }
</style>
