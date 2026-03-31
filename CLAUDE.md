# Flip 7 微信小程序 — 项目说明

## 项目概述
基于桌游 Flip 7 的微信小程序，2-6 人联机游戏，纯自动流程，无需主持人。语音沟通通过微信群解决。

## 重要文档
- `docs/requirements.md` — 完整需求文档（规则、界面、技术要求）
- `docs/test-cases.md` — 测试用例（约 90 条，覆盖所有场景）

## 开发规则（必须遵守）

### 代码变更时
1. **修改代码的同时，必须检查并同步更新 requirements.md 和 test-cases.md**。代码、文档、测试三者必须保持一致。
2. **新增状态或功能后，必须做全局影响分析**：检查所有云函数和前端 JS 中是否有依赖该状态的逻辑（如 `isRoundOver`、`getNextActiveSeat`、目标筛选、轮次重置等），逐个确认是否需要适配。
3. **使用 `db.doc().set()` 前，必须 `delete game._id`**。微信云数据库不允许通过 set 更新 `_id` 字段。

### 开发流程
4. **开发完成后、测试之前，必须安排独立的 Code Review 环节**。切换到"审查者"角色，全局交叉检查所有相关函数的一致性，而非边写边查。
5. **代码修改后，必须回溯检查已通过的测试用例是否需要重测**。代码路径变了，之前通过的测试不一定还能通过。

### 玩家状态相关
6. **player.status 有 5 种值：`active`、`stayed`、`busted`、`left`、（无座位玩家无 status）**。任何涉及状态判断的逻辑都必须考虑 `left` 状态。
7. **`left` 玩家规则**：新轮开始不重置为 active；回合跳过；轮次结束判断视为非活跃；不可被选为 Freeze!/F3/SC 目标；F3 目标离开时清除 F3 状态。

### share 文件夹
8. **`share/` 文件夹仅用于记录和分享，不对项目开发产生任何指导**。任何时候都不要引用 share 下的文件来做开发决策。

## 技术栈
- 前端：微信小程序（WXML / WXSS / JS）
- 后端：微信云开发（云函数 + 云数据库）
- 实时同步：云数据库 `watch()` 监听
- 最低基础库：2.19.4

## 项目结构
```
flip7/
├── CLAUDE.md
├── docs/
│   ├── requirements.md
│   └── test-cases.md
├── miniprogram/
│   ├── app.js / app.json / app.wxss
│   ├── utils/
│   │   ├── constants.js       # 94张牌定义
│   │   └── gameLogic.js       # 计分、胜负逻辑
│   └── pages/
│       ├── index/             # 首页：创建/加入房间
│       ├── room/              # 等待室：选座、开始
│       └── game/              # 游戏主界面
├── share/                         # 经验分享（不用于指导开发）
└── cloudfunctions/
    ├── getOpenid/
    ├── createRoom/
    ├── joinRoom/
    ├── selectSeat/
    ├── startGame/
    ├── hitCard/               # 核心：处理所有抽牌逻辑
    ├── stayCard/
    ├── resolveAction/         # freeze/f3/give_sc 目标选择
    ├── nextRound/
    ├── autoStay/              # 服务端超时自动 Stay（防掉线卡死）
    ├── giveSecondChance/      # SC 超时随机送出
    ├── leaveRoom/             # 离开房间/游戏
    ├── kickPlayer/            # 房主踢人
    └── resetGame/             # 开启新局（重置回等待室）
```

## 核心规则要点（开发时务必注意）

### 牌堆
- 可抽牌堆空时立刻重洗弃牌堆，不在轮次间主动重洗
- 每轮开始清空玩家牌区进入弃牌堆

### 回合顺序
- 永远按座位号循环，每轮从最小座位号开始
- F3 链完成后仍按固定座位顺序继续，不改变顺序

### Flip 3! 链式规则
- 场上同时只有一个 F3 生效
- 新 F3 出现 → 立刻取消当前 F3，重新选目标
- 不存在"暂停恢复"，只有取消替换

