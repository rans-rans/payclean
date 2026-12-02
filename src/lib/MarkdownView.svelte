<script lang="ts">
  import { marked } from 'marked';
  import DOMPurify from 'dompurify';
  import type { Snippet } from 'svelte';

  // Pass `md` to render Markdown, or children to render your own content (e.g. a report that streams in).
  // With children, pass whatever changes as `deps` so the contents list is rebuilt when it does.
  let { md = '', showToc = true, deps, children }: { md?: string; showToc?: boolean; deps?: unknown; children?: Snippet } = $props();

  interface TocItem { id: string; text: string; level: number }

  const html = $derived(md ? DOMPurify.sanitize(marked.parse(md, { gfm: true, breaks: false }) as string) : '');
  let toc = $state<TocItem[]>([]);
  let article: HTMLElement;

  // After each render: give headings ids, collect the contents list, wrap tables so they scroll.
  $effect(() => {
    void html;
    void deps;
    if (!article) return;
    const used = new Map<string, number>();
    const items: TocItem[] = [];
    article.querySelectorAll('h1, h2, h3').forEach((h) => {
      const base = (h.textContent ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
      const n = used.get(base) ?? 0;
      used.set(base, n + 1);
      h.id = n ? `${base}-${n}` : base;
      const level = +h.tagName[1];
      if (level > 1) items.push({ id: h.id, text: h.textContent ?? '', level });
    });
    article.querySelectorAll('a[href^="http"]').forEach((a) => {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    });
    toc = items;
  });

  function jump(e: MouseEvent, id: string) {
    e.preventDefault();
    article.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
</script>

<div class="md-layout" class:with-toc={showToc && toc.length > 2}>
  {#if showToc && toc.length > 2}
    <nav class="toc" aria-label="Contents">
      <div class="toc-title">Contents</div>
      {#each toc as t}
        <a href={`#${t.id}`} class="lvl{t.level}" onclick={(e) => jump(e, t.id)}>{t.text}</a>
      {/each}
    </nav>
  {/if}
  <article class="markdown" bind:this={article}>
    {#if children}{@render children()}{:else}{@html html}{/if}
  </article>
</div>

<style>
  .md-layout { display: block; }
  .md-layout.with-toc { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 24px; align-items: start; }
  .toc {
    position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow-y: auto;
    display: flex; flex-direction: column; gap: 2px; font-size: 13px;
    border-right: 1px solid var(--border); padding-right: 12px;
  }
  .toc-title { font-weight: 600; margin-bottom: 6px; }
  .toc a { color: var(--muted); text-decoration: none; padding: 3px 6px; border-radius: 6px; line-height: 1.35; }
  .toc a:hover { color: var(--text); background: var(--surface-3); }
  .toc a.lvl3 { padding-left: 18px; font-size: 12.5px; }
  @media (max-width: 860px) {
    .md-layout.with-toc { grid-template-columns: 1fr; }
    .toc { position: static; max-height: 220px; border-right: none; border-bottom: 1px solid var(--border); padding: 0 0 10px; }
  }
  @media print { .toc { display: none; } .md-layout.with-toc { display: block; } }
</style>
