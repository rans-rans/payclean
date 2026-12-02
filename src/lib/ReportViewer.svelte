<script lang="ts">
  import MarkdownView from './MarkdownView.svelte';
  import { clearReports, deleteReport, listReports, saveReport, titleOf, type SavedReport } from './history';

  let { history = $bindable([]) }: { history: SavedReport[] } = $props();

  let md = $state('');
  let title = $state('');
  let currentId = $state<string | null>(null);
  let mode = $state<'preview' | 'markdown'>('preview');
  let pasteOpen = $state(false);
  let pasteText = $state('');
  let dragging = $state(false);
  let error = $state('');
  let copied = $state(false);
  let input: HTMLInputElement;

  const MAX_BYTES = 5 * 1024 * 1024;

  function show(text: string, name: string, item?: SavedReport) {
    md = text;
    title = item?.title ?? titleOf(text, name);
    currentId = item?.id ?? null;
    mode = 'preview';
    error = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function openFile(file: File | undefined) {
    if (!file) return;
    error = '';
    if (file.size > MAX_BYTES) {
      error = `"${file.name}" is larger than 5 MB.`;
      return;
    }
    const text = await file.text();
    if (text.includes('\u0000')) {
      error = `"${file.name}" doesn't look like a text/Markdown file.`;
      return;
    }
    const item = saveReport(text, 'imported', file.name.replace(/\.(md|markdown|txt)$/i, ''));
    history = listReports();
    show(text, file.name, item);
    input.value = '';
  }

  function renderPasted() {
    if (!pasteText.trim()) return;
    const item = saveReport(pasteText, 'imported', 'Pasted report');
    history = listReports();
    show(pasteText, 'Pasted report', item);
    pasteText = '';
    pasteOpen = false;
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    openFile(e.dataTransfer?.files?.[0]);
  }

  function remove(id: string) {
    history = deleteReport(id);
    if (currentId === id) currentId = null;
  }

  function clearAll() {
    if (!confirm('Remove all saved reports from this browser? This cannot be undone.')) return;
    clearReports();
    history = [];
    currentId = null;
  }

  function close() {
    md = '';
    title = '';
    currentId = null;
  }

  async function copy() {
    await navigator.clipboard.writeText(md);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }

  function download() {
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(title || 'report').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'report'}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const fmtDate = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const kb = (s: string) => `${Math.max(1, Math.round(new Blob([s]).size / 1024))} KB`;
</script>


<section class="card no-print">
  <h2>Open a report</h2>
  <p class="small muted intro">View any Markdown file: a saved PayClean report or any other <code>.md</code> file. Nothing is uploaded; it is rendered in your browser.</p>
  <button
    type="button"
    class="viewer-drop"
    class:dragging
    onclick={() => input.click()}
    ondragover={(e) => { e.preventDefault(); dragging = true; }}
    ondragleave={() => (dragging = false)}
    ondrop={onDrop}
  >
    <span class="file-icon" aria-hidden="true">📄</span>
    <span><strong>Drop a Markdown file here</strong> or click to browse</span>
    <span class="small muted">.md, .markdown or .txt</span>
  </button>
  <input bind:this={input} type="file" accept=".md,.markdown,.mdown,.txt,text/markdown,text/plain" hidden onchange={(e) => openFile((e.currentTarget as HTMLInputElement).files?.[0])} />
  <div class="row paste-row">
    <button type="button" class="ghost" onclick={() => (pasteOpen = !pasteOpen)}>{pasteOpen ? 'Cancel paste' : 'Paste Markdown instead'}</button>
  </div>
  {#if pasteOpen}
    <textarea class="paste" rows="8" bind:value={pasteText} placeholder="# My report&#10;&#10;Paste any Markdown here…"></textarea>
    <div class="row"><button type="button" class="primary" disabled={!pasteText.trim()} onclick={renderPasted}>Render</button></div>
  {/if}
  {#if error}<div class="error small">{error}</div>{/if}

  {#if history.length}
    <div class="history-head">
      <h3>Saved reports <span class="muted small">({history.length}, kept in this browser)</span></h3>
      <button type="button" class="link-btn small" onclick={clearAll}>Clear all</button>
    </div>
    <ul class="history">
      {#each history as h (h.id)}
        <li class:active={h.id === currentId}>
          <button type="button" class="open" onclick={() => show(h.md, h.title, h)}>
            <span class="h-title">{h.title}</span>
            <span class="small muted">
              <span class="badge {h.source}">{h.source === 'generated' ? 'Comparison' : 'Imported'}</span>
              {fmtDate(h.savedAt)} · {kb(h.md)}
            </span>
          </button>
          <button type="button" class="icon" title="Remove from saved reports" aria-label="Remove {h.title}" onclick={() => remove(h.id)}>✕</button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if md}
  <section class="card report-card">
    <div class="report-head no-print">
      <div class="tabs" role="tablist">
        <button role="tab" class:active={mode === 'preview'} aria-selected={mode === 'preview'} onclick={() => (mode = 'preview')}>Preview</button>
        <button role="tab" class:active={mode === 'markdown'} aria-selected={mode === 'markdown'} onclick={() => (mode = 'markdown')}>Markdown</button>
      </div>
      <div class="row">
        <button type="button" class="ghost" onclick={copy}>{copied ? 'Copied!' : 'Copy'}</button>
        <button type="button" class="ghost" onclick={download}>Download .md</button>
        <button type="button" class="ghost" onclick={() => window.print()}>Print / PDF</button>
        <button type="button" class="ghost" onclick={close}>Close</button>
      </div>
    </div>
    {#if mode === 'preview'}
      <MarkdownView {md} />
    {:else}
      <textarea class="raw" readonly value={md}></textarea>
    {/if}
  </section>
{:else if !history.length}
  <p class="muted small empty">Open a file above to see it rendered here.</p>
{/if}

<style>
  .intro { margin: -6px 0 14px; }
  .viewer-drop {
    width: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
    min-height: 130px; padding: 20px; text-align: center; cursor: pointer; font: inherit; color: var(--text);
    border: 2px dashed var(--border-strong); border-radius: 12px; background: var(--surface-2);
  }
  .viewer-drop:hover, .viewer-drop.dragging { border-color: var(--accent); background: var(--accent-soft); }
  .file-icon { font-size: 26px; }
  .paste-row { margin-top: 10px; }
  .paste { margin: 10px 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .history-head { display: flex; justify-content: space-between; align-items: baseline; margin-top: 20px; }
  .history-head h3 { margin: 0; font-size: 15px; }
  .link-btn { border: none; background: none; color: var(--danger); padding: 0; }
  .history { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 320px; overflow-y: auto; }
  .history li { display: flex; gap: 6px; align-items: stretch; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }
  .history li.active { border-color: var(--accent); background: var(--accent-soft); }
  .history .open { flex: 1; min-width: 0; text-align: left; border: none; background: none; display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; }
  .h-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .history .icon { border: none; background: none; color: var(--muted); padding: 0 12px; }
  .history .icon:hover { color: var(--danger); }
  .badge { display: inline-block; font-size: 11px; padding: 0 7px; border-radius: 99px; margin-right: 6px; background: var(--surface-3); }
  .badge.generated { background: var(--accent-soft); color: var(--accent); }
  .empty { text-align: center; }
</style>