### Second Chance
- 爆牌时自动触发（消耗1张）
- 已持有1张再抽到：送给其他 Active 玩家（30s超时→随机送给一名Active玩家）；无其他 Active→进弃牌堆
- 不跨轮保留

### 超时
- Hit/Stay：30s → 自动 Stay
- 选目标（Freeze!/F3）：30s → 自动选自己
- 送 SC 超时：30s → 随机送给一名 Active 玩家（与 Freeze!/F3 不同）

## 数据库结构（games 集合）
```javascript
{
  _id: 'ROOM_CODE',          // 6位房间码
  status: 'waiting'          // waiting | playing | selecting_target | round_end | game_over
        | 'playing'
        | 'selecting_target' // 等待选择 Freeze!/F3/送SC 目标
        | 'round_end'
        | 'game_over',
  hostId: 'openid',
  maxSeats: 6,               // 房主设定的座位数
  players: [{
    id: 'openid',
    name: '昵称',
    avatarUrl: '',
    seat: 1,                 // 座位号 1-6
    totalScore: 0,           // 累计总分
    roundScore: 0,           // 本轮得分（实时预览）
    status: 'active',        // active | stayed | busted | left
    area: {
      numbers: [3, 7, 11],   // 数字牌
      modifiers: [6],        // 加分牌值
      hasX2: false,          // 是否持有×2
      scCount: 0             // SC 数量（0或1）
    }
  }],
  drawPile: [],              // 可抽牌堆（不对客户端显示内容）
  discardCount: 0,           // 弃牌堆数量（仅计数，内容不显示）
  currentSeat: 1,            // 当前轮到的座位号
  turnStartTime: Date,       // 当前回合开始的服务端时间戳（用于服务端超时判断）
  round: 1,                  // 当前第几轮
  f3Active: false,           // 是否有 F3 生效
  f3Target: null,            // F3 目标玩家 openid
  f3Remaining: 0,            // F3 剩余强制抽牌次数
  f3InitiatorSeat: null,     // F3 最初发起者的座位号（链式时不更新，F3 结束后用于计算下一顺位）
  pendingAction: null,       // { type: 'freeze'|'f3'|'give_sc', actorId, eligibleTargets[] }
  bustInfo: null,            // 爆牌瞬态：{ playerId, bustCard, originalNumbers }（前端展示 2 秒后忽略）
  scUsedInfo: null,          // SC 消耗瞬态：{ playerId, duplicateCard }（前端展示 2 秒后忽略）
  flip7Info: null,           // Flip 7 瞬态：{ playerId, playerName, avatarUrl, score, numbers }（前端展示 3.5 秒后忽略）
  actionAlert: null,         // 操作提醒瞬态：{ type: 'freeze'|'f3'|'give_sc', actorName, targetId }（目标玩家浮窗 2 秒后忽略）
  log: [],                   // 最近10条操作日志
  createdAt: Date
}
```

## 开发进度
- [x] 需求文档
- [x] 测试用例
- [x] utils/constants.js
- [x] utils/gameLogic.js
- [x] 所有云函数（13个，含 resetGame）
- [x] 所有页面（3个）
- [x] 全面代码审查（2026-03-17）
- [x] 联调测试 TC-00 ~ TC-11 基本通过（2026-03-17）
- [x] 修复 TC-12-02"开启新局"Bug（resetGame 云函数 + game.js/room.js 修复）
- [x] TC-12/TC-13 测试（大部分通过，剩余项已归入运气触发待验证）
- [ ] 12 条运气触发测试用例待验证（已交天使轮玩家，详见 docs/pending-tests.md）
- [ ] 小程序审核结果（已提交，等待中）

## 已知待处理
- 牌堆耗尽时创建全新 94 张牌而非重洗实际弃牌堆（数据模型只存 discardCount 不存实际弃牌内容），计划 v1.1 修复
- 云存储权限需升级付费版，当前其他玩家看不到对方头像
- `__usePrivacyCheck__` 已移除，如需重新启用须先实现隐私协议弹窗组件
