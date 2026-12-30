/*!
 * weiqi-rules.js — pure Go rules helpers shared by index.html and beta.html.
 *
 * Design notes:
 * - No DOM, no globals, no mutable module state: the board size `n` is passed
 *   explicitly so the same code runs in the browser (window.WeiqiRules) and in
 *   Node tests (require('./weiqi-rules.js')).
 * - `tryMove` reports WHY a move is illegal (`error: 'occupied' | 'suicide' |
 *   'offboard'`) instead of returning a bare null, so the UI can show the right
 *   message. Callers that only need pass/fail should test `result.board`.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WeiqiRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EMPTY = 0, B = 1, W = 2;

  function opp(c) { return c === B ? W : B; }

  function idx(x, y, n) { return y * n + x; }

  // Orthogonal neighbours of (x, y), clipped to the n x n board.
  function nbrs(x, y, n) {
    var r = [];
    if (x > 0) r.push([x - 1, y]);
    if (x < n - 1) r.push([x + 1, y]);
    if (y > 0) r.push([x, y - 1]);
    if (y < n - 1) r.push([x, y + 1]);
    return r;
  }

  // Flood-fill the connected block containing (x, y).
  // Returns { stones: [[x, y], ...], libs: <number of distinct liberties> }.
  function group(b, x, y, n) {
    var color = b[idx(x, y, n)];
    var seen = new Set([idx(x, y, n)]);
    var stack = [[x, y]];
    var libs = new Set();
    var stones = [];
    while (stack.length) {
      var cur = stack.pop();
      var cx = cur[0], cy = cur[1];
      stones.push([cx, cy]);
      var ns = nbrs(cx, cy, n);
      for (var i = 0; i < ns.length; i++) {
        var nx = ns[i][0], ny = ns[i][1];
        var p = idx(nx, ny, n);
        var v = b[p];
        if (v === EMPTY) libs.add(p);
        else if (v === color && !seen.has(p)) {
          seen.add(p);
          stack.push([nx, ny]);
        }
      }
    }
    return { stones: stones, libs: libs.size };
  }

  // Try to place `color` at (x, y).
  // Success: { board: <new board>, captured: <stones removed> }.
  // Failure: { error: 'offboard' | 'occupied' | 'suicide' }.
  function tryMove(b, x, y, color, n) {
    if (x < 0 || y < 0 || x >= n || y >= n) return { error: 'offboard' };
    if (b[idx(x, y, n)] !== EMPTY) return { error: 'occupied' };

    var nb = b.slice();
    nb[idx(x, y, n)] = color;

    var captured = 0;
    var ns = nbrs(x, y, n);
    for (var i = 0; i < ns.length; i++) {
      var nx = ns[i][0], ny = ns[i][1];
      if (nb[idx(nx, ny, n)] === opp(color)) {
        var g = group(nb, nx, ny, n);
        if (g.libs === 0) {
          for (var j = 0; j < g.stones.length; j++) {
            nb[idx(g.stones[j][0], g.stones[j][1], n)] = EMPTY;
          }
          captured += g.stones.length;
        }
      }
    }

    // A stone that leaves its own block without liberties is suicide (illegal).
    if (group(nb, x, y, n).libs === 0) return { error: 'suicide' };

    return { board: nb, captured: captured };
  }

  // Stable string key of a board, used for positional-superko comparison.
  function posKey(b) { return Array.prototype.join.call(b, ''); }

  return {
    EMPTY: EMPTY, B: B, W: W,
    opp: opp, idx: idx, nbrs: nbrs,
    group: group, tryMove: tryMove, posKey: posKey
  };
});
