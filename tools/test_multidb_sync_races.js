'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = { songs: [], loaded: false, loadFailed: false };
let requests = 0, fail = false;
const bundle = { count: 1, songs: [{ id: 's001' }] };
const context = {
  DB_SOURCES: { official: { folder: 'mongolian' } },
  state: { sources: { official: source } },
  SONGBOOK_VERSION_NUMBER: 'test',
  searchCacheWarmSources: new Set(),
  fetch: async (url, options) => {
    ++requests;
    assert.match(url, /^data\/mongolian\/database\.json\?v=/);
    if (options.headers['X-Force-Refresh']) assert.equal(options.cache, 'reload');
    if (fail) throw new Error('offline');
    return { ok: true, json: async () => bundle };
  },
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/data.js'), 'utf8'), context);
let durable;
context.loadSongsFromIndexedDb = async (_, key) => key === 'manual-refresh' ? durable : null;
context.saveRefreshedSongBundle = async (_, songs) => { durable = { version: context.SONGBOOK_VERSION_NUMBER, songs }; };
(async () => {
  const results = await Promise.all(Array.from({ length: 100 }, () => context.loadSongDataFor('official')));
  assert.equal(requests, 1);
  assert(results.every(songs => songs === source.songs));
  assert.equal(source.songs[0].id, 's001');
  assert.equal(source.loadPromise, null);
  fail = true;
  await assert.rejects(context.loadSongDataFor('official', { forceRefresh: true }), /offline/);
  assert.equal(source.songs, results[0]);
  assert.equal(source.loadPromise, null);
  fail = false;
  await Promise.all(Array.from({ length: 100 }, () => context.loadSongDataFor('official', { forceRefresh: true })));
  assert.equal(requests, 3);
  assert.equal(durable.songs[0].id,'s001');
  source.loaded = false; fail = true;
  assert.equal((await context.loadSongDataFor('official'))[0].id,'s001');
  assert.equal(requests,3, 'Saved same-release refresh works offline');
  source.loaded = false; fail = false; context.SONGBOOK_VERSION_NUMBER = 'new release';
  await context.loadSongDataFor('official');
  assert.equal(requests,4, 'Old manual refresh cannot override new shipped release');
  const previous = source.songs;
  context.saveRefreshedSongBundle = async () => { throw new Error('quota'); };
  await assert.rejects(context.loadSongDataFor('official', { forceRefresh: true }), /quota/);
  assert.equal(source.songs, previous);
  console.log('Bundle requests coalesce, and a failed refresh preserves the working catalog.');
})().catch(error => { console.error(error); process.exitCode = 1; });
