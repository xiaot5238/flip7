'use strict';
const { suite, test, eq, ok, notOk } = require('./helpers/assert');
const { makePlayer, makeGame, hitCard, resolveAction, injectCard } = require('./helpers/gameEngine');
const { CARD_TYPE } = require('../miniprogram/utils/constants');

function activateF3(game, actorId, targetId) {
  game = injectCard(game, { type: CARD_TYPE.FLIP3, value: 0 });
  const { game: g1 } = hitCard(game, actorId);
  return resolveAction(g1, actorId, targetId);
}

suite('TC-09 Flip 3! 链式规则');

test('TC-09-01', 'A→B；B 抽到 F3 选 C → F3(A→B) 取消，F3(B→C) 生效', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  // F3(A→B) 生效
  const { game: g1 } = activateF3(game, 'a', 'b');
  eq(g1.f3Target, 'b');
  eq(g1.f3Remaining, 3);

  // B 强制抽到 F3
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.FLIP3, value: 0 }), 'b');
  eq(r.event, 'select_target');
  // F3(A→B) 已取消（f3Active 是 false，等待新的 F3 目标选择）
  notOk(r.game.f3Active, 'F3(A→B) 已取消');

  // B 选 C
  const { game: g3 } = resolveAction(r.game, 'b', 'c');
  eq(g3.f3Active, true);
  eq(g3.f3Target, 'c');
  eq(g3.f3Remaining, 3);
  eq(g3.currentSeat, 3, 'C 开始强制抽');
});

test('TC-09-02', '新 F3 出现时，当前 F3 立刻取消（不补抽剩余张数）', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');

  // B 已抽 1 张（f3Remaining=2），再抽到 F3
  const r1 = hitCard(injectCard(g1, { type: CARD_TYPE.NUMBER, value: 1 }), 'b');
  eq(r1.game.f3Remaining, 2);

  const r2 = hitCard(injectCard(r1.game, { type: CARD_TYPE.FLIP3, value: 0 }), 'b');
  notOk(r2.game.f3Active, 'F3(A→B) 立刻取消，不等凑够 3 张');
});

test('TC-09-03', 'A→B；B 抽到 F3 选自己 → F3(B→B) 生效，B 强制抽 3 张', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');

  const r = hitCard(injectCard(g1, { type: CARD_TYPE.FLIP3, value: 0 }), 'b');
  const { game: g3 } = resolveAction(r.game, 'b', 'b');
  eq(g3.f3Target, 'b');
  eq(g3.f3Remaining, 3);
  eq(g3.currentSeat, 2);
});

test('TC-09-04', '多级链式：A→B→B→A；A 抽完后轮到 B', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });

  // A→B
  const { game: g1 } = activateF3(game, 'a', 'b');
  // B→B（B 抽到 F3 选自己）
  const r1 = hitCard(injectCard(g1, { type: CARD_TYPE.FLIP3, value: 0 }), 'b');
  const { game: g2 } = resolveAction(r1.game, 'b', 'b');
  // B→A（B 强制抽到 F3 选 A）
  const r2 = hitCard(injectCard(g2, { type: CARD_TYPE.FLIP3, value: 0 }), 'b');
  const { game: g3 } = resolveAction(r2.game, 'b', 'a');
  eq(g3.f3Target, 'a');
  eq(g3.currentSeat, 1, 'A 强制抽');

  // A 抽完 3 张
  const r3 = hitCard(injectCard(g3, { type: CARD_TYPE.NUMBER, value: 1 }), 'a');
  const r4 = hitCard(injectCard(r3.game, { type: CARD_TYPE.NUMBER, value: 2 }), 'a');
  const r5 = hitCard(injectCard(r4.game, { type: CARD_TYPE.NUMBER, value: 3 }), 'a');
  eq(r5.game.f3Active, false);
  // 完成后轮到 A 之后的下一个 Active，即 B（seat=2）
  eq(r5.game.currentSeat, 2, 'F3 完成后轮到 B');
});

test('TC-09-05', '链式完成后按固定座位顺序继续', () => {
  const players = [makePlayer('a', 1), makePlayer('b', 2), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');

  // B 抽 3 张正常完成
  const r1 = hitCard(injectCard(g1, { type: CARD_TYPE.NUMBER, value: 1 }), 'b');
  const r2 = hitCard(injectCard(r1.game, { type: CARD_TYPE.NUMBER, value: 2 }), 'b');
  const r3 = hitCard(injectCard(r2.game, { type: CARD_TYPE.NUMBER, value: 3 }), 'b');
  // F3(A→B) 完成，从发起者 A(seat=1) 推进，下一个是 B(seat=2)（UX-14）
  eq(r3.game.currentSeat, 2);
});

test('TC-09-06', '链式中触发 Flip 7 → 立刻结算', () => {
  // B 被强制抽牌时数字牌达到 7 张
  const areaB = { numbers: [1,2,3,4,5,6], modifiers: [], hasX2: false, scCount: 0 };
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'active', { area: areaB }), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.NUMBER, value: 7 }), 'b');
  eq(r.event, 'flip7');
  eq(r.game.status, 'round_end', 'Flip 7 → 立刻结算');
  eq(r.game.f3Active, false, 'F3 中断');
});

test('TC-09-07', 'F3 中爆牌 → F3 立刻结束，固定座位推进', () => {
  const areaB = { numbers: [5], modifiers: [], hasX2: false, scCount: 0 };
  const players = [makePlayer('a', 1), makePlayer('b', 2, 'active', { area: areaB }), makePlayer('c', 3)];
  const game = makeGame(players, { currentSeat: 1 });
  const { game: g1 } = activateF3(game, 'a', 'b');
  const r = hitCard(injectCard(g1, { type: CARD_TYPE.NUMBER, value: 5 }), 'b');
  eq(r.game.players.find(p => p.id === 'b').status, 'busted');
  eq(r.game.f3Active, false);
  eq(r.game.currentSeat, 3, '从 B(seat=2) 推进到 C(seat=3)');
});
