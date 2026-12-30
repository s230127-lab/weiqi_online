/*!
 * weiqi-cloud.js — Firestore access layer for "My games".
 *
 * Data lives at users/{uid}/games/{gameId}; see firestore.rules for the
 * server-side checks. This module never initializes a Firebase app: index.html
 * calls initFirebase() and weiqi-cloud.js only borrows firebase.firestore().
 *
 * Every public method returns a Promise. Failures reject with a plain
 * { code, message } object where code is one of:
 *   'unauthenticated' | 'permission-denied' | 'unavailable'
 *   | 'invalid-argument' | 'unknown'
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./weiqi-library.js'));
  else root.WeiqiCloud = factory(root.WeiqiLibrary);
})(typeof self !== 'undefined' ? self : this, function (Library) {
  'use strict';

  var DEFAULT_LIMIT = 20;
  var MAX_LIMIT = 100;

  // Test seams: Node tests inject a fake firebase/firestore. Production code
  // leaves these null and uses window.firebase.
  var injectedFirebase = null;
  var injectedDb = null;

  function configure(options) {
    options = options || {};
    injectedFirebase = options.firebase || null;
    injectedDb = options.firestore || null;
  }
  function reset() {
    injectedFirebase = null;
    injectedDb = null;
  }

  function fail(code, message) {
    return { code: code, message: message || code };
  }

  function getFirebase() {
    if (injectedFirebase) return injectedFirebase;
    if (typeof window !== 'undefined' && window.firebase) return window.firebase;
    if (typeof firebase !== 'undefined') return firebase;
    return null;
  }

  function getDb() {
    if (injectedDb) return injectedDb;
    var fb = getFirebase();
    if (fb && typeof fb.firestore === 'function') return fb.firestore();
    throw fail('unavailable', 'Firestore is not available.');
  }

  function serverTimestamp() {
    var fb = getFirebase();
    var fv = fb && fb.firestore && fb.firestore.FieldValue;
    if (!fv || typeof fv.serverTimestamp !== 'function') {
      throw fail('unavailable', 'Server timestamps are not available.');
    }
    return fv.serverTimestamp();
  }

  function mapError(error) {
    if (error && typeof error.code === 'string' && error.code.indexOf('firestore/') !== 0
        && ['unauthenticated', 'permission-denied', 'unavailable', 'invalid-argument', 'unknown'].indexOf(error.code) !== -1) {
      return error; // already one of our codes
    }
    var raw = error && typeof error.code === 'string' ? error.code : '';
    if (raw === 'unauthenticated' || raw === 'firestore/unauthenticated') {
      return fail('unauthenticated', 'Sign in is required.');
    }
    if (raw === 'permission-denied' || raw === 'firestore/permission-denied') {
      return fail('permission-denied', 'You do not have permission to access this game.');
    }
    if (raw === 'unavailable' || raw === 'firestore/unavailable' || raw === 'deadline-exceeded'
        || raw === 'firestore/deadline-exceeded' || raw === 'failed-precondition'
        || raw === 'firestore/failed-precondition') {
      return fail('unavailable', 'The service is temporarily unavailable.');
    }
    if (raw === 'invalid-argument' || raw === 'firestore/invalid-argument') {
      return fail('invalid-argument', 'The request contains invalid data.');
    }
    return fail('unknown', (error && error.message) ? String(error.message) : 'Unexpected error.');
  }

  // Guard the path: uid and id must be non-empty and free of '/' so a caller can
  // never address another user's collection or a nested path.
  function checkUid(uid) {
    if (typeof uid !== 'string' || !uid || uid.indexOf('/') !== -1) {
      throw fail('unauthenticated', 'A signed-in user id is required.');
    }
    var fb = getFirebase();
    if (fb && typeof fb.auth === 'function') {
      try {
        var auth = fb.auth();
        if (auth && 'currentUser' in auth) {
          if (!auth.currentUser) throw fail('unauthenticated', 'Sign in is required.');
          if (auth.currentUser.uid !== uid) {
            throw fail('permission-denied', 'You can only access your own games.');
          }
        }
      } catch (e) {
        if (e && e.code) throw e;
      }
    }
  }

  function checkId(id) {
    if (typeof id !== 'string' || !id || id.indexOf('/') !== -1) {
      throw fail('invalid-argument', 'A valid game id is required.');
    }
  }

  function gamesCollection(uid) {
    return getDb().collection('users').doc(uid).collection('games');
  }

  function normalizeLimit(limit) {
    if (limit == null) return DEFAULT_LIMIT;
    if (typeof limit !== 'number' || !isFinite(limit)) return DEFAULT_LIMIT;
    return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
  }

  async function listGames(uid, options) {
    try {
      checkUid(uid);
      var limit = normalizeLimit(options && options.limit);
      var snapshot = await gamesCollection(uid)
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
      var records = [];
      snapshot.docs.forEach(function (doc) {
        var data = doc.data();
        var checked = Library.validateRecord(data);
        if (!checked.ok) {
          // Defensive: skip corrupted documents rather than rendering bad data.
          if (typeof console !== 'undefined') console.warn('Skipping invalid game record', doc.id, checked.error);
          return;
        }
        var copy = {};
        Object.keys(data).forEach(function (key) { copy[key] = data[key]; });
        copy.id = doc.id;
        records.push(copy);
      });
      return records;
    } catch (error) {
      throw mapError(error);
    }
  }

  async function saveGame(uid, record, options) {
    try {
      checkUid(uid);
      var id = options && options.id ? options.id : null;
      if (id != null) checkId(id);

      // Re-run the pure validation so malformed input never reaches Firestore.
      var built = Library.buildRecord({
        name: record && record.name,
        size: record && record.size,
        komi: record && record.komi,
        moves: record && record.moves,
        result: record && record.result
      });
      if (!built.ok) throw fail('invalid-argument', 'Invalid game record: ' + built.error);
      var data = built.value;
      var stamp = serverTimestamp();
      data.updatedAt = stamp;

      if (id) {
        await gamesCollection(uid).doc(id).update(data);
        return { id: id };
      }
      data.createdAt = stamp;
      var ref = await gamesCollection(uid).add(data);
      return { id: ref.id };
    } catch (error) {
      throw mapError(error);
    }
  }

  async function renameGame(uid, id, name) {
    try {
      checkUid(uid);
      checkId(id);
      var checked = Library.validateName(name);
      if (!checked.ok) throw fail('invalid-argument', 'Invalid name: ' + checked.error);
      var data = { name: checked.value, updatedAt: serverTimestamp() };
      await gamesCollection(uid).doc(id).update(data);
      return { id: id, name: checked.value };
    } catch (error) {
      throw mapError(error);
    }
  }

  async function deleteGame(uid, id) {
    try {
      checkUid(uid);
      checkId(id);
      await gamesCollection(uid).doc(id).delete();
      return { id: id };
    } catch (error) {
      throw mapError(error);
    }
  }

  return {
    DEFAULT_LIMIT: DEFAULT_LIMIT,
    MAX_LIMIT: MAX_LIMIT,
    configure: configure,
    reset: reset,
    listGames: listGames,
    saveGame: saveGame,
    renameGame: renameGame,
    deleteGame: deleteGame
  };
});
