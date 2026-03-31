// ============================================================
// emojiList.js — 表情包预设列表（FEAT-01）
// ============================================================

const EMOJI_LIST = [
  { id: 'thumbsup', icon: '👍', name: '666' },
  { id: 'ice',      icon: '🧊', name: '冻住你' },
  { id: 'bomb',     icon: '💣', name: '抽爆你' },
  { id: 'cry',      icon: '😭', name: '惨了' },
  { id: 'pig',      icon: '🐷', name: '猪头' },
  { id: 'facepalm', icon: '🤦', name: '挠头' },
  { id: 'point',    icon: '🫵', name: '就是你' },
  { id: 'salute',   icon: '🫡', name: '敬礼' },
];

// 冷却时间（毫秒）
const EMOJI_COOLDOWN_MS = 1500;

module.exports = { EMOJI_LIST, EMOJI_COOLDOWN_MS };
