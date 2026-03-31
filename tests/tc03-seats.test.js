'use strict';
const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { getNextActiveSeat, isRoundOver } = require('../miniprogram/utils/gameLogic');
const { makePlayer } = require('./helpers/gameEngine');

suite('TC-03 回合顺序');

test('TC-03-01', '新一轮从最小座位号开始', () => {
  // 验证 getNextActiveSeat 循环时会回到最小座位
  const players = [makePlayer('a', 2), makePlayer('b', 4), makePlayer('c', 6)];
  // 假设当前回合在 seat=6（最后一个），下一个应是 seat=2（最小）
  const next = getNextActiveSeat(players, 6, 6);
  eq(next, 2);
});

test('TC-03-02', '正常 Hit 后轮到下一人', () => {
  const { makeGame, hitCard, injectCard } = require('./helpers/gameEngine');
  const { CARD_TYPE } = require('../miniprogram/utils/constants');
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  let game = makeGame(players, { currentSeat: 1 });
  game = injectCard(game, { type: CARD_TYPE.NUMBER, value: 5 });
  const { game: g2 } = hitCard(game, 'a');
  // 轮到 seat=2
  eq(g2.currentSeat, 2);
  ok(g2.players.find(p => p.id === 'a').area.numbers.includes(5));
});

test('TC-03-03', '正常 Stay 后跳过该玩家', () => {
  const { makeGame, stayCard } = require('./helpers/gameEngine');
  const players = [makePlayer('a', 1), makePlayer('b', 2)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g2 } = stayCard(game, 'a');
  eq(g2.players.find(p => p.id === 'a').status, 'stayed');
  eq(g2.currentSeat, 2);
});

test('TC-03-04', '跳过已 Stay 玩家', () => {
  const players = [makePlayer('a', 1, 'stayed'), makePlayer('b', 2), makePlayer('c', 3)];
  // 从 seat=3 出发，下一个应跳过 1（stayed）找到 2
  const next = getNextActiveSeat(players, 3, 3);
  eq(next, 2);
});

test('TC-03-05', '跳过已 Bust 玩家', () => {
  const players = [makePlayer('a', 1, 'busted'), makePlayer('b', 2), makePlayer('c', 3)];
  const next = getNextActiveSeat(players, 3, 3);
  eq(next, 2);
});

test('TC-03-06', '跳过空座位（seat=null 玩家）', () => {
  // seat=null 的玩家不参与循环
  const players = [makePlayer('a', 1), makePlayer('b', null), makePlayer('c', 3)];
  const next = getNextActiveSeat(players, 1, 3);
  eq(next, 3);
});

test('TC-03-06b', '永远跳过空座位：顺序 1→3→1→3', () => {
  const players = [makePlayer('a', 1), makePlayer('b', null), makePlayer('c', 3)];
  eq(getNextActiveSeat(players, 3, 3), 1);
  eq(getNextActiveSeat(players, 1, 3), 3);
});

test('TC-03-07', '全部结束时 getNextActiveSeat 返回 null', () => {
  const players = [makePlayer('a', 1, 'stayed'), makePlayer('b', 2, 'busted')];
  const next = getNextActiveSeat(players, 2, 2);
  eq(next, null);
});

test('TC-03-08', 'isRoundOver：全部 stayed/busted 时为 true', () => {
  const players = [makePlayer('a', 1, 'stayed'), makePlayer('b', 2, 'busted')];
  ok(isRoundOver(players));
});

test('TC-03-08b', 'isRoundOver：有 active 时为 false', () => {
  const players = [makePlayer('a', 1, 'stayed'), makePlayer('b', 2, 'active')];
  notOk(isRoundOver(players));
});
