'use strict';
const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, hitCard, stayCard, injectCard, autoStay, calculateScore } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

suite('TC-13 边界与异常');

test('TC-13-01', '仅剩 1 名 Active 玩家时可继续 Hit', () => {
  const players = [
    makePlayer('a', 1),
    makePlayer('b', 2, 'stayed'),
    makePlayer('c', 3, 'busted'),
  ];
  const game = makeGame(players, { currentSeat: 1 });
  const g = injectCard(game, { type: CARD_TYPE.NUMBER, value: 5 });
  const { success } = hitCard(g, 'a');
  ok(success);
});

test('TC-13-02', '最后一人 Bust/Stay → 立刻进入结算', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'busted')];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g } = stayCard(game, 'a');
  eq(g.status, 'round_end');
});

test('TC-13-03', '牌堆在轮次中耗尽 → 立即重洗，完成此次 Hit', () => {
  const players = [makePlayer('a', 1)];
  const game = makeGame(players, { currentSeat: 1, drawPile: [] });
  const { success, game: g, card } = hitCard(game, 'a');
  ok(success);
  ok(card && card.type, '成功抽到牌');
});

test('TC-13-06', '非当前玩家操作 → 拒绝', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 1 });
  const g = injectCard(game, { type: CARD_TYPE.NUMBER, value: 5 });
  const result = hitCard(g, 'b'); // b 不是当前玩家
  notOk(result.success);
  ok(result.error.includes('轮到') || result.error.includes('not'));
});

test('TC-13-07', '已 Stay 后再次 Stay → 拒绝', () => {
  const players = [makePlayer('a', 1, 'stayed'), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 2 }); // 当前是 b
  // a 尝试 stay（不是当前玩家，且已经 stayed）
  const result = stayCard(game, 'a');
  notOk(result.success);
});

test('TC-13-06b', '不在游戏中时 hitCard → 拒绝', () => {
  const players = [makePlayer('a', 1)];
  const game = makeGame(players, { currentSeat: 1, status: 'selecting_target' });
  const result = hitCard(game, 'a');
  notOk(result.success);
  eq(result.error, '当前不是抽牌阶段');
});

test('TC-13-03b', '牌堆重洗后仍有 93 张可用', () => {
  const players = [makePlayer('a', 1)];
  const game = makeGame(players, { currentSeat: 1, drawPile: [] });
  const { game: g } = hitCard(game, 'a');
  eq(g.drawPile.length, 93);
});

// ---- autoStay 测试 ----

test('TC-13-08', 'autoStay 普通超时 → 自动 Stay + 推进座位', () => {
  const players = [
    makePlayer('a', 1, 'active', { area: { numbers: [3, 5], modifiers: [], hasX2: false, scCount: 0 } }),
    makePlayer('b', 2),
  ];
  const game = makeGame(players, { currentSeat: 1 });
  const result = autoStay(game, 1);
  ok(result.success);
  eq(result.autoStayed, 'Player1');
  eq(result.game.players[0].status, 'stayed');
  eq(result.game.players[0].roundScore, 8); // 3+5
  eq(result.game.currentSeat, 2);
});

test('TC-13-09', 'autoStay 座位不匹配 → 跳过', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 2 });
  const result = autoStay(game, 1); // expectSeat=1 但 currentSeat=2
  ok(result.skipped);
});

test('TC-13-10', 'autoStay F3 目标超时 → 取消 F3 + 自动 Stay + 从发起者推进', () => {
  const players = [
    makePlayer('a', 1), // F3 发起者
    makePlayer('b', 2, 'active', { area: { numbers: [4, 7], modifiers: [6], hasX2: false, scCount: 0 } }), // F3 目标
    makePlayer('c', 3),
  ];
  const game = makeGame(players, {
    currentSeat: 2,
    f3Active: true,
    f3Target: 'b',
    f3Remaining: 2,
    f3InitiatorSeat: 1,
  });
  const result = autoStay(game, 2);
  ok(result.success);
  eq(result.f3Cancelled, true);
  eq(result.autoStayed, 'Player2');
  // F3 已清除
  eq(result.game.f3Active, false);
  eq(result.game.f3Target, null);
  eq(result.game.f3Remaining, 0);
  // 目标已 stayed
  eq(result.game.players[1].status, 'stayed');
  eq(result.game.players[1].roundScore, 17); // 4+7+6
  // 从发起者 seat=1 推进到下一个 active = seat 3
  eq(result.game.currentSeat, 3);
});

test('TC-13-11', 'autoStay F3 目标超时 + 无其他 active → round_end', () => {
  const players = [
    makePlayer('a', 1, 'stayed'),
    makePlayer('b', 2, 'active', { area: { numbers: [1], modifiers: [], hasX2: false, scCount: 0 } }),
  ];
  const game = makeGame(players, {
    currentSeat: 2,
    f3Active: true,
    f3Target: 'b',
    f3Remaining: 1,
    f3InitiatorSeat: 1,
  });
  const result = autoStay(game, 2);
  ok(result.success);
  eq(result.f3Cancelled, true);
  eq(result.game.status, 'round_end');
  eq(result.game.currentSeat, null);
});

test('TC-13-12', 'autoStay 清除瞬态字段', () => {
  const players = [
    makePlayer('a', 1, 'active', { area: { numbers: [2], modifiers: [], hasX2: false, scCount: 0 } }),
    makePlayer('b', 2),
  ];
  const game = makeGame(players, { currentSeat: 1 });
  game.bustInfo = { playerId: 'x' };
  game.scUsedInfo = { playerId: 'x' };
  game.flip7Info = { playerId: 'x' };
  game.actionAlert = { type: 'test' };
  const result = autoStay(game, 1);
  eq(result.game.bustInfo, null);
  eq(result.game.scUsedInfo, null);
  eq(result.game.flip7Info, null);
  eq(result.game.actionAlert, null);
});
