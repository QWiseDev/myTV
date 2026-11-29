/**
 * 布局相关常量配置
 */

/**
 * 桌面端（≥md）让出 SideNav（140px 宽，对齐爱奇艺侧栏）的偏移类名。
 *
 * 「登录且非剧场」的桌面 chrome——Header、PageLayout 内容区、loading 骨架——
 * 都靠它把自身左缘推到侧栏右侧；调整侧栏宽度时只改这一处。
 *
 * 注意：凡 fixed 定位的消费方必须同时保证移动端有 left-0 全宽，
 * 只有 right-0（left 为 auto）会让元素按内容收缩并右锚
 * （曾导致登录态移动端首页 Logo 被推到屏幕中部）。
 */
export const SIDEBAR_OFFSET_CLASS = 'md:left-[140px]';

/**
 * 同一宽度的内容区让位版：用于非 fixed 的 main 等块级容器
 * （Tailwind 只认源码字面量类名，故与 OFFSET 常量并列显式声明）。
 */
export const SIDEBAR_PADDING_CLASS = 'md:pl-[140px]';
