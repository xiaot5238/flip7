'use strict';
const { suite, test, eq } = require('./helpers/assert');
const { calculateScore } = require('../miniprogram/utils/gameLogic');
const { makePlayer, makeGame, hitCard, stayCard, injectCard } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

suite('TC-06 加分牌与 ×2 / TC-11 计分');

test('TC-06-01 / TC-06-02', '抽到 +6，计分正确', () => {
  const area = { numbers: [3, 5], modifiers: [6], hasX2: false, scCount: 0 };
  eq(calculateScore(area), 14); // 3+5+6
});

test('TC-06-03 / TC-06-04', '抽到 ×2，计分翻倍', () => {
  const area = { numbers: [3, 5], modifiers: [], hasX2: true, scCount: 0 };
  eq(calculateScore(area), 16); // (3+5)×2
});

test('TC-06-05', '含 ×2 和 +N：先乘后加', () => {
  const area = { numbers: [3, 5], modifiers: [4], hasX2: true, scCount: 0 };
  eq(calculateScore(area), 20); // (3+5)×2 + 4
});

test('TC-06-06', '爆牌时 ×2 随牌区清零', () => {
  const area = { numbers: [3], modifiers: [], hasX2: true, scCount: 0 };
  const players = [makePlayer('a', 1, 'active', { area }), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 3 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players[0].area.hasX2, false);
  eq(g.players[0].roundScore, 0);
});

test('TC-11-01', '基础计分：4+8=12', () => {
  eq(calculateScore({ numbers: [4, 8], modifiers: [], hasX2: false, scCount: 0 }), 12);
});

test('TC-11-02', '含 ×2：(4+8)×2=24', () => {
  eq(calculateScore({ numbers: [4, 8], modifiers: [], hasX2: true, scCount: 0 }), 24);
});

test('TC-11-03', '含 +10：4+8+10=22', () => {
  eq(calculateScore({ numbers: [4, 8], modifiers: [10], hasX2: false, scCount: 0 }), 22);
});

test('TC-11-04', '完整计分：(4+8)×2+10=34', () => {
  eq(calculateScore({ numbers: [4, 8], modifiers: [10], hasX2: true, scCount: 0 }), 34);
});

test('TC-11-05', 'Flip 7 计分含 +15 奖励', () => {
  // 数字 1~7，无修正牌，Flip 7 得分 = 1+2+3+4+5+6+7 + 15 = 43
  const area = { numbers: [1,2,3,4,5,6,7], modifiers: [], hasX2: false, scCount: 0 };
  eq(calculateScore(area, true), 43);
});

test('TC-11-06', 'Bust 得 0 分', () => {
  const area = { numbers: [], modifiers: [], hasX2: false, scCount: 0 };
  eq(calculateScore(area), 0);
});

test('TC-11-07', '累计总分正确', () => {
  const players = [makePlayer('a', 1, 'active', { totalScore: 20, area: { numbers: [10, 20], modifiers: [], hasX2: false, scCount: 0 } })];
  // 本轮 stay 得 30 分，总分应变成 50
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g } = stayCard(game, 'a');
  eq(g.players[0].totalScore, 50);
});
