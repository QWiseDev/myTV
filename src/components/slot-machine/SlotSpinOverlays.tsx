'use client';

/* eslint-disable @next/next/no-img-element */

/**
 * 旋转结果全屏特效弹窗集合：奖池减少、惩罚警告、奖池翻倍、
 * 侯总视频、律师函/小米汽车/双惩罚/法务部 GIF、超级惩罚模式
 */

import { AnimatePresence, m } from 'framer-motion';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect } from 'react';

import { HOUZONG_VIDEO_PATH } from '@/lib/slot-config';
import type { PenaltyStatus } from '@/lib/slot-machine-utils';
import { formatCoins } from '@/lib/slot-machine-utils';

const LAWYER_LETTER_PARTICLES = Array.from({ length: 8 }, (_, i) => ({
  initialXPercent: (i * 37 + 11) % 90,
  initialRotate: (i * 53 + 17) % 360,
  scale: 0.5 + ((i * 29 + 7) % 50) / 100,
  targetRotate: 180 + ((i * 89 + 41) % 540),
  targetXOffsetVw: ((i * 61 + 23) % 80) - 40,
  duration: 4 + ((i * 19 + 5) % 20) / 10,
  delay: ((i * 17 + 3) % 20) / 10,
}));

interface SlotJackpotToastProps {
  visible: boolean;
  toastKey: string;
  emoji: string;
  title: string;
  amountText: string;
  variant: 'reduction' | 'double';
}

function SlotJackpotToast({
  visible,
  toastKey,
  emoji,
  title,
  amountText,
  variant,
}: SlotJackpotToastProps) {
  const isDouble = variant === 'double';
  return (
    <AnimatePresence>
      {visible && (
        <m.div
          key={toastKey}
          initial={
            isDouble
              ? { opacity: 0, scale: 0.5, rotate: -180 }
              : { opacity: 0, y: -50, scale: 0.5 }
          }
          animate={
            isDouble
              ? {
                  opacity: 1,
                  scale: [0.5, 1.3, 1.1, 1],
                  rotate: [0, 10, -10, 0],
                }
              : { opacity: 1, y: 0, scale: [0.5, 1.1, 1] }
          }
          exit={
            isDouble
              ? { opacity: 0, scale: 0.5, rotate: 180 }
              : { opacity: 0, y: 50, scale: 0.5 }
          }
          className='fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 pointer-events-none'
        >
          <div
            className={`text-white px-8 py-4 rounded-2xl shadow-2xl border-4 ${
              isDouble
                ? 'bg-gradient-to-r from-yellow-600 via-yellow-500 to-yellow-600 border-yellow-400'
                : 'bg-gradient-to-r from-red-600 via-red-500 to-red-600 border-red-400'
            }`}
          >
            <div className='flex flex-col items-center gap-2'>
              <m.div
                animate={
                  isDouble ? { rotate: [0, 360] } : { rotate: [0, -10, 10, 0] }
                }
                transition={
                  isDouble
                    ? { duration: 2, repeat: 1, ease: 'linear' }
                    : { duration: 0.5, repeat: 2 }
                }
              >
                <span className='text-4xl'>{emoji}</span>
              </m.div>
              <div className='text-2xl font-bold text-center'>{title}</div>
              <m.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 0.2, type: 'spring', stiffness: 200 }}
                className='text-3xl font-extrabold text-yellow-300'
              >
                {amountText}
              </m.div>
              <div
                className={`text-sm ${isDouble ? 'text-yellow-100' : 'text-red-100'}`}
              >
                金币
              </div>
            </div>
          </div>
        </m.div>
      )}
    </AnimatePresence>
  );
}

interface SlotMediaModalProps {
  visible: boolean;
  modalKey: string;
  onClose: () => void;
  title: string;
  footerTitle: string;
  footerSubtitle: string;
  borderClass: string;
  titleClass: string;
  closeBtnClass: string;
  footerBgClass: string;
  footerSubtitleClass: string;
  initialRotate?: number;
  children: ReactNode;
}

