import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseFile } from '../../core/file.js';
import { DEFAULT_BARS } from '../../core/suggest.js';
import { createSuggester, MODELS } from '../../server/suggest.js';

// A toy embedding: how often each of a few letters occurs.
const embed = (s) => [...'aeiourst'].map((c) => s.toLowerCase().split(c).length - 1);

function fakeOllama({ chat = { area: 'acme', project: 'kitchen', tags: [], waiting: false }, failChat = false, down = false } = {}) {
  const calls = [];
  const fetch = async (url, { body }) => {
    const req = JSON.parse(body);
    calls.push({ path: new URL(url).pathname, req });
    if (down) throw new Error('connect ECONNREFUSED');
    if (url.endsWith('/api/embed')) return Response.json({ embeddings: req.input.map(embed) });
    if (failChat) return new Response('model not found', { status: 404 });
    return Response.json({ message: { content: JSON.stringify(chat) } });
  };
  return { fetch, calls };
}

// The in-process models: records what was loaded and what was embedded.
function fakeLocal({ fail = 0 } = {}) {
  const loads = [];
  const embedded = [];
  let failures = fail;
  const loadLocal = async (spec, onProgress) => {
    loads.push(spec);
    onProgress?.(40);
    if (failures-- > 0) throw new Error('fetch failed');
    return async (texts) => (embedded.push(...texts), texts.map(embed));
  };
  return { loadLocal, loads, embedded };
}

const all = parseFile('B.md', [
  '- [x] Draft the kitchen rollout plan #a/acme #p/kitchen',
  '- [ ] Review the kitchen rollout #a/acme #p/kitchen #now',
  '- [ ] Buy garden soil #a/home #now',
].join('\n')).tasks;
const facets = { areas: [['acme', 2], ['home', 1]], projects: [['kitchen', 2]], tags: [] };
const task = parseFile('Inbox.md', '- [ ] Plan the kitchen rollout call').tasks[0];
const ollamaSettings = { model: 'ollama', bars: DEFAULT_BARS };

async function setup({ ollama = fakeOllama(), local = fakeLocal(), settings = ollamaSettings, ...opts } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tro-suggest-'));
  const cacheFile = (model) => join(dir, `embeddings-${model}.json`);
  const current = { ...settings };
  const s = createSuggester({
    allTasks: () => all, facets: () => facets, fetch: ollama.fetch, loadLocal: local.loadLocal, cacheFile, ...(settings ? { settings: () => current } : {}), ...opts,
  });
  return { s, cacheFile, current, ollama, local };
}

test('suggest asks the chat model with the neighbours and returns its picks as suggestions', async () => {
  const { s, ollama } = await setup({ chatModel: 'a-chat-model' });
  const r = await s.suggest(task);
  assert.equal(r.source, 'model');
  assert.deepEqual(r.suggestions.map((x) => x.label), ['area acme', '+kitchen']);
  const chat = ollama.calls.find((c) => c.path === '/api/chat').req;
  assert.equal(chat.stream, false);
  assert.deepEqual(chat.format.properties.project.enum, ['', 'kitchen']);
  assert.match(chat.messages.at(-1).content, /Review the kitchen rollout/);
  const { s: picky } = await setup({ ollama: fakeOllama({ chat: { area: 'home', project: 'kitchen', tags: [], waiting: true } }), chatModel: 'a-chat-model' });
  assert.deepEqual((await picky.suggest(task)).suggestions.map((x) => x.label), ['area home', '+kitchen']);
});

test('examples are embedded once and kept on disk; the same task line is answered from memory', async () => {
  const { s, cacheFile, ollama } = await setup({ chatModel: 'a-chat-model' });
  await s.suggest(task);
  await s.suggest(task);
  assert.equal(ollama.calls.filter((c) => c.path === '/api/chat').length, 1);
  const embedded = ollama.calls.filter((c) => c.path === '/api/embed').flatMap((c) => c.req.input);
  assert.deepEqual(embedded.sort(), ['Buy garden soil', 'Draft the kitchen rollout plan', 'Plan the kitchen rollout call', 'Review the kitchen rollout'].sort());
  const again = fakeOllama();
  const s2 = createSuggester({ allTasks: () => all, facets: () => facets, fetch: again.fetch, cacheFile, settings: () => ollamaSettings, chatModel: 'a-chat-model' });
  await s2.suggest(task);
  assert.deepEqual(again.calls.filter((c) => c.path === '/api/embed').flatMap((c) => c.req.input), []);
});

