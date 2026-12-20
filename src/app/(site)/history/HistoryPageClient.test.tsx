import { within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

import HistoryPage from './HistoryPageClient';

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

test('历史页首屏根据服务端登录态展示登录提示', () => {
  const container = document.createElement('div');
  container.innerHTML = renderToString(<HistoryPage initialLoggedIn />);
  expect(
    within(container).queryByRole('button', { name: '立即登录' }),
  ).toBeNull();
  expect(
    within(container).queryByRole('button', { name: '观看历史' }),
  ).not.toBeNull();

  container.innerHTML = renderToString(<HistoryPage initialLoggedIn={false} />);
  expect(
    within(container).queryByRole('button', { name: '立即登录' }),
  ).not.toBeNull();
});
