import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browse, modelNote, shownModel } from '../../web/choice.js';

const models = [{ key: 'small', label: 'Small', size: 'built in' }, { key: 'large', label: 'Large', size: '326 MB download' }, { key: 'ollama', label: 'In Ollama', size: 'needs Ollama' }];
const g = (model) => ({ settings: { reminders: { list: null, after: 'complete' }, suggest: { model } }, models });

test('← → only look through the models; back at the one in use there is nothing to choose', () => {
  let c = browse(null, 'model', g('small'), 1);
  assert.deepEqual(c, { key: 'model', model: 'large' });
  assert.equal(shownModel(c, g('small')), 'large');
  c = browse(c, 'model', g('small'), 1);
  assert.equal(c.model, 'ollama');
  assert.equal(browse(c, 'model', g('small'), 1), null);
  assert.equal(browse(null, 'model', g('small'), -1).model, 'ollama');
  assert.equal(shownModel(null, g('large')), 'large');
});

test('what choosing a model does is said before', () => {
  assert.equal(modelNote('large', g('small')), 'Until you choose it, “Small” stays. “Large” is a 326 MB download, the first time.');
  assert.equal(modelNote('ollama', g('small')), 'Until you choose it, “Small” stays. “In Ollama” needs Ollama.');
  assert.equal(modelNote('small', g('large')), 'Until you choose it, “Large” stays. “Small” is built in.');
});
