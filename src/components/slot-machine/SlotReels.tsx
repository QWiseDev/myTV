'use client';

/* eslint-disable @next/next/no-img-element */

/**
 * 老虎机 4 转轴渲染：滚动帧动画完全封闭在 DOM ref 内，避免父组件高频重渲染。
 */

import { useEffect, useRef } from 'react';

import type { SlotSymbol } from '@/lib/slot-machine-utils';
import { getSymbolById } from '@/lib/slot-machine-utils';

interface SlotReelsProps {
  reels: SlotSymbol[];
  spinning: boolean[];
  randomSymbolSequences: string[][];
}

const REEL_CYCLE_PX = 30 * 80;
const FRAME_INTERVAL_MS = 33;
const STEP_PX = 20;

export function SlotReels({
  reels,
  spinning,
  randomSymbolSequences,
}: SlotReelsProps) {
  const trackRefs = useRef<Array<HTMLDivElement | null>>([]);
  const offsetsRef = useRef<number[]>([0, 0, 0, 0]);

  useEffect(() => {
    const anySpinning = spinning.some(Boolean);
    spinning.forEach((isSpinning, index) => {
      const el = trackRefs.current[index];
      if (!el) return;
      if (!isSpinning) {
        el.style.transform = 'translateZ(0) translateY(0)';
      } else {
        el.style.transform = `translateZ(0) translateY(${-offsetsRef.current[index]}px)`;
      }
    });

    if (!anySpinning) return;

    let frameId = 0;
    let lastTime = 0;

    const animate = (currentTime: number) => {
      if (lastTime === 0) lastTime = currentTime;
      if (currentTime - lastTime >= FRAME_INTERVAL_MS) {
        for (let i = 0; i < spinning.length; i += 1) {
          if (!spinning[i]) continue;
          const nextOffset = (offsetsRef.current[i] + STEP_PX) % REEL_CYCLE_PX;
          offsetsRef.current[i] = nextOffset;
          const el = trackRefs.current[i];
          if (el) {
            el.style.transform = `translateZ(0) translateY(${-nextOffset}px)`;
          }
        }
        lastTime = currentTime;
      }
      frameId = requestAnimationFrame(animate);
    };

    frameId = requestAnimationFrame(animate);
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [spinning]);

  return (
    <div className='flex justify-center gap-2 mb-4'>
      {reels.map((symbol, index) => (
        <div
          key={index}
          className='slot-reel-container relative w-20 h-20 border-4 border-yellow-500 rounded-lg overflow-hidden bg-gradient-to-b from-blue-900 to-purple-900 shadow-2xl'
          style={{
            boxShadow:
              'rgba(251, 191, 36, 0.6) 0px 0px 20px, rgba(0, 0, 0, 0.5) 0px 0px 20px inset',
          }}
        >
          <div
            className='slot-reel relative h-full w-full overflow-hidden'
            style={{
              transform: 'translateZ(0)',
              backfaceVisibility: 'hidden',
              perspective: '1000px',
            }}
          >
            <div
              ref={(el) => {
                trackRefs.current[index] = el;
              }}
              className='slot-symbols relative w-full flex flex-col'
              style={{
                willChange: 'transform',
                transform: 'translateZ(0) translateY(0)',
                backfaceVisibility: 'hidden',
                transition: spinning[index]
                  ? 'none'
                  : 'transform 0.6s cubic-bezier(0.25, 0.46, 0.45, 0.94)',
              }}
            >
              {/* 老虎机滚动效果 - 使用预生成的随机序列 */}
              {spinning[index] && randomSymbolSequences[index] ? (
                randomSymbolSequences[index].map((symbolId, i) => {
                  const sequenceSymbol = getSymbolById(symbolId);
                  return (
                    <div
                      key={i}
                      className='slot-symbol w-full h-20 flex items-center justify-center p-2 flex-shrink-0'
                      style={{
                        contain: 'layout style paint',
                      }}
                    >
                      <img
                        src={sequenceSymbol.image}
                        alt={sequenceSymbol.name}
                        className='max-w-full max-h-full object-contain'
                        style={{
                          filter: 'drop-shadow(rgba(0, 0, 0, 0.4) 0px 4px 8px)',
                          imageRendering: 'crisp-edges',
                          transform: 'translateZ(0)',
                          willChange: 'transform',
                        }}
                        loading='eager'
                      />
                    </div>
                  );
                })
              ) : (
                // 停止时只显示当前符号
                <div className='slot-symbol w-full h-20 flex items-center justify-center p-2 flex-shrink-0'>
                  <img
                    src={symbol.image}
                    alt={symbol.name}
                    className='max-w-full max-h-full object-contain'
                    style={{
                      filter: 'drop-shadow(rgba(0, 0, 0, 0.4) 0px 4px 8px)',
                      imageRendering: 'crisp-edges',
                      transform: 'translateZ(0)',
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          {/* 旋转时的边框动画 */}
          {spinning[index] && (
            <div
              className='absolute inset-0 border-4 border-yellow-400 rounded-lg pointer-events-none animate-pulse'
              style={{
                boxShadow: 'rgba(251, 191, 36, 0.8) 0px 0px 20px inset',
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}
