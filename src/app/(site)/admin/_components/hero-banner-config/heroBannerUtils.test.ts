import type { HeroBannerItem } from '@/lib/admin.types';

import {
  computeActiveBannerSlots,
  inferBadgeFromTypeName,
  itemToForm,
  parseQuickSearchCandidates,
} from './heroBannerUtils';

describe('heroBannerUtils', () => {
  test('itemToForm normalizes optional fields cleanly', () => {
    const item: HeroBannerItem = {
      id: 'b1',
      title: '庆余年',
      doubanId: 35725869,
    };
    expect(itemToForm(item)).toEqual({
      title: '庆余年',
      badgeLabel: '',
      year: '',
      rate: '',
      backdrop: '',
      poster: '',
      doubanId: '35725869',
      overview: '',
      href: '',
    });
  });

  test('inferBadgeFromTypeName maps common categories and truncates fallback', () => {
    expect(inferBadgeFromTypeName('国产连续剧')).toBe('剧集');
    expect(inferBadgeFromTypeName('真人秀综艺')).toBe('综艺');
    expect(inferBadgeFromTypeName('日本动画')).toBe('动漫');
    expect(inferBadgeFromTypeName('科幻电影')).toBe('电影');
    expect(inferBadgeFromTypeName('超长未知自定义分类名称')).toBe(
      '超长未知自定义分',
    );
  });

  test('computeActiveBannerSlots skips disabled items with 1-based numbering', () => {
    const banners: HeroBannerItem[] = [
      { id: '1', title: 'A' },
      { id: '2', title: 'B', disabled: true },
      { id: '3', title: 'C' },
    ];
    const slots = computeActiveBannerSlots(banners);
    expect(slots.get('1')).toBe(1);
    expect(slots.has('2')).toBe(false);
    expect(slots.get('3')).toBe(2);
  });

  test('parseQuickSearchCandidates deduplicates, strips HTML, and filters unknown year', () => {
    const candidates = parseQuickSearchCandidates(
      [
        {
          title: ' 庆余年 ',
          year: '2024',
          poster: ' https://img/1.jpg ',
          type_name: '国产剧',
          desc: '<p>简介内容</p>',
          douban_id: 123,
        },
        {
          title: '庆余年',
          year: '2024',
          poster: 'https://img/dup.jpg',
        },
        {
          title: '无年份片',
          year: 'unknown',
          douban_id: 0,
        },
        {
          title: '  ',
        },
      ],
      8,
    );

    expect(candidates).toEqual([
      {
        title: '庆余年',
        year: '2024',
        poster: 'https://img/1.jpg',
        typeName: '国产剧',
        desc: '简介内容',
        doubanId: 123,
      },
      {
        title: '无年份片',
        year: '',
        poster: '',
        typeName: '',
        desc: '',
        doubanId: undefined,
      },
    ]);
  });
});
