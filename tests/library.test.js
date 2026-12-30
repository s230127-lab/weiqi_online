/*!
 * Unit tests for weiqi-library.js (pure saved-game helpers).
 * Run with: node --test "tests/*.test.js"
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../weiqi-library.js');

const TS = () => new Date('2026-01-02T03:04:05Z');

function baseRecord(overrides = {}) {
  const record = {
    schemaVersion: 1,
    name: '測試棋譜',
    size: 9,
    komi: 7,
    moves: [{ c: 1, p: 40 }, { c: 2, p: 41 }],
    moveCount: 2,
    result: { type: 'score', winner: 1, margin: 3.5 },
    createdAt: TS(),
    updatedAt: TS(),
    ...overrides,
  };
  return record;
}

function baseState(overrides = {}) {
  return {
    size: 9,
    komi: 7,
    moves: [{ c: 1, p: 40 }],
    result: { type: 'resign', winner: 1, margin: 0 },
    name: '我的棋局',
    ...overrides,
  };
}

test('validateName: trims and accepts 1..60 code points', () => {
  assert.deepEqual(L.validateName('  第一局  '), { ok: true, value: '第一局' });
  assert.deepEqual(L.validateName('a'), { ok: true, value: 'a' });
  const sixty = '棋'.repeat(60);
  assert.deepEqual(L.validateName(sixty), { ok: true, value: sixty });
  // Emoji are one code point each in Firestore string.size().
  const sixtyEmoji = '😀'.repeat(60);
  assert.equal(L.validateName(sixtyEmoji).ok, true);
});

test('validateName: rejects empty, whitespace, too long and non-strings', () => {
  assert.equal(L.validateName('').error, 'empty');
  assert.equal(L.validateName('   \t\n ').error, 'empty');
  assert.equal(L.validateName('棋'.repeat(61)).error, 'too-long');
  assert.equal(L.validateName('😀'.repeat(61)).error, 'too-long');
  assert.equal(L.validateName(null).error, 'not-string');
  assert.equal(L.validateName(123).error, 'not-string');
  assert.equal(L.validateName(['a']).error, 'not-string');
});

test('buildRecord: returns a clean whitelisted record with moveCount', () => {
  const r = L.buildRecord(baseState());
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, {
    schemaVersion: 1,
    name: '我的棋局',
    size: 9,
    komi: 7,
    moves: [{ c: 1, p: 40 }],
    moveCount: 1,
    result: { type: 'resign', winner: 1, margin: 0 },
  });
});

test('buildRecord: fills a default name when omitted or blank', () => {
  assert.equal(L.buildRecord(baseState({ name: undefined })).value.name, L.DEFAULT_NAME);
  assert.equal(L.buildRecord(baseState({ name: '   ' })).value.name, L.DEFAULT_NAME);
  assert.equal(L.buildRecord(baseState({ name: '  留白  ' })).value.name, '留白');
});

test('buildRecord: rejects bad size, komi, moves, result and name', () => {
  assert.equal(L.buildRecord(null).error, 'not-object');
  assert.equal(L.buildRecord(baseState({ size: 10 })).error, 'size');
  assert.equal(L.buildRecord(baseState({ komi: -1 })).error, 'komi');
  assert.equal(L.buildRecord(baseState({ komi: 16 })).error, 'komi');
  assert.equal(L.buildRecord(baseState({ komi: '7' })).error, 'komi');
  assert.equal(L.buildRecord(baseState({ moves: 'nope' })).error, 'moves');
  assert.equal(L.buildRecord(baseState({ moves: [{ c: 3, p: 0 }] })).error, 'move');
  assert.equal(L.buildRecord(baseState({ moves: [{ c: 1, p: 81 }] })).error, 'move');
  assert.equal(L.buildRecord(baseState({ moves: [{ c: 1, p: 1.5 }] })).error, 'move');
  assert.equal(L.buildRecord(baseState({ result: { type: 'time', winner: 1, margin: 0 } })).error, 'result');
  assert.equal(L.buildRecord(baseState({ result: { type: 'score', winner: 3, margin: 0 } })).error, 'result');
  assert.equal(L.buildRecord(baseState({ result: { type: 'score', winner: 1, margin: -1 } })).error, 'result');
  assert.equal(L.buildRecord(baseState({ name: 'x'.repeat(61) })).error, 'too-long');
});

test('buildRecord: accepts a pass (p:-1) and the 400-move limit', () => {
  const pass = L.buildRecord(baseState({ moves: [{ c: 1, p: -1 }] }));
  assert.equal(pass.ok, true);
  assert.equal(pass.value.moveCount, 1);

  const maxMoves = Array.from({ length: 400 }, () => ({ c: 1, p: -1 }));
  assert.equal(L.buildRecord(baseState({ moves: maxMoves })).ok, true);
  const tooMany = Array.from({ length: 401 }, () => ({ c: 1, p: -1 }));
  assert.equal(L.buildRecord(baseState({ moves: tooMany })).error, 'too-many-moves');
});

test('validateRecord: accepts a well-formed Firestore record', () => {
  assert.deepEqual(L.validateRecord(baseRecord()), { ok: true });
  // Firestore Timestamp-like values are accepted.
  const ts = { toMillis: () => 1 };
  assert.equal(L.validateRecord(baseRecord({ createdAt: ts, updatedAt: ts })).ok, true);
  assert.equal(L.validateRecord(baseRecord({ createdAt: { seconds: 1 } })).ok, true);
});

test('validateRecord: accepts the document id added by the cloud layer', () => {
  assert.equal(L.validateRecord(baseRecord({ id: 'auto1' })).ok, true);
  assert.equal(L.validateRecord(baseRecord({ id: 42 })).error, 'id');
  // replay() works on a record that still carries its id.
  const r = L.replay(baseRecord({ id: 'auto1' }), 2);
  assert.equal(r.ok, true);
  assert.equal(r.board[40], 1);
});

test('validateRecord: rejects malformed records defensively', () => {
  assert.equal(L.validateRecord(null).error, 'not-object');
  assert.equal(L.validateRecord(baseRecord({ schemaVersion: 2 })).error, 'schema');
  assert.equal(L.validateRecord(baseRecord({ extra: true })).error, 'fields');
  assert.equal(L.validateRecord(baseRecord({ name: '' })).error, 'name');
  assert.equal(L.validateRecord(baseRecord({ name: '   ' })).error, 'name');
  assert.equal(L.validateRecord(baseRecord({ name: 'x'.repeat(61) })).error, 'name');
  assert.equal(L.validateRecord(baseRecord({ size: 10 })).error, 'size');
  assert.equal(L.validateRecord(baseRecord({ komi: 15.5 })).error, 'komi');
  assert.equal(L.validateRecord(baseRecord({ moves: [{ c: 1, p: 81 }], moveCount: 1 })).error, 'move');
  assert.equal(L.validateRecord(baseRecord({ moveCount: 1 })).error, 'move-count');
  assert.equal(L.validateRecord(baseRecord({ result: { type: 'score', winner: 1, margin: 0, x: 1 } })).error, 'result');
  assert.equal(L.validateRecord(baseRecord({ result: { type: 'score', winner: 1 } })).error, 'result');
  assert.equal(L.validateRecord(baseRecord({ createdAt: '2026-01-01' })).error, 'createdAt');
  assert.equal(L.validateRecord(baseRecord({ updatedAt: undefined })).error, 'updatedAt');
  const tooMany = Array.from({ length: 401 }, () => ({ c: 1, p: -1 }));
  assert.equal(L.validateRecord(baseRecord({ moves: tooMany, moveCount: 401 })).error, 'moves');
});

test('replay: 0 moves gives an empty board and Black to play', () => {
  const r = L.replay(baseRecord({ moves: [], moveCount: 0 }), 0);
  assert.equal(r.ok, true);
  assert.equal(r.size, 9);
  assert.equal(r.board.length, 81);
  assert.ok(r.board.every(v => v === 0));
  assert.deepEqual(r.captures, { 1: 0, 2: 0 });
  assert.equal(r.turn, 1);
  assert.equal(r.illegalAt, null);
  assert.equal(r.played, 0);
});

test('replay: captures a stone and counts it for the mover', () => {
  // Black (1,0) and (0,1); White (0,0) is captured by Black's second stone.
  const record = baseRecord({
    moves: [{ c: 1, p: 1 }, { c: 2, p: 0 }, { c: 1, p: 9 }],
    moveCount: 3,
  });
  const r = L.replay(record, 3);
  assert.equal(r.ok, true);
  assert.equal(r.illegalAt, null);
  assert.equal(r.board[0], 0);
  assert.equal(r.board[1], 1);
  assert.equal(r.board[9], 1);
  assert.deepEqual(r.captures, { 1: 1, 2: 0 });
  assert.equal(r.turn, 2);
  assert.equal(r.played, 3);

  // Before the capturing move White is still on the board.
  const mid = L.replay(record, 2);
  assert.equal(mid.board[0], 2);
  assert.equal(mid.captures[1], 0);
});

test('replay: handles passes and alternates the turn', () => {
  const record = baseRecord({
    moves: [{ c: 1, p: -1 }, { c: 2, p: -1 }],
    moveCount: 2,
  });
  const r = L.replay(record, 2);
  assert.equal(r.ok, true);
  assert.equal(r.illegalAt, null);
  assert.equal(r.turn, 1);
  assert.ok(r.board.every(v => v === 0));
  assert.equal(r.played, 2);
});

test('replay: reports an occupied point via illegalAt without throwing', () => {
  const record = baseRecord({
    moves: [{ c: 1, p: 40 }, { c: 2, p: 40 }],
    moveCount: 2,
  });
  const r = L.replay(record, 2);
  assert.equal(r.ok, true);
  assert.equal(r.illegalAt, 1);
  assert.equal(r.played, 1);
  assert.equal(r.board[40], 1);
});

test('replay: reports a suicide via illegalAt', () => {
  // Black at (1,0) and (0,1); White plays the corner (0,0) with no liberties.
  const record = baseRecord({
    moves: [{ c: 1, p: 1 }, { c: 2, p: 80 }, { c: 1, p: 9 }, { c: 2, p: 0 }],
    moveCount: 4,
  });
  const r = L.replay(record, 4);
  assert.equal(r.ok, true);
  assert.equal(r.illegalAt, 3);
  assert.equal(r.played, 3);
  assert.equal(r.board[0], 0);
});

test('replay: reports a repeated position (ko) via illegalAt', () => {
  const moves = [
    { c: 1, p: 1 }, { c: 2, p: 2 }, { c: 1, p: 9 }, { c: 2, p: 10 },
    { c: 1, p: 19 }, { c: 2, p: 20 }, { c: 1, p: 80 }, { c: 2, p: 28 },
    { c: 1, p: 11 }, // captures the white stone at (1,1)
    { c: 2, p: 10 }, // recaptures: recreates the position after move 8
  ];
  const record = baseRecord({ moves, moveCount: moves.length });
  const r = L.replay(record, moves.length);
  assert.equal(r.ok, true);
  assert.equal(r.illegalAt, 9);
  assert.equal(r.played, 9);
});

test('replay: clamps upTo and works for 13x13 and 19x19', () => {
  for (const size of [9, 13, 19]) {
    const record = baseRecord({
      size,
      moves: [{ c: 1, p: 0 }, { c: 2, p: size * size - 1 }],
      moveCount: 2,
    });
    assert.equal(L.replay(record, -5).played, 0);
    assert.equal(L.replay(record, 999).played, 2);
    const r = L.replay(record);
    assert.equal(r.ok, true);
    assert.equal(r.board.length, size * size);
    assert.equal(r.board[0], 1);
    assert.equal(r.board[size * size - 1], 2);
  }
});

test('replay: rejects an invalid record or upTo', () => {
  assert.equal(L.replay(baseRecord({ moveCount: 99 }), 1).error, 'move-count');
  assert.equal(L.replay(baseRecord(), 'all').error, 'upTo');
  assert.equal(L.replay(baseRecord(), NaN).error, 'upTo');
});
