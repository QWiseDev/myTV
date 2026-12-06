import { CATEGORIES } from '../constants';

export interface CategoryTabBarProps {
  selectedCategory: string;
  onSelectCategory: (categoryId: string) => void;
}

/**
 * 短视频顶部栏目 Tab：爱奇艺式横向排布，激活项白字加粗 + 绿色下划线。
 */
export function CategoryTabBar({
  selectedCategory,
  onSelectCategory,
}: CategoryTabBarProps) {
  return (
    <div className='scrollbar-hide flex h-11 shrink-0 items-center gap-1 overflow-x-auto px-3 md:h-12 md:gap-2 md:px-6'>
      {CATEGORIES.map((category) => {
        const isActive = selectedCategory === category.id;
        return (
          <button
            key={category.id}
            onClick={() => onSelectCategory(category.id)}
            className={`relative shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors md:text-[15px] ${
              isActive
                ? 'font-semibold text-white'
                : 'text-white/60 hover:text-white'
            }`}
          >
            {category.name}
            {isActive && (
              <span className='absolute inset-x-3 bottom-0.5 h-0.5 rounded-full bg-[#57e07a]' />
            )}
          </button>
        );
      })}
    </div>
  );
}
