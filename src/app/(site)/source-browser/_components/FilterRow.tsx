/**
 * 爱奇艺片库式筛选行：灰色行标签 + 纯文字页签，选中态为淡绿胶囊
 * （参考 iqiyi.com/list/all 片库筛选条实测样式：h28、r-full、bg 绿 10% tint）
 */
import type { ReactNode } from 'react';

export function FilterRow({
  label,
  right,
  children,
}: {
  label?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className='flex items-start gap-1.5'>
      {label && (
        <span className='shrink-0 select-none py-1 text-sm text-[#868c96] dark:text-white/40'>
          {label}
        </span>
      )}
      <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1.5'>
        {children}
      </div>
      {right && <div className='shrink-0'>{right}</div>}
    </div>
  );
}

export function FilterTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1 text-sm transition-colors ${
        active
          ? 'bg-[#009940]/10 text-[#009940] dark:bg-[#00d157]/10 dark:text-[#00d157]'
          : 'text-[#5c626c] hover:text-[#111214] dark:text-white/60 dark:hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}
