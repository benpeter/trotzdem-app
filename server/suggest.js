// Label suggestions from similar tasks: the example tasks are embedded once per model (the vectors
// are kept on disk), the most similar ones are found for a task, and they vote on its labels. The
// embedding model runs in the gateway (local-model.js, by default multilingual-e5-small) or in
// Ollama. A chat model in Ollama, if one is named, picks the labels instead, within a JSON schema of
// the labels in use; on one real vault the votes alone were as good (README, Suggestions).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DEFAULT_BARS, exampleTasks, nearest, prompt, suggestions, votes } from '../core/suggest.js';
import { TEXT_SYSTEM, picksOf, textPrompt } from '../core/suggest.js'; // download only
import { displayText } from '../core/task.js';
import { loadTransformers } from './local-model.js';

// The models the settings offer; 2026-12-16 check on the 150 newest tasks in README, Suggestions.
export const MODELS = {
  'e5-small': {
    label: 'multilingual-e5-small', size: '145 MB download', engine: 'local',
    id: 'Xenova/multilingual-e5-small', dtype: 'q8', pooling: 'mean', prefix: 'query: ',
  },
  embeddinggemma: {
    label: 'EmbeddingGemma 300M', size: '326 MB download', engine: 'local',
    id: 'onnx-community/embeddinggemma-300m-ONNX', dtype: 'q8', sentenceEmbedding: true, prefix: 'task: classification | query: ',
  },
  ollama: { label: 'Qwen3 Embedding 0.6B in Ollama', size: 'needs Ollama', engine: 'ollama' },
};

const BATCH = 64;
// Task texts are short: a small context keeps Ollama's embedding model at about 0.7 GB instead of 4.6.
const EMBED_CONTEXT = 512;
const REMEMBER = 300;
// How long Ollama keeps a model loaded after a request.
const KEEP_ALIVE = '30m';

class Loading extends Error {}

