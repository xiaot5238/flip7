/**
 * gameEngine.js — 提取云函数中的纯业务逻辑，供单元测试使用（不依赖 wx-server-sdk）
 */

'use strict';

const { CARD_TYPE, GAME_CONFIG, newShuffledDeck } = require('../../miniprogram/utils/constants');

// ============================================================
// 共享工具（与云函数内联保持一致）
// ============================================================

function calculateScore(area, flip7Bonus = false) {
  const numSum = (area.numbers || []).reduce((s, v) => s + v, 0);
  const modSum = (area.modifiers || []).reduce((s, v) => s + v, 0);
  const multiplier = area.hasX2 ? 2 : 1;
  return numSum * multiplier + modSum + (flip7Bonus ? 15 : 0);
}

function getNextActiveSeat(players, currentSeat) {
  const activeSeats = players
    .filter(p => p.status === 'active' && p.seat !== null)
    .map(p => p.seat)
    .sort((a, b) => a - b);
  if (activeSeats.length === 0) return null;
  const next = activeSeats.find(s => s > currentSeat);
  return next !== undefined ? next : activeSeats[0];
}

function isRoundOver(players) {
  const seated = players.filter(p => p.seat !== null);
  return seated.length > 0 && seated.every(p => p.status === 'stayed' || p.status === 'busted' || p.status === 'left');
}

function appendLog(log, msg) {
  return [...(log || []), { msg, ts: Date.now() }].slice(-10);
}

function shuffleArr(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}

// ============================================================
// 游戏状态工厂
// ============================================================

function makePlayer(id, seat, status = 'active', opts = {}) {
  return {
    id,
    name: `Player${seat}`,
    avatarUrl: '',
    seat,
    totalScore: opts.totalScore || 0,
    roundScore: opts.roundScore || 0,
    status,
    area: opts.area || { numbers: [], modifiers: [], hasX2: false, scCount: 0 },
  };
}

function makeGame(players, opts = {}) {
  return {
    _id: 'TEST01',
    status: opts.status || 'playing',
    hostId: players[0].id,
    maxSeats: opts.maxSeats || 6,
    players: JSON.parse(JSON.stringify(players)),
    drawPile: opts.drawPile || newShuffledDeck(),
    discardCount: opts.discardCount || 0,
    currentSeat: opts.currentSeat || players.filter(p => p.seat !== null)[0].seat,
    round: opts.round || 1,
    f3Active: opts.f3Active || false,
    f3Target: opts.f3Target || null,
    f3Remaining: opts.f3Remaining || 0,
    f3InitiatorSeat: opts.f3InitiatorSeat || null,
    pendingAction: opts.pendingAction || null,
    log: opts.log || [],
  };
}

