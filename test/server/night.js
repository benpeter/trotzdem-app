// A gateway on made-up notes, for the tests of what one does with tasks over days.
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../../server/vault.js';
import { createApi } from '../../server/api.js';
import { openMemory } from '../../server/memory.js';

export async function setup(files, { day = '2026-12-15', more = () => ({}) } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tro-days-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const vault = new Vault(root);
  await vault.load();
  const clock = { day };
  const memoryFile = join(root, '.state', 'memory.json');
  let n = 0;
  const extra = await more(root);
  const open = async () => createApi({ ...extra, vault, today: () => clock.day, inbox: 'Inbox.md', pinsFile: 'pins.md', stateFile: 'state.md', newId: () => `tro-id${++n}`, memory: await openMemory(memoryFile, () => clock.day) });
  let api = await open();
  const post = (path, body = {}) => api.handle({ method: 'POST', path, query: {}, body });
  const task = (text) => vault.allTasks().find((x) => x.description.startsWith(text));
  const act = (text, action, value, more = {}) => {
    const t = task(text);
    return post('/api/act', { id: t.id, raw: t.raw, action, value, ...more });
  };
  return {
    root, vault, clock, task, post, act,
    get: async (path) => (await api.handle({ method: 'GET', path, query: {} })).body,
    restart: async () => { api = await open(); },
    view: async (query = {}) => (await api.handle({ method: 'GET', path: '/api/view', query })).body,
    file: (p) => readFile(join(root, p), 'utf8'),
    write: async (p, text) => { await writeFile(join(root, p), text); await vault.refresh(p); },
  };
}
export const texts = (v, id) => v.sections.filter((s) => !id || s.id === id).flatMap((s) => s.tasks.map((t) => t.text));
