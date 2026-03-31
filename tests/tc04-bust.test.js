'use strict';
const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, hitCard, injectCard } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

suite('TC-04 数字牌与爆牌');

test('TC-04-01', '正常抽数字牌加入牌区', () => {
  const players = [makePlayer('a', 1, 'active', { area: { numbers: [3, 7], modifiers: [], hasX2: false, scCount: 0 } })];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 11 });
  const { game: g } = hitCard(game, 'a');
  ok(g.players[0].area.numbers.includes(11));
});

test('TC-04-02', '抽到重复数字 → 爆牌，牌区清空，本轮 0 分', () => {
  const players = [makePlayer('a', 1, 'active', { area: { numbers: [3, 7], modifiers: [], hasX2: false, scCount: 0 } }),
                   makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 3 }); // 重复
  const { game: g, event } = hitCard(game, 'a');
  eq(event, 'bust');
  eq(g.players[0].status, 'busted');
  eq(g.players[0].area.numbers.length, 0);
  eq(g.players[0].roundScore, 0);
});

test('TC-04-03', '爆牌不影响总分', () => {
  const players = [makePlayer('a', 1, 'active', {
    totalScore: 40,
    area: { numbers: [3], modifiers: [], hasX2: false, scCount: 0 }
  }), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 3 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players[0].totalScore, 40, '总分不变');
});

test('TC-04-04', '爆牌后牌区完全清空（含 +N、×2）', () => {
  const area = { numbers: [3, 7], modifiers: [6], hasX2: true, scCount: 0 };
  const players = [makePlayer('a', 1, 'active', { area }), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 3 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players[0].area.numbers.length, 0);
  eq(g.players[0].area.modifiers.length, 0);
  ok(!g.players[0].area.hasX2);
});

test('TC-04-05', '抽到 0 正常加入牌区', () => {
  const players = [makePlayer('a', 1)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 0 });
  const { game: g } = hitCard(game, 'a');
  ok(g.players[0].area.numbers.includes(0));
  notOk(g.players[0].status === 'busted');
});

test('TC-04-06', '牌区已有 0，再抽到 0 → 爆牌', () => {
  const area = { numbers: [0], modifiers: [], hasX2: false, scCount: 0 };
  const players = [makePlayer('a', 1, 'active', { area }), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 0 });
  const { game: g } = hitCard(game, 'a');
  eq(g.players[0].status, 'busted');
});

test('TC-04-02b', '爆牌后推进到下一个玩家', () => {
  const players = [makePlayer('a', 1, 'active', { area: { numbers: [3], modifiers: [], hasX2: false, scCount: 0 } }),
                   makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 3 });
  const { game: g } = hitCard(game, 'a');
  eq(g.currentSeat, 2, '轮到 b');
});
