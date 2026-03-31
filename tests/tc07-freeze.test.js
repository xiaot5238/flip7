'use strict';
const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, hitCard, resolveAction, injectCard } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

// 辅助：给当前玩家注入 Freeze! 并执行 hitCard
function drawFreeze(game, openid) {
  game = injectCard(game, { type: CARD_TYPE.FREEZE, value: 0 });
  return hitCard(game, openid);
}

suite('TC-07 Freeze!');

test('TC-07-01', 'A 抽到 Freeze! 选 B → B 强制 Stay', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'active', { area: { numbers: [5], modifiers: [], hasX2: false, scCount: 0 } }), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  eq(g1.status, 'selecting_target');
  eq(g1.pendingAction.type, 'freeze');

  const { game: g2 } = resolveAction(g1, 'a', 'b');
  eq(g2.players.find(p => p.id === 'b').status, 'stayed');
  eq(g2.players.find(p => p.id === 'b').roundScore, 5);
  eq(g2.status, 'playing');
  eq(g2.currentSeat, 3, '轮到 C');
});

test('TC-07-02', 'Active 玩家在可选目标中', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  ok(g1.pendingAction.eligibleTargets.includes('b'));
});

test('TC-07-03', 'Stay 玩家不在可选目标中', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'stayed'), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  notOk(g1.pendingAction.eligibleTargets.includes('b'));
});

test('TC-07-04', 'Bust 玩家不在可选目标中', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'busted'), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  notOk(g1.pendingAction.eligibleTargets.includes('b'));
});

test('TC-07-05', '无其他 Active 玩家，只能选自己', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'stayed'), makePlayer('c', 3, 'busted')];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  eq(g1.pendingAction.eligibleTargets.length, 1);
  ok(g1.pendingAction.eligibleTargets.includes('a'));
});

test('TC-07-06', 'A 主动选自己 → A 强制 Stay', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  const { game: g2 } = resolveAction(g1, 'a', 'a');
  eq(g2.players.find(p => p.id === 'a').status, 'stayed');
});

test('TC-07-07', '超时自动选自己（resolveAction actorId 作为 targetId）', () => {
  // 超时逻辑在前端实现，云函数层面只需 actorId 在 eligibleTargets 内即可调用
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  ok(g1.pendingAction.eligibleTargets.includes('a'), 'actorId 在可选列表中（超时时选自己合法）');
});

test('TC-07-01b', 'Freeze! 后轮次继续（回合推进到 C）', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  const { game: g2 } = resolveAction(g1, 'a', 'b');
  eq(g2.currentSeat, 3);
});

test('TC-07-08', '不合法目标（Bust 玩家）resolveAction 拒绝', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'busted'), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = drawFreeze(game, 'a');
  const result = resolveAction(g1, 'a', 'b'); // b 不在 eligibleTargets
  notOk(result.success);
});
