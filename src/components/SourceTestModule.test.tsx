import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import {
  type ApiSite,
  getAllApiSites,
  type SourceTestResult,
  testSource,
} from '@/lib/source-test';

import SourceTestModule from './SourceTestModule';

jest.mock('@/lib/source-test', () => ({
  getAllApiSites: jest.fn(),
  testSource: jest.fn(),
  autoTestVideoPlayback: jest.fn(),
  parseSearchResultsForPlayback: jest.fn(() => []),
}));

const mockGetAllApiSites = getAllApiSites as jest.MockedFunction<
  typeof getAllApiSites
>;
const mockTestSource = testSource as jest.MockedFunction<typeof testSource>;

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const sampleSites: ApiSite[] = [
  { key: 'src-a', name: '源A', api: 'https://a.example/api', disabled: false },
];

function makeSuccessResult(source: string, title: string): SourceTestResult {
  return {
    source,
    sourceName: source,
    status: 'success',
    resultCount: 1,
    responseTime: 120,
    results: [
      {
        source,
        id: `${source}-1`,
        title,
        poster: '',
        episodes: ['https://a.example/1.m3u8'],
        episodes_titles: ['第1集'],
        source_name: '源A',
        year: '2026',
      },
    ],
  };
}

describe('SourceTestModule', () => {
  beforeEach(() => {
    mockGetAllApiSites.mockReset();
    mockTestSource.mockReset();
    mockGetAllApiSites.mockResolvedValue(sampleSites);
    global.fetch = jest.fn() as jest.Mock;
    jest.spyOn(window, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('marks source as error instead of staying testing when single test throws', async () => {
    mockTestSource.mockRejectedValueOnce(new Error('网络炸了'));
    render(<SourceTestModule />);

    const singleBtn = await screen.findByRole('button', { name: '单独测试' });
    fireEvent.click(singleBtn);

    expect(await screen.findByText('网络炸了')).toBeInTheDocument();
    expect(screen.getAllByText('请求失败').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '单独测试' })).not.toBeDisabled();
  });

  test('ignores stale single-test response after test-all starts', async () => {
    const staleSingle = createDeferred<SourceTestResult>();
    const allRun = createDeferred<SourceTestResult>();
    mockTestSource
      .mockReturnValueOnce(staleSingle.promise)
      .mockReturnValueOnce(allRun.promise);

    render(<SourceTestModule />);

    const singleBtn = await screen.findByRole('button', { name: '单独测试' });
    fireEvent.click(singleBtn);
    fireEvent.click(screen.getByRole('button', { name: '测试所有源' }));

    await act(async () => {
      allRun.resolve(makeSuccessResult('src-a', '最新结果'));
    });
    expect((await screen.findAllByText('1 个结果')).length).toBeGreaterThan(0);

    await act(async () => {
      staleSingle.resolve({
        source: 'src-a',
        sourceName: '源A',
        status: 'error',
        error: '旧请求错误',
        results: [],
      });
    });

    expect(screen.queryByText('旧请求错误')).not.toBeInTheDocument();
    expect(screen.getAllByText('1 个结果').length).toBeGreaterThan(0);
  });

  test('deduplicates rapid double clicks on toggleSource', async () => {
    const fetchDeferred = createDeferred<{
      ok: boolean;
      status: number;
      json: () => Promise<unknown>;
    }>();
    (global.fetch as jest.Mock).mockReturnValue(fetchDeferred.promise);

    render(<SourceTestModule />);

    // 取消“仅测试启用源”以便禁用后仍能在列表中看到“启用”按钮
    fireEvent.click(screen.getByLabelText('仅测试启用源'));
    const disableBtn = await screen.findByRole('button', { name: '禁用' });
    fireEvent.click(disableBtn);
    fireEvent.click(disableBtn);

    expect(global.fetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      fetchDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({}),
      });
    });

    expect(
      await screen.findByRole('button', { name: '启用' }),
    ).toBeInTheDocument();
  });

  test('closes results drawer when pressing Escape', async () => {
    mockTestSource.mockResolvedValueOnce(
      makeSuccessResult('src-a', '测试剧集名称'),
    );
    render(<SourceTestModule />);

    const singleBtn = await screen.findByRole('button', { name: '单独测试' });
    fireEvent.click(singleBtn);

    const viewBtn = await screen.findByRole('button', { name: '查看结果' });
    fireEvent.click(viewBtn);

    expect(await screen.findByText('测试剧集名称')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(
      () => {
        expect(screen.queryByText('测试剧集名称')).not.toBeInTheDocument();
      },
      { timeout: 1000 },
    );
  });
});
