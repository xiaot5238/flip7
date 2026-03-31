// ============================================================
// hitCard — 抽牌核心云函数
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

// ==================== 内联工具函数 ====================

const CARD_TYPE = {
  NUMBER: 'number', MODIFIER: 'modifier', X2: 'x2',
  SC: 'sc', FREEZE: 'freeze', FLIP3: 'flip3',
};

function buildDeck() {
  const deck = [];
  for (let n = 0; n <= 12; n++) {
    const count = n === 0 ? 1 : n;
    for (let i = 0; i < count; i++) deck.push({ type: CARD_TYPE.NUMBER, value: n });
  }
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.FREEZE, value: 0 });
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.FLIP3, value: 0 });
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.SC, value: 0 });
  for (const v of [2, 4, 6, 8, 10]) deck.push({ type: CARD_TYPE.MODIFIER, value: v });
  deck.push({ type: CARD_TYPE.X2, value: 0 });
  return deck;
}

function shuffleArr(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}

function calculateScore(area, flip7Bonus = false) {
  const numSum = (area.numbers || []).reduce((s, v) => s + v, 0);
  const modSum = (area.modifiers || []).reduce((s, v) => s + v, 0);
  const multiplier = area.hasX2 ? 2 : 1;
  return numSum * multiplier + modSum + (flip7Bonus ? 15 : 0);
}

function getNextActiveSeat(players, currentSeat, maxSeats) {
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
  if (seated.length === 0) return false;
  return seated.every(p => p.status === 'stayed' || p.status === 'busted' || p.status === 'left');
}

function appendLog(log, msg) {
  const newLog = [...(log || []), { msg, ts: Date.now() }];
  return newLog.slice(-10);
}

function playerName(players, id) {
  const p = players.find(x => x.id === id);
  return p ? p.name : id;
}