test('without the chat model the neighbours vote; without Ollama there are no suggestions and a reason', async () => {
  const { s } = await setup({ ollama: fakeOllama({ failChat: true }), chatModel: 'a-chat-model' });
  const r = await s.suggest(task);
  assert.equal(r.source, 'neighbours');
  assert.deepEqual(r.suggestions.map((x) => x.label), ['area acme', '+kitchen']);
  const { s: off } = await setup({ ollama: fakeOllama({ down: true }) });
  const o = await off.suggest(task);
  assert.equal(o.source, 'off');
  assert.deepEqual(o.suggestions, []);
  assert.match(o.reason, /Ollama/);
});

test('Ollama embeddings use a short context', async () => {
  const { s, ollama } = await setup();
  await s.suggest(task);
  assert.deepEqual(ollama.calls.map((c) => c.path), ['/api/embed']);
  assert.equal(ollama.calls[0].req.options.num_ctx, 512);
});

test('by default multilingual-e5-small runs in the gateway: no Ollama, the model\'s query prefix', async () => {
  assert.deepEqual(Object.keys(MODELS), ['e5-small', 'embeddinggemma', 'ollama']);
  const { s, ollama, local } = await setup({ settings: null });
  await s.warm();
  const r = await s.suggest(task);
  assert.equal(r.source, 'neighbours');
  assert.deepEqual(r.suggestions.map((x) => x.label), ['area acme', '+kitchen']);
  assert.deepEqual(ollama.calls, []);
  assert.equal(local.loads.length, 1);
  assert.equal(local.loads[0].id, 'Xenova/multilingual-e5-small');
  assert.equal(local.loads[0].prefix, 'query: ');
  assert.ok(local.embedded.includes('Plan the kitchen rollout call'));
});

test('while a model loads there are no suggestions and the reason says how far; a failed load is tried again', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const loads = [];
  const loadLocal = async (spec, onProgress) => {
    loads.push(spec.id);
    onProgress(40);
    await gate;
    return async (texts) => texts.map(embed);
  };
  const { s } = await setup({ settings: { model: 'e5-small', bars: DEFAULT_BARS }, local: { loadLocal } });
  const first = await s.suggest(task);
  assert.equal(first.source, 'off');
  assert.match(first.reason, /loading multilingual-e5-small \(40%\)/);
  release();
  await gate;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal((await s.suggest(task)).source, 'neighbours');
  assert.equal(loads.length, 1);
  const failing = fakeLocal({ fail: 1 });
  const { s: f } = await setup({ settings: { model: 'e5-small', bars: DEFAULT_BARS }, local: failing });
  await f.warm().catch(() => {});
  const broken = await f.suggest(task);
  assert.equal(broken.source, 'off');
  assert.match(broken.reason, /fetch failed/);
  await f.warm();
  assert.equal((await f.suggest(task)).source, 'neighbours');
  assert.equal(failing.loads.length, 2);
});

test('each model keeps its own vectors, and the bars in the settings decide what is offered', async () => {
  const { s, cacheFile, current, local } = await setup();
  assert.deepEqual((await s.suggest(task)).suggestions.map((x) => x.label), ['area acme', '+kitchen']);
  current.model = 'embeddinggemma';
  current.bars = { ...DEFAULT_BARS, project: 0.99 };
  await s.warm();
  assert.deepEqual((await s.suggest(task)).suggestions.map((x) => x.label), ['area acme']);
  assert.deepEqual(local.loads.map((l) => l.id), ['onnx-community/embeddinggemma-300m-ONNX']);
  await access(cacheFile('ollama'));
  await access(cacheFile('embeddinggemma'));
});