// ============================================================
// hitCard 核心逻辑（纯函数，不调用 DB）
// 返回 { success, error?, game, event?, card? }
// ============================================================
function hitCard(game, openid) {
  game = JSON.parse(JSON.stringify(game)); // 深拷贝

  if (game.status !== 'playing') return { success: false, error: '当前不是抽牌阶段' };

  const currentPlayer = game.players.find(p => p.seat === game.currentSeat);
  if (!currentPlayer) return { success: false, error: '当前座位无玩家' };

  if (game.f3Active) {
    if (currentPlayer.id !== game.f3Target) return { success: false, error: '当前为 F3 强制抽牌阶段' };
  } else {
    if (currentPlayer.id !== openid) return { success: false, error: '还没轮到你' };
  }

  // 清除瞬态字段
  game.bustInfo = null;
  game.scUsedInfo = null;
  game.flip7Info = null;
  game.actionAlert = null;

  // 取牌
  let drawPile = game.drawPile.slice();
  if (drawPile.length === 0) {
    drawPile = shuffleArr(newShuffledDeck());
    game.discardCount = 0;
  }
  const card = drawPile.shift();
  game.drawPile = drawPile;

  const pIdx = game.players.findIndex(p => p.id === currentPlayer.id);
  let logMsg = `${currentPlayer.name} 抽到了 `;
  let newStatus = 'playing';
  let pendingAction = null;
  let eventType = 'normal';

  if (card.type === CARD_TYPE.NUMBER) {
    logMsg += `数字 ${card.value}`;
    const area = game.players[pIdx].area;
    if (area.numbers.includes(card.value)) {
      if (area.scCount > 0) {
        game.players[pIdx].area.scCount -= 1;
        game.discardCount += 1;
        logMsg += `（重复！消耗 SC 保全）`;
        eventType = 'sc_used';
      } else {
        const discardCards = area.numbers.length + area.modifiers.length + (area.hasX2 ? 1 : 0) + (area.scCount > 0 ? 1 : 0);
        game.discardCount += discardCards + 1;
        game.players[pIdx].area = { numbers: [], modifiers: [], hasX2: false, scCount: 0 };
        game.players[pIdx].status = 'busted';
        game.players[pIdx].roundScore = 0;
        logMsg += `（重复！爆牌！）`;
        eventType = 'bust';
      }
    } else {
      game.players[pIdx].area.numbers.push(card.value);
      if (game.players[pIdx].area.numbers.length >= GAME_CONFIG.FLIP7_COUNT) {
        const flip7Score = calculateScore(game.players[pIdx].area, true);
        game.players[pIdx].roundScore = flip7Score;
        game.players[pIdx].totalScore += flip7Score;
        game.players[pIdx].status = 'stayed';
        game.players = game.players.map((p, i) => {
          if (i === pIdx) return p;
          if (p.status === 'active' && p.seat !== null) {
            const rs = calculateScore(p.area, false);
            return { ...p, status: 'stayed', roundScore: rs, totalScore: p.totalScore + rs };
          }
          return p;
        });
        game.status = 'round_end';
        game.f3Active = false; game.f3Target = null; game.f3Remaining = 0;
        game.log = appendLog(game.log, logMsg + ' — Flip 7!');
        return { success: true, game, card, event: 'flip7' };
      }
    }
  } else if (card.type === CARD_TYPE.MODIFIER) {
    logMsg += `+${card.value}`;
    game.players[pIdx].area.modifiers.push(card.value);
  } else if (card.type === CARD_TYPE.X2) {
    logMsg += `×2`;
    game.players[pIdx].area.hasX2 = true;
  } else if (card.type === CARD_TYPE.SC) {
    logMsg += `Second Chance`;
    const area = game.players[pIdx].area;
    if (area.scCount === 0) {
      game.players[pIdx].area.scCount = 1;
      eventType = 'sc_gained';
    } else {
      const otherActive = game.players.filter(p => p.status === 'active' && p.seat !== null && p.id !== currentPlayer.id);
      if (otherActive.length > 0) {
        pendingAction = { type: 'give_sc', actorId: currentPlayer.id, eligibleTargets: otherActive.map(p => p.id) };
        newStatus = 'selecting_target';
        eventType = 'select_target';
      } else {
        game.discardCount += 1;
        eventType = 'sc_discarded';
      }
    }
  } else if (card.type === CARD_TYPE.FREEZE) {
    logMsg += `Freeze!`;
    const eligible = game.players.filter(p => p.status === 'active' && p.seat !== null);
    pendingAction = { type: 'freeze', actorId: currentPlayer.id, eligibleTargets: eligible.map(p => p.id) };
    newStatus = 'selecting_target';
    eventType = 'select_target';
  } else if (card.type === CARD_TYPE.FLIP3) {
    logMsg += `Flip 3!`;
    if (game.f3Active) {
      game.f3Active = false; game.f3Target = null; game.f3Remaining = 0;
    }
    const eligible = game.players.filter(p => p.status === 'active' && p.seat !== null);
    pendingAction = { type: 'f3', actorId: currentPlayer.id, eligibleTargets: eligible.map(p => p.id) };
    newStatus = 'selecting_target';
    eventType = 'select_target';
  }

  game.pendingAction = pendingAction;
  game.status = newStatus;
  game.log = appendLog(game.log, logMsg);

  if (newStatus === 'selecting_target') {
    return { success: true, game, card, event: eventType };
  }

  if (isRoundOver(game.players)) {
    game.players = game.players.map(p => {
      if (p.status === 'stayed' && p.seat !== null && p.roundScore === 0 && p.area.numbers.length > 0) {
        const rs = calculateScore(p.area, false);
        return { ...p, roundScore: rs, totalScore: p.totalScore + rs };
      }
      return p;
    });
    game.status = 'round_end';
    game.currentSeat = null;
  } else if (game.f3Active) {
    game.f3Remaining -= 1;
    const targetBusted = game.players[pIdx].status === 'busted';
    if (targetBusted || game.f3Remaining <= 0) {
      const initSeat = game.f3InitiatorSeat || game.currentSeat;
      game.f3Active = false; game.f3Target = null; game.f3Remaining = 0; game.f3InitiatorSeat = null;
      const next = getNextActiveSeat(game.players, initSeat);
      if (next === null) { game.status = 'round_end'; game.currentSeat = null; }
      else game.currentSeat = next;
    }
  } else {
    // 无论是爆牌还是正常 Hit，都推进到下一个 Active 玩家（每轮到玩家只能操作一次）
    const next = getNextActiveSeat(game.players, game.currentSeat);
    if (next === null) { game.status = 'round_end'; game.currentSeat = null; }
    else game.currentSeat = next;
  }

  return { success: true, game, card, event: eventType };
}

