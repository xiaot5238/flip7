'use strict';
const { suite, test, eq, ok } = require('./helpers/assert');
const { buildDeck, newShuffledDeck, CARD_TYPE } = require('../miniprogram/utils/constants');
const { drawCard } = require('../miniprogram/utils/gameLogic');

suite('TC-02 牌堆管理');

test('TC-02-01', '初始牌堆共 94 张', () => {
  const deck = buildDeck();
  eq(deck.length, 94);
});

test('TC-02-01b', '数字牌共 79 张，分布正确', () => {
  const deck = buildDeck();
  const nums = deck.filter(c => c.type === CARD_TYPE.NUMBER);
  eq(nums.length, 79);
  // 数字 0 恰好 1 张
  eq(nums.filter(c => c.value === 0).length, 1);
  // 数字 7 恰好 7 张
  eq(nums.filter(c => c.value === 7).length, 7);
  // 数字 12 恰好 12 张
  eq(nums.filter(c => c.value === 12).length, 12);
});

test('TC-02-01c', '行动/修正牌数量正确', () => {
  const deck = buildDeck();
  eq(deck.filter(c => c.type === CARD_TYPE.FREEZE).length, 3);
  eq(deck.filter(c => c.type === CARD_TYPE.FLIP3).length, 3);
  eq(deck.filter(c => c.type === CARD_TYPE.SC).length, 3);
  eq(deck.filter(c => c.type === CARD_TYPE.MODIFIER).length, 5);
  eq(deck.filter(c => c.type === CARD_TYPE.X2).length, 1);
  // modifier 值：2,4,6,8,10 各一张
  const modVals = deck.filter(c => c.type === CARD_TYPE.MODIFIER).map(c => c.value).sort((a,b)=>a-b);
  eq(JSON.stringify(modVals), JSON.stringify([2,4,6,8,10]));
});

test('TC-02-02', '每次抽牌从顶部取一张，牌堆减少 1', () => {
  const pile = buildDeck();
  const before = pile.length;
  const { card, newDrawPile } = drawCard(pile, 0);
  eq(newDrawPile.length, before - 1);
  ok(card && card.type, '抽到的牌有 type');
});

test('TC-02-03', '可抽牌堆为空时立即重洗，完成抽牌', () => {
  const { card, newDrawPile, reshuffled } = drawCard([], 50);
  ok(reshuffled, '应触发重洗');
  eq(newDrawPile.length, 93, '重洗后取走一张，剩余 93');
  ok(card && card.type);
});

test('TC-02-04', '新牌堆洗牌后仍是 94 张', () => {
  const deck = newShuffledDeck();
  eq(deck.length, 94);
});
