'use strict';
const { suite, test, eq, ok } = require('./helpers/assert');
const { makePlayer, makeGame, hitCard, injectCard } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

suite('TC-10 Flip 7');

// 辅助：构造已有 6 张数字牌的玩家
function playerWith6Numbers(id, seat) {
  return makePlayer(id, seat, 'active', {
    area: { numbers: [1, 2, 3, 4, 5, 6], modifiers: [], hasX2: false, scCount: 0 }
  });
}

test('TC-10-01', 'A 数字牌达到 7 张 → 触发 Flip 7，得分含 +15', () => {
  const players = [playerWith6Numbers('a', 1)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 7 });
  const { game: g, event } = hitCard(game, 'a');
  eq(event, 'flip7');
  // 1+2+3+4+5+6+7 = 28, +15 = 43
  eq(g.players[0].roundScore, 43);
  eq(g.players[0].totalScore, 43);
});

test('TC-10-02', '其他 Active 玩家立刻强制 Stay', () => {
  const areaB = { numbers: [5, 8], modifiers: [], hasX2: false, scCount: 0 };
  const players = [
    playerWith6Numbers('a', 1),
    makePlayer('b', 2, 'active', { area: areaB }),
    makePlayer('c', 3, 'active', { area: { numbers: [3], modifiers: [4], hasX2: false, scCount: 0 } }),
  ];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 7 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players.find(p => p.id === 'b').status, 'stayed');
  eq(g.players.find(p => p.id === 'b').roundScore, 13); // 5+8
  eq(g.players.find(p => p.id === 'c').status, 'stayed');
  eq(g.players.find(p => p.id === 'c').roundScore, 7); // 3+4
});

test('TC-10-03', '已 Bust 玩家不受 Flip 7 影响', () => {
  const players = [
    playerWith6Numbers('a', 1),
    makePlayer('b', 2, 'busted', { totalScore: 50, roundScore: 0 }),
  ];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 7 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players.find(p => p.id === 'b').status, 'busted');
  eq(g.players.find(p => p.id === 'b').roundScore, 0);
  eq(g.players.find(p => p.id === 'b').totalScore, 50);
});

test('TC-10-04', '已 Stay 玩家不受 Flip 7 影响', () => {
  const players = [
    playerWith6Numbers('a', 1),
    makePlayer('c', 3, 'stayed', { roundScore: 25, totalScore: 25 }),
  ];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 7 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players.find(p => p.id === 'c').roundScore, 25, '已锁定得分不变');
});

test('TC-10-05', '触发 Flip 7 → 本轮立刻进入结算', () => {
  const players = [playerWith6Numbers('a', 1)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 7 });
  const { game: g } = hitCard(game, 'a');
  eq(g.status, 'round_end');
});

test('TC-10-06', 'F3 强制抽牌中触发 Flip 7 → 立刻结算，F3 中断', () => {
  const areaB = { numbers: [1,2,3,4,5,6], modifiers: [], hasX2: false, scCount: 0 };
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'active', { area: areaB })];
  const game = makeGame(players, {
    currentSeat: 2,
    f3Active: true,
    f3Target: 'b',
    f3Remaining: 2,
  });
  const r = hitCard(injectCard(game, { type: CARD_TYPE.NUMBER, value: 7 }), 'b');
  eq(r.event, 'flip7');
  eq(r.game.status, 'round_end');
  eq(r.game.f3Active, false);
  // B 触发 Flip 7，得分含 +15
  ok(r.game.players.find(p => p.id === 'b').roundScore > 0);
});
