'use strict';

/**
 * Unit tests for weiqi-rules.js (the pure Go rules shared by index.html and beta.html).
 * Run with: node --test "tests/*.test.js"
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../weiqi-rules.js');

const { EMPTY, B, W } = R;

function board(n, stones) {
  const b = new Array(n * n).fill(EMPTY);
  for (const [x, y, c] of stones || []) b[y * n + x] = c;
  return b;
}
const at = (b, n, x, y) => b[y * n + x];

test('group: single stone in the centre has four liberties', () => {
  const n = 9;
  const b = board(n, [[4, 4, B]]);
  const g = R.group(b, 4, 4, n);
  assert.equal(g.libs, 4);
  assert.deepEqual(g.stones, [[4, 4]]);
});

test('group: corner stone has two liberties, edge stone has three', () => {
  const n = 9;
  assert.equal(R.group(board(n, [[0, 0, W]]), 0, 0, n).libs, 2);
  assert.equal(R.group(board(n, [[4, 0, W]]), 4, 0, n).libs, 3);
});

test('group: connected stones share liberties', () => {
  const n = 9;
  const b = board(n, [[4, 4, B], [4, 5, B]]);
  const g = R.group(b, 4, 4, n);
  assert.equal(g.stones.length, 2);
  assert.equal(g.libs, 6);
});

test('tryMove: captures a single stone', () => {
  const n = 5;
  const b = board(n, [
    [1, 1, W],
    [0, 1, B], [1, 0, B], [1, 2, B],
  ]);
  const r = R.tryMove(b, 2, 1, B, n);
  assert.equal(r.error, undefined);
  assert.equal(r.captured, 1);
  assert.equal(at(r.board, n, 1, 1), EMPTY);
  assert.equal(at(r.board, n, 2, 1), B);
});

test('tryMove: captures a multi-stone block', () => {
  const n = 5;
  const b = board(n, [
    [1, 1, W], [2, 1, W],
    [0, 1, B], [1, 0, B], [1, 2, B], [2, 0, B], [2, 2, B],
  ]);
  const r = R.tryMove(b, 3, 1, B, n);
  assert.equal(r.captured, 2);
  assert.equal(at(r.board, n, 1, 1), EMPTY);
  assert.equal(at(r.board, n, 2, 1), EMPTY);
});

test('tryMove: one move can capture two separate groups', () => {
  const n = 5;
  const b = board(n, [
    [1, 1, W], [3, 1, W],
    [0, 1, B], [1, 0, B], [1, 2, B],
    [4, 1, B], [3, 0, B], [3, 2, B],
  ]);
  const r = R.tryMove(b, 2, 1, B, n);
  assert.equal(r.captured, 2);
  assert.equal(at(r.board, n, 1, 1), EMPTY);
  assert.equal(at(r.board, n, 3, 1), EMPTY);
});

test('tryMove: rejects suicide', () => {
  const n = 5;
  const b = board(n, [[0, 1, B], [1, 0, B]]);
  const r = R.tryMove(b, 0, 0, W, n);
  assert.deepEqual(r, { error: 'suicide' });
});

test('tryMove: rejects a multi-stone suicide', () => {
  const n = 3;
  const b = board(n, [[0, 1, W], [1, 0, W], [1, 2, W], [2, 1, W]]);
  const r = R.tryMove(b, 1, 1, B, n);
  assert.deepEqual(r, { error: 'suicide' });
});

test('tryMove: capturing move that would otherwise be suicide is legal', () => {
  const n = 3;
  const b = board(n, [
    [0, 1, W], [1, 0, W], [1, 2, W], [2, 1, W],
    [0, 0, B], [0, 2, B], [2, 0, B], [2, 2, B],
  ]);
  const r = R.tryMove(b, 1, 1, B, n);
  assert.equal(r.error, undefined);
  assert.equal(r.captured, 4);
  assert.equal(at(r.board, n, 1, 1), B);
  for (const [x, y] of [[0, 1], [1, 0], [1, 2], [2, 1]]) {
    assert.equal(at(r.board, n, x, y), EMPTY);
  }
});

test('tryMove: reports occupied instead of suicide on an occupied point', () => {
  const n = 9;
  const b = board(n, [[4, 4, B]]);
  assert.deepEqual(R.tryMove(b, 4, 4, W, n), { error: 'occupied' });
  assert.deepEqual(R.tryMove(b, 4, 4, B, n), { error: 'occupied' });
});

test('tryMove: reports offboard for out-of-range coordinates', () => {
  const n = 9;
  const b = board(n, []);
  assert.deepEqual(R.tryMove(b, -1, 0, B, n), { error: 'offboard' });
  assert.deepEqual(R.tryMove(b, 0, 9, B, n), { error: 'offboard' });
});

test('tryMove: does not mutate the input board', () => {
  const n = 5;
  const b = board(n, [[0, 1, B], [1, 0, B]]);
  const before = b.slice();
  R.tryMove(b, 0, 0, W, n);
  assert.deepEqual(b, before);
});

test('posKey: stable per position and works on typed arrays', () => {
  const a = board(9, [[4, 4, B]]);
  const b = board(9, [[4, 4, B]]);
  const c = board(9, [[4, 4, W]]);
  assert.equal(R.posKey(a), R.posKey(b));
  assert.notEqual(R.posKey(a), R.posKey(c));
  assert.equal(R.posKey(Uint8Array.from(a)), R.posKey(a));
});

test('all supported board sizes: corner capture works', () => {
  for (const n of [9, 13, 19]) {
    const b = board(n, [[0, 0, W], [1, 0, B]]);
    const r = R.tryMove(b, 0, 1, B, n);
    assert.equal(r.error, undefined);
    assert.equal(r.captured, 1);
    assert.equal(at(r.board, n, 0, 0), EMPTY);
    assert.equal(at(r.board, n, 0, 1), B);
  }
});
