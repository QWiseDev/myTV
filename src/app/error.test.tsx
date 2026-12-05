import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import AppError, { isChunkLoadLikeError } from './error';

describe('AppError boundary', () => {
  beforeEach(() => {
    sessionStorage.clear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('recognizes ChunkLoadError and dynamic import failures', () => {
    const chunkErr = new Error('Loading chunk 1234 failed.');
    chunkErr.name = 'ChunkLoadError';
    expect(isChunkLoadLikeError(chunkErr)).toBe(true);
    expect(
      isChunkLoadLikeError(
        new Error('Failed to fetch dynamically imported module: /x.js'),
      ),
    ).toBe(true);
    expect(isChunkLoadLikeError(new TypeError('cannot read property'))).toBe(
      false,
    );
  });

  it('renders readable error details and wires reset button for normal errors', () => {
    const reset = jest.fn();
    render(<AppError error={new TypeError('boom detail')} reset={reset} />);

    expect(screen.getByText('页面加载遇到异常')).toBeInTheDocument();
    expect(screen.getByText('TypeError: boom detail')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('records cooldown timestamp on ChunkLoadError and does not loop within cooldown', () => {
    const chunkErr = new Error('Loading chunk 8621 failed');
    chunkErr.name = 'ChunkLoadError';

    const { rerender } = render(
      <AppError error={chunkErr} reset={jest.fn()} />,
    );
    const firstStamp = sessionStorage.getItem('klmtv_chunk_error_reload_at');
    expect(firstStamp).toBeTruthy();

    // 冷却期内再次渲染不再覆盖时间戳（防止死循环刷新）
    rerender(<AppError error={chunkErr} reset={jest.fn()} />);
    expect(sessionStorage.getItem('klmtv_chunk_error_reload_at')).toBe(
      firstStamp,
    );
  });
});