export function createSuggester({
  allTasks, facets, settings = () => ({ model: 'e5-small', bars: DEFAULT_BARS }), fetch = globalThis.fetch,
  loadLocal = loadTransformers, cacheFile = null, base = 'http://127.0.0.1:11434',
  ollamaModel = 'qwen3-embedding:0.6b', chatModel = null, timeoutMs = 120_000,
}) {
  const stores = new Map();
  const engines = new Map();
  const answers = new Map();
  let queue = Promise.resolve();
  const nameOf = (key) => (MODELS[key].engine === 'ollama' ? ollamaModel : MODELS[key].id);

  async function post(path, body) {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
    return res.json();
  }

  // A model in the gateway loads in the background; until it is there, asking says how far it got.
  function engine(key) {
    let e = engines.get(key);
    if (!e) {
      e = { fn: null, error: null, progress: 0 };
      e.ready = loadLocal(MODELS[key], (p) => { e.progress = p; }).then((fn) => { e.fn = fn; }, (err) => { e.error = err; });
      engines.set(key, e);
    }
    return e;
  }

  function embedder(key) {
    const spec = MODELS[key];
    if (spec.engine === 'ollama') {
      return async (batch) => (await post('/api/embed', {
        model: ollamaModel, input: batch, options: { num_ctx: EMBED_CONTEXT }, keep_alive: KEEP_ALIVE,
      })).embeddings;
    }
    const e = engine(key);
    if (e.fn) return e.fn;
    if (e.error) {
      engines.delete(key);
      throw new Error(`couldn't load ${spec.label}: ${e.error.message}`);
    }
    throw new Loading(`loading ${spec.label} (${e.progress}%)`);
  }

  async function vectorsOf(key) {
    if (stores.has(key)) return stores.get(key);
    const vectors = new Map();
    stores.set(key, vectors);
    try {
      const saved = JSON.parse(await readFile(cacheFile(key), 'utf8'));
      if (saved.model === nameOf(key)) for (const [text, vec] of Object.entries(saved.vectors)) vectors.set(text, vec);
    } catch {
      // no cache yet
    }
    return vectors;
  }

  async function embed(key, texts) {
    const vectors = await vectorsOf(key);
    const missing = [...new Set(texts)].filter((t) => !vectors.has(t));
    if (!missing.length) return vectors;
    const fn = embedder(key);
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      const out = await fn(batch);
      batch.forEach((t, j) => vectors.set(t, out[j]));
    }
    if (cacheFile) {
      await mkdir(dirname(cacheFile(key)), { recursive: true });
      await writeFile(cacheFile(key), JSON.stringify({ model: nameOf(key), vectors: Object.fromEntries(vectors) }));
    }
    return vectors;
  }

  // The labels in use and the examples most like a task, or why there are none.
  async function similar(task, model) {
    const f = facets();
    const examples = exampleTasks(allTasks(), f);
    const text = displayText(task);
    let vectors;
    try {
      vectors = await embed(model, [...examples.map((e) => e.text), text]);
    } catch (e) {
      const reason = e instanceof Loading || MODELS[model].engine === 'local' ? e.message : `Ollama isn't answering at ${base} (${e.message})`;
      return { reason };
    }
    return { f, hits: nearest(vectors.get(text), examples.map((e) => ({ ...e, vec: vectors.get(e.text) })), { skipText: text }) };
  }

  async function run(task, { model, bars }) {
    const { f, hits, reason } = await similar(task, model);
    if (!hits) return { source: 'off', suggestions: [], reason };
    if (!chatModel) return { source: 'neighbours', suggestions: suggestions(task, { votes: votes(hits), bars }) };
    try {
      const { messages, schema } = prompt(task, hits, f);
      const res = await post('/api/chat', {
        model: chatModel, messages, format: schema, stream: false, think: false, options: { temperature: 0 }, keep_alive: KEEP_ALIVE,
      });
      return { source: 'model', suggestions: suggestions(task, { picks: JSON.parse(res.message.content), votes: votes(hits), bars }) };
    } catch (e) {
      return { source: 'neighbours', suggestions: suggestions(task, { votes: votes(hits), bars }), reason: `chat model: ${e.message}` };
    }
  }

  // One request at a time, so a quick walk through the list doesn't pile up model calls.
  const serial = (fn) => {
    const p = queue.then(fn);
    queue = p.catch(() => {});
    return p;
  };

  return {
    suggest(task) {
      const cfg = settings();
      const key = `${cfg.model} ${JSON.stringify(cfg.bars)}\n${task.path}\n${task.raw}`;
      if (answers.has(key)) return answers.get(key);
      const p = serial(() => run(task, cfg));
      answers.set(key, p);
      if (answers.size > REMEMBER) answers.delete(answers.keys().next().value);
      p.then((r) => { if (r.source === 'off') answers.delete(key); }, () => answers.delete(key));
      return p;
    },
    // Download only, from here
    // For a plugin that suggests labels, too: what its answer is about, which is the task's text and note, what it is asked, or null when
    // there is nothing to go by, and what of its answer is offered for the task as it is now.
    about: (task) => [TEXT_SYSTEM, settings().model, task.path, displayText(task)].join('\n'),
    async question(task) {
      const { f, hits } = await serial(() => similar(task, settings().model));
      if (!hits || ![f.areas, f.projects, f.tags].some((x) => x.length)) return null;
      return { prompt: textPrompt(task, hits, f), read: (answer) => picksOf(answer, f) };
    },
    async picked(task, picks) {
      const { f, hits } = await serial(() => similar(task, settings().model));
      return hits ? suggestions(task, { picks: picksOf(picks, f), votes: votes(hits) }) : [];
    },
    // to here.
    // Loads the model of the settings and embeds the examples ahead of the first question.
    async warm() {
      const { model } = settings();
      if (MODELS[model].engine === 'local') {
        const e = engine(model);
        await e.ready;
        // A failed load stays for the next question to report, and that one tries again.
        if (e.error) throw e.error;
      }
      return serial(() => embed(model, exampleTasks(allTasks(), facets()).map((e) => e.text)));
    },
  };
}