// ==================== 主函数 ====================

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode } = event;

  if (!roomCode) return { success: false, error: '参数不完整' };

  try {
    // -------- 读取房间 --------
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) return { success: false, error: '房间不存在' };

    let game = JSON.parse(JSON.stringify(roomRes.data)); // 深拷贝
    delete game._id;

    // -------- 状态校验 --------
    if (game.status !== 'playing') {
      return { success: false, error: '当前不是抽牌阶段' };
    }

    // -------- 找到当前玩家 --------
    const currentPlayer = game.players.find(p => p.seat === game.currentSeat);
    if (!currentPlayer) return { success: false, error: '当前座位无玩家' };

    // -------- 身份校验 --------
    if (game.f3Active) {
      // F3 模式：只有 F3 目标本人可操作
      if (currentPlayer.id !== game.f3Target) {
        return { success: false, error: '当前为 Flip 3! 强制抽牌阶段' };
      }
      if (OPENID !== game.f3Target) {
        return { success: false, error: '你不是 Flip 3! 目标' };
      }
    } else {
      if (currentPlayer.id !== OPENID) {
        return { success: false, error: '还没轮到你' };
      }
    }

    // -------- 取牌 --------
    let drawPile = game.drawPile.slice();
    let reshuffled = false;
    if (drawPile.length === 0) {
      drawPile = shuffleArr(buildDeck());
      reshuffled = true;
      game.discardCount = 0; // 重置弃牌计数
    }
    const card = drawPile.shift();
    game.drawPile = drawPile;
    if (reshuffled) game.discardCount = 0;

    const pIdx = game.players.findIndex(p => p.id === currentPlayer.id);
    // 清除上次的瞬态事件
    game.bustInfo = null;
    game.scUsedInfo = null;
    game.flip7Info = null;
    game.actionAlert = null;

    let logMsg = `${currentPlayer.name} 抽到了 `;
    let pendingAction = null;
    let newStatus = game.status; // 'playing' | 'selecting_target'

    // ======================================================
    // 根据牌类型处理
    // ======================================================

    if (card.type === CARD_TYPE.NUMBER) {
      logMsg += `数字 ${card.value}`;
      const area = game.players[pIdx].area;

      if (area.numbers.includes(card.value)) {
        // ---- 重复 → 检查 SC ----
        if (area.scCount > 0) {
          // 消耗一个 SC，丢弃这张牌
          game.players[pIdx].area.scCount -= 1;
          game.discardCount += 1;
          game.scUsedInfo = { playerId: currentPlayer.id, duplicateCard: card.value };
          logMsg += `（重复！消耗 Second Chance 保全）`;
        } else {
          // 爆牌：牌区全部进弃牌堆，得分清零
          const discardCards = area.numbers.length + area.modifiers.length + (area.hasX2 ? 1 : 0);
          game.discardCount += discardCards + 1; // +1 = 这张重复牌
          game.bustInfo = { playerId: currentPlayer.id, bustCard: card.value, originalNumbers: area.numbers.slice() };
          game.players[pIdx].area = { numbers: [], modifiers: [], hasX2: false, scCount: 0 };
          game.players[pIdx].status = 'busted';
          game.players[pIdx].roundScore = 0;
          logMsg += `（重复！${currentPlayer.name} 爆牌！）`;
        }
      } else {
        // ---- 正常加入数字牌 ----
        game.players[pIdx].area.numbers.push(card.value);

        // ---- 检查 Flip 7 ----
        if (game.players[pIdx].area.numbers.length >= 7) {
          // Flip 7！
          const flip7Score = calculateScore(game.players[pIdx].area, true);
          game.players[pIdx].roundScore = flip7Score;
          game.players[pIdx].totalScore += flip7Score;
          game.players[pIdx].status = 'stayed';
          logMsg += `—— Flip 7！${currentPlayer.name} 获得 ${flip7Score} 分（含 +15 奖励）！`;

          // 写入 Flip 7 瞬态展示信息
          game.flip7Info = {
            playerId: currentPlayer.id,
            playerName: currentPlayer.name,
            avatarUrl: currentPlayer.avatarUrl || '',
            score: flip7Score,
            numbers: game.players[pIdx].area.numbers.slice(),
          };

          // 其余 Active 玩家立刻强制 Stay（得当前分）
          game.players = game.players.map((p, i) => {
            if (i === pIdx) return p;
            if (p.status === 'active' && p.seat !== null) {
              const rs = calculateScore(p.area, false);
              return { ...p, status: 'stayed', roundScore: rs, totalScore: p.totalScore + rs };
            }
            return p;
          });

          // 直接进入轮次结算
          game.status = 'round_end';
          game.f3Active = false;
          game.f3Target = null;
          game.f3Remaining = 0;
          game.f3InitiatorSeat = null;
          game.log = appendLog(game.log, logMsg);
          await db.collection('games').doc(roomCode).set({ data: game });
          return { success: true, data: { card, event: 'flip7' } };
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
        // 持有
        game.players[pIdx].area.scCount = 1;
        logMsg += `（持有）`;
      } else {
        // 已持有 → 送给别人或直接弃
        const otherActive = game.players.filter(p => p.status === 'active' && p.seat !== null && p.id !== currentPlayer.id);
        if (otherActive.length > 0) {
          // 弹出送人弹窗
          pendingAction = {
            type: 'give_sc',
            actorId: currentPlayer.id,
            eligibleTargets: otherActive.map(p => p.id),
          };
          newStatus = 'selecting_target';
          logMsg += `（已有 SC，需要送给其他玩家）`;
        } else {
          // 无其他 Active → 直接弃
          game.discardCount += 1;
          logMsg += `（已有 SC，无人可送，直接弃）`;
        }
      }

    } else if (card.type === CARD_TYPE.FREEZE) {
      logMsg += `Freeze!`;
      const eligible = game.players.filter(p => p.status === 'active' && p.seat !== null);
      // 必须有 eligible（至少自己）
      pendingAction = {
        type: 'freeze',
        actorId: currentPlayer.id,
        eligibleTargets: eligible.map(p => p.id),
      };
      newStatus = 'selecting_target';
      logMsg += `（选择冻结目标）`;

    } else if (card.type === CARD_TYPE.FLIP3) {
      logMsg += `Flip 3!`;
      // 若当前有 F3 → 立刻取消
      if (game.f3Active) {
        logMsg += `（取消当前 F3）`;
        game.f3Active = false;
        game.f3Target = null;
        game.f3Remaining = 0;
      }
      const eligible = game.players.filter(p => p.status === 'active' && p.seat !== null);
      pendingAction = {
        type: 'f3',
        actorId: currentPlayer.id,
        eligibleTargets: eligible.map(p => p.id),
      };
      newStatus = 'selecting_target';
      logMsg += `（选择 Flip 3! 目标）`;
    }

    // ======================================================
    // 回合推进
    // ======================================================

    game.pendingAction = pendingAction;
    game.status = newStatus;
    game.log = appendLog(game.log, logMsg);
    // discardCount 仅在明确弃牌时增加（bust、SC 消耗等分支内已各自 +1）

    if (newStatus === 'selecting_target') {
      // 等待 resolveAction，不推进 currentSeat
      game.turnStartTime = db.serverDate(); // 选目标也有超时，重置时间戳
      await db.collection('games').doc(roomCode).set({ data: game });
      return { success: true, data: { card, event: 'select_target' } };
    }

    // ---- 检查回合是否结束 ----
    if (isRoundOver(game.players)) {
      // 结算所有未计分的 stayed 玩家
      game.players = game.players.map(p => {
        if (p.status === 'stayed' && p.seat !== null && p.roundScore === 0 && p.area.numbers.length > 0) {
          const rs = calculateScore(p.area, false);
          return { ...p, roundScore: rs, totalScore: p.totalScore + rs };
        }
        return p;
      });
      game.status = 'round_end';
      game.currentSeat = null;
      game.turnStartTime = null;
    } else {
      // ---- F3 逻辑 ----
      if (game.f3Active) {
        // 每次强制抽牌后递减
        game.f3Remaining -= 1;
        const targetBusted = game.players[pIdx].status === 'busted';

        if (targetBusted || game.f3Remaining <= 0) {
          // F3 完成（爆牌或抽完 3 张）：清除 F3 状态，从发起者座位推进到下一个 Active 玩家
          const initSeat = game.f3InitiatorSeat || game.currentSeat;
          game.f3Active = false;
          game.f3Target = null;
          game.f3Remaining = 0;
          game.f3InitiatorSeat = null;
          const next = getNextActiveSeat(game.players, initSeat, game.maxSeats);
          if (next === null) {
            game.status = 'round_end';
            game.currentSeat = null;
            game.turnStartTime = null;
          } else {
            game.currentSeat = next;
            game.turnStartTime = db.serverDate();
          }
        }
        // 若 f3Remaining > 0 且未爆牌：currentSeat 不变，重置 turnStartTime
        else {
          game.turnStartTime = db.serverDate();
        }
      } else {
        // 无论是爆牌还是正常 Hit，都推进到下一个 Active 玩家
        // （规则：Hit 抽 1 张，处理效果后轮到下一人）
        const next = getNextActiveSeat(game.players, game.currentSeat, game.maxSeats);
        if (next === null) {
          game.status = 'round_end';
          game.currentSeat = null;
          game.turnStartTime = null;
        } else {
          game.currentSeat = next;
          game.turnStartTime = db.serverDate();
        }
      }
    }

    await db.collection('games').doc(roomCode).set({ data: game });
    return { success: true, data: { card } };

  } catch (err) {
    console.error('[hitCard]', err);
    return { success: false, error: err.message || '抽牌失败' };
  }
};
