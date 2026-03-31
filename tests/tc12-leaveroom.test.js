'use strict';

const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, leaveRoom, getNextActiveSeat } = require('./helpers/gameEngine');

suite('TC-12 leaveRoom 防护');

// === 房主 leaveRoom 在 game_over/waiting 状态下不解散 ===

test('TC-12-L01', '房主从 game 页面离开 game_over 状态 → 不解散', () => {
  const pA = makePlayer('A', 1, 'stayed', { totalScore: 210 });
  const pB = makePlayer('B', 2, 'stayed', { totalScore: 150 });
  const game = makeGame([pA, pB], { status: 'game_over' });
  const res = leaveRoom(game, 'A', true); // fromGame = true
  ok(res.success);
  eq(res.action, 'skip');
  eq(res.game.status, 'game_over', 'status should remain game_over');
});

test('TC-12-L02', '房主从 game 页面离开 waiting 状态 → 不解散', () => {
  const pA = makePlayer('A', null, 'active');
  const pB = makePlayer('B', null, 'active');
  const game = makeGame([pA, pB], { status: 'waiting', currentSeat: 1 });
  game.hostId = 'A';
  const res = leaveRoom(game, 'A', true); // fromGame = true
  ok(res.success);
  eq(res.action, 'skip');
  eq(res.game.status, 'waiting', 'status should remain waiting');
});

test('TC-12-L03', '房主从等待室离开（无 fromGame）→ 正常解散', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const game = makeGame([pA, pB], { status: 'waiting' });
  const res = leaveRoom(game, 'A', false); // fromGame = false
  ok(res.success);
  eq(res.action, 'dissolved');
  eq(res.game.status, 'dissolved');
});

test('TC-12-L04', '房主在 playing 状态离开（从 game 页面）→ 解散', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const game = makeGame([pA, pB], { status: 'playing' });
  const res = leaveRoom(game, 'A', true); // fromGame = true, playing
  ok(res.success);
  eq(res.action, 'dissolved');
  eq(res.game.status, 'dissolved');
});

// === 普通玩家 leaveRoom ===

test('TC-12-L05', '普通玩家离开等待室 → 从列表移除', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const game = makeGame([pA, pB], { status: 'waiting' });
  const res = leaveRoom(game, 'B', false);
  ok(res.success);
  eq(res.action, 'removed');
  eq(res.game.players.length, 1);
  eq(res.game.players[0].id, 'A');
});

test('TC-12-L06', '普通玩家游戏中离开 → 标记为 left', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const game = makeGame([pA, pB], { status: 'playing', currentSeat: 1 });
  const res = leaveRoom(game, 'B', true);
  ok(res.success);
  eq(res.action, 'left');
  const pBAfter = res.game.players.find(p => p.id === 'B');
  eq(pBAfter.status, 'left');
});

test('TC-12-L07', '玩家在自己回合离开 → 自动推进', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const pC = makePlayer('C', 3, 'active');
  const game = makeGame([pA, pB, pC], { status: 'playing', currentSeat: 2 });
  const res = leaveRoom(game, 'B', true);
  ok(res.success);
  eq(res.game.currentSeat, 3, 'should advance to seat 3');
});

test('TC-12-L08', '玩家在选目标时离开（actor）→ 取消行动并推进', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const pC = makePlayer('C', 3, 'active');
  const game = makeGame([pA, pB, pC], {
    status: 'selecting_target',
    currentSeat: 2,
    pendingAction: { type: 'freeze', actorId: 'B', eligibleTargets: ['A', 'B', 'C'] },
  });
  const res = leaveRoom(game, 'B', true);
  ok(res.success);
  eq(res.game.pendingAction, null);
  eq(res.game.status, 'playing');
  eq(res.game.currentSeat, 3);
});

test('TC-12-L09', 'F3 目标离开 → 清除 F3 状态', () => {
  const pA = makePlayer('A', 1, 'active');
  const pB = makePlayer('B', 2, 'active');
  const pC = makePlayer('C', 3, 'active');
  const game = makeGame([pA, pB, pC], {
    status: 'playing',
    currentSeat: 2,
    f3Active: true,
    f3Target: 'B',
    f3Remaining: 2,
  });
  const res = leaveRoom(game, 'B', true);
  ok(res.success);
  eq(res.game.f3Active, false);
  eq(res.game.f3Target, null);
  eq(res.game.f3Remaining, 0);
});

test('TC-12-L10', '最后一个 active 玩家离开 → 轮次结束', () => {
  const pA = makePlayer('A', 1, 'stayed');
  const pB = makePlayer('B', 2, 'active');
  const game = makeGame([pA, pB], { status: 'playing', currentSeat: 2 });
  const res = leaveRoom(game, 'B', true);
  ok(res.success);
  eq(res.game.status, 'round_end');
  eq(res.game.currentSeat, null);
});
