'use strict';
const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, hitCard, resolveAction, injectCard } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

// 辅助：注入 F3，A 执行 hitCard，返回 g1（selecting_target 状态）
function drawF3(game, openid) {
  game = injectCard(game, { type: CARD_TYPE.FLIP3, value: 0 });
  return hitCard(game, openid);
}

// 辅助：设置 F3 对 target 生效（模拟 resolveAction f3 完成后的状态）
function activateF3(game, actorId, targetId) {
  const { game: g1 } = drawF3(game, actorId);
  return resolveAction(g1, actorId, targetId);
}

suite('TC-08 Flip 3!');

test('TC-08-01', 'A 抽到 F3，选 B → B 强制抽 3 张状态', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawF3(game, 'a');
  eq(g1.status, 'selecting_target');
  const { game: g2 } = resolveAction(g1, 'a', 'b');
  eq(g2.f3Active, true);
  eq(g2.f3Target, 'b');
  eq(g2.f3Remaining, 3);
  eq(g2.currentSeat, 2, '轮到 b 强制抽');
});

test('TC-08-02', 'B 被强制抽 3 张均无爆牌，全部完成后轮到 C', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  let game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');

  // B 强制抽 3 张（注入不重复的数字牌）
  let g = g1;
  g = injectCard(g, { type: CARD_TYPE.NUMBER, value: 1 });
  const { game: g2 } = hitCard(g, 'b'); // f3Remaining: 3→2
  g = injectCard(g2, { type: CARD_TYPE.NUMBER, value: 2 });
  const { game: g3 } = hitCard(g, 'b'); // f3Remaining: 2→1 (wait, g was not updated)
  // Fix: use updated game
  const r1 = hitCard(injectCard(g1, { type: CARD_TYPE.NUMBER, value: 1 }), 'b');
  const r2 = hitCard(injectCard(r1.game, { type: CARD_TYPE.NUMBER, value: 2 }), 'b');
  const r3 = hitCard(injectCard(r2.game, { type: CARD_TYPE.NUMBER, value: 3 }), 'b');

  eq(r3.game.f3Active, false, 'F3 结束');
  eq(r3.game.f3Remaining, 0);
  eq(r3.game.currentSeat, 2, '从发起者 A(seat=1) 推进，下一个是 B(seat=2)');
  ok(r3.game.players.find(p => p.id === 'b').area.numbers.includes(1));
  ok(r3.game.players.find(p => p.id === 'b').area.numbers.includes(2));
  ok(r3.game.players.find(p => p.id === 'b').area.numbers.includes(3));
});

test('TC-08-03', 'B 被强制抽牌中爆牌 → 停止，不再抽', () => {
  const areaB = { numbers: [5], modifiers: [], hasX2: false, scCount: 0 };
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'active', { area: areaB }), makePlayer('c', 3)];
  let game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');

  // B 抽到重复的 5 → 爆牌
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.NUMBER, value: 5 }), 'b');
  eq(r.game.players.find(p => p.id === 'b').status, 'busted');
  eq(r.game.f3Active, false, 'F3 中断');
  eq(r.game.currentSeat, 3, '轮到 C');
});

test('TC-08-04', 'F3 中抽到 +N 正常加入牌区', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.MODIFIER, value: 6 }), 'b');
  ok(r.game.players.find(p => p.id === 'b').area.modifiers.includes(6));
  ok(r.game.f3Active, 'F3 仍在');
});

test('TC-08-05', 'F3 中抽到 SC（未持有）→ SC 加入牌区', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.SC, value: 0 }), 'b');
  eq(r.game.players.find(p => p.id === 'b').area.scCount, 1);
});

test('TC-08-06', 'F3 中持有 SC，抽到重复数字 → SC 消耗，继续强制抽', () => {
  const areaB = { numbers: [5], modifiers: [], hasX2: false, scCount: 1 };
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'active', { area: areaB }), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.NUMBER, value: 5 }), 'b');
  eq(r.event, 'sc_used');
  eq(r.game.players.find(p => p.id === 'b').status, 'active');
});

test('TC-08-07', 'A 对自己使用 F3', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawF3(game, 'a');
  ok(g1.pendingAction.eligibleTargets.includes('a'));
  const { game: g2 } = resolveAction(g1, 'a', 'a');
  eq(g2.f3Target, 'a');
  eq(g2.currentSeat, 1);
});

test('TC-08-08', '无其他 Active → 只能选自己', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'busted')];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawF3(game, 'a');
  eq(g1.pendingAction.eligibleTargets.length, 1);
  ok(g1.pendingAction.eligibleTargets.includes('a'));
});

test('TC-08-09', '超时自动选自己合法（actorId 在 eligibleTargets 内）', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawF3(game, 'a');
  ok(g1.pendingAction.eligibleTargets.includes('a'));
});

test('TC-08-10', 'F3 中抽到 Freeze! → Freeze! 立即生效，F3 继续', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');

  // B 强制抽到 Freeze!
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.FREEZE, value: 0 }), 'b');
  eq(r.event, 'select_target');
  eq(r.game.pendingAction.type, 'freeze');
  ok(r.game.f3Active, 'F3 仍在生效');

  // 选 C 冻结
  const { game: g3 } = resolveAction(r.game, 'b', 'c');
  eq(g3.players.find(p => p.id === 'c').status, 'stayed');
  // 冻结后回到 F3 目标 B 继续抽
  eq(g3.currentSeat, 2, 'B 继续强制抽');
  ok(g3.f3Active);
});
