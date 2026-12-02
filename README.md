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

Live site: **https://rans-rans.github.io/payclean/**

Pushing to `main` builds and deploys the site with `.github/workflows/deploy.yml`. One-time setup: in the repo on
GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions**.

The build uses relative paths, so the same output works at `https://rans-rans.github.io/payclean/`, on a custom
domain, or in any sub-folder.

### Custom domain (optional)

1. At your DNS provider, add a **CNAME** record: name `payclean` (your subdomain), value `rans-rans.github.io`.
   On Cloudflare, set it to *DNS only* (grey cloud).
2. Recommended: verify the parent domain under your GitHub account **Settings → Pages → Add a domain**.
3. In this repo: **Settings → Pages → Custom domain**, enter e.g. `payclean.yourdomain.com`, save, and tick
   **Enforce HTTPS** once the certificate is ready. No `CNAME` file is needed because the site deploys with Actions.
4. Add the new address to `OLLAMA_ORIGINS` (see below), e.g.
   `OLLAMA_ORIGINS=https://rans-rans.github.io,https://payclean.yourdomain.com`.

### Let the hosted site use your Ollama

The hosted page runs entirely in your browser and calls **your own** Ollama at `http://localhost:11434` (there's
no proxy on Pages, and nothing leaves your computer). Ollama only answers pages it trusts, and by default that's
just `localhost`, so allow the site once.

**Linux (Ollama installed as a systemd service)**

1. Open an override file for the service:

   ```bash
   sudo systemctl edit ollama
   ```

2. The editor shows a mostly empty file. Type your settings **between the two `###` comment lines at the top**;
   anything below the second comment is discarded:

   ```
   ### Editing /etc/systemd/system/ollama.service.d/override.conf
   ### Anything between here and the comment below will become the contents of the drop-in file

   [Service]
   Environment="OLLAMA_ORIGINS=https://rans-rans.github.io"

   ### Edits below this comment will be discarded
   ...
   ```

   Use the origin only: `https://rans-rans.github.io`, with no `/payclean` path and no trailing slash. Ollama
   adds it to its built-in `localhost` list, so running PayClean locally keeps working.

3. Save, close the editor, and restart Ollama:

   ```bash
   sudo systemctl restart ollama
   ```

4. Check that it took effect. The list should start with the site you added:

   ```bash
   journalctl -u ollama -n 30 --no-pager | grep -o "OLLAMA_ORIGINS:\[[^]]*" | head -1
   ```

**Adding more settings later**

Run `sudo systemctl edit ollama` again. Your earlier lines are still there. Add one `Environment=` line per
setting under the same `[Service]` header, then restart Ollama:

```ini
[Service]
Environment="OLLAMA_ORIGINS=https://rans-rans.github.io,https://example.com"
Environment="OLLAMA_KEEP_ALIVE=10m"
```

- To allow several sites, put them in **one** `OLLAMA_ORIGINS` value, separated by commas. A second
  `OLLAMA_ORIGINS=` line replaces the first instead of adding to it.
- Every other variable (`OLLAMA_KEEP_ALIVE`, `OLLAMA_CONTEXT_LENGTH`, `OLLAMA_HOST`, …) gets its own line.

**macOS / Windows (Ollama desktop app)**

- macOS: `launchctl setenv OLLAMA_ORIGINS "https://rans-rans.github.io"`, then quit and reopen Ollama.
- Windows: add `OLLAMA_ORIGINS` = `https://rans-rans.github.io` under *Edit the system environment variables →
  Environment Variables*, then quit Ollama from the tray and reopen it.

**In the browser**

Open https://rans-rans.github.io/payclean/. Section 1 should say *Connected · N models installed*. Recent
Chrome and Edge versions ask once whether the site may access devices on your local network: click **Allow**.
Chrome, Edge and Firefox work. Safari may block `http://localhost` from an https site, so use another browser.
If it still can't connect, the error message on the page says what to check.