// ============================================================
// stayCard 核心逻辑
// ============================================================
function stayCard(game, openid) {
  game = JSON.parse(JSON.stringify(game));
  if (game.status !== 'playing') return { success: false, error: '不在游戏中' };

  const currentPlayer = game.players.find(p => p.seat === game.currentSeat);
  if (!currentPlayer) return { success: false, error: '当前座位无玩家' };
  if (currentPlayer.id !== openid) return { success: false, error: '还没轮到你' };
  if (currentPlayer.status !== 'active') return { success: false, error: '状态不合法' };
  if (game.f3Active && game.f3Target === openid) return { success: false, error: '强制抽牌中，不能 Stay' };

  const pIdx = game.players.findIndex(p => p.id === openid);
  const rs = calculateScore(game.players[pIdx].area);
  game.players[pIdx].status = 'stayed';
  game.players[pIdx].roundScore = rs;
  game.players[pIdx].totalScore += rs;
  game.log = appendLog(game.log, `${currentPlayer.name} Stay，得 ${rs} 分`);

  if (isRoundOver(game.players)) {
    game.status = 'round_end';
    game.currentSeat = null;
  } else {
    const next = getNextActiveSeat(game.players, game.currentSeat);
    game.currentSeat = next;
  }
  return { success: true, game };
}

// ============================================================
// resolveAction 核心逻辑
// ============================================================
function resolveAction(game, openid, targetId) {
  game = JSON.parse(JSON.stringify(game));
  if (game.status !== 'selecting_target') return { success: false, error: '不在目标选择阶段' };

  const action = game.pendingAction;
  if (!action) return { success: false, error: '无待处理行动' };
  if (action.actorId !== openid) return { success: false, error: '无权处理该行动' };
  if (!action.eligibleTargets.includes(targetId)) return { success: false, error: '目标不合法' };

  const targetIdx = game.players.findIndex(p => p.id === targetId);
  const actorPlayer = game.players.find(p => p.id === action.actorId);
  const targetPlayer = game.players[targetIdx];

  if (action.type === 'freeze') {
    const rs = calculateScore(targetPlayer.area);
    game.players[targetIdx].status = 'stayed';
    game.players[targetIdx].roundScore = rs;
    game.players[targetIdx].totalScore += rs;
    game.log = appendLog(game.log, `${actorPlayer.name} 冻结了 ${targetPlayer.name}`);
    game.pendingAction = null;
    game.status = 'playing';
    if (isRoundOver(game.players)) {
      game.status = 'round_end'; game.currentSeat = null;
    } else if (game.f3Active) {
      // F3 过程中抽到 Freeze!，这张牌算 F3 的一次抽牌
      game.f3Remaining -= 1;
      const f3TargetP = game.players.find(p => p.id === game.f3Target);
      const f3TargetStillActive = f3TargetP && f3TargetP.status === 'active';
      if (!f3TargetStillActive || game.f3Remaining <= 0) {
        const initSeat = game.f3InitiatorSeat || actorPlayer.seat;
        game.f3Active = false; game.f3Target = null; game.f3Remaining = 0; game.f3InitiatorSeat = null;
        const next = getNextActiveSeat(game.players, initSeat);
        if (next === null) { game.status = 'round_end'; game.currentSeat = null; }
        else game.currentSeat = next;
      } else {
        game.currentSeat = f3TargetP.seat;
      }
    } else {
      game.currentSeat = getNextActiveSeat(game.players, actorPlayer.seat);
    }
  } else if (action.type === 'f3') {
    if (game.f3InitiatorSeat === null || game.f3InitiatorSeat === undefined) {
      game.f3InitiatorSeat = actorPlayer.seat;
    }
    game.f3Active = true;
    game.f3Target = targetId;
    game.f3Remaining = 3;
    game.pendingAction = null;
    game.status = 'playing';
    game.currentSeat = targetPlayer.seat;
    game.log = appendLog(game.log, `${actorPlayer.name} 选择 ${targetPlayer.name} 强制抽 3 张`);
  } else if (action.type === 'give_sc') {
    game.players[targetIdx].area.scCount = Math.min(game.players[targetIdx].area.scCount + 1, 1);
    game.log = appendLog(game.log, `${actorPlayer.name} 将 SC 送给 ${targetPlayer.name}`);
    game.pendingAction = null;
    game.status = 'playing';
    if (isRoundOver(game.players)) {
      game.status = 'round_end'; game.currentSeat = null;
    } else if (game.f3Active) {
      // F3 过程中抽到 SC 送人，算 F3 的一次抽牌
      game.f3Remaining -= 1;
      const f3TargetP = game.players.find(p => p.id === game.f3Target);
      const f3TargetStillActive = f3TargetP && f3TargetP.status === 'active';
      if (!f3TargetStillActive || game.f3Remaining <= 0) {
        const initSeat = game.f3InitiatorSeat || actorPlayer.seat;
        game.f3Active = false; game.f3Target = null; game.f3Remaining = 0; game.f3InitiatorSeat = null;
        const next = getNextActiveSeat(game.players, initSeat);
        if (next === null) { game.status = 'round_end'; game.currentSeat = null; }
        else game.currentSeat = next;
      } else {
        game.currentSeat = f3TargetP.seat;
      }
    } else {
      game.currentSeat = actorPlayer.seat;
    }
  }

  return { success: true, game };
}

