'use strict';

const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, resetGame, leaveRoom } = require('./helpers/gameEngine');

suite('TC-12 新局流程');

// 构建一个 game_over 状态的游戏
function makeGameOver() {
  const pA = makePlayer('A', 1, 'stayed', { totalScore: 210, roundScore: 30 });
  const pB = makePlayer('B', 2, 'stayed', { totalScore: 150, roundScore: 20 });
  const pC = makePlayer('C', 3, 'left', { totalScore: 50, roundScore: 0 });
  return makeGame([pA, pB, pC], { status: 'game_over', round: 5 });
}

test('TC-12-01', '游戏结束后房主可开启新局', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'A');
  ok(res.success);
  eq(res.game.status, 'waiting');
});

test('TC-12-02a', '新局：总分全部清零', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'A');
  res.game.players.forEach(p => {
    eq(p.totalScore, 0, `${p.id} totalScore should be 0`);
    eq(p.roundScore, 0, `${p.id} roundScore should be 0`);
  });
});

test('TC-12-02b', '新局：座位全部清空', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'A');
  res.game.players.forEach(p => {
    eq(p.seat, null, `${p.id} seat should be null`);
  });
});

test('TC-12-02c', '新局：left 玩家被移除', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'A');
  eq(res.game.players.length, 2, 'left player C should be removed');
  const ids = res.game.players.map(p => p.id);
  ok(ids.includes('A'));
  ok(ids.includes('B'));
  notOk(ids.includes('C'));
});

test('TC-12-02d', '新局：牌区全部清空', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'A');
  res.game.players.forEach(p => {
    eq(p.area.numbers.length, 0, `${p.id} numbers should be empty`);
    eq(p.area.modifiers.length, 0, `${p.id} modifiers should be empty`);
    eq(p.area.hasX2, false, `${p.id} hasX2 should be false`);
    eq(p.area.scCount, 0, `${p.id} scCount should be 0`);
  });
});

test('TC-12-02e', '新局：牌堆重新洗好（94张）', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'A');
  eq(res.game.drawPile.length, 94);
  eq(res.game.discardCount, 0);
});

test('TC-12-02f', '新局：游戏状态重置', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'A');
  eq(res.game.round, 1);
  eq(res.game.currentSeat, null);
  eq(res.game.f3Active, false);
  eq(res.game.f3Target, null);
  eq(res.game.f3Remaining, 0);
  eq(res.game.pendingAction, null);
  eq(res.game.log.length, 0);
});

test('TC-12-02g', '非房主不能开启新局', () => {
  const game = makeGameOver();
  const res = resetGame(game, 'B');
  notOk(res.success);
  eq(res.error, '只有房主才能开启新局');
});

test('TC-12-02h', '非 game_over 状态不能重置', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const game = makeGame([pA, pB], { status: 'playing' });
  const res = resetGame(game, 'A');
  notOk(res.success);
  eq(res.error, '游戏尚未结束');
});
