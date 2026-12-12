import {
  type GuestHomeCategoryRow,
  mergeSourceVideoItemsByLatest,
  pickGuestHomeRowCategoryGroups,
  selectGuestHeroCandidates,
  sortSourceVideoItemsByLatest,
  type SourceCategoryItem,
  type SourceVideoItem,
} from './source-browser-shared';

describe('pickGuestHomeRowCategoryGroups 访客首页分区组挑选', () => {
  const categories: SourceCategoryItem[] = [
    { type_id: 1, type_name: '电影' },
    { type_id: 2, type_name: '连续剧' },
    { type_id: 3, type_name: '综艺' },
    { type_id: 4, type_name: '动漫' },
    { type_id: 5, type_name: '音乐' },
    { type_id: 6, type_name: '短剧' },
    { type_id: 7, type_name: '纪录片' },
  ];

  it('按组定义优先命中电影/剧集/综艺/动漫/短剧分区，组名取组定义主词', () => {
    const groups = pickGuestHomeRowCategoryGroups(categories, 5);
    expect(groups.map((g) => g.typeName)).toEqual([
      '电影',
      '连续剧',
      '综艺',
      '动漫',
      '短剧',
    ]);
    // 每组首个候选即主分类（组代表）
    expect(groups[0].candidates[0]).toEqual({ type_id: 1, type_name: '电影' });
  });

  it('主分类缺失时按词序由子分类替补（电影组命中动作片/喜剧片）', () => {
    const groups = pickGuestHomeRowCategoryGroups(
      [
        { type_id: 10, type_name: '动作片' },
        { type_id: 11, type_name: '喜剧片' },
        { type_id: 12, type_name: '大陆综艺' },
      ],
      5,
    );
    expect(groups.map((g) => g.typeName)).toEqual(['电影', '综艺']);
    expect(groups[0].candidates.map((c) => c.type_name)).toEqual([
      '动作片',
      '喜剧片',
    ]);
    // 综艺组：主词「综艺」未命中，「大陆综艺」子串命中为唯一候选
    expect(groups[1].candidates.map((c) => c.type_name)).toEqual(['大陆综艺']);
  });

  it('精确同名优先于子串包含，且「动漫电影」只进一个组', () => {
    const groups = pickGuestHomeRowCategoryGroups(
      [
        { type_id: 1, type_name: '国产动漫' },
        { type_id: 2, type_name: '动漫电影' },
        { type_id: 3, type_name: '电影' },
        { type_id: 4, type_name: '动漫' },
      ],
      5,
    );
    // 电影组：精确「电影」作代表，子串「动漫电影」作替补
    const movie = groups.find((g) => g.typeName === '电影');
    expect(movie?.candidates.map((c) => c.type_name)).toEqual([
      '电影',
      '动漫电影',
    ]);
    // 动漫组不再重复占用「动漫电影」（已被电影组消费），代表为「动漫」
    const anime = groups.find((g) => g.typeName === '动漫');
    expect(anime?.candidates.map((c) => c.type_name)).toEqual([
      '动漫',
      '国产动漫',
    ]);
    expect(groups.map((g) => g.typeName)).toEqual(['电影', '动漫']);
  });

  it('每组候选不超过 3 个', () => {
    const groups = pickGuestHomeRowCategoryGroups(
      Array.from({ length: 8 }).map((_, i) => ({
        type_id: i + 1,
        type_name: `动作片${i === 0 ? '' : i + 1}`,
      })),
      5,
    );
    expect(groups[0].candidates).toHaveLength(3);
  });

  it('空分类返回空数组', () => {
    expect(pickGuestHomeRowCategoryGroups([], 5)).toEqual([]);
  });

  it('未命中任何组的分类（如音乐）不产生分区组', () => {
    const groups = pickGuestHomeRowCategoryGroups(
      [
        { type_id: 1, type_name: '音乐' },
        { type_id: 2, type_name: '体育' },
        { type_id: 3, type_name: '足球' },
      ],
      5,
    );
    expect(groups).toEqual([]);
  });
});