// ============================================================
// 辅助：强制给玩家注入指定的下一张牌
// ============================================================
function injectCard(game, card) {
  game = JSON.parse(JSON.stringify(game));
  game.drawPile.unshift(card);
  return game;
}

// ============================================================
// resetGame 核心逻辑（纯函数）
// ============================================================
function resetGame(game, openid) {
  if (game.hostId !== openid) return { success: false, error: '只有房主才能开启新局' };
  if (game.status !== 'game_over') return { success: false, error: '游戏尚未结束' };

  const players = game.players
    .filter(p => p.status !== 'left')
    .map(p => ({
      id: p.id,
      name: p.name,
      avatarUrl: p.avatarUrl,
      seat: null,
      totalScore: 0,
      roundScore: 0,
      area: { numbers: [], modifiers: [], hasX2: false, scCount: 0 },
    }));

  return {
    success: true,
    game: {
      ...game,
      status: 'waiting',
      round: 1,
      currentSeat: null,
      players,
      drawPile: newShuffledDeck(),
      discardCount: 0,
      f3Active: false,
      f3Target: null,
      f3Remaining: 0,
      f3InitiatorSeat: null,
      pendingAction: null,
      turnStartTime: null,
      bustInfo: null,
      scUsedInfo: null,
      flip7Info: null,
      actionAlert: null,
      log: [],
    },
  };
}

