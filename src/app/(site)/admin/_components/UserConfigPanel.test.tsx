import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { AdminConfig } from '@/lib/admin.types';

import UserConfigPanel from './UserConfigPanel';

const config: AdminConfig = {
  ConfigFile: '',
  ConfigSubscribtion: { URL: '', AutoUpdate: false, LastCheck: '' },
  SiteConfig: {} as AdminConfig['SiteConfig'],
  CustomCategories: [],
  UserConfig: {
    Users: [],
    Tags: [{ name: '测试组', enabledApis: ['disabled'] }],
  },
  SourceConfig: [
    { key: 'active', name: '启用源', api: '', from: 'config' },
    {
      key: 'disabled',
      name: '禁用源',
      api: '',
      from: 'custom',
      disabled: true,
    },
  ],
};

beforeEach(() => {
  render(
    <UserConfigPanel config={config} role='admin' refreshConfig={jest.fn()} />,
  );
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('添加用户组时只列出启用源，全选同时勾选特殊功能', () => {
  fireEvent.click(screen.getByRole('button', { name: '添加用户组' }));

  expect(screen.queryByText('禁用源')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '全选' }));
  expect(screen.getByRole('checkbox', { name: '启用源' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: /AI推荐功能/ })).toBeChecked();
  expect(
    screen.getByRole('checkbox', { name: /YouTube搜索功能/ }),
  ).toBeChecked();
});

it('编辑时隐藏已分配的禁用源，直接保存保留原组限制', async () => {
  const save = jest.spyOn(global, 'fetch').mockResolvedValue(new Response());
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));

  expect(screen.queryByText('禁用源')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存修改' }));

  await waitFor(() => {
    expect(screen.queryByText('编辑用户组 - 测试组')).not.toBeInTheDocument();
  });
  expect(save).toHaveBeenCalledWith(
    '/api/admin/user',
    expect.objectContaining({
      body: JSON.stringify({
        action: 'userGroup',
        groupAction: 'edit',
        groupName: '测试组',
        enabledApis: ['disabled'],
      }),
    }),
  );
});

it('添加用户失败时保留表单与输入内容而不静默清空', async () => {
  jest.spyOn(global, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ error: '用户名已存在' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

  fireEvent.click(screen.getByRole('button', { name: '添加用户' }));
  const usernameInput = screen.getByPlaceholderText('用户名');
  const passwordInput = screen.getByPlaceholderText('密码');
  fireEvent.change(usernameInput, { target: { value: 'alice' } });
  fireEvent.change(passwordInput, { target: { value: 'pass123456' } });
  fireEvent.click(screen.getByRole('button', { name: '添加' }));

  expect(await screen.findByText('用户名已存在')).toBeInTheDocument();
  expect(screen.getByPlaceholderText('用户名')).toHaveValue('alice');
  expect(screen.getByPlaceholderText('密码')).toHaveValue('pass123456');
});
