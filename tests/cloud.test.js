/*!
 * Unit tests for weiqi-cloud.js against an in-memory fake Firestore.
 * Run with: node --test "tests/*.test.js"
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../weiqi-library.js');
const C = require('../weiqi-cloud.js');

function makeFake(options = {}) {
  const store = new Map();
  const writes = [];
  const state = {
    currentUser: options.currentUser === undefined ? { uid: 'u1' } : options.currentUser,
    autoId: 0,
    errors: options.errors || {},
  };

  function pathOf(segs) { return segs.join('/'); }
  // Real Firestore turns serverTimestamp() sentinels into Timestamps on write.
  function resolveTimestamps(data) {
    const out = { ...data };
    for (const key of Object.keys(out)) {
      if (out[key] && out[key].__serverTimestamp) out[key] = new Date();
    }
    return out;
  }

  function makeQuery(segs) {
    const q = {
      _order: null,
      _limit: null,
      orderBy(field, dir) { q._order = [field, dir]; return q; },
      limit(n) { q._limit = n; return q; },
      async get() {
        if (state.errors.get) throw state.errors.get;
        const prefix = pathOf(segs) + '/';
        let docs = [];
        for (const [key, value] of store) {
          const rest = key.slice(prefix.length);
          if (key.startsWith(prefix) && rest && rest.indexOf('/') === -1) {
            docs.push({ id: rest, data: () => value });
          }
        }
        if (q._order) {
          const [field, dir] = q._order;
          const time = v => (v && typeof v.toMillis === 'function') ? v.toMillis()
            : (v instanceof Date ? v.getTime() : (v && v.seconds ? v.seconds * 1000 : 0));
          docs.sort((a, b) => {
            const d = time(a.data()[field]) - time(b.data()[field]);
            return dir === 'desc' ? -d : d;
          });
        }
        if (q._limit != null) docs = docs.slice(0, q._limit);
        return { docs };
      },
      async add(data) {
        if (state.errors.add) throw state.errors.add;
        const id = 'auto' + (++state.autoId);
        const p = pathOf(segs) + '/' + id;
        store.set(p, resolveTimestamps(data));
        writes.push({ type: 'add', path: p, data });
        return { id };
      },
      doc(id) {
        const p = pathOf(segs) + '/' + id;
        return {
          id,
          async update(data) {
            if (state.errors.update) throw state.errors.update;
            if (!store.has(p)) throw Object.assign(new Error('not found'), { code: 'not-found' });
            store.set(p, { ...store.get(p), ...resolveTimestamps(data) });
            writes.push({ type: 'update', path: p, data });
          },
          async delete() {
            if (state.errors.delete) throw state.errors.delete;
            store.delete(p);
            writes.push({ type: 'delete', path: p });
          },
          async get() {
            return { exists: store.has(p), id, data: () => store.get(p) };
          },
          collection(name) { return makeQuery(segs.concat([id, name])); },
        };
      },
    };
    return q;
  }

  const db = { collection(name) { return makeQuery([name]); } };
  const firebase = {
    firestore: Object.assign(function () { return db; }, {
      FieldValue: { serverTimestamp: () => ({ __serverTimestamp: true }) },
    }),
    auth: () => ({ get currentUser() { return state.currentUser; } }),
  };
  return { firebase, db, store, writes, state };
}

function record(overrides = {}) {
  return {
    schemaVersion: 1,
    name: '第一局',
    size: 9,
    komi: 7,
    moves: [{ c: 1, p: 40 }],
    moveCount: 1,
    result: { type: 'score', winner: 1, margin: 2.5 },
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function setup(options = {}) {
  const fake = makeFake(options);
  C.configure({ firebase: fake.firebase, firestore: fake.db });
  return fake;
}

test.afterEach(() => C.reset());

test('saveGame: creates users/{uid}/games/{id} with server timestamps', async () => {
  const fake = setup();
  const result = await C.saveGame('u1', record());
  assert.equal(result.id, 'auto1');
  const written = fake.writes[0];
  assert.equal(written.type, 'add');
  assert.equal(written.path, 'users/u1/games/auto1');
  assert.equal(written.data.createdAt.__serverTimestamp, true);
  assert.equal(written.data.updatedAt.__serverTimestamp, true);
  assert.equal(written.data.moveCount, 1);
  assert.equal(written.data.name, '第一局');
});

test('saveGame: with an id updates the same document and keeps createdAt', async () => {
  const fake = setup();
  fake.store.set('users/u1/games/g1', record());
  const result = await C.saveGame('u1', record({ name: '改過' }), { id: 'g1' });
  assert.equal(result.id, 'g1');
  const written = fake.writes[0];
  assert.equal(written.type, 'update');
  assert.equal(written.path, 'users/u1/games/g1');
  assert.equal(written.data.name, '改過');
  assert.equal('createdAt' in written.data, false);
  assert.equal(written.data.updatedAt.__serverTimestamp, true);
});

test('saveGame: rejects invalid records, ids and callers before writing', async () => {
  const fake = setup();
  await assert.rejects(C.saveGame('u1', record({ size: 10 })), err => err.code === 'invalid-argument');
  await assert.rejects(C.saveGame('u1', record(), { id: 'a/b' }), err => err.code === 'invalid-argument');
  await assert.rejects(C.saveGame('', record()), err => err.code === 'unauthenticated');
  await assert.rejects(C.saveGame('other', record()), err => err.code === 'permission-denied');
  assert.equal(fake.writes.length, 0);
});

test('listGames: returns only own games, newest first, with ids', async () => {
  const fake = setup();
  fake.store.set('users/u1/games/g1', record({ name: 'old', createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01') }));
  fake.store.set('users/u1/games/g2', record({ name: 'new', createdAt: new Date('2026-03-01'), updatedAt: new Date('2026-03-01') }));
  fake.store.set('users/u2/games/g3', record({ name: 'other user', createdAt: new Date('2026-02-01'), updatedAt: new Date('2026-02-01') }));
  const list = await C.listGames('u1');
  assert.deepEqual(list.map(g => g.id), ['g2', 'g1']);
  assert.deepEqual(list.map(g => g.name), ['new', 'old']);
});

test('listGames: respects limit and clamps it to 1..100', async () => {
  const fake = setup();
  for (let i = 0; i < 5; i++) {
    fake.store.set('users/u1/games/g' + i, record({
      createdAt: new Date(2026, 0, i + 1),
      updatedAt: new Date(2026, 0, i + 1),
    }));
  }
  assert.equal((await C.listGames('u1', { limit: 2 })).length, 2);
  assert.equal((await C.listGames('u1', { limit: 0 })).length, 1);
  assert.equal((await C.listGames('u1', { limit: 500 })).length, 5);
});

test('listGames: skips corrupted documents instead of returning them', async () => {
  const fake = setup();
  fake.store.set('users/u1/games/good', record());
  fake.store.set('users/u1/games/bad', record({ moveCount: 99 }));
  const list = await C.listGames('u1');
  assert.deepEqual(list.map(g => g.id), ['good']);
});

test('listGames: signed-out caller and other uid are rejected', async () => {
  setup({ currentUser: null });
  await assert.rejects(C.listGames('u1'), err => err.code === 'unauthenticated');
  setup({ currentUser: { uid: 'u2' } });
  await assert.rejects(C.listGames('u1'), err => err.code === 'permission-denied');
});

test('renameGame: trims, validates and updates name + updatedAt', async () => {
  const fake = setup();
  fake.store.set('users/u1/games/g1', record());
  const out = await C.renameGame('u1', 'g1', '  新名稱  ');
  assert.equal(out.name, '新名稱');
  assert.equal(fake.writes[0].data.name, '新名稱');
  assert.equal(fake.writes[0].data.updatedAt.__serverTimestamp, true);
  await assert.rejects(C.renameGame('u1', 'g1', '   '), err => err.code === 'invalid-argument');
  await assert.rejects(C.renameGame('u1', 'g1', 'x'.repeat(61)), err => err.code === 'invalid-argument');
  await assert.rejects(C.renameGame('u1', 'bad/id', 'ok'), err => err.code === 'invalid-argument');
});

test('deleteGame: deletes only the addressed document', async () => {
  const fake = setup();
  fake.store.set('users/u1/games/g1', record());
  fake.store.set('users/u1/games/g2', record());
  await C.deleteGame('u1', 'g1');
  assert.equal(fake.store.has('users/u1/games/g1'), false);
  assert.equal(fake.store.has('users/u1/games/g2'), true);
  await assert.rejects(C.deleteGame('u1', ''), err => err.code === 'invalid-argument');
});

test('errors from Firestore are mapped to stable codes', async () => {
  setup({ errors: { add: Object.assign(new Error('denied'), { code: 'permission-denied' }) } });
  await assert.rejects(C.saveGame('u1', record()), err => err.code === 'permission-denied');
  setup({ errors: { add: Object.assign(new Error('offline'), { code: 'unavailable' }) } });
  await assert.rejects(C.saveGame('u1', record()), err => err.code === 'unavailable');
  setup({ errors: { get: Object.assign(new Error('boom'), { code: 'internal' }) } });
  await assert.rejects(C.listGames('u1'), err => err.code === 'unknown');
  setup({ errors: { get: Object.assign(new Error('expired'), { code: 'deadline-exceeded' }) } });
  await assert.rejects(C.listGames('u1'), err => err.code === 'unavailable');
});

test('buildRecord output from weiqi-library round-trips through saveGame', async () => {
  const fake = setup();
  const built = L.buildRecord({
    size: 19,
    komi: 7.5,
    moves: [{ c: 1, p: 180 }, { c: 2, p: -1 }],
    result: { type: 'resign', winner: 2, margin: 0 },
    name: '十九路',
  });
  assert.equal(built.ok, true);
  const saved = await C.saveGame('u1', built.value);
  assert.equal(saved.id, 'auto1');
  const stored = fake.store.get('users/u1/games/auto1');
  assert.equal(L.validateRecord(stored).ok, true);
});