// ============================================================
// leaveRoom 核心逻辑（纯函数）
// ============================================================
function leaveRoom(game, openid, fromGame = false) {
  game = JSON.parse(JSON.stringify(game));
  const isHost = game.hostId === openid;
  const isWaiting = game.status === 'waiting';

  // 房主离开：解散（但游戏结束和新局重置的页面跳转不解散）
  if (isHost) {
    if (fromGame && (game.status === 'waiting' || game.status === 'game_over')) {
      return { success: true, game, action: 'skip' };
    }
    game.status = 'dissolved';
    return { success: true, game, action: 'dissolved' };
  }

  // 普通玩家离开等待室：移除
  if (!fromGame && isWaiting) {
    game.players = game.players.filter(p => p.id !== openid);
    return { success: true, game, action: 'removed' };
  }

  // 从游戏页面离开：标记为 left
  const leavingPlayer = game.players.find(p => p.id === openid);
  if (!leavingPlayer) return { success: true, game, action: 'skip' };

  game.players = game.players.map(p =>
    p.id === openid ? { ...p, status: 'left' } : p
  );
  game.log = appendLog(game.log, `${leavingPlayer.name} 已离开，自动跳过`);

  // 情况 1：该玩家是 selecting_target 的 actor
  if (game.status === 'selecting_target' && game.pendingAction && game.pendingAction.actorId === openid) {
    game.pendingAction = null;
    game.status = 'playing';
    if (isRoundOver(game.players)) {
      game.status = 'round_end';
      game.currentSeat = null;
    } else {
      game.currentSeat = getNextActiveSeat(game.players, leavingPlayer.seat);
    }
  }
  // 情况 2：正好轮到该玩家
  else if (game.status === 'playing' && leavingPlayer.seat === game.currentSeat) {
    if (isRoundOver(game.players)) {
      game.status = 'round_end';
      game.currentSeat = null;
    } else {
      game.currentSeat = getNextActiveSeat(game.players, game.currentSeat);
    }
  }

  // 情况 3：该玩家是 F3 目标
  if (game.f3Active && game.f3Target === openid) {
    const initSeat = game.f3InitiatorSeat || leavingPlayer.seat;
    game.f3Active = false;
    game.f3Target = null;
    game.f3Remaining = 0;
    game.f3InitiatorSeat = null;
    if (!game.currentSeat && game.status === 'playing') {
      if (isRoundOver(game.players)) {
        game.status = 'round_end';
        game.currentSeat = null;
      } else {
        game.currentSeat = getNextActiveSeat(game.players, initSeat);
      }
    }
  }

  return { success: true, game, action: 'left' };
}

// ============================================================
// autoStay 核心逻辑（纯函数，镜像 autoStay 云函数）
// ============================================================
function autoStay(game, expectSeat) {
  game = JSON.parse(JSON.stringify(game));

  if (game.currentSeat !== expectSeat) return { success: true, skipped: true };
  if (game.status !== 'playing') return { success: true, skipped: true };

  const currentPlayer = game.players.find(p => p.seat === game.currentSeat);
  if (!currentPlayer) return { success: true, skipped: true };
  if (currentPlayer.status !== 'active') return { success: true, skipped: true };

  const pIdx = game.players.findIndex(p => p.seat === game.currentSeat);

  // F3 目标超时：取消 F3 + 自动 Stay
  if (game.f3Active && game.f3Target === currentPlayer.id) {
    const initSeat = game.f3InitiatorSeat || game.currentSeat;
    game.f3Active = false;
    game.f3Target = null;
    game.f3Remaining = 0;
    game.f3InitiatorSeat = null;

    const roundScore = calculateScore(game.players[pIdx].area, false);
    game.players[pIdx].status = 'stayed';
    game.players[pIdx].roundScore = roundScore;
    game.players[pIdx].totalScore += roundScore;

    game.bustInfo = null;
    game.scUsedInfo = null;
    game.flip7Info = null;
    game.actionAlert = null;
    game.log = appendLog(game.log, `${currentPlayer.name} F3 超时自动 Stay，本轮得 ${roundScore} 分`);

    if (isRoundOver(game.players)) {
      game.status = 'round_end';
      game.currentSeat = null;
    } else {
      game.currentSeat = getNextActiveSeat(game.players, initSeat);
    }
    return { success: true, game, autoStayed: currentPlayer.name, f3Cancelled: true };
  }

  // 普通超时：自动 Stay
  const roundScore = calculateScore(game.players[pIdx].area, false);
  game.players[pIdx].status = 'stayed';
  game.players[pIdx].roundScore = roundScore;
  game.players[pIdx].totalScore += roundScore;

  game.bustInfo = null;
  game.scUsedInfo = null;
  game.flip7Info = null;
  game.actionAlert = null;
  game.log = appendLog(game.log, `${currentPlayer.name} 超时自动 Stay，本轮得 ${roundScore} 分`);

  if (isRoundOver(game.players)) {
    game.status = 'round_end';
    game.currentSeat = null;
  } else {
    game.currentSeat = getNextActiveSeat(game.players, game.currentSeat);
  }
  return { success: true, game, autoStayed: currentPlayer.name };
}

module.exports = {
  makePlayer, makeGame, hitCard, stayCard, resolveAction, injectCard,
  resetGame, leaveRoom, autoStay,
  calculateScore, getNextActiveSeat, isRoundOver,
};
