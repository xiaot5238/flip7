'use strict';
const { suite, test, eq, ok } = require('./helpers/assert');
const { checkWinner } = require('../miniprogram/utils/gameLogic');
const { makePlayer } = require('./helpers/gameEngine');

suite('TC-11 胜负判定');

test('TC-11-08', '总分达到 200 → 游戏结束，该玩家获胜', () => {
  const players = [
    makePlayer('a', 1, 'stayed', { totalScore: 200 }),
    makePlayer('b', 2, 'stayed', { totalScore: 180 }),
  ];
  const winners = checkWinner(players);
  eq(winners.length, 1);
  eq(winners[0].id, 'a');
});

test('TC-11-09', '多人达到 200+，分数不同 → 最高分获胜', () => {
  const players = [
    makePlayer('a', 1, 'stayed', { totalScore: 210 }),
    makePlayer('b', 2, 'stayed', { totalScore: 205 }),
  ];
  const winners = checkWinner(players);
  eq(winners.length, 1);
  eq(winners[0].id, 'a');
});

test('TC-11-10', '多人同时达到 200+ 且总分相同 → 并列获胜', () => {
  const players = [
    makePlayer('a', 1, 'stayed', { totalScore: 215 }),
    makePlayer('b', 2, 'stayed', { totalScore: 215 }),
    makePlayer('c', 3, 'stayed', { totalScore: 200 }),
  ];
  const winners = checkWinner(players);
  eq(winners.length, 2);
  ok(winners.find(p => p.id === 'a'));
  ok(winners.find(p => p.id === 'b'));
});

test('TC-11-11', '无人达到 200 → 无获胜者，继续游戏', () => {
  const players = [
    makePlayer('a', 1, 'stayed', { totalScore: 190 }),
    makePlayer('b', 2, 'stayed', { totalScore: 150 }),
  ];
  const winners = checkWinner(players);
  eq(winners.length, 0);
});

test('TC-11-08b', '恰好 200 分触发胜利（边界）', () => {
  const players = [makePlayer('a', 1, 'stayed', { totalScore: 200 })];
  const winners = checkWinner(players);
  eq(winners.length, 1);
});

test('TC-11-08c', '199 分不触发胜利', () => {
  const players = [makePlayer('a', 1, 'stayed', { totalScore: 199 })];
  const winners = checkWinner(players);
  eq(winners.length, 0);
});
