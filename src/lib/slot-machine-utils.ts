/**
 * 老虎机工具函数和配置
 */

import { SLOT_SYMBOLS, SYMBOL_IMAGES } from './slot-config';

// 将符号配置与图片路径合并
export const SYMBOLS = SLOT_SYMBOLS.map((symbol) => ({
  ...symbol,
  image: SYMBOL_IMAGES[symbol.id],
}));

export type SlotSymbol = (typeof SYMBOLS)[number];

// 投注金额限制配置
export const BET_CONFIG = {
  MAX_BET_AMOUNT: 100000, // 最大投注金额10万（总投注：基础投注×倍率）
  DEFAULT_BET: 100, // 默认投注金额
  MAX_BASE_BET: 20000, // 最大基础投注（5倍率时刚好10万）
};

// 金币格式化函数
export const formatCoins = (amount: number): string => {
  if (amount >= 1000000) {
    // 超过100万显示w单位
    return `${(amount / 10000).toFixed(1)}w`;
  } else if (amount >= 100000) {
    // 超过10万显示k单位
    return `${(amount / 1000).toFixed(1)}k`;
  } else {
    // 小于10万显示完整数字
    return amount.toLocaleString();
  }
};

// 验证投注金额
export const validateBet = (
  bet: number,
  multiplier: number,
): { valid: boolean; message?: string } => {
  const actualBet = bet * multiplier;

  if (actualBet > BET_CONFIG.MAX_BET_AMOUNT) {
    const suggestion =
      bet <= BET_CONFIG.MAX_BET_AMOUNT
        ? `建议将倍率降低到 ${Math.floor(
            BET_CONFIG.MAX_BET_AMOUNT / bet,
          )} 倍或以下`
        : `建议基础投注不超过 ${Math.floor(
            BET_CONFIG.MAX_BET_AMOUNT / multiplier,
          )} 金币（当前倍率${multiplier}x）`;

    return {
      valid: false,
      message: `总投注金额（${bet.toLocaleString()} × ${multiplier} = ${actualBet.toLocaleString()}）超出限制，最大允许 ${BET_CONFIG.MAX_BET_AMOUNT.toLocaleString()} 金币。${suggestion}`,
    };
  }

  return { valid: true };
};

// 生成随机符号序列
export const generateRandomSequences = (count = 4, length = 30): string[][] => {
  return Array.from({ length: count }, () => {
    const sequence = [];
    for (let i = 0; i < length; i++) {
      sequence.push(SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)].id);
    }
    return sequence;
  });
};

// 根据符号ID获取符号对象
export const getSymbolById = (symbolId: string) => {
  return SYMBOLS.find((s) => s.id === symbolId) || SYMBOLS[0];
};

// 将API结果转换为符号对象数组
export const convertResultsToSymbols = (results: string[]) => {
  return results.map((symbolId) => getSymbolById(symbolId));
};

// 惩罚状态类型
export interface PenaltyStatus {
  isActive: boolean;
  multiplier: number;
  remainingTime: number;
  violationCount: number;
  message: string | null;
}

// 初始惩罚状态
export const initialPenaltyStatus: PenaltyStatus = {
  isActive: false,
  multiplier: 1,
  remainingTime: 0,
  violationCount: 0,
  message: null,
};

// 幸运轮盘奖励类型
export interface LuckyWheelReward {
  type: string;
  value: number;
  name: string;
  betRefund?: number;
}

// 旋转历史记录类型
export interface SpinHistoryItem {
  symbols: string[];
  win: number;
  type: string;
}

// 排行榜项目类型
export interface LeaderboardItem {
  username: string;
  coins: number;
  biggestWin: number;
  totalWins: number;
}

// 消息类型
export interface SlotMessage {
  type: 'success' | 'error' | 'info';
  text: string;
}

// 中奖提示类型
export type SlotWinType = 'three' | 'two' | 'special' | 'punishment' | null;

// 背景音乐列表（顺序即展示顺序）
export const BG_MUSIC_TRACKS = [
  '/sounds/Deadman.mp3',
  '/sounds/M5000024gAky3Rea5y.mp3',
  '/sounds/M500002EkwTe07C94Z.mp3',
  '/sounds/M500002PEyle3ZaThJ.mp3',
  '/sounds/M500003HXtM72sZgql.mp3',
  '/sounds/M500003HyuIp2qeHJL.mp3',
  '/sounds/M500004X6Ef33lOLzx.mp3',
  '/sounds/sjsdehjm.mp3',
  '/sounds/mb.mp3',
];

// 背景音乐名称映射
export const BG_MUSIC_NAMES = [
  'Deadman',
  'M5000024gAky3Rea5y',
  'M500002EkwTe07C94Z',
  'M500002PEyle3ZaThJ',
  'M500003HXtM72sZgql',
  'M500003HyuIp2qeHJL',
  'M500004X6Ef33lOLzx',
  'sjsdehjm',
  'mb',
];

// 小米汽车系列符号ID
export const MI_CAR_IDS = [
  'mi_car',
  'mi_car_fire1',
  'mi_car_fire2',
  'mi_car_logo',
  'mi_car_model',
];

// 侯总系列符号ID
export const HOUZONG_IDS = ['hz', 'hz2', 'hz3', 'hz4'];
