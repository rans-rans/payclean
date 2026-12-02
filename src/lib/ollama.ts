/**
 * Ollama client (native /api endpoints).
 *
 * By default requests go to `/ollama`, which the Vite dev/preview server proxies to the local Ollama
 * (OLLAMA_HOST, default http://localhost:11434). That avoids CORS and also works through a tunnel.
 * Set VITE_OLLAMA_URL to call Ollama directly instead (it must then allow this site in OLLAMA_ORIGINS).
 */
export const DEFAULT_BASE = ((import.meta.env.VITE_OLLAMA_URL ?? '').trim() || '/ollama').replace(/\/+$/, '');
const NUM_CTX = Number(import.meta.env.VITE_OLLAMA_NUM_CTX) || 16384;
// Optional: VITE_OLLAMA_THINK=true/false forces reasoning models (qwen3, deepseek-r1…) to think or not.
// Unset (the default) leaves it to the model, so qwen3 thinks first.
const THINK_ENV = (import.meta.env.VITE_OLLAMA_THINK ?? '').trim();
const THINK = THINK_ENV ? { think: /^(1|true|yes|on)$/i.test(THINK_ENV) } : {};

export interface OllamaModel {
  id: string;
  displayName: string;
}

export interface StreamResult {
  text: string;
  finishReason?: string;
  promptTokens?: number;
  outputTokens?: number;
}

// When the page isn't on localhost (e.g. GitHub Pages), Ollama rejects it unless OLLAMA_ORIGINS allows this site.
const unreachable = (base: string) =>
  `Could not reach Ollama at ${url(base, '')}. Is \`ollama serve\` running?` +
  (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
    ? ''
    : ` Ollama must also allow this site: set OLLAMA_ORIGINS=${location.origin} and restart Ollama.`);

const url = (base: string, path: string) => `${(base.trim() || DEFAULT_BASE).replace(/\/+$/, '')}${path}`;

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return body?.error ?? `${res.status} ${res.statusText}`;
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

async function post(base: string, body: object, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url(base, '/api/chat'), {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new Error(unreachable(base));
  }
  if (!res.ok) throw new Error(await readError(res));
  return res;
}

/** Lists locally installed chat models (embedding-only models are skipped). */
export async function listModels(base: string): Promise<OllamaModel[]> {
  let res: Response;
  try {
    res = await fetch(url(base, '/api/tags'));
  } catch {
    throw new Error(unreachable(base));
  }
  if (!res.ok) throw new Error(await readError(res));
  const data = await res.json();
  return (data.models ?? [])
    .filter((m: any) => !/embed/i.test(m.name) && !(m.details?.families ?? []).some((f: string) => /bert/i.test(f)))
    .map((m: any) => ({
      id: m.name,
      displayName: [m.name, m.details?.parameter_size].filter(Boolean).join(' · '),
    }));
}

/** Non-streaming call that returns parsed JSON matching `schema` (Ollama structured outputs). */
export async function generateJson<T>(opts: {
  base: string;
  model: string;
  system: string;
  user: string;
  schema: object;
  signal?: AbortSignal;
}): Promise<T> {
  const res = await post(
    opts.base,
    {
      model: opts.model,
      stream: false,
      ...THINK,
      format: opts.schema,
      options: { temperature: 0, num_ctx: NUM_CTX },
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
      ],
    },
    opts.signal,
  );
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  const text: string = data.message?.content ?? '';
  if (!text.trim()) throw new Error('Ollama returned an empty response.');
  return JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')) as T;
}

/** Streams a chat reply (NDJSON) and invokes onText with the accumulated text as it arrives. */
export async function streamGenerate(opts: {
  base: string;
  model: string;
  system: string;
  user: string;
  signal?: AbortSignal;
  onText: (text: string) => void;
}): Promise<StreamResult> {
  const res = await post(
    opts.base,
    {
      model: opts.model,
      stream: true,
      ...THINK,
      options: { num_ctx: NUM_CTX },
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
      ],
    },
    opts.signal,
  );
  if (!res.body) throw new Error('Ollama returned no response body.');

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const result: StreamResult = { text: '' };
  let buffer = '';

  const handleLine = (line: string) => {
    if (!line.trim()) return;
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(chunk.error);
    // Thinking models put their reasoning in message.thinking; only the answer goes in the report.
    if (chunk.message?.content) result.text += chunk.message.content;
    if (chunk.done) {
      result.finishReason = chunk.done_reason;
      result.promptTokens = chunk.prompt_eval_count;
      result.outputTokens = chunk.eval_count;
    }
    opts.onText(result.text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart());
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      handleLine(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 1);
    }
  }
  handleLine(buffer);

  // Drop inline <think> blocks, and a ```markdown fence wrapping the whole answer, so it previews properly.
  result.text = result.text
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, '$1');
  opts.onText(result.text);
  return result;
}
