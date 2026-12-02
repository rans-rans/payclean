<script lang="ts">
  import { untrack } from 'svelte';
  import { marked } from 'marked';
  import DOMPurify from 'dompurify';
  import FileDrop from './lib/FileDrop.svelte';
  import ReportViewer from './lib/ReportViewer.svelte';
  import { listReports, saveReport, type SavedReport } from './lib/history';
  import MappingEditor from './lib/MappingEditor.svelte';
  import MarkdownView from './lib/MarkdownView.svelte';
  import type { SheetData, Workbook } from './lib/excel';
  import { layoutSignature, ruleMapping, sanitizeMapping, unmappedColumns, type FieldMap } from './lib/mapping';
  import { compare, DEFAULT_OPTIONS, type CompareOptions, type CompareResult } from './lib/compare';
  import { buildDigest, buildMarkdown, buildWorkbook } from './lib/report';
  import { DEFAULT_BASE, generateJson, listModels, streamGenerate, type OllamaModel } from './lib/ollama';
  import { ANALYSIS_SYSTEM, MAPPING_SCHEMA, MAPPING_SYSTEM, buildAnalysisPrompt, buildMappingPrompt } from './lib/prompt';

  const LS_URL = 'payclean.ollamaUrl';
  const LS_MODEL = 'payclean.ollamaModel';
  const LS_OPTS = 'payclean.options';
  const LS_MAP = 'payclean.mapping.';
  const ENV_MODEL = (import.meta.env.VITE_OLLAMA_MODEL ?? '').trim();

  const store = {
    get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} },
    del: (k: string) => { try { localStorage.removeItem(k); } catch {} },
  };
  const loadJson = <T,>(k: string, fallback: T): T => {
    try { return { ...fallback, ...JSON.parse(store.get(k) ?? '') }; } catch { return fallback; }
  };

  // ---- page tabs (#viewer opens the Report viewer) ----
  type Page = 'compare' | 'viewer';
  const pageFromHash = (): Page => (location.hash === '#viewer' ? 'viewer' : 'compare');
  let page = $state<Page>(pageFromHash());
  let savedReports = $state.raw<SavedReport[]>(listReports());
  function go(p: Page) {
    page = p;
    window.history.replaceState(null, '', p === 'viewer' ? '#viewer' : location.pathname + location.search);
    window.scrollTo(0, 0);
  }

  // ---- settings ----
  let baseUrl = $state(store.get(LS_URL) || DEFAULT_BASE);
  let model = $state(store.get(LS_MODEL) || ENV_MODEL);
  let models = $state<OllamaModel[]>([]);
  let modelsMsg = $state('');
  let serverOk = $state(false);
  // AI features need a reachable Ollama and a model name.
  const hasKey = $derived(serverOk && !!model.trim());

  $effect(() => {
    if (baseUrl.trim() && baseUrl.trim() !== DEFAULT_BASE) store.set(LS_URL, baseUrl.trim());
    else store.del(LS_URL);
  });
  $effect(() => {
    if (model.trim()) store.set(LS_MODEL, model.trim());
  });

  // ---- files ----
  let wbA = $state.raw<Workbook | null>(null);
  let wbB = $state.raw<Workbook | null>(null);
  let sheetA = $state.raw<SheetData | null>(null);
  let sheetB = $state.raw<SheetData | null>(null);

  // ---- mapping ----
  let fields = $state<FieldMap[]>([]);
  let mappingMsg = $state('');
  let mappingBusy = $state(false);
  let lastSig = '';

  // ---- options ----
  let options = $state<CompareOptions & { ai: boolean }>(loadJson(LS_OPTS, { ...DEFAULT_OPTIONS, ai: true }));
  let extra = $state('');
  $effect(() => { store.set(LS_OPTS, JSON.stringify(options)); });

  // ---- results ----
  let running = $state(false);
  let result = $state.raw<CompareResult | null>(null);
  let baseMd = $state('');
  let aiMd = $state('');
  let aiState = $state<'idle' | 'running' | 'done' | 'error' | 'stopped'>('idle');
  let error = $state('');
  let notice = $state('');
  let usage = $state('');
  let view = $state<'preview' | 'markdown'>('preview');
  let copied = $state(false);
  let controller: AbortController | null = null;

  marked.setOptions({ gfm: true, breaks: false });
  const toHtml = (md: string) => (md ? DOMPurify.sanitize(marked.parse(md) as string) : '');
  const splitAt = $derived(Math.max(0, baseMd.indexOf('\n## 1. Summary')));
  const headHtml = $derived(toHtml(baseMd.slice(0, splitAt)));
  const restHtml = $derived(toHtml(baseMd.slice(splitAt)));
  const aiHtml = $derived(toHtml(aiMd));
  const fullMd = $derived(result ? buildMarkdownWithAi() : '');
  function buildMarkdownWithAi() {
    if (!aiMd.trim()) return baseMd;
    // Put the AI analysis right after the title block.
    const cut = baseMd.indexOf('\n## 1. Summary');
    return cut === -1 ? `${aiMd}\n\n${baseMd}` : `${baseMd.slice(0, cut)}\n${aiMd.trim()}\n${baseMd.slice(cut)}`;
  }

  // When the chosen sheets change: restore saved mapping, else rules, then let the AI refine.
  $effect(() => {
    const a = sheetA;
    const b = sheetB;
    if (!a || !b) return;
    const sig = layoutSignature(a, b);
    if (sig === lastSig) return;
    lastSig = sig;
    untrack(() => applyInitialMapping(a, b, sig));
  });

  function applyInitialMapping(a: SheetData, b: SheetData, sig: string) {
    result = null;
    const saved = store.get(LS_MAP + sig);
    if (saved) {
      const restored = sanitizeMapping(JSON.parse(saved), a, b);
      if (restored.length) {
        fields = restored;
        mappingMsg = 'Restored the mapping you used last time for these file layouts.';
        return;
      }
    }
    fields = ruleMapping(a, b);
    mappingMsg = `Matched ${fields.length} fields using built-in rules.`;
    if (hasKey) aiMapping();
  }

  async function aiMapping() {
    if (!sheetA || !sheetB || !hasKey) return;
    mappingBusy = true;
    mappingMsg = `${model} is working out which columns correspond… (local models can take a minute)`;
    try {
      const res = await generateJson<{ fields: unknown[] }>({
        base: baseUrl,
        model: model.trim(),
        system: MAPPING_SYSTEM,
        user: buildMappingPrompt(sheetA, sheetB, extra),
        schema: MAPPING_SCHEMA,
      });
      const mapped = sanitizeMapping(res.fields, sheetA, sheetB);
      if (!mapped.some((f) => f.kind === 'id' || f.kind === 'name' || f.kind === 'identifier')) {
        throw new Error('The model did not find an ID or name column; kept the rule-based mapping.');
      }
      fields = mapped;
      mappingMsg = `${model} mapped ${mapped.length} fields. Review them below, then compare.`;
    } catch (e) {
      mappingMsg = `AI mapping failed: ${e instanceof Error ? e.message : String(e)} — using rule-based mapping.`;
    } finally {
      mappingBusy = false;
    }
  }

  function resetRules() {
    if (!sheetA || !sheetB) return;
    fields = ruleMapping(sheetA, sheetB);
    mappingMsg = `Matched ${fields.length} fields using built-in rules.`;
  }

  async function loadModels() {
    modelsMsg = 'Connecting to Ollama…';
    try {
      models = await listModels(baseUrl);
      serverOk = true;
      if (!models.length) {
        modelsMsg = 'Ollama is running but has no models. Pull one, e.g. `ollama pull qwen3:8b`, then click Refresh.';
      } else {
        if (!models.some((m) => m.id === model.trim())) model = models[0].id;
        modelsMsg = `Connected · ${models.length} model${models.length === 1 ? '' : 's'} installed`;
      }
    } catch (e) {
      serverOk = false;
      models = [];
      modelsMsg = e instanceof Error ? e.message : String(e);
    }
  }
  loadModels();

  const canRun = $derived(!!sheetA && !!sheetB && fields.length > 0 && !running && !mappingBusy);

  async function run() {
    if (!sheetA || !sheetB || !wbA || !wbB) return;
    error = notice = usage = '';
    aiMd = '';
    aiState = 'idle';
    view = 'preview';
    const usable = $state.snapshot(fields).filter((f) => f.a.length && f.b.length);
    let res: CompareResult;
    try {
      res = compare(sheetA, sheetB, usable, $state.snapshot(options), {
        fileA: wbA.fileName,
        fileB: wbB.fileName,
        unmappedA: unmappedColumns(sheetA, usable, 'a'),
        unmappedB: unmappedColumns(sheetB, usable, 'b'),
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      return;
    }
    store.set(LS_MAP + layoutSignature(sheetA, sheetB), JSON.stringify(usable));
    result = res;
    baseMd = buildMarkdown(res);
    setTimeout(() => document.getElementById('report')?.scrollIntoView({ behavior: 'smooth' }), 50);

    if (!options.ai || !hasKey) {
      saveGenerated();
      return;
    }
    running = true;
    aiState = 'running';
    controller = new AbortController();
    try {
      const out = await streamGenerate({
        base: baseUrl,
        model: model.trim(),
        system: ANALYSIS_SYSTEM,
        user: buildAnalysisPrompt(buildDigest(res), extra),
        signal: controller.signal,
        onText: (t) => (aiMd = t),
      });
      aiState = 'done';
      if (out.finishReason && !['stop', 'length'].includes(out.finishReason)) notice = `The model stopped early (${out.finishReason}).`;
      if (out.promptTokens != null) usage = `AI: ${out.promptTokens.toLocaleString()} in · ${(out.outputTokens ?? 0).toLocaleString()} out tokens`;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') aiState = 'stopped';
      else {
        aiState = 'error';
        notice = `AI analysis failed (the comparison below is still complete): ${e instanceof Error ? e.message : String(e)}`;
      }
    } finally {
      running = false;
      controller = null;
      saveGenerated();
    }
  }

  function saveGenerated() {
    const name = `Payroll comparison — ${wbA?.fileName ?? 'A'} vs ${wbB?.fileName ?? 'B'}`;
    saveReport(fullMd.replace('# Payroll Comparison Report', `# ${name}`), 'generated', name);
    savedReports = listReports();
  }

  function stop() { controller?.abort(); }

  async function copy() {
    await navigator.clipboard.writeText(fullMd);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }

  const stamp = () => new Date().toISOString().slice(0, 10);
  function downloadMd() {
    const blob = new Blob([fullMd], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `payroll-comparison-${stamp()}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  async function downloadXlsx() {
    if (!result) return;
    const [XLSX, wb] = await Promise.all([import('xlsx'), buildWorkbook(result)]);
    XLSX.writeFile(wb, `payroll-differences-${stamp()}.xlsx`);
  }
</script>

<header class="topbar">
  <div class="brand">
    <span class="logo" aria-hidden="true">₵</span>
    <div>
      <h1>PayClean</h1>
      <p class="muted small">Find every difference between two payroll spreadsheets: people, IDs, names, bank details, allowances, taxes and deductions.</p>
    </div>
    <nav class="page-tabs" aria-label="Sections">
      <button type="button" class:active={page === 'compare'} aria-current={page === 'compare' ? 'page' : undefined} onclick={() => go('compare')}>Compare payrolls</button>
      <button type="button" class:active={page === 'viewer'} aria-current={page === 'viewer' ? 'page' : undefined} onclick={() => go('viewer')}>
        Report viewer{#if savedReports.length}<span class="count">{savedReports.length}</span>{/if}
      </button>
    </nav>
  </div>
</header>

<svelte:window onhashchange={() => (page = pageFromHash())} />

<main class:hidden-page={page !== 'viewer'}>
  <ReportViewer bind:history={savedReports} />
</main>

<main class:hidden-page={page !== 'compare'}>
  <section class="card">
    <h2>1. AI settings (Ollama) <span class="muted small normal">(optional — used for column matching and the written analysis)</span></h2>
    <div class="grid-2">
      <div class="field">
        <label for="ollama-url">Ollama server</label>
        <div class="row">
          <input id="ollama-url" bind:value={baseUrl} placeholder={DEFAULT_BASE} autocomplete="off" spellcheck="false" />
          <button type="button" class="ghost" onclick={loadModels}>Refresh</button>
        </div>
        <span class="small muted">
          {#if baseUrl.trim() === '/ollama'}<code>/ollama</code> is proxied by the dev server to your local Ollama (localhost:11434).{:else}Called directly from the browser; Ollama must allow this page in <code>OLLAMA_ORIGINS</code>.{/if}
        </span>
      </div>
      <div class="field">
        <label for="model">Model</label>
        {#if models.length}
          <select id="model" bind:value={model}>
            {#if model && !models.some((m) => m.id === model)}<option value={model}>{model}</option>{/if}
            {#each models as m}<option value={m.id}>{m.displayName}</option>{/each}
          </select>
        {:else}
          <input id="model" bind:value={model} placeholder="e.g. qwen3:8b" spellcheck="false" />
        {/if}
        <span class="small muted" class:warn={!serverOk || !models.length}>{modelsMsg}</span>
      </div>
    </div>
    <p class="small muted note">
      Everything runs on this computer: the comparison in your browser, the AI on your local Ollama. Nothing is sent to the internet.
    </p>
  </section>

  <section class="card">
    <h2>2. Payroll files</h2>
    <div class="grid-2">
      <FileDrop label="File A — baseline" hint="e.g. system export / last month" bind:workbook={wbA} bind:sheet={sheetA} disabled={running} />
      <FileDrop label="File B — comparison" hint="e.g. Excel payroll / this month" bind:workbook={wbB} bind:sheet={sheetB} disabled={running} />
    </div>
  </section>

  {#if sheetA && sheetB}
    <section class="card">
      <div class="section-head">
        <h2>3. Column matching</h2>
        <div class="row">
          <button type="button" class="ghost" onclick={aiMapping} disabled={!hasKey || mappingBusy || running} title={hasKey ? '' : 'Start Ollama and pick a model first'}>
            {#if mappingBusy}<span class="spinner"></span>{/if} Auto-match with AI
          </button>
          <button type="button" class="ghost" onclick={resetRules} disabled={mappingBusy || running}>Reset to built-in rules</button>
        </div>
      </div>
      <p class="small muted mapping-msg">
        {mappingMsg}
        Each row is one thing to compare. If a value is split across several columns, add them all and they are summed; click <b>+</b> to subtract a column instead.
      </p>
      <MappingEditor bind:fields sheetA={sheetA} sheetB={sheetB} disabled={mappingBusy || running} />
    </section>

    <section class="card">
      <h2>4. Options</h2>
      <div class="opts">
        <label class="opt">
          <span>Ignore amount differences up to</span>
          <input type="number" min="0" step="0.01" bind:value={options.tolerance} />
          <span class="small muted">e.g. 0.05 hides rounding (3956.37 vs 3956.38)</span>
        </label>
        <label class="opt">
          <span>Name match strictness</span>
          <select bind:value={options.nameThreshold}>
            <option value={0.95}>Strict (95%)</option>
            <option value={0.85}>Normal (85%)</option>
            <option value={0.75}>Loose (75%)</option>
          </select>
          <span class="small muted">Used to pair people whose IDs differ</span>
        </label>
        <div class="opt checks">
          <span class="check"><input type="checkbox" id="blank0" bind:checked={options.blankAsZero} /><label for="blank0">Treat blank amounts as 0</label></span>
          <span class="check"><input type="checkbox" id="order" bind:checked={options.flagNameOrder} /><label for="order">Report names that only differ in word order</label></span>
          <span class="check"><input type="checkbox" id="ai" bind:checked={options.ai} disabled={!hasKey} /><label for="ai">Add AI analysis (key findings, red flags){hasKey ? '' : ' — needs Ollama and a model'}</label></span>
        </div>
      </div>
      <label class="field extra">
        <span>Notes for the AI <span class="muted small">(optional)</span></span>
        <textarea rows="2" bind:value={extra} placeholder="e.g. File A is the HR system export, File B is the finance Excel. Staff IDs changed to a new format this month."></textarea>
      </label>
      <div class="actions">
        <button type="button" class="primary" disabled={!canRun} onclick={run}>Compare payrolls</button>
        {#if running}
          <button type="button" class="danger" onclick={stop}>Stop AI analysis</button>
          <span class="muted small"><span class="spinner"></span> {model} is writing the analysis…</span>
        {/if}
      </div>
    </section>
  {/if}

  {#if error}<div class="alert error-box">{error}</div>{/if}
  {#if notice}<div class="alert warn-box">{notice}</div>{/if}

  {#if result}
    <section class="card report-card" id="report">
      <div class="report-head">
        <div class="tabs" role="tablist">
          <button role="tab" class:active={view === 'preview'} aria-selected={view === 'preview'} onclick={() => (view = 'preview')}>Preview</button>
          <button role="tab" class:active={view === 'markdown'} aria-selected={view === 'markdown'} onclick={() => (view = 'markdown')}>Markdown</button>
        </div>
        <div class="row">
          {#if usage}<span class="muted small">{usage}</span>{/if}
          <button type="button" class="ghost" onclick={copy}>{copied ? 'Copied!' : 'Copy'}</button>
          <button type="button" class="ghost" disabled={running} onclick={downloadMd}>Download .md</button>
          <button type="button" class="ghost" onclick={downloadXlsx}>Download .xlsx</button>
          <button type="button" class="ghost" disabled={running} onclick={() => window.print()}>Print / PDF</button>
        </div>
      </div>
      {#if view === 'preview'}
        <MarkdownView deps={[headHtml, aiHtml, restHtml, aiState]}>
          {@html headHtml}
          {#if aiState !== 'idle'}
            <div class="ai-box">
              {#if aiHtml}{@html aiHtml}{:else if aiState === 'running'}<p class="muted"><span class="spinner"></span> {model} is analysing the differences…</p>{/if}
            </div>
          {/if}
          {@html restHtml}
        </MarkdownView>
      {:else}
        <textarea class="raw" readonly value={fullMd}></textarea>
      {/if}
    </section>
  {/if}
</main>
