import { LucideIcon } from 'lucide-react';

interface SectionTitleProps {
  title: string;
  /** 兼容历史调用方签名；爱奇艺式纯文字标题已不渲染图标 */
  icon?: LucideIcon;
}

/**
 * 首页板块标题 - 对齐爱奇艺：纯文字 20px/medium，无前置图标
 * hover 时品牌绿 + 渐变下划线（保留站内品牌细节）
 */
export default function SectionTitle({ title }: SectionTitleProps) {
  return (
    <div className='relative inline-flex group'>
      <h2 className='text-lg sm:text-xl font-medium tracking-normal text-[#111214] transition-colors duration-300 group-hover:text-[#009940] dark:text-[#f5f7fc] dark:group-hover:text-[#57e07a] font-display'>
        {title}
      </h2>

      {/* 悬浮展开的暖色渐变下划线 */}
      <div className='absolute -bottom-1.5 left-0 h-0.5 w-0 rounded-full bg-gradient-to-r from-[#009940] to-[#00b84d] transition-all duration-500 ease-out group-hover:w-full' />
    </div>
  );
}
