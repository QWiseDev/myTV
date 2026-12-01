import { fireEvent, render, screen } from '@testing-library/react';

import AnnouncementModal from './AnnouncementModal';

it('opens in the browser modal layer, acknowledges Escape and restores focus', () => {
  // jsdom 尚未实现原生对话框；showModal 是浏览器隔离背景点击和 Tab 的入口。
  const showModal = jest.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  const close = jest.fn(function (this: HTMLDialogElement) {
    this.open = false;
  });
  Object.assign(HTMLDialogElement.prototype, { showModal, close });
  try {
    const onClose = jest.fn();
    const page = (isOpen: boolean) => (
      <>
        <button>桌面侧栏入口</button>
        <AnnouncementModal
          announcement='站点公告'
          isOpen={isOpen}
          onClose={onClose}
        />
        <button>移动底栏入口</button>
      </>
    );
    const { rerender } = render(page(false));
    const previous = screen.getByRole('button', { name: '桌面侧栏入口' });
    previous.focus();
    rerender(page(true));
    const dialog = screen.getByRole('dialog', { name: '提示' });
    expect(showModal.mock.instances).toEqual([dialog]);
    screen.getByRole('button', { name: '我知道了' }).focus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledWith('站点公告');
    rerender(page(false));
    expect(close).toHaveBeenCalledTimes(1);
    expect(previous).toHaveFocus();
  } finally {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
});
