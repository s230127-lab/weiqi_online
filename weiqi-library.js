/*!
 * weiqi-library.js — pure helpers for saved games ("My games").
 *
 * No DOM, no Firebase, no timers: everything here runs in Node unit tests and
 * in the browser (window.WeiqiLibrary). The Firestore I/O lives in
 * weiqi-cloud.js; index.html only wires the two together.
 *
 * Every function returns { ok: true, ... } or { ok: false, error: <code> }.
 * Error codes are stable English identifiers; the UI translates them.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./weiqi-rules.js'));
  else root.WeiqiLibrary = factory(root.WeiqiRules);
})(typeof self !== 'undefined' ? self : this, function (Rules) {
  'use strict';

  var SCHEMA_VERSION = 1;
  var MAX_MOVES = 400;
  var MAX_NAME = 60;
  var SIZES = [9, 13, 19];
  var DEFAULT_NAME = '未命名棋譜';
  var RECORD_KEYS = ['schemaVersion', 'name', 'size', 'komi', 'moves', 'moveCount', 'result', 'createdAt', 'updatedAt'];
  var RESULT_KEYS = ['type', 'winner', 'margin'];

  function codePointLength(text) {
    return Array.from(text).length;
  }

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function isTimestampLike(value) {
    if (value instanceof Date) return !isNaN(value.getTime());
    if (isPlainObject(value)) {
      if (typeof value.toMillis === 'function') return true;
      if (isFiniteNumber(value.seconds)) return true;
    }
    return false;
  }

  // Trim and enforce 1..60 Unicode code points (matches Firestore string.size()).
  function validateName(name) {
    if (typeof name !== 'string') return { ok: false, error: 'not-string' };
    var trimmed = name.trim();
    if (!trimmed.length) return { ok: false, error: 'empty' };
    if (codePointLength(trimmed) > MAX_NAME) return { ok: false, error: 'too-long' };
    return { ok: true, value: trimmed };
  }

  function validMove(move, size) {
    if (!isPlainObject(move)) return false;
    if (move.c !== 1 && move.c !== 2) return false;
    if (!Number.isInteger(move.p)) return false;
    return move.p === -1 || (move.p >= 0 && move.p < size * size);
  }

  function normalizeResult(result) {
    if (!isPlainObject(result)) return { ok: false, error: 'result' };
    if (result.type !== 'score' && result.type !== 'resign') return { ok: false, error: 'result' };
    if (result.winner !== 0 && result.winner !== 1 && result.winner !== 2) return { ok: false, error: 'result' };
    var margin = result.margin;
    if (margin == null && result.type === 'resign') margin = 0;
    if (!isFiniteNumber(margin) || margin < 0) return { ok: false, error: 'result' };
    return { ok: true, value: { type: result.type, winner: result.winner, margin: margin } };
  }

  // state = { size, komi, moves:[{c,p}], result:{type,winner,margin}, name?, createdAt? }
  // Returns a clean, whitelisted record ready for Firestore (timestamps are added by weiqi-cloud.js).
  function buildRecord(state) {
    if (!isPlainObject(state)) return { ok: false, error: 'not-object' };

    var size = state.size;
    if (SIZES.indexOf(size) === -1) return { ok: false, error: 'size' };

    var komi = state.komi;
    if (!isFiniteNumber(komi) || komi < 0 || komi > 15) return { ok: false, error: 'komi' };

    var moves = state.moves;
    if (!Array.isArray(moves)) return { ok: false, error: 'moves' };
    if (moves.length > MAX_MOVES) return { ok: false, error: 'too-many-moves' };
    var cleanMoves = [];
    for (var i = 0; i < moves.length; i++) {
      if (!validMove(moves[i], size)) return { ok: false, error: 'move' };
      cleanMoves.push({ c: moves[i].c, p: moves[i].p });
    }

    var result = normalizeResult(state.result);
    if (!result.ok) return { ok: false, error: 'result' };

    var name = state.name;
    if (name == null || (typeof name === 'string' && !name.trim().length)) name = DEFAULT_NAME;
    var checkedName = validateName(name);
    if (!checkedName.ok) return { ok: false, error: checkedName.error };

    var record = {
      schemaVersion: SCHEMA_VERSION,
      name: checkedName.value,
      size: size,
      komi: komi,
      moves: cleanMoves,
      moveCount: cleanMoves.length,
      result: result.value
    };
    if (state.createdAt != null) record.createdAt = state.createdAt;
    return { ok: true, value: record };
  }

  // Defensive validation of a record read back from Firestore (or built locally).
  function validateRecord(record) {
    if (!isPlainObject(record)) return { ok: false, error: 'not-object' };

    var keys = Object.keys(record);
    for (var k = 0; k < keys.length; k++) {
      // 'id' is attached by weiqi-cloud.js after reading a document; it is not stored.
      if (RECORD_KEYS.indexOf(keys[k]) === -1 && keys[k] !== 'id') return { ok: false, error: 'fields' };
    }
    if ('id' in record && typeof record.id !== 'string') return { ok: false, error: 'id' };

    if (record.schemaVersion !== SCHEMA_VERSION) return { ok: false, error: 'schema' };

    if (typeof record.name !== 'string') return { ok: false, error: 'name' };
    var nameLen = codePointLength(record.name);
    if (nameLen < 1 || nameLen > MAX_NAME || !record.name.trim().length) return { ok: false, error: 'name' };

    var size = record.size;
    if (SIZES.indexOf(size) === -1) return { ok: false, error: 'size' };

    if (!isFiniteNumber(record.komi) || record.komi < 0 || record.komi > 15) return { ok: false, error: 'komi' };

    if (!Array.isArray(record.moves) || record.moves.length > MAX_MOVES) return { ok: false, error: 'moves' };
    for (var i = 0; i < record.moves.length; i++) {
      if (!validMove(record.moves[i], size)) return { ok: false, error: 'move' };
    }

    if (!Number.isInteger(record.moveCount) || record.moveCount !== record.moves.length) {
      return { ok: false, error: 'move-count' };
    }

    if (!isPlainObject(record.result)) return { ok: false, error: 'result' };
    var resultKeys = Object.keys(record.result);
    for (var r = 0; r < resultKeys.length; r++) {
      if (RESULT_KEYS.indexOf(resultKeys[r]) === -1) return { ok: false, error: 'result' };
    }
    if (record.result.type !== 'score' && record.result.type !== 'resign') return { ok: false, error: 'result' };
    if (record.result.winner !== 0 && record.result.winner !== 1 && record.result.winner !== 2) {
      return { ok: false, error: 'result' };
    }
    if (!isFiniteNumber(record.result.margin) || record.result.margin < 0) return { ok: false, error: 'result' };

    if (!isTimestampLike(record.createdAt)) return { ok: false, error: 'createdAt' };
    if (!isTimestampLike(record.updatedAt)) return { ok: false, error: 'updatedAt' };

    return { ok: true };
  }

  // Replay the first `upTo` moves (0..moves.length) with the shared rules engine.
  // Returns { ok:true, board, captures:{1,2}, turn, illegalAt, size, played } or { ok:false, error }.
  // An illegal move (occupied / suicide / repeated position) stops the replay and is
  // reported through `illegalAt` (0-based index) instead of throwing.
  function replay(record, upTo) {
    var checked = validateRecord(record);
    if (!checked.ok) return { ok: false, error: checked.error };

    var size = record.size;
    var moves = record.moves;
    var total = moves.length;
    var target = total;
    if (upTo != null) {
      if (!isFiniteNumber(upTo)) return { ok: false, error: 'upTo' };
      target = Math.max(0, Math.min(total, Math.trunc(upTo)));
    }

    var board = new Array(size * size).fill(Rules.EMPTY);
    var seen = {};
    seen[Rules.posKey(board)] = true;
    var captures = {};
    captures[Rules.B] = 0;
    captures[Rules.W] = 0;
    var turn = Rules.B;
    var illegalAt = null;
    var played = 0;

    for (var i = 0; i < target; i++) {
      var move = moves[i];
      if (move.p === -1) {
        turn = Rules.opp(turn);
        played = i + 1;
        continue;
      }
      var x = move.p % size;
      var y = Math.floor(move.p / size);
      var result = Rules.tryMove(board, x, y, turn, size);
      if (result.error) {
        illegalAt = i;
        break;
      }
      var key = Rules.posKey(result.board);
      if (seen[key]) {
        illegalAt = i;
        break;
      }
      board = result.board;
      captures[turn] += result.captured;
      seen[key] = true;
      turn = Rules.opp(turn);
      played = i + 1;
    }

    return {
      ok: true,
      board: board,
      captures: captures,
      turn: turn,
      illegalAt: illegalAt,
      size: size,
      played: played
    };
  }

  return {
    SCHEMA_VERSION: SCHEMA_VERSION,
    MAX_MOVES: MAX_MOVES,
    MAX_NAME: MAX_NAME,
    SIZES: SIZES,
    DEFAULT_NAME: DEFAULT_NAME,
    validateName: validateName,
    buildRecord: buildRecord,
    validateRecord: validateRecord,
    replay: replay
  };
});
