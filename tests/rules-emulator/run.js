/*
 * Firestore security rules tests for weiqi_online.
 *
 * Runs the real rules against the Firestore emulator (no project credentials
 * needed). Covers the R1–R13 matrix from QA_REPORT.md plus the update path
 * used by weiqi-cloud.js saveGame().
 *
 * Run from tests/rules-emulator:
 *   npm install
 *   npm test
 *
 * Requires Java 11+ and network access on first run (the emulator jar is
 * downloaded once).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} = require('@firebase/rules-unit-testing');
const {
  doc, getDocs, getDoc, setDoc, updateDoc, deleteDoc,
  serverTimestamp, collection, query, orderBy, limit, Timestamp,
} = require('firebase/firestore');

const RULES_PATH = path.join(__dirname, '..', '..', 'firestore.rules');
const EMULATOR_PORT = 8085;

const results = [];
let failed = 0;

async function t(name, fn) {
  try {
    await fn();
    results.push('PASS ' + name);
  } catch (e) {
    failed++;
    results.push('FAIL ' + name + ' :: ' + (e && e.message ? e.message.split('\n')[0] : e));
  }
}

function validGame(overrides) {
  return Object.assign({
    schemaVersion: 1,
    name: '測試棋譜',
    size: 9,
    komi: 6.5,
    moves: [{ c: 1, p: 40 }, { c: 2, p: 41 }],
    moveCount: 2,
    result: { type: 'resign', winner: 1, margin: 0 },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, overrides || {});
}

(async () => {
  const env = await initializeTestEnvironment({
    projectId: 'demo-weiqi',
    firestore: {
      host: '127.0.0.1',
      port: EMULATOR_PORT,
      rules: fs.readFileSync(RULES_PATH, 'utf8'),
    },
  });

  const anon = env.unauthenticatedContext().firestore();
  const u1 = env.authenticatedContext('u1').firestore();
  const u2 = env.authenticatedContext('u2').firestore();

  const g1 = () => doc(u1, 'users/u1/games/g1');

  await t('R1 anonymous read users/u1/games denied', async () => {
    await assertFails(getDocs(collection(anon, 'users/u1/games')));
  });

  await t('R2 u1 read users/u2/games denied', async () => {
    await assertFails(getDocs(collection(u1, 'users/u2/games')));
  });

  await t('R3 u1 write users/u2/games/g1 denied', async () => {
    await assertFails(setDoc(doc(u1, 'users/u2/games/g1'), validGame()));
  });

  await t('R4 create with serverTimestamp() allowed', async () => {
    await assertSucceeds(setDoc(g1(), validGame()));
  });

  const badPayloads = {
    'name 61 chars': validGame({ name: 'x'.repeat(61) }),
    'empty name': validGame({ name: '' }),
    'blank name': validGame({ name: '   ' }),
    'size 10': validGame({ size: 10 }),
    'komi 16': validGame({ komi: 16 }),
    'moves 401': validGame({
      moves: Array.from({ length: 401 }, () => ({ c: 1, p: 0 })),
      moveCount: 401,
    }),
    'moveCount mismatch': validGame({ moveCount: 3 }),
  };
  for (const [label, payload] of Object.entries(badPayloads)) {
    await t('R5 create rejected: ' + label, async () => {
      await assertFails(setDoc(doc(u1, 'users/u1/games/bad'), payload));
    });
  }

  await t('R6 create rejected: extra field owner', async () => {
    await assertFails(setDoc(doc(u1, 'users/u1/games/g2'), validGame({ owner: 'u1' })));
  });

  await t('R7 create rejected: fixed createdAt', async () => {
    await assertFails(setDoc(doc(u1, 'users/u1/games/g3'),
      validGame({ createdAt: Timestamp.fromDate(new Date('2020-01-01')) })));
  });

  await t('R8 update rename allowed', async () => {
    await assertSucceeds(updateDoc(g1(), { name: '新名稱', updatedAt: serverTimestamp() }));
  });

  await t('R9 update rejected: createdAt changed', async () => {
    await assertFails(updateDoc(g1(), {
      createdAt: Timestamp.fromDate(new Date('2020-01-01')),
      updatedAt: serverTimestamp(),
    }));
  });

  await t('R10 update rejected: fixed updatedAt', async () => {
    await assertFails(updateDoc(g1(), {
      name: 'x',
      updatedAt: Timestamp.fromDate(new Date('2020-01-01')),
    }));
  });

  await t('R11 delete own document allowed', async () => {
    await assertSucceeds(deleteDoc(g1()));
  });

  await assertSucceeds(setDoc(g1(), validGame()));

  await t('R12 u2 delete u1 document denied', async () => {
    await assertFails(deleteDoc(doc(u2, 'users/u1/games/g1')));
  });

  await t('R13 owner list orderBy createdAt desc limit 20 allowed', async () => {
    await assertSucceeds(getDocs(query(
      collection(u1, 'users/u1/games'), orderBy('createdAt', 'desc'), limit(20))));
  });

  await t('R13b owner single get allowed', async () => {
    await assertSucceeds(getDoc(g1()));
  });

  await t('R14 create rejected: invalid gameId characters', async () => {
    await assertFails(setDoc(doc(u1, 'users/u1/games/bad id!'), validGame()));
  });

  await t('R15 update with full record minus createdAt allowed (saveGame path)', async () => {
    const rec = validGame();
    delete rec.createdAt;
    await assertSucceeds(updateDoc(g1(), rec));
  });

  await env.cleanup();

  console.log(results.join('\n'));
  const passed = results.filter(r => r.startsWith('PASS')).length;
  console.log('\n' + passed + ' pass / ' + failed + ' fail');
  process.exit(failed ? 1 : 0);
})().catch(err => {
  console.error('FATAL', err);
  process.exit(2);
});
