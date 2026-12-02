/** @jest-environment node */
import type { DoubanComment, ReleaseCalendarItem } from '@/lib/types';

import {
  identifyFilms,
  pickCalendarReleases,
  summarizeComments,
  WEEKLY_RELEASE_QUESTION,
} from './page-actions';

const signal = new AbortController().signal;
function reply(rows: unknown[]) {
  return Response.json({
    message: {
      role: 'assistant',
      content: '```json\n' + JSON.stringify(rows) + '\n```',
    },
  });
}
afterEach(() => jest.restoreAllMocks());

test('最多并行核对三个不同候选，只有同名同年份的真实片源能生成播放链接', async () => {
  const candidates = [
    '土拨鼠之日',
    '土拨鼠之日',
    '明日边缘',
    '源代码',
    '忽略',
  ].map((title) => ({ title, year: '1993', reason: '时间循环' }));
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(reply(candidates));
  const pending: Array<() => void> = [];
  fetchMock.mockImplementation(
    (input) =>
      new Promise((resolve) => {
        pending.push(() => {
          const title = new URL(
            String(input),
            'http://localhost',
          ).searchParams.get('q');
          if (title === '源代码') {
            resolve(new Response(null, { status: 503 }));
            return;
          }
          resolve(
            Response.json({
              results: [
                {
                  source: 's',
                  id: 'a&b',
                  title,
                  year: title === '土拨鼠之日' ? '1993' : '2014',
                  episodes: ['episode'],
                },
              ],
            }),
          );
        });
      }),
  );
  const result = identifyFilms('一直活在同一天', signal);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(pending).toHaveLength(3);
  pending.forEach((finish) => finish());
  const rows = await result;
  expect(rows).toHaveLength(3);
  expect(rows[0].links[0].href).toMatch(/^\/play\?source=s&id=a%26b/);
  expect(rows[1].links).toEqual([]);
  expect(rows[2].detail).toContain('暂时无法核对');
  expect(
    fetchMock.mock.calls.filter(([url]) => url === '/api/ai-agent/chat'),
  ).toHaveLength(1);
});

test('摘要只发送原评文本，过滤越界编号和无引用观点', async () => {
  const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
    reply([
      { point: '节奏明快', sources: [1, 1, 99] },
      { point: '无依据', sources: [-1] },
    ]),
  );
  const rows = await summarizeComments(
    [{ content: '节奏不错', username: '不应发送这个昵称' } as DoubanComment],
    'comments',
    signal,
  );
  expect(rows).toEqual([
    { title: '节奏明快', links: [{ label: '原评 1', href: '#comments-1' }] },
  ]);
  const body = String(fetchMock.mock.calls[0][1]?.body);
  expect(body).toContain('节奏不错');
  expect(body).not.toContain('不应发送这个昵称');
});

test('自然周在周日结束，忽略虚构条目和虚构简介，并保留自定义跨周查询', async () => {
  const items = [
    { title: '本周末', date: '2026-12-06' },
    { title: '下周一', date: '2026-12-07' },
  ].map(
    ({ title, date }) =>
      ({
        title,
        releaseDate: date,
        region: '大陆',
        genre: '悬疑',
        description: '小城旧案重启。',
      }) as ReleaseCalendarItem,
  );
  const fetchMock = jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(
      reply([
        { number: 2 },
        { number: 1, title: '捏造', excerpt: '虚构剧情' },
        { number: 1 },
      ]),
    )
    .mockResolvedValueOnce(reply([{ number: 2 }]));
  const rows = await pickCalendarReleases(
    WEEKLY_RELEASE_QUESTION,
    items,
    '2026-12-06',
    signal,
  );
  expect(rows).toEqual([
    {
      title: '2026-12-06 · 本周末',
      detail: '大陆 · 悬疑 · 小城旧案重启。',
      links: [
        {
          label: '站内搜片',
          href: `/search?q=${encodeURIComponent('本周末')}`,
        },
      ],
    },
  ]);
  expect(String(fetchMock.mock.calls[0][1]?.body)).not.toContain('下周一');
  const next = await pickCalendarReleases(
    '这周以后有哪些悬疑片？',
    items,
    '2026-12-06',
    signal,
  );
  expect(next[0].title).toContain('下周一');
  expect(
    await pickCalendarReleases(
      WEEKLY_RELEASE_QUESTION,
      items.slice(1),
      '2026-12-06',
      signal,
    ),
  ).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