function SlotMediaModal({
  visible,
  modalKey,
  onClose,
  title,
  footerTitle,
  footerSubtitle,
  borderClass,
  titleClass,
  closeBtnClass,
  footerBgClass,
  footerSubtitleClass,
  initialRotate = 10,
  children,
}: SlotMediaModalProps) {
  useEffect(() => {
    if (!visible) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visible, onClose]);

  return (
    <AnimatePresence>
      {visible && (
        <m.div
          key={modalKey}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className='fixed inset-0 bg-black/90 flex items-center justify-center z-50'
        >
          <m.div
            initial={{ scale: 0.5, rotate: initialRotate }}
            animate={{ scale: 1, rotate: 0 }}
            exit={{ scale: 0.5, rotate: -initialRotate }}
            className={`relative bg-black rounded-2xl overflow-hidden shadow-2xl border-4 ${borderClass}`}
            style={{ maxWidth: '90vw', maxHeight: '90vh' }}
          >
            <div className='relative'>
              {children}

              <div className='absolute top-0 left-0 right-0 bg-gradient-to-b from-black/80 to-transparent p-4 pointer-events-none'>
                <h3 className={`text-2xl font-bold text-center ${titleClass}`}>
                  {title}
                </h3>
              </div>

              <button
                type='button'
                aria-label='关闭弹窗'
                onClick={onClose}
                className={`absolute top-2 right-2 text-white rounded-full p-2 transition-colors z-10 ${closeBtnClass}`}
              >
                <X className='w-6 h-6' />
              </button>
            </div>

            <div className={`p-4 text-center ${footerBgClass}`}>
              <div className='text-xl font-bold text-white mb-2'>
                {footerTitle}
              </div>
              <div className={`text-lg ${footerSubtitleClass}`}>
                {footerSubtitle}
              </div>
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}

interface SlotSpinOverlaysProps {
  showJackpotReduction: boolean;
  jackpotReductionAmount: number;
  showPenaltyWarning: boolean;
  penaltyWarningMessage: string;
  penaltyStatus: PenaltyStatus;
  showJackpotDouble: boolean;
  jackpotDoubleAmount: number;
  showHouZongVideo: boolean;
  onCloseHouZongVideo: () => void;
  showLawyerGif: boolean;
  onCloseLawyerGif: () => void;
  showMiCarGif: boolean;
  onCloseMiCarGif: () => void;
  showTwoPunishmentGif: boolean;
  onCloseTwoPunishmentGif: () => void;
  showLegalDepartmentGif: boolean;
  onCloseLegalDepartmentGif: () => void;
  showSuperPenaltyMode: boolean;
  onCloseSuperPenaltyMode: () => void;
  bet: number;
  multiplier: number;
}

export function SlotSpinOverlays({
  showJackpotReduction,
  jackpotReductionAmount,
  showPenaltyWarning,
  penaltyWarningMessage,
  penaltyStatus,
  showJackpotDouble,
  jackpotDoubleAmount,
  showHouZongVideo,
  onCloseHouZongVideo,
  showLawyerGif,
  onCloseLawyerGif,
  showMiCarGif,
  onCloseMiCarGif,
  showTwoPunishmentGif,
  onCloseTwoPunishmentGif,
  showLegalDepartmentGif,
  onCloseLegalDepartmentGif,
  showSuperPenaltyMode,
  onCloseSuperPenaltyMode,
  bet,
  multiplier,
}: SlotSpinOverlaysProps) {
  useEffect(() => {
    if (!showSuperPenaltyMode) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseSuperPenaltyMode();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showSuperPenaltyMode, onCloseSuperPenaltyMode]);

  return (
    <>
      <SlotJackpotToast
        visible={showJackpotReduction}
        toastKey='jackpot-reduction'
        emoji='💸'
        title='累积大奖减少'
        amountText={`-${formatCoins(jackpotReductionAmount)}`}
        variant='reduction'
      />

      {/* 惩罚警告提示 */}
      <AnimatePresence>
        {showPenaltyWarning && (
          <m.div
            key='penalty-warning'
            initial={{ opacity: 0, scale: 0.5, y: -100 }}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              x: [0, -10, 10, -10, 10, 0],
            }}
            exit={{ opacity: 0, scale: 0.5, y: -100 }}
            transition={{
              scale: { type: 'spring', stiffness: 300, damping: 15 },
              x: { duration: 0.5, repeat: 3 },
            }}
            className='fixed top-1/4 left-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 pointer-events-none'
          >
            <div className='bg-gradient-to-r from-red-600 via-red-500 to-orange-600 text-white px-8 py-6 rounded-2xl shadow-2xl border-4 border-red-400 max-w-md'>
              <div className='flex flex-col items-center gap-3'>
                <m.div
                  animate={{ scale: [1, 1.2, 1] }}
                  transition={{
                    duration: 1,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  }}
                  className='text-6xl'
                >
                  ⚠️
                </m.div>

                <div className='text-2xl font-bold text-center'>
                  惩罚已激活！
                </div>

                <div className='text-center space-y-2'>
                  <div className='text-lg font-semibold text-yellow-200'>
                    {penaltyWarningMessage}
                  </div>
                  {penaltyStatus.violationCount > 1 && (
                    <div className='text-sm text-red-100'>
                      第 {penaltyStatus.violationCount} 次违规触发
                    </div>
                  )}
                </div>

                <div className='flex gap-2 justify-center'>
                  {[...Array(Math.min(penaltyStatus.violationCount, 4))].map(
                    (_, i) => (
                      <m.div
                        key={i}
                        initial={{ opacity: 0, scale: 0 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ delay: i * 0.1, type: 'spring' }}
                        className='text-3xl'
                      >
                        📜
                      </m.div>
                    ),
                  )}
                </div>

                <div className='text-sm text-red-100 text-center'>
                  律师函出现概率大幅增加！
                  <br />
                  请谨慎游戏，等待惩罚结束
                </div>
              </div>
            </div>
          </m.div>
        )}
      </AnimatePresence>

      <SlotJackpotToast
        visible={showJackpotDouble}
        toastKey='jackpot-double'
        emoji='🎯'
        title='侯总祝福！奖池翻倍！'
        amountText={`+${formatCoins(jackpotDoubleAmount)}`}
        variant='double'
      />

      <SlotMediaModal
        visible={showHouZongVideo}
        modalKey='houzong-video'
        onClose={onCloseHouZongVideo}
        title='🎯 侯总降临！奖池翻倍！'
        footerTitle='恭喜触发侯总特殊奖励！'
        footerSubtitle='奖池已翻倍，奖励已翻倍！继续游戏赢取更多金币！'
        borderClass='border-yellow-500'
        titleClass='text-yellow-400'
        closeBtnClass='bg-red-600 hover:bg-red-500'
        footerBgClass='bg-gradient-to-r from-yellow-600 to-yellow-500'
        footerSubtitleClass='text-yellow-100'
        initialRotate={-10}
      >
        <video
          autoPlay
          playsInline
          controls
          className='max-w-full max-h-[70vh]'
          style={{ maxHeight: '70vh' }}
        >
          <source src={HOUZONG_VIDEO_PATH} type='video/mp4' />
          您的浏览器不支持视频播放
        </video>
      </SlotMediaModal>

      <SlotMediaModal
        visible={showLawyerGif}
        modalKey='lawyer-gif'
        onClose={onCloseLawyerGif}
        title='⚖️ 三张律师函！奖池减少！'
        footerTitle='哎呀！触发律师函惩罚！'
        footerSubtitle='累积大奖已被减少，下次好运！'
        borderClass='border-red-500'
        titleClass='text-red-400'
        closeBtnClass='bg-red-600 hover:bg-red-500'
        footerBgClass='bg-gradient-to-r from-red-600 to-red-500'
        footerSubtitleClass='text-red-100'
      >
        <img
          src='/slot-symbols/gifs/regret.gif'
          alt='律师函警告'
          className='max-w-full max-h-[70vh]'
          style={{ maxHeight: '70vh' }}
        />
      </SlotMediaModal>

      <SlotMediaModal
        visible={showMiCarGif}
        modalKey='mi-car-gif'
        onClose={onCloseMiCarGif}
        title='🚗 三张小米汽车！奖池减少！'
        footerTitle='哎呀！触发小米汽车惩罚！'
        footerSubtitle='累积大奖已被减少，下次好运！'
        borderClass='border-orange-500'
        titleClass='text-orange-400'
        closeBtnClass='bg-orange-600 hover:bg-orange-500'
        footerBgClass='bg-gradient-to-r from-orange-600 to-orange-500'
        footerSubtitleClass='text-orange-100'
      >
        <img
          src='/slot-symbols/mi/小米弹窗.png'
          alt='小米汽车警告'
          className='max-w-full max-h-[70vh]'
          style={{ maxHeight: '70vh' }}
        />
      </SlotMediaModal>

      <SlotMediaModal
        visible={showTwoPunishmentGif}
        modalKey='two-punishment-gif'
        onClose={onCloseTwoPunishmentGif}
        title='⚠️ 两张惩罚牌！小心谨慎！'
        footerTitle='警告！出现两张惩罚牌！'
        footerSubtitle='请谨慎游戏，避免更多惩罚！'
        borderClass='border-purple-500'
        titleClass='text-purple-400'
        closeBtnClass='bg-purple-600 hover:bg-purple-500'
        footerBgClass='bg-gradient-to-r from-purple-600 to-purple-500'
        footerSubtitleClass='text-purple-100'
      >
        <img
          src='/slot-symbols/mi/小米弹窗2.png'
          alt='两张惩罚牌警告'
          className='max-w-full max-h-[70vh]'
          style={{ maxHeight: '70vh' }}
        />
      </SlotMediaModal>

      <SlotMediaModal
        visible={showLegalDepartmentGif}
        modalKey='legal-department-gif'
        onClose={onCloseLegalDepartmentGif}
        title='⚠️ 法务部出动！'
        footerTitle='警告！法务部出动！'
        footerSubtitle='请谨言慎行，避免更多惩罚！'
        borderClass='border-red-700'
        titleClass='text-red-500'
        closeBtnClass='bg-red-700 hover:bg-red-600'
        footerBgClass='bg-gradient-to-r from-red-700 to-red-600'
        footerSubtitleClass='text-red-100'
      >
        <img
          src='/slot-symbols/mi/法务部出动.png'
          alt='法务部出动警告'
          className='max-w-full max-h-[70vh]'
          style={{ maxHeight: '70vh' }}
        />
      </SlotMediaModal>

      {/* 超级惩罚模式弹窗 */}
      <AnimatePresence>
        {showSuperPenaltyMode && (
          <m.div
            key='super-penalty-mode'
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className='fixed inset-0 bg-black/95 flex items-center justify-center z-50 overflow-hidden'
          >
            {/* 全屏飘动的律师函动画（使用视口相对单位，避免渲染期读 window 尺寸） */}
            {LAWYER_LETTER_PARTICLES.map((particle, i) => (
              <m.div
                key={`lawyer-${i}`}
                className='absolute top-0 pointer-events-none'
                style={{ left: `${particle.initialXPercent}%` }}
                initial={{
                  y: -100,
                  rotate: particle.initialRotate,
                  scale: particle.scale,
                  x: 0,
                }}
                animate={{
                  y: '110vh',
                  rotate: particle.targetRotate,
                  x: `${particle.targetXOffsetVw}vw`,
                }}
                transition={{
                  duration: particle.duration,
                  repeat: 3,
                  delay: particle.delay,
                  ease: 'linear',
                }}
              >
                <img
                  src='/slot-symbols/lsh.png'
                  alt='律师函'
                  className='w-12 h-12 md:w-16 md:h-16 opacity-60'
                />
              </m.div>
            ))}

            {/* 惩罚恶魔动画 */}
            <m.div
              className='absolute inset-0 flex items-center justify-center pointer-events-none'
              initial={{ scale: 0, rotate: 0 }}
              animate={{ scale: [0, 1.2, 1], rotate: [0, 10, -10, 0] }}
              transition={{ duration: 1, repeat: 2, repeatType: 'reverse' }}
            >
              <m.div
                animate={{ scale: [1, 1.1, 1] }}
                transition={{ duration: 2, repeat: 4 }}
                className='text-6xl md:text-8xl'
              >
                😈
              </m.div>
            </m.div>

            {/* 主要弹窗内容 */}
            <m.div
              initial={{ scale: 0.1, rotate: 180 }}
              animate={{ scale: 1, rotate: 0 }}
              exit={{ scale: 0.1, rotate: -180 }}
              className='relative bg-gradient-to-b from-red-900 via-black to-red-900 rounded-3xl overflow-hidden shadow-2xl border-8 border-red-600'
              style={{ maxWidth: '95vw', maxHeight: '95vh', zIndex: 10 }}
            >
              <div className='relative p-8 md:p-12'>
                <div className='absolute inset-0 opacity-20'>
                  {[...Array(3)].map((_, i) => (
                    <m.div
                      key={`flame-${i}`}
                      className='absolute bg-gradient-to-t from-red-600 to-orange-400 rounded-full blur-xl'
                      style={{
                        left: `${30 + i * 25}%`,
                        bottom: 0,
                        width: '50px',
                        height: '80px',
                      }}
                      animate={{
                        scaleY: [1, 1.5, 1],
                        opacity: [0.2, 0.5, 0.2],
                      }}
                      transition={{
                        duration: 1.5 + i * 0.3,
                        repeat: 5,
                        delay: i * 0.2,
                      }}
                    />
                  ))}
                </div>

                <m.div
                  initial={{ y: -50, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ delay: 0.3 }}
                  className='relative text-center mb-6'
                >
                  <m.h1
                    animate={{ scale: [1, 1.04, 1], opacity: [0.85, 1, 0.85] }}
                    transition={{ duration: 1, repeat: 6 }}
                    className='text-4xl md:text-6xl font-black text-red-500 mb-4 drop-shadow-[0_0_20px_rgba(255,0,0,0.85)]'
                  >
                    ⚠️ 超级惩罚！！！ ⚠️
                  </m.h1>
                  <m.div
                    animate={{ scale: [1, 1.05, 1] }}
                    transition={{ duration: 0.5, repeat: 8 }}
                    className='text-2xl md:text-3xl font-bold text-orange-400'
                  >
                    雷总憔悴，小米报案！！
                  </m.div>
                </m.div>

                <m.div
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ delay: 0.6 }}
                  className='relative bg-black/60 rounded-2xl p-6 mb-6 border-4 border-red-500'
                >
                  <div className='text-center space-y-4'>
                    <m.div
                      animate={{ x: [-10, 10, -10] }}
                      transition={{ duration: 0.5, repeat: 8 }}
                      className='text-xl md:text-2xl font-bold text-red-300'
                    >
                      💣 20倍投注扣除 💣
                    </m.div>
                    <m.div
                      animate={{ opacity: [0.5, 1, 0.5] }}
                      transition={{ duration: 1, repeat: 6 }}
                      className='text-lg md:text-xl text-orange-300'
                    >
                      累积大奖池已清空！！！
                    </m.div>
                    <div className='text-red-400 font-bold text-lg'>
                      惩罚金额: -{(bet * multiplier * 20).toLocaleString()} 金币
                    </div>
                  </div>
                </m.div>

                <m.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 1 }}
                  className='relative text-center'
                >
                  <m.div
                    animate={{
                      scale: [1, 1.1, 1],
                      rotate: [-2, 2, -2],
                    }}
                    transition={{ duration: 0.3, repeat: 10 }}
                    className='text-3xl md:text-4xl font-black text-red-600'
                  >
                    哈哈哈哈！！！
                  </m.div>
                  <div className='text-red-400 text-lg mt-2'>
                    这就是超级惩罚的威力！！！
                  </div>
                </m.div>

                <m.button
                  type='button'
                  aria-label='关闭超级惩罚弹窗'
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: 1.5 }}
                  onClick={onCloseSuperPenaltyMode}
                  className='absolute top-4 right-4 bg-red-700 hover:bg-red-600 text-white rounded-full p-3 transition-all transform hover:scale-110 z-20'
                >
                  <X className='w-8 h-8' />
                </m.button>
              </div>

              <div className='bg-gradient-to-r from-red-800 via-orange-700 to-red-800 p-4 text-center'>
                <m.div
                  animate={{ y: [0, -5, 0] }}
                  transition={{ duration: 1, repeat: 6 }}
                  className='text-xl font-bold text-white'
                >
                  ⚖️ 法务部全面出击 ⚖️
                </m.div>
                <div className='text-red-100 text-sm mt-1'>
                  小米法务部已全面出动，请立即停止违法行为！
                </div>
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
}