describe('sortSourceVideoItemsByLatest 最新更新排序', () => {
  const item = (id: string, updatedAt?: string): SourceVideoItem => ({
    id,
    title: `影片${id}`,
    poster: '',
    year: '2026',
    type_name: '电影',
    remarks: '',
    ...(updatedAt ? { updatedAt } : {}),
  });

  it('同一分区跨源合并片名异写，未知年份取更新项，不覆盖其他年份', () => {
    const original = { ...item('a'), title: '片名 ABC', year: '' };
    const newer = {
      ...item('b', '2026-11-28 10:00:00'),
      title: '片名abc',
      year: 'Unknown',
    };
    const remake = { ...item('c'), title: '片名abc' };
    expect(
      mergeSourceVideoItemsByLatest([[original], [newer, remake]]),
    ).toEqual([newer, remake]);
  });

  it('按 updatedAt 降序排列', () => {
    const sorted = sortSourceVideoItemsByLatest([
      item('a', '2026-11-01 10:00:00'),
      item('b', '2026-11-28 10:00:00'),
      item('c', '2026-11-15 10:00:00'),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('缺失 updatedAt 的条目按原顺序排在末尾', () => {
    const sorted = sortSourceVideoItemsByLatest([
      item('x'),
      item('a', '2026-11-01 10:00:00'),
      item('y'),
      item('b', '2026-11-28 10:00:00'),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(['b', 'a', 'x', 'y']);
  });

  it('无法解析的时间视为缺失', () => {
    const sorted = sortSourceVideoItemsByLatest([
      item('bad', 'not-a-date'),
      item('a', '2026-11-01 10:00:00'),
    ]);
    expect(sorted.map((i) => i.id)).toEqual(['a', 'bad']);
  });

  it('全量缺失时保持上游默认序', () => {
    const list = [item('x'), item('a'), item('y')];
    expect(sortSourceVideoItemsByLatest(list)).toEqual(list);
  });
});

describe('selectGuestHeroCandidates 访客首页 Banner 候选配比', () => {
  const makeRow = (
    typeName: string,
    count: number,
    withBackdropIndices: number[] = [],
  ): GuestHomeCategoryRow => ({
    typeId: typeName,
    typeName,
    items: Array.from({ length: count }).map((_, i) => ({
      id: `${typeName}-${i + 1}`,
      title: `${typeName}${i + 1}`,
      poster: `https://img/${typeName}-${i + 1}.jpg`,
      type_name: typeName,
      remarks: '',
      year: '2026',
      heroBackdrop: withBackdropIndices.includes(i)
        ? `https://img/bg-${typeName}-${i + 1}.jpg`
        : undefined,
    })),
  });

  it('正确识别「连续剧」与「综艺」分区，8 帧主槽位以剧集/综艺为主且电影最多 2 帧', () => {
    // 故意把电影放第 1 行、短剧/动漫放前面、连续剧与综艺放靠后，验证不依赖原始行序
    const rows = [
      makeRow('电影', 10),
      makeRow('短剧', 10),
      makeRow('动漫', 10),
      makeRow('连续剧', 10),
      makeRow('综艺', 10),
    ];

    const top8 = selectGuestHeroCandidates(rows, { limit: 8 });
    expect(top8.map((c) => c.item.title)).toEqual([
      '连续剧1',
      '综艺1',
      '连续剧2',
      '电影1',
      '综艺2',
      '连续剧3',
      '综艺3',
      '电影2',
    ]);
  });

  it('prioritizeBackdrop 开启时各品类桶内优先排已预热清晰横图的影片', () => {
    const rows = [
      makeRow('电影', 5, [3]),
      makeRow('连续剧', 5, [2, 4]),
      makeRow('综艺', 5, [1]),
    ];

    const picked = selectGuestHeroCandidates(rows, {
      limit: 6,
      prioritizeBackdrop: true,
    });
    expect(picked.map((c) => c.item.title)).toEqual([
      '连续剧3',
      '综艺2',
      '连续剧5',
      '电影4',
      '综艺1',
      '连续剧1',
    ]);
  });
});
