import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadedFirst } from '../../server/local-model.js';

test('a downloaded model loads without asking Hugging Face', async () => {
  const tried = [];
  const model = await downloadedFirst(async (options) => { tried.push(options); return 'model'; });
  assert.equal(model, 'model');
  assert.deepEqual(tried, [{ local_files_only: true }]);
});

test('one that is not all there is downloaded, and a failed download is the error', async () => {
  const missing = async ({ local_files_only: local }) => { if (local) throw new Error('not found locally'); return 'model'; };
  assert.equal(await downloadedFirst(missing), 'model');
  await assert.rejects(downloadedFirst(async ({ local_files_only: local }) => {
    throw new Error(local ? 'not found locally' : 'no network');
  }), /no network/);
});
