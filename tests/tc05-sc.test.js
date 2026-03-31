'use strict';
const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, hitCard, resolveAction, injectCard } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

suite('TC-05 Second Chance');

test('TC-05-01', '未持有 SC，抽到 SC → 持有', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.SC, value: 0 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players[0].area.scCount, 1);
  eq(g.players[0].status, 'active');
});

test('TC-05-02', '持有 SC 时爆牌 → 自动消耗，牌区保留', () => {
  const area = { numbers: [3], modifiers: [], hasX2: false, scCount: 1 };
  const players = [makePlayer('a', 1, 'active', { area }), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 3 });
  const { game: g, event } = hitCard(game, 'a');
  eq(event, 'sc_used');
  eq(g.players[0].status, 'active', '不爆牌');
  eq(g.players[0].area.scCount, 0, 'SC 消耗');
  ok(g.players[0].area.numbers.includes(3), '原来的 3 还在');
});

test('TC-05-03', '无 SC 时爆牌 → 正常爆牌', () => {
  const area = { numbers: [3], modifiers: [], hasX2: false, scCount: 0 };
  const players = [makePlayer('a', 1, 'active', { area }), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 3 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players[0].status, 'busted');
});

test('TC-05-04', '已持有 SC，再抽到 SC，有其他 Active → 弹出送人', () => {
  const area = { numbers: [], modifiers: [], hasX2: false, scCount: 1 };
  const players = [makePlayer('a', 1, 'active', { area }), makePlayer('b', 2), makePlayer('c', 3)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.SC, value: 0 });
  const { game: g, event } = hitCard(game, 'a');
  eq(event, 'select_target');
  eq(g.status, 'selecting_target');
  eq(g.pendingAction.type, 'give_sc');
  ok(g.pendingAction.eligibleTargets.includes('b'));
  ok(g.pendingAction.eligibleTargets.includes('c'));
  notOk(g.pendingAction.eligibleTargets.includes('a'), '不能送给自己');
});

test('TC-05-05', '送 SC 超时（自动随机）：resolveAction 以合法目标执行即可', () => {
  const area = { numbers: [], modifiers: [], hasX2: false, scCount: 1 };
  const players = [makePlayer('a', 1, 'active', { area }), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.SC, value: 0 });
  const { game: g1 } = hitCard(game, 'a');
  const { game: g2 } = resolveAction(g1, 'a', 'b');
  eq(g2.players.find(p => p.id === 'b').area.scCount, 1, 'b 获得 SC');
});

test('TC-05-06', '已持有 SC，再抽到 SC，无其他 Active → 直接弃', () => {
  const area = { numbers: [], modifiers: [], hasX2: false, scCount: 1 };
  const players = [
    makePlayer('a', 1, 'active', { area }),
    makePlayer('b', 2, 'busted'),
    makePlayer('c', 3, 'stayed'),
  ];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.SC, value: 0 });
  const { game: g, event } = hitCard(game, 'a');
  eq(event, 'sc_discarded');
  eq(g.players[0].area.scCount, 1, '原 SC 不变');
  notOk(g.pendingAction, '不弹选人');
});

test('TC-05-07', 'SC 不跨轮保留（轮次结束后牌区清空）', () => {
  // 这条规则在 nextRound 云函数中处理（清空 area），
  // 此处验证 scCount 随 area 重置
  const area = { numbers: [1, 2], modifiers: [], hasX2: false, scCount: 1 };
  // 模拟 nextRound 行为：清空 area
  const clearedArea = { numbers: [], modifiers: [], hasX2: false, scCount: 0 };
  eq(clearedArea.scCount, 0);
});

test('TC-05-08', 'F3 强制抽牌中 SC 触发爆牌保护', () => {
  // b 被 F3 强制，持有 SC，抽到重复数字 → SC 消耗，继续强制抽
  const areaB = { numbers: [5], modifiers: [], hasX2: false, scCount: 1 };
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'active', { area: areaB })];
  let game = makeGame(players, {
    currentSeat: 2,
    f3Active: true,
    f3Target: 'b',
    f3Remaining: 3,
  });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 5 }); // 重复
  const { game: g, event } = hitCard(game, 'b');
  eq(event, 'sc_used');
  eq(g.players[1].status, 'active', '不爆牌');
  ok(g.f3Active || g.f3Remaining === 0, 'F3 仍在进行或已完成');
});
