# PayClean

Compare two payroll spreadsheets and list **every** difference: staff only in one file, staff whose ID changed,
name spelling, SSNIT / Ghana Card / bank account changes, branch or grade changes, every allowance, tax,
pension and deduction, totals, gross − deductions ≠ net errors, and duplicates.

How it works:

1. **Reads any layout.** Picks the payroll sheet in a multi-sheet workbook, finds the header row (even below
   titles and TOTAL rows), and skips blank, template and total rows. You can override the sheet and header row.
2. **Matches columns.** A local AI model (Ollama) works out which columns mean the same thing, even when they're named differently,
   split across several columns (summed), or derived (e.g. `SSF 13% − 2nd Tier 5%`). Built-in rules are used when
   Ollama isn't running. Everything is editable, and the mapping is remembered for the next time you load the same layouts.
3. **Compares exactly, in the browser.** Matches people by Staff ID, then by SSNIT/Ghana Card/account number,
   then by fuzzy name, and compares every mapped field with a rounding tolerance.
4. **The local model writes the analysis** (key findings, likely explanations, red flags, checks) from a compact summary.
   Everything stays on your machine: the AI runs in Ollama on localhost.

Output: Markdown report (preview, copy, download, print/PDF) and an Excel workbook of all differences.

## Run

```bash
npm install
npm run dev
```

PayClean uses [Ollama](https://ollama.com) on `localhost:11434`. Start it and pull a model, for example:

```bash
ollama pull qwen3:8b
```

The dev server proxies `/ollama` to Ollama (set `OLLAMA_HOST` in `.env` to point elsewhere), so there's no
CORS setup and it also works through a tunnel. The first installed model is picked automatically; choose another
in the Model field or set `VITE_OLLAMA_MODEL`. See `.env.example` for all settings.

Open http://localhost:5173, drop File A (baseline) and File B (comparison), and click **Compare payrolls**.

## Where things live

- `src/lib/excel.ts` (+ `excel.worker.ts`) – reading workbooks, sheet / header / data-row detection
- `src/lib/mapping.ts` – column mapping model and built-in matching rules
- `src/lib/compare.ts` – matching employees and finding differences
- `src/lib/report.ts` – Markdown report, Excel export, summary sent to the AI model
- `src/lib/prompt.ts` – AI prompts for column mapping and analysis
- `src/lib/ollama.ts` – Ollama API client
- `src/App.svelte`, `src/lib/FileDrop.svelte`, `src/lib/MappingEditor.svelte` – UI

## Build

```bash
npm run build   # static site in dist/
```

The built site has no dev-server proxy. Serve it with `npm run preview` (which keeps the `/ollama` proxy), or build
with `VITE_OLLAMA_URL=http://localhost:11434` and start Ollama with `OLLAMA_ORIGINS` set to the site's origin.

## GitHub Pages

Pushing to `main` builds and deploys the site with `.github/workflows/deploy.yml`. One-time setup: in the repo on
GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions**. The site is then at
`https://<user>.github.io/<repo>/`.

The hosted page runs entirely in the visitor's browser and calls **their own** Ollama at `http://localhost:11434`
(there's no proxy on Pages). Ollama only accepts pages it trusts, so each user allows the site once:

```bash
sudo systemctl edit ollama
```

```ini
[Service]
Environment="OLLAMA_ORIGINS=https://<user>.github.io"
```

```bash
sudo systemctl restart ollama
```

Recent Chrome versions also ask the first time a site wants to reach devices on your computer or network;
click **Allow**.

