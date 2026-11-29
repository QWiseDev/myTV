'use client';

import React from 'react';

interface AnimatedCardGridProps {
  children: React.ReactNode;
  className?: string;
  /** 仅对前 N 张做入场动画，降低长列表主线程压力 */
  maxAnimatedItems?: number;
}

/**
 * 横滑行动画容器：直接透传卡片为 flex 子项，不做逐卡包装 div。
 * 包装 div（auto 宽 shrink-to-fit）会把卡片 lg 起的 calc 百分比宽度
 * 变成「父宽由子内容决定 ↔ 子宽按父百分比」的循环解析，导致卡宽错乱。
 * 入场动画改由 .card-enter-row 的 nth-child 规则直接命中子项（见 globals.css），
 * delay 同样在 CSS 里按序固化（40ms 步进 × 8）。
 */
export default function AnimatedCardGrid({
  children,
  className = '',
}: AnimatedCardGridProps) {
  return (
    // w-full 提供确定性基准：卡片 lg 起按 calc((100%-缝)/列数) 取宽
    <div className={`card-enter-row w-full ${className}`}>{children}</div>
  );
}
