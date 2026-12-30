/*!
 * Static checks for firestore.rules (the saved-games block).
 * A real rules emulator needs Java and network, so CI asserts that every
 * required guard is present in the deployed rules text; QA also runs the
 * manual matrix recorded in team6/QA_REPORT.md.
 * Run with: node --test "tests/*.test.js"
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');

function gamesBlock() {
  const start = rules.indexOf('match /users/{uid}/games/{gameId}');
  assert.notEqual(start, -1, 'users/{uid}/games/{gameId} match block must exist');
  let depth = 0;
  const header = 'match /users/{uid}/games/{gameId}';
  let i = rules.indexOf('{', start + header.length);
  const begin = i;
  for (; i < rules.length; i++) {
    if (rules[i] === '{') depth++;
    else if (rules[i] === '}') {
      depth--;
      if (depth === 0) return rules.slice(begin + 1, i);
    }
  }
  throw new Error('unbalanced braces in games block');
}

test('rules: games block is owner-only for read, create, update and delete', () => {
  const block = gamesBlock();
  assert.match(block, /function isOwner\(\)\s*\{\s*return request\.auth != null && request\.auth\.uid == uid;/);
  assert.match(block, /allow read: if isOwner\(\)/);
  assert.match(block, /allow delete: if isOwner\(\)/);
  assert.match(block, /allow create: if isOwner\(\)/);
  assert.match(block, /allow update: if isOwner\(\)/);
  assert.doesNotMatch(block, /allow read:\s*if\s+true/);
});

test('rules: games block enforces the schema whitelist and bounds', () => {
  const block = gamesBlock();
  for (const field of ['schemaVersion', 'name', 'size', 'komi', 'moves', 'moveCount', 'result', 'createdAt', 'updatedAt']) {
    assert.ok(block.includes("'" + field + "'"), 'missing whitelisted field ' + field);
  }
  assert.match(block, /d\.keys\(\)\.hasOnly\(/);
  assert.match(block, /d\.schemaVersion == 1/);
  assert.match(block, /d\.name is string && d\.name\.size\(\) >= 1 && d\.name\.size\(\) <= 60/);
  assert.match(block, /d\.size in \[9, 13, 19\]/);
  assert.match(block, /d\.komi is number && d\.komi >= 0 && d\.komi <= 15/);
  assert.match(block, /d\.moves is list && d\.moves\.size\(\) <= 400/);
  assert.match(block, /d\.moveCount is int && d\.moveCount == d\.moves\.size\(\)/);
  assert.match(block, /d\.result\.keys\(\)\.hasOnly\(\['type', 'winner', 'margin'\]\)/);
  assert.match(block, /d\.result\.type in \['score', 'resign'\]/);
  assert.match(block, /d\.result\.winner in \[0, 1, 2\]/);
  assert.match(block, /d\.result\.margin is number && d\.result\.margin >= 0/);
});

test('rules: timestamps cannot be forged and createdAt is immutable', () => {
  const block = gamesBlock();
  assert.match(block, /allow create:[\s\S]*request\.resource\.data\.createdAt == request\.time/);
  assert.match(block, /allow create:[\s\S]*request\.resource\.data\.updatedAt == request\.time/);
  assert.match(block, /allow update:[\s\S]*request\.resource\.data\.createdAt == resource\.data\.createdAt/);
  assert.match(block, /allow update:[\s\S]*request\.resource\.data\.updatedAt == request\.time/);
});

test('rules: game ids are restricted to safe characters', () => {
  const block = gamesBlock();
  assert.match(block, /gameId\.matches\('\^\[A-Za-z0-9_-\]\{1,128\}\$'\)/);
});

test('rules: existing leaderboard protections remain in place', () => {
  assert.match(rules, /match \/leaderboard\/\{uid\}[\s\S]*allow delete: if false;/);
  assert.match(rules, /match \/levelLeaderboard\/\{level\}\/players\/\{uid\}[\s\S]*allow delete: if false;/);
});
