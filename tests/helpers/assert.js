/**
 * 轻量断言库（基于 Node.js assert，提供更友好的错误信息）
 */
'use strict';

const assert = require('assert');

let passCount = 0;
let failCount = 0;
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  console.log(`\n  📦 ${name}`);
}

function test(tcId, description, fn) {
  try {
    fn();
    passCount++;
    console.log(`    ✅ [${tcId}] ${description}`);
  } catch (err) {
    failCount++;
    console.log(`    ❌ [${tcId}] ${description}`);
    console.log(`         → ${err.message}`);
  }
}

function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, msg || `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function deepEq(actual, expected, msg) {
  assert.deepStrictEqual(actual, expected, msg);
}

function ok(val, msg) {
  assert.ok(val, msg || `expected truthy, got ${JSON.stringify(val)}`);
}

function notOk(val, msg) {
  assert.ok(!val, msg || `expected falsy, got ${JSON.stringify(val)}`);
}

function includes(arr, val, msg) {
  assert.ok(arr.includes(val), msg || `expected array to include ${JSON.stringify(val)}`);
}

function summary() {
  const total = passCount + failCount;
  console.log(`\n${'─'.repeat(50)}`);
  console.log(`结果：${passCount}/${total} 通过，${failCount} 失败`);
  if (failCount > 0) {
    console.log('❌ 测试未全部通过');
    process.exitCode = 1;
  } else {
    console.log('✅ 全部通过！');
  }
}

module.exports = { suite, test, eq, deepEq, ok, notOk, includes, summary };
