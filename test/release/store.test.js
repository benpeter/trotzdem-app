// The texts for the App Store (fastlane/metadata), which go to Apple with the store edition.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').trim();
const notes = read('fastlane/metadata/review_information/notes.txt');

test('the texts are within Apple’s limits', () => {
  for (const [file, limit] of [['en-US/name', 30], ['en-US/subtitle', 30], ['en-US/keywords', 100], ['en-US/description', 4000], ['review_information/notes', 4000]]) {
    const { length } = read(`fastlane/metadata/${file}.txt`);
    assert.ok(length > 0 && length <= limit, `${file}: ${length} of ${limit}`);
  }
});

test('the review notes name every entitlement of the store edition', () => {
  const plist = read('mac/entitlements/store.plist');
  const keys = [...plist.matchAll(/<key>com\.apple\.security\.([^<]+)<\/key>/g)].map((m) => m[1]).filter((k) => k !== 'app-sandbox' && !k.startsWith('temporary-exception'));
  assert.ok(keys.length > 0);
  for (const key of keys) assert.ok(notes.includes(key), key);
  for (const name of ['temporary exception for Mail, Safari and Chrome', 'com.apple.remindd']) assert.ok(notes.includes(name), name);
});

test('the store texts name nothing that only the download has', () => {
  for (const text of [notes, read('fastlane/metadata/en-US/description.txt')]) assert.doesNotMatch(text, /slack|huddle|github cli/i);
});
