// ============================================================
// game.js — 游戏主界面逻辑
// ============================================================

const app = getApp();
const db = wx.cloud.database();
const { EMOJI_LIST, EMOJI_COOLDOWN_MS } = require('../../utils/emojiList');

// 查找玩家名称
function playerName(players, id) {
  const p = players.find(x => x.id === id);
  return p ? p.name : '玩家';
}

// 计分公式（前端预览用）
function calculateScore(area) {
  const numSum = (area.numbers || []).reduce((s, v) => s + v, 0);
  const modSum = (area.modifiers || []).reduce((s, v) => s + v, 0);
  return numSum * (area.hasX2 ? 2 : 1) + modSum;
}

Page({
  data: {
    roomCode: '',
    myOpenid: '',
    hostId: '',
    isHost: false,

    // 游戏状态
    gameStatus: 'playing',
    round: 1,
    currentSeat: null,
    drawPileCount: 0,
    f3Active: false,
    f3Remaining: 0,

    // 玩家列表（富化后用于渲染）
    players: [],
    currentPlayerName: '',
    isMyTurn: false,
    scrollToPlayer: '',

    // 操作
    hitting: false,
    staying: false,

    // Hit/Stay 倒计时
    countdown: 30,

    // 日志
    logs: [],
    logScrollTop: 0,

    // 爆牌展示
    bustInfo: null,        // { playerId, bustCard, numbers: [...] }
    bustShowingId: null,   // 爆牌特效期间保持全亮的玩家 ID
    // SC 消耗展示
    scUsedInfo: null,      // { playerId, duplicateCard }
    showScUsedAlert: false,
    // Flip 7 特效
    showFlip7Effect: false,
    flip7Info: null,        // { playerId, playerName, avatarUrl, score, numbers }
    // 操作目标强提醒（被 Freeze/F3/SC 的玩家）
    showActionAlert: false,
    actionAlertText: '',
    // 选目标等待（非操作者看到的提示）
    waitingActionHint: '',

    // 选目标弹窗
    showTargetModal: false,
    targetModalTitle: '',
    eligibleTargets: [],      // [{ id, name, avatarUrl }]
    selectedTarget: '',
    pendingActionType: '',
    pendingActorId: '',
    resolvingAction: false,
    targetCountdown: 30,

    // F3 自动抽牌（UX-18）
    f3AutoDraw: false,       // 是否正在自动抽牌
    f3AutoProgress: 0,       // 已完成抽牌数（0~3）
    f3AutoLabel: '',         // 蒙层文字
    f3AutoTargetName: '',    // 目标玩家昵称（其他玩家视角用）

    // 表情包互动（FEAT-01）
    emojiList: EMOJI_LIST,
    emojiTargetSeat: null,   // 当前弹出面板的玩家座位
    flyingEmojis: [],        // 正在飘过的表情 [{ key, icon, x, y, animation }]
    showEmojiCooldown: false,

    // 轮次结算
    showRoundEndModal: false,
    roundResults: [],
    roundEndCountdown: 15,
    startingNextRound: false,

    // 游戏结束
    showGameOverModal: false,
    winners: [],
    finalRanking: [],
  },

  _watcher: null,
  _countdownTimer: null,
  _targetTimer: null,
  _roundEndTimer: null,
  _roundEndDebounce: null, // round_end 弹窗防抖（防止 watcher 重连回放时闪烁）
  _isLeavingToRoom: false, // 跳转回等待室时不触发 leaveRoom
  _isLeavingGame: false, // 主动退出游戏时不重复触发 leaveRoom
  _failedAvatars: new Set(), // 加载失败的头像 playerId 集合，避免反复请求
  _networkHandler: null, // 网络状态变化回调（断网恢复用）
  _f3AutoTimer: null, // F3 自动抽牌延时器
  _lastEmojiTs: 0, // 上次收到的表情时间戳（检测 games.lastEmoji 变化用）
  _emojiCooldown: false, // 表情冷却状态
  _emojiCooldownTimer: null, // 表情冷却定时器
  _flyingEmojiCounter: 0, // 飘过表情计数器（用于唯一 key）

  onLoad(options) {
    const { roomCode } = options;
    if (!roomCode) { wx.navigateBack(); return; }

    const openid = app.globalData.openid || wx.getStorageSync('openid');
    this.setData({ roomCode, myOpenid: openid });

    this._loadGame();
    this._setupNetworkRecovery();
  },

  // 页面重新可见时（从后台切回、弹窗关闭等），主动刷新状态 + 确保 watcher 存活
  onShow() {
    if (!this.data.roomCode) return;
    // 如果 watcher 已丢失（后台被系统回收等），重建
    if (!this._watcher) {
      console.log('[onShow] watcher 丢失，重建');
      this._startWatch();
    }
    // 无论如何都主动拉一次最新状态，防止 watcher 静默断开
    this._reloadGame();
  },

  onUnload() {
    this._clearAllTimers();
    this._stopWatch();
    this._teardownNetworkRecovery();
    if (this._isLeavingToRoom || this._isLeavingGame) return;
    // 只有在游戏进行中（playing/selecting_target/round_end）才需要通知服务器离开
    // game_over 和 waiting 状态下的页面卸载是正常流转，不应触发 leaveRoom
    const { roomCode, gameStatus } = this.data;
    if (roomCode && (gameStatus === 'playing' || gameStatus === 'selecting_target' || gameStatus === 'round_end')) {
      wx.cloud.callFunction({ name: 'leaveRoom', data: { roomCode, fromGame: true } });
    }
    // 系统返回按钮触发的 onUnload，强制跳转首页，避免回到导航栈中的等待室
    wx.reLaunch({ url: '/pages/index/index' });
  },

  // ================================================================
  // 数据加载与监听
  // ================================================================

  async _loadGame() {
    try {
      const res = await db.collection('games').doc(this.data.roomCode).get();
      this._applyGame(res.data);
      this._startWatch();
    } catch (err) {
      console.error('[_loadGame]', err);
      wx.showToast({ title: '加载游戏失败', icon: 'none' });
    }
  },

  _startWatch() {
    if (this._watcher) return;
    this._watcher = db.collection('games').doc(this.data.roomCode).watch({
      onChange: snapshot => {
        if (snapshot.docs && snapshot.docs.length > 0) {
          this._applyGame(snapshot.docs[0]);
        }
      },
      onError: err => {
        console.error('[game watch error]', err);
        // watcher 出错后自动重建（延迟 2 秒，避免快速循环）
        this._watcher = null;
        clearTimeout(this._watchRetryTimer);
        this._watchRetryTimer = setTimeout(() => {
          console.log('[game watch] 尝试重建 watcher');
          this._startWatch();
          this._reloadGame();
        }, 2000);
      },
    });
  },

  _stopWatch() {
    clearTimeout(this._watchRetryTimer);
    this._watchRetryTimer = null;
    if (this._watcher) { this._watcher.close(); this._watcher = null; }
  },

  // ================================================================
  // 断网恢复：重置请求 flag + 重建 watcher + 主动刷新状态
  // ================================================================

  _setupNetworkRecovery() {
    this._networkHandler = (res) => {
      if (res.isConnected) {
        console.log('[networkRecovery] 网络恢复，重建连接');
        // 重置所有可能因断网挂起的请求 flag
        // 注意：不重置 f3AutoDraw 相关字段，避免闪烁；_reloadGame 会重新评估
        this.setData({
          startingNextRound: false,
          hitting: false,
          staying: false,
          resolvingAction: false,
        });
        clearTimeout(this._f3AutoTimer);
        this._f3AutoTimer = null;
        // 重建 watcher
        this._stopWatch();
        this._startWatch();
        // 主动刷新一次游戏状态（watcher 重连可能有延迟）
        this._reloadGame();
      }
    };
    wx.onNetworkStatusChange(this._networkHandler);
  },

  _teardownNetworkRecovery() {
    if (this._networkHandler) {
      wx.offNetworkStatusChange(this._networkHandler);
      this._networkHandler = null;
    }
  },

  // 静默重新加载游戏状态（网络恢复 / onShow 时调用，不弹错误提示）
  async _reloadGame() {
    try {
      const res = await db.collection('games').doc(this.data.roomCode).get();
      this._applyGame(res.data);
    } catch (err) {
      console.error('[_reloadGame]', err);
      // 首次失败后 2 秒重试一次（网络刚恢复时可能不稳定）
      clearTimeout(this._reloadRetryTimer);
      this._reloadRetryTimer = setTimeout(async () => {
        try {
          const res2 = await db.collection('games').doc(this.data.roomCode).get();
          this._applyGame(res2.data);
        } catch (e2) {
          console.error('[_reloadGame retry]', e2);
        }
      }, 2000);
    }
  },

  // ================================================================
  // 核心：将服务器数据映射到页面 data
  // ================================================================

  _applyGame(game) {
    if (!game) return;
    const { myOpenid } = this.data;

    const {
      players, status, round, currentSeat, drawPile, turnStartTime,
      f3Active, f3Remaining, pendingAction, log,
      hostId, maxSeats, bustInfo, scUsedInfo, flip7Info, actionAlert,
    } = game;

    // 检测房间/游戏已解散
    if (status === 'dissolved') {
      this._stopWatch();
      this._clearAllTimers();
      const isHostLocal = hostId === myOpenid;
      wx.showModal({
        title: '游戏已解散',
        content: isHostLocal ? '房间已解散' : '房主已解散游戏',
        showCancel: false,
        success: () => wx.reLaunch({ url: '/pages/index/index' }),
      });
      return;
    }

    // 检测游戏已重置回等待室（房主开启新局）
    if (status === 'waiting') {
      this._stopWatch();
      this._clearAllTimers();
      this._isLeavingToRoom = true;
      try { wx.disableAlertBeforeUnload(); } catch (e) { /* ignore */ }
      wx.redirectTo({ url: `/pages/room/room?roomCode=${this.data.roomCode}` });
      return;
    }

    const isHost = hostId === myOpenid;

    // 首次确定角色后，启用返回拦截（系统返回按钮弹出确认框）
    if (!this._alertEnabled) {
      this._alertEnabled = true;
      wx.enableAlertBeforeUnload({
        message: isHost
          ? '确定退出？退出将解散本局游戏'
          : '确定退出游戏？退出后轮到你时将自动 Stay',
      });
    }
    const drawPileCount = (drawPile || []).length;

    // ---- 富化玩家数据 ----
    const enrichedPlayers = (players || [])
      .filter(p => p.seat !== null)
      .sort((a, b) => a.seat - b.seat)
      .map(p => ({
        ...p,
        avatarUrl: this._failedAvatars.has(p.id) ? '' : p.avatarUrl,
        isCurrentTurn: p.seat === currentSeat && (status === 'playing' || status === 'selecting_target'),
        previewScore: calculateScore(p.area),
      }));

    const currentPlayer = players.find(p => p.seat === currentSeat);
    const isMyTurn = !!(currentPlayer && currentPlayer.id === myOpenid && status === 'playing');
    const currentPlayerName = currentPlayer ? currentPlayer.name : '';

    // ---- 构建选目标等待提示（非操作者看到的） ----
    let waitingActionHint = '';
    if (status === 'selecting_target' && pendingAction) {
      const actorName = playerName(players, pendingAction.actorId);
      const typeMap = { freeze: 'Freeze!', f3: 'Flip 3!', give_sc: '送出 SC' };
      const actionLabel = typeMap[pendingAction.type] || '选择目标';
      waitingActionHint = `${actorName} 正在选择 ${actionLabel} 目标`;
    }

    // ---- 基础数据更新 ----
    this.setData({
      gameStatus: status,
      round,
      currentSeat,
      drawPileCount,
      f3Active,
      f3Remaining: f3Remaining || 0,
      players: enrichedPlayers,
      isMyTurn,
      currentPlayerName,
      isHost,
      hostId,
      logs: (log || []).slice().reverse(), // 最新的在顶部
      logScrollTop: 0,
      waitingActionHint,
    });

    // ---- UX-10: 轮到我时自动滚动到自己的卡片（只触发一次） ----
    if (isMyTurn && !this._hasScrolledThisTurn) {
      this._hasScrolledThisTurn = true;
      const me = enrichedPlayers.find(p => p.id === myOpenid);
      if (me) {
        this._scrollToPlayerIfNeeded(me.seat);
      }
    }
    if (!isMyTurn) {
      this._hasScrolledThisTurn = false;
    }

    // ---- UX-18: F3 自动抽牌检测 ----
    this._checkF3AutoDraw(game, status, myOpenid, enrichedPlayers);

    // ---- 服务端超时检测：防掉线卡死 ----
    this._setupAutoStayWatch(status, currentSeat, turnStartTime);

    // ---- UX-01: 爆牌展示（临时恢复牌区 + 标红重复牌，2 秒后清除） ----
    let delayRoundEnd = false;
    if (bustInfo && bustInfo.playerId) {
      // 临时将爆牌前的牌区 + 重复牌写入展示数据
      const bustDisplay = {
        playerId: bustInfo.playerId,
        bustCard: bustInfo.bustCard,
        numbers: [...(bustInfo.originalNumbers || []), bustInfo.bustCard],
      };
      this.setData({ bustInfo: bustDisplay, bustShowingId: bustDisplay.playerId });

      // 如果同时到了 round_end，延迟弹结算弹窗
      if (status === 'round_end') delayRoundEnd = true;

      clearTimeout(this._bustTimer);
      this._bustTimer = setTimeout(() => {
        this.setData({ bustInfo: null, bustShowingId: null });
        // 延迟的结算弹窗现在可以弹出
        if (delayRoundEnd) {
          this._onStatusRoundEnd(game, players);
        }
      }, 2000);
    } else if (!bustInfo) {
      this.setData({ bustInfo: null, bustShowingId: null });
    }

    // ---- UX-13: SC 消耗展示（临时显示重复牌标红 + SC 消耗提示，2 秒后清除） ----
    if (scUsedInfo && scUsedInfo.playerId) {
      this.setData({ scUsedInfo });
      // 仅当事人显示强提醒
      if (scUsedInfo.playerId === myOpenid) {
        this.setData({ showScUsedAlert: true });
      }
      clearTimeout(this._scAlertTimer);
      this._scAlertTimer = setTimeout(() => {
        this.setData({ scUsedInfo: null, showScUsedAlert: false });
      }, 2000);
    } else if (!scUsedInfo) {
      this.setData({ scUsedInfo: null, showScUsedAlert: false });
    }

    // ---- UX-17: 操作目标强提醒（被 Freeze/F3/SC 的玩家浮窗） ----
    if (actionAlert && actionAlert.targetId && actionAlert.targetId === myOpenid) {
      const alertMsgMap = {
        freeze: `${actionAlert.actorName} 对你使用了 Freeze!，你已被强制停留`,
        f3: `${actionAlert.actorName} 对你使用了 Flip 3!，你将强制抽 3 张牌`,
        give_sc: `${actionAlert.actorName} 将 Second Chance 送给了你`,
      };
      const alertText = alertMsgMap[actionAlert.type] || '';
      if (alertText) {
        this.setData({ showActionAlert: true, actionAlertText: alertText });
        clearTimeout(this._actionAlertTimer);
        this._actionAlertTimer = setTimeout(() => {
          this.setData({ showActionAlert: false, actionAlertText: '' });
        }, 2000);
      }
    } else if (!actionAlert) {
      this.setData({ showActionAlert: false, actionAlertText: '' });
    }

    // ---- UX-03: Flip 7 特效（全屏浮层，3 秒后关闭再弹结算） ----
    if (flip7Info && flip7Info.playerId) {
      this.setData({ flip7Info, showFlip7Effect: true });
      if (status === 'round_end') delayRoundEnd = true;
      clearTimeout(this._flip7Timer);
      this._flip7Timer = setTimeout(() => {
        this.setData({ showFlip7Effect: false, flip7Info: null });
        if (delayRoundEnd) {
          this._onStatusRoundEnd(game, players);
        }
      }, 3500);
    } else if (!flip7Info) {
      this.setData({ showFlip7Effect: false, flip7Info: null });
    }

    // ---- 表情包检测：lastEmoji.ts 变化时触发飘过动画 ----
    const { lastEmoji } = game;
    if (lastEmoji && lastEmoji.ts && lastEmoji.ts !== this._lastEmojiTs) {
      this._lastEmojiTs = lastEmoji.ts;
      this._onEmojiReceived(lastEmoji);
    }

    // ---- 状态机切换 ----
    switch (status) {
      case 'playing':
        // 取消 round_end 防抖（watcher 重连回放时，round_end 紧接 playing 则不弹结算弹窗）
        clearTimeout(this._roundEndDebounce);
        this._roundEndDebounce = null;
        this._onStatusPlaying(game, isMyTurn);
        break;
      case 'selecting_target':
        clearTimeout(this._roundEndDebounce);
        this._roundEndDebounce = null;
        this._onStatusSelectingTarget(game, pendingAction, players);
        break;
      case 'round_end':
        // 如果有 bust/flip7 展示需要先显示，延迟弹结算弹窗（已有延迟，无需额外防抖）
        if (delayRoundEnd) {
          this._clearCountdown();
          this._clearTargetTimer();
        } else {
          // 防抖：延迟 150ms 再弹，若期间收到 playing/selecting_target 则取消
          clearTimeout(this._roundEndDebounce);
          const roundEndGame = game;
          const roundEndPlayers = players;
          this._roundEndDebounce = setTimeout(() => {
            this._roundEndDebounce = null;
            // 仍在 round_end 状态才弹
            if (this.data.gameStatus === 'round_end') {
              this._onStatusRoundEnd(roundEndGame, roundEndPlayers);
            }
          }, 150);
        }
        break;
      case 'game_over':
        clearTimeout(this._roundEndDebounce);
        this._roundEndDebounce = null;
        this._onStatusGameOver(players);
        break;
      default:
        break;
    }
  },

  // ---- playing ----
  _onStatusPlaying(game, isMyTurn) {
    // 关闭所有弹窗
    this.setData({
      showTargetModal: false,
      showRoundEndModal: false,
      showGameOverModal: false,
    });

    // F3 自动抽牌期间不启动 Hit/Stay 倒计时（由自动抽牌接管）
    const isF3AutoMode = game.f3Active && game.f3Target === this.data.myOpenid;

    if (isMyTurn && !isF3AutoMode) {
      // 仅在没有运行中的倒计时时启动，避免 watcher 更新导致无限重置
      if (!this._countdownTimer) {
        this._startCountdown();
      }
    } else {
      this._clearCountdown();
    }
  },

  // ---- selecting_target ----
  _onStatusSelectingTarget(game, pendingAction, players) {
    if (!pendingAction) return;

    const { myOpenid } = this.data;
    if (pendingAction.actorId !== myOpenid) {
      // 不是我操作，只展示等待
      this.setData({ showTargetModal: false });
      this._clearTargetTimer();
      return;
    }

    const eligibleTargets = (pendingAction.eligibleTargets || []).map(id => {
      const p = players.find(x => x.id === id);
      return p ? {
        id: p.id, name: p.name, avatarUrl: p.avatarUrl,
        previewScore: calculateScore(p.area),
        totalScore: p.totalScore,
      } : null;
    }).filter(Boolean);

    let title = '选择目标';
    if (pendingAction.type === 'freeze') title = 'Freeze! — 选择冻结目标';
    else if (pendingAction.type === 'f3') title = 'Flip 3! — 选择强制抽牌目标';
    else if (pendingAction.type === 'give_sc') title = '将 Second Chance 送给...';

    this.setData({
      showTargetModal: true,
      targetModalTitle: title,
      eligibleTargets,
      selectedTarget: eligibleTargets.length === 1 ? eligibleTargets[0].id : '',
      pendingActionType: pendingAction.type,
      pendingActorId: pendingAction.actorId,
      targetCountdown: 30,
    });

    this._clearCountdown();
    this._startTargetTimer(pendingAction.type);
  },

  // ---- round_end ----
  _onStatusRoundEnd(game, players) {
    this._clearCountdown(); // 确保新轮倒计时正常启动

    const roundResults = players
      .filter(p => p.seat !== null)
      .sort((a, b) => a.seat - b.seat)
      .map(p => ({
        id: p.id,
        name: p.name,
        avatarUrl: p.avatarUrl,
        status: p.status,
        roundScore: p.roundScore,
        totalScore: p.totalScore,
      }));

    this.setData({
      showRoundEndModal: true,
      showTargetModal: false,
      showGameOverModal: false,
      roundResults,
      roundEndCountdown: 15,
      startingNextRound: false,
    });

    this._clearCountdown();
    this._clearTargetTimer();
    // 仅在没有运行中的轮次结算倒计时时启动，避免 watcher 更新导致重置
    if (!this._roundEndTimer) {
      this._startRoundEndTimer();
    }
  },

  // ---- game_over ----
  _onStatusGameOver(players) {
    const sorted = players.filter(p => p.seat !== null).sort((a, b) => b.totalScore - a.totalScore);
    const maxScore = sorted[0] ? sorted[0].totalScore : 0;
    const winners = sorted.filter(p => p.totalScore === maxScore);

    this.setData({
      showGameOverModal: true,
      showRoundEndModal: false,
      showTargetModal: false,
      showFlip7Effect: false,
      flip7Info: null,
      bustInfo: null,
      bustShowingId: null,
      scUsedInfo: null,
      showScUsedAlert: false,
      winners,
      finalRanking: sorted,
    });

    this._clearAllTimers();
  },

  // ================================================================
  // 倒计时管理
  // ================================================================

  _startCountdown() {
    this._clearCountdown();
    this.setData({ countdown: 30 });
    this._countdownTimer = setInterval(() => {
      const c = this.data.countdown - 1;
      if (c <= 0) {
        this._clearCountdown();
        this._autoStay();
      } else {
        this.setData({ countdown: c });
      }
    }, 1000);
  },

  _clearCountdown() {
    if (this._countdownTimer) {
      clearInterval(this._countdownTimer);
      this._countdownTimer = null;
    }
  },

  _startTargetTimer(actionType) {
    this._clearTargetTimer();
    this.setData({ targetCountdown: 30 });
    this._targetTimer = setInterval(() => {
      const c = this.data.targetCountdown - 1;
      if (c <= 0) {
        this._clearTargetTimer();
        this._autoResolveTarget(actionType);
      } else {
        this.setData({ targetCountdown: c });
      }
    }, 1000);
  },

  _clearTargetTimer() {
    if (this._targetTimer) {
      clearInterval(this._targetTimer);
      this._targetTimer = null;
    }
  },

  _startRoundEndTimer() {
    this._clearRoundEndTimer();
    this.setData({ roundEndCountdown: 15 });
    this._roundEndTimer = setInterval(() => {
      const c = this.data.roundEndCountdown - 1;
      if (c <= 0) {
        this._clearRoundEndTimer();
        if (this.data.isHost) {
          this.onNextRound();
        }
      } else {
        this.setData({ roundEndCountdown: c });
      }
    }, 1000);
  },

  _clearRoundEndTimer() {
    if (this._roundEndTimer) {
      clearInterval(this._roundEndTimer);
      this._roundEndTimer = null;
    }
  },

  onAvatarError(e) {
    const playerId = e.target.dataset.playerId;
    if (!playerId) return;
    this._failedAvatars.add(playerId);
    const players = this.data.players;
    const idx = players.findIndex(p => p.id === playerId);
    if (idx >= 0 && players[idx].avatarUrl) {
      this.setData({ [`players[${idx}].avatarUrl`]: '' });
    }
  },

  // 判断玩家卡片是否完全在 scroll-view 可视区域内，不在才滚动
  _scrollToPlayerIfNeeded(seat) {
    const query = this.createSelectorQuery();
    query.select('.players-scroll').boundingClientRect();
    query.select(`#player-${seat}`).boundingClientRect();
    query.exec(res => {
      const scrollRect = res[0];
      const cardRect = res[1];
      if (!scrollRect || !cardRect) return;
      // 卡片顶部和底部都在 scroll-view 可视区域内，则不需要滚动
      if (cardRect.top >= scrollRect.top && cardRect.bottom <= scrollRect.bottom) return;
      this.setData({ scrollToPlayer: '' });
      setTimeout(() => {
        this.setData({ scrollToPlayer: `player-${seat}` });
      }, 50);
    });
  },

  // 服务端超时检测：所有在线玩家监测 turnStartTime，超时后代触发 autoStay
  _setupAutoStayWatch(status, currentSeat, turnStartTime) {
    clearTimeout(this._autoStayTimer);
    this._autoStayTimer = null;

    // 只在 playing 状态且有有效座位时监测
    if (status !== 'playing' || currentSeat === null || !turnStartTime) return;

    // 不对自己的回合触发（自己的超时由本地倒计时处理）
    const { myOpenid, players } = this.data;
    const currentPlayer = (players || []).find(p => p.seat === currentSeat);
    if (currentPlayer && currentPlayer.id === myOpenid) return;

    // 计算距离超时还有多久（turnStartTime + 35秒 - 当前时间）
    const turnStart = new Date(turnStartTime).getTime();
    const now = Date.now();
    const elapsed = now - turnStart;
    const delay = Math.max(35000 - elapsed, 1000); // 至少 1 秒后再检测

    this._autoStayTimer = setTimeout(() => {
      this._callAutoStay(currentSeat);
    }, delay);
  },

  async _callAutoStay(expectSeat) {
    // 再次检查当前状态，避免过期调用
    if (this.data.gameStatus !== 'playing') return;
    if (this.data.currentSeat !== expectSeat) return;

    try {
      await wx.cloud.callFunction({
        name: 'autoStay',
        data: { roomCode: this.data.roomCode, expectSeat },
      });
    } catch (err) {
      console.error('[_callAutoStay]', err);
    }
  },

  // ================================================================
  // UX-18: F3 自动抽牌
  // ================================================================

  _checkF3AutoDraw(game, status, myOpenid, enrichedPlayers) {
    const { f3Active, f3Target, f3Remaining } = game;

    if (f3Active && f3Target === myOpenid && status === 'playing') {
      // 我是 F3 目标，需要自动抽牌
      const progress = 3 - (f3Remaining || 0);
      const targetPlayer = enrichedPlayers.find(p => p.id === myOpenid);
      this.setData({
        f3AutoDraw: true,
        f3AutoProgress: progress,
        f3AutoLabel: `自动抽牌中 (${progress + 1}/3)`,
      });
      // 只在没有运行中的自动抽牌定时器时启动
      if (!this._f3AutoTimer) {
        // 计算延迟：首次 1.5s（看 actionAlert），后续 1.2s，SC 消耗后额外等待
        const delay = this._calcF3AutoDelay(progress);
        this._f3AutoTimer = setTimeout(() => {
          this._f3AutoTimer = null;
          this._doF3AutoHit();
        }, delay);
      }
    } else if (f3Active && status === 'playing') {
      // F3 进行中但目标不是我 — 显示其他玩家视角的提示
      const targetPlayer = enrichedPlayers.find(p => p.id === f3Target);
      const targetName = targetPlayer ? targetPlayer.name : '玩家';
      const progress = 3 - (f3Remaining || 0);
      this.setData({
        f3AutoDraw: true,
        f3AutoProgress: progress,
        f3AutoLabel: `${targetName} 正在被强制抽牌 (${progress + 1}/3)`,
        f3AutoTargetName: targetName,
      });
    } else {
      // 非 F3 状态，清除自动抽牌
      if (this.data.f3AutoDraw) {
        // F3 刚结束，显示完成提示
        if (!f3Active && this.data.f3AutoProgress > 0) {
          // 判断是爆牌结束还是正常完成
          const isBust = game.bustInfo && game.bustInfo.playerId;
          let label;
          if (isBust) {
            label = this.data.f3AutoTargetName
              ? `${this.data.f3AutoTargetName} 爆牌！F3 提前结束`
              : '爆牌！强制抽牌结束';
          } else {
            label = this.data.f3AutoTargetName
              ? `${this.data.f3AutoTargetName} 强制抽牌完成`
              : '强制抽牌完成';
          }
          this.setData({ f3AutoLabel: label });
          // 短暂显示完成提示后清除蒙层
          clearTimeout(this._f3AutoEndTimer);
          this._f3AutoEndTimer = setTimeout(() => {
            this.setData({ f3AutoDraw: false, f3AutoProgress: 0, f3AutoLabel: '', f3AutoTargetName: '' });
          }, 800);
        } else {
          this.setData({ f3AutoDraw: false, f3AutoProgress: 0, f3AutoLabel: '', f3AutoTargetName: '' });
        }
      }
      clearTimeout(this._f3AutoTimer);
      this._f3AutoTimer = null;
    }
  },

  _calcF3AutoDelay(progress) {
    // progress: 已完成的抽牌数（0=第一张还没抽）
    if (progress === 0) {
      // 第一张：1.5s（等 actionAlert 浮窗展示）
      return 1500;
    }
    // 检查是否刚消耗了 SC（scUsedInfo 存在时额外等待）
    if (this.data.scUsedInfo && this.data.scUsedInfo.playerId === this.data.myOpenid) {
      return 2500;
    }
    // 后续：1.2s
    return 1200;
  },

  async _doF3AutoHit() {
    // 再次校验状态：必须仍在 F3 中且我是目标
    const { gameStatus, myOpenid, roomCode } = this.data;
    if (gameStatus !== 'playing') return;

    // 从最新的 game data 中读取 f3 状态（避免 data 延迟）
    try {
      const res = await db.collection('games').doc(roomCode).get().catch(() => null);
      if (!res || !res.data) return;
      const game = res.data;
      if (!game.f3Active || game.f3Target !== myOpenid || game.status !== 'playing') return;

      await wx.cloud.callFunction({
        name: 'hitCard',
        data: { roomCode },
      });
      // hitCard 完成后 watcher 会触发 _applyGame → _checkF3AutoDraw 决定是否继续
    } catch (err) {
      console.error('[_doF3AutoHit]', err);
      // 出错时不阻塞，watcher 更新后会重新检测
    }
  },

  _clearAllTimers() {
    this._clearCountdown();
    this._clearTargetTimer();
    this._clearRoundEndTimer();
    clearTimeout(this._bustTimer);
    clearTimeout(this._scAlertTimer);
    clearTimeout(this._flip7Timer);
    clearTimeout(this._actionAlertTimer);
    clearTimeout(this._autoStayTimer);
    clearTimeout(this._roundEndDebounce);
    clearTimeout(this._f3AutoTimer);
    clearTimeout(this._f3AutoEndTimer);
    clearTimeout(this._emojiCooldownTimer);
    clearTimeout(this._reloadRetryTimer);
    this._roundEndDebounce = null;
    this._f3AutoTimer = null;
    this._f3AutoEndTimer = null;
    this._emojiCooldownTimer = null;
    this._emojiCooldown = false;
    this._reloadRetryTimer = null;
  },

  // ================================================================
  // 超时自动操作
  // ================================================================

  async _autoStay() {
    if (!this.data.isMyTurn || this.data.gameStatus !== 'playing' || this.data.staying || this.data.hitting) return;
    console.log('[autoStay] 超时自动 Stay');
    await this._callStay();
  },

  async _autoResolveTarget(actionType) {
    const { pendingActorId, myOpenid, eligibleTargets, roomCode } = this.data;
    if (pendingActorId !== myOpenid) return;

    if (actionType === 'give_sc') {
      // give_sc 超时：调用专用云函数随机送
      try {
        await wx.cloud.callFunction({ name: 'giveSecondChance', data: { roomCode } });
      } catch (err) {
        console.error('[_autoResolveTarget give_sc]', err);
      }
    } else {
      // freeze / f3 超时：选自己
      const selfTarget = eligibleTargets.find(t => t.id === myOpenid);
      const targetId = selfTarget ? myOpenid : (eligibleTargets[0] ? eligibleTargets[0].id : null);
      if (!targetId) return;
      try {
        await wx.cloud.callFunction({
          name: 'resolveAction',
          data: { roomCode, targetId },
        });
      } catch (err) {
        console.error('[_autoResolveTarget]', err);
      }
    }
    this.setData({ showTargetModal: false });
  },

  // ================================================================
  // 用户操作：Hit / Stay
  // ================================================================

  async onHit() {
    this.setData({ emojiTargetSeat: null }); // 关闭表情面板
    if (!this.data.isMyTurn || this.data.hitting) return;
    this._clearCountdown(); // 清除倒计时，watcher 更新后会因 _countdownTimer 为 null 而重启
    this.setData({ hitting: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'hitCard',
        data: { roomCode: this.data.roomCode },
      });
      if (res.result && !res.result.success) {
        wx.showToast({ title: res.result.error || '抽牌失败', icon: 'none' });
        this._startCountdown(); // 恢复倒计时
      }
    } catch (err) {
      console.error('[onHit]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
      this._startCountdown();
    } finally {
      this.setData({ hitting: false });
    }
  },

  async onStay() {
    this.setData({ emojiTargetSeat: null }); // 关闭表情面板
    if (!this.data.isMyTurn || this.data.staying) return;
    this._clearCountdown();
    await this._callStay();
  },

  async _callStay() {
    this.setData({ staying: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'stayCard',
        data: { roomCode: this.data.roomCode },
      });
      if (res.result && !res.result.success) {
        wx.showToast({ title: res.result.error || 'Stay 失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[_callStay]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
    } finally {
      this.setData({ staying: false });
    }
  },

  // ================================================================
  // 用户操作：选目标
  // ================================================================

  onSelectTarget(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ selectedTarget: id });
  },

  async onConfirmTarget() {
    const { selectedTarget, roomCode } = this.data;
    if (!selectedTarget || this.data.resolvingAction) return;

    this._clearTargetTimer();
    this.setData({ resolvingAction: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'resolveAction',
        data: { roomCode, targetId: selectedTarget },
      });
      if (res.result && !res.result.success) {
        wx.showToast({ title: res.result.error || '操作失败', icon: 'none' });
        this._startTargetTimer(this.data.pendingActionType);
      } else {
        this.setData({ showTargetModal: false, selectedTarget: '' });
      }
    } catch (err) {
      console.error('[onConfirmTarget]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
      this._startTargetTimer(this.data.pendingActionType);
    } finally {
      this.setData({ resolvingAction: false });
    }
  },

  onMaskTap() {
    // 点击遮罩不关闭（强制操作）
  },

  noop() {},

  // ================================================================
  // 轮次结算 / 游戏结束
  // ================================================================

  async onNextRound() {
    if (this.data.startingNextRound) return;
    this._clearRoundEndTimer();
    this.setData({ startingNextRound: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'nextRound',
        data: { roomCode: this.data.roomCode },
      });
      if (res.result && !res.result.success) {
        wx.showToast({ title: res.result.error || '操作失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[onNextRound]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
    } finally {
      this.setData({ startingNextRound: false });
    }
  },

  async onNewGame() {
    if (this._resettingGame) return;
    this._resettingGame = true;
    // 先停掉 watcher，防止 watcher 检测到 'waiting' 后与此处竞争跳转
    this._stopWatch();
    this._clearAllTimers();
    wx.showLoading({ title: '重置中...' });
    try {
      const res = await wx.cloud.callFunction({
        name: 'resetGame',
        data: { roomCode: this.data.roomCode },
      });
      wx.hideLoading();
      if (res.result && res.result.success) {
        this._isLeavingToRoom = true;
        try { wx.disableAlertBeforeUnload(); } catch (e) { /* ignore */ }
        wx.redirectTo({ url: `/pages/room/room?roomCode=${this.data.roomCode}` });
      } else {
        wx.showToast({ title: (res.result && res.result.error) || '重置失败', icon: 'none' });
        this._startWatch(); // 失败时恢复 watcher
      }
    } catch (err) {
      wx.hideLoading();
      console.error('[onNewGame]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
      this._startWatch(); // 失败时恢复 watcher
    } finally {
      this._resettingGame = false;
    }
  },

  // ================================================================
  // 表情包互动（FEAT-01）
  // ================================================================

  _onEmojiReceived(lastEmoji) {
    const { fromSeat, toSeat, emojiId } = lastEmoji;
    const emoji = EMOJI_LIST.find(e => e.id === emojiId);
    if (!emoji) return;

    // 获取发送者和目标的头像位置，触发飘过动画
    this._flyEmojiAnimation(fromSeat, toSeat, emoji.icon);
  },

  _flyEmojiAnimation(fromSeat, toSeat, icon) {
    const query = this.createSelectorQuery();
    query.select(`#player-${fromSeat} .pc-avatar`).boundingClientRect();
    query.select(`#player-${toSeat} .pc-avatar`).boundingClientRect();
    query.select('.game-page').boundingClientRect();
    query.exec(res => {
      const fromRect = res[0];
      const toRect = res[1];
      const pageRect = res[2];
      if (!fromRect || !toRect || !pageRect) return;

      const key = `emoji_${++this._flyingEmojiCounter}`;

      // 转为 rpx（假设屏幕宽度 750rpx）
      const sysInfo = wx.getWindowInfo();
      const ratio = 750 / sysInfo.windowWidth;

      const startX = (fromRect.left - pageRect.left + fromRect.width / 2 - 16) * ratio;
      const startY = (fromRect.top - pageRect.top + fromRect.height / 2 - 16) * ratio;
      const endX = (toRect.left - pageRect.left + toRect.width / 2 - 16) * ratio;
      const endY = (toRect.top - pageRect.top + toRect.height / 2 - 16) * ratio;

      // 抛物线中间点（往上抛）
      const midX = (startX + endX) / 2;
      const midY = Math.min(startY, endY) - 120;

      // 先添加到起始位置
      const flyingEmojis = [...this.data.flyingEmojis, { key, icon, x: startX, y: startY }];
      this.setData({ flyingEmojis });

      // 用 wx.createAnimation 实现动画
      // 分阶段：起飞 → 到达 → 消失
      const steps = 20;
      const duration = 800;
      const stepTime = duration / steps;
      let step = 0;

      const timer = setInterval(() => {
        step++;
        const t = step / steps;
        // 二次贝塞尔曲线
        const u = 1 - t;
        const x = u * u * startX + 2 * u * t * midX + t * t * endX;
        const y = u * u * startY + 2 * u * t * midY + t * t * endY;

        const idx = this.data.flyingEmojis.findIndex(e => e.key === key);
        if (idx >= 0) {
          this.setData({
            [`flyingEmojis[${idx}].x`]: x,
            [`flyingEmojis[${idx}].y`]: y,
          });
        }

        if (step >= steps) {
          clearInterval(timer);
          // 到达后短暂放大再消失
          setTimeout(() => {
            const emojis = this.data.flyingEmojis.filter(e => e.key !== key);
            this.setData({ flyingEmojis: emojis });
          }, 400);
        }
      }, stepTime);
    });
  },

  // 点击页面空白区域 → 关闭表情面板
  onPageTap() {
    if (this.data.emojiTargetSeat !== null) {
      this.setData({ emojiTargetSeat: null });
    }
  },

  // 点击玩家头像 → 弹出/关闭表情面板
  onPlayerCardTap(e) {
    const seat = e.currentTarget.dataset.seat;
    const { gameStatus, emojiTargetSeat } = this.data;

    // 只在允许的状态下弹出
    if (!['playing', 'selecting_target', 'round_end'].includes(gameStatus)) return;

    if (emojiTargetSeat === seat) {
      // 再次点击同一玩家：关闭面板
      this.setData({ emojiTargetSeat: null });
    } else {
      this.setData({ emojiTargetSeat: seat });
    }
  },

  // 点击表情 → 发送
  async onEmojiTap(e) {
    const { emojiId, toSeat } = e.currentTarget.dataset;
    if (!emojiId || toSeat === undefined) return;

    // 冷却检查
    if (this._emojiCooldown) {
      this.setData({ showEmojiCooldown: true });
      setTimeout(() => this.setData({ showEmojiCooldown: false }), 1500);
      return;
    }

    // 关闭面板
    this.setData({ emojiTargetSeat: null });

    // 调用云函数
    try {
      const res = await wx.cloud.callFunction({
        name: 'sendEmoji',
        data: {
          roomCode: this.data.roomCode,
          toSeat: toSeat,
          emojiId: emojiId,
        },
      });
      if (res.result && !res.result.success) {
        if (res.result.error === '冷却中，请稍后再试') {
          this.setData({ showEmojiCooldown: true });
          setTimeout(() => this.setData({ showEmojiCooldown: false }), 1500);
        } else {
          wx.showToast({ title: res.result.error || '发送失败', icon: 'none' });
        }
        return;
      }
      // 本地冷却
      this._emojiCooldown = true;
      clearTimeout(this._emojiCooldownTimer);
      this._emojiCooldownTimer = setTimeout(() => {
        this._emojiCooldown = false;
        this._emojiCooldownTimer = null;
      }, EMOJI_COOLDOWN_MS);
    } catch (err) {
      console.error('[onEmojiTap]', err);
      wx.showToast({ title: '发送失败', icon: 'none' });
    }
  },

  async onExitRoom() {
    const { roomCode } = this.data;
    this._isLeavingGame = true;
    this._stopWatch();
    this._clearAllTimers();
    try { wx.disableAlertBeforeUnload(); } catch (e) { /* ignore */ }
    // 通知服务器离开（exitRoom 标记区分"退出房间"与"开启新局"的页面跳转）
    try {
      await wx.cloud.callFunction({
        name: 'leaveRoom',
        data: { roomCode, fromGame: true, exitRoom: true },
      });
    } catch (err) {
      console.error('[onExitRoom]', err);
    }
    wx.reLaunch({ url: '/pages/index/index' });
  },
});
