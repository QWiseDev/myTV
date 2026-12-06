'use client';

import { useCallback, useMemo, useState } from 'react';

import type { AdminConfig } from '@/lib/admin.types';
import { getAuthInfoFromBrowserCookie } from '@/lib/auth';

import {
  showError,
  showSuccess,
  useAlertModal,
  useLoadingState,
} from '../adminShared';

export interface SelectedUserForApis {
  username: string;
  role: 'user' | 'admin' | 'owner';
  enabledApis?: string[];
  tags?: string[];
}

export interface SelectedUserForGroup {
  username: string;
  role: 'user' | 'admin' | 'owner';
  tags?: string[];
}

export interface DeletingUserGroupState {
  name: string;
  affectedUsers: Array<{
    username: string;
    role: 'user' | 'admin' | 'owner';
  }>;
}

export interface TVBoxTokenUserState {
  username: string;
  tvboxToken?: string;
  tvboxEnabledSources?: string[];
}

export interface EditingUserGroupState {
  name: string;
  enabledApis: string[];
}

interface UseUserConfigActionsParams {
  config: AdminConfig | null;
  role: 'owner' | 'admin' | null;
  refreshConfig: () => Promise<void>;
}

export function useUserConfigActions({
  config,
  role,
  refreshConfig,
}: UseUserConfigActionsParams) {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const { isLoading, withLoading } = useLoadingState();

  // 表单与弹窗开关
  const [showAddUserForm, setShowAddUserForm] = useState(false);
  const [showChangePasswordForm, setShowChangePasswordForm] = useState(false);
  const [showAddUserGroupForm, setShowAddUserGroupForm] = useState(false);
  const [showEditUserGroupForm, setShowEditUserGroupForm] = useState(false);
  const [showConfigureApisModal, setShowConfigureApisModal] = useState(false);
  const [showConfigureUserGroupModal, setShowConfigureUserGroupModal] =
    useState(false);
  const [showBatchUserGroupModal, setShowBatchUserGroupModal] = useState(false);
  const [showDeleteUserGroupModal, setShowDeleteUserGroupModal] =
    useState(false);
  const [showDeleteUserModal, setShowDeleteUserModal] = useState(false);
  const [showTVBoxTokenModal, setShowTVBoxTokenModal] = useState(false);

  // 表单数据
  const [newUser, setNewUser] = useState({
    username: '',
    password: '',
    userGroup: '',
  });
  const [changePasswordUser, setChangePasswordUser] = useState({
    username: '',
    password: '',
  });
  const [newUserGroup, setNewUserGroup] = useState({
    name: '',
    enabledApis: [] as string[],
  });
  const [editingUserGroup, setEditingUserGroup] =
    useState<EditingUserGroupState | null>(null);
  const [selectedUser, setSelectedUser] = useState<SelectedUserForApis | null>(
    null,
  );
  const [selectedApis, setSelectedApis] = useState<string[]>([]);
  const [selectedUserForGroup, setSelectedUserForGroup] =
    useState<SelectedUserForGroup | null>(null);
  const [selectedUserGroups, setSelectedUserGroups] = useState<string[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [selectedUserGroup, setSelectedUserGroup] = useState<string>('');
  const [deletingUserGroup, setDeletingUserGroup] =
    useState<DeletingUserGroupState | null>(null);
  const [deletingUser, setDeletingUser] = useState<string | null>(null);
  const [tvboxTokenUser, setTVBoxTokenUser] =
    useState<TVBoxTokenUserState | null>(null);
  const [selectedTVBoxSources, setSelectedTVBoxSources] = useState<string[]>(
    [],
  );

  // 当前登录用户名
  const currentUsername = getAuthInfoFromBrowserCookie()?.username || null;

  // 获取用户组列表
  const userGroups = config?.UserConfig?.Tags || [];

  // 计算全选状态
  const selectAllUsers = useMemo(() => {
    const selectableUserCount =
      config?.UserConfig?.Users?.filter(
        (user) =>
          role === 'owner' ||
          (role === 'admin' &&
            (user.role === 'user' || user.username === currentUsername)),
      ).length || 0;
    return selectedUsers.size === selectableUserCount && selectedUsers.size > 0;
  }, [selectedUsers.size, config?.UserConfig?.Users, role, currentUsername]);

  // 通用用户请求函数
  const handleUserAction = async (
    action:
      | 'add'
      | 'ban'
      | 'unban'
      | 'setAdmin'
      | 'cancelAdmin'
      | 'changePassword'
      | 'deleteUser',
    targetUsername: string,
    targetPassword?: string,
    userGroup?: string,
  ) => {
    try {
      const res = await fetch('/api/admin/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUsername,
          ...(targetPassword ? { targetPassword } : {}),
          ...(userGroup ? { userGroup } : {}),
          action,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `操作失败: ${res.status}`);
      }

      await refreshConfig();
    } catch (err) {
      showError(err instanceof Error ? err.message : '操作失败', showAlert);
      throw err;
    }
  };

  // 处理用户组相关操作
  const handleUserGroupAction = async (
    action: 'add' | 'edit' | 'delete',
    groupName: string,
    enabledApis?: string[],
  ) => {
    return withLoading(`userGroup_${action}_${groupName}`, async () => {
      try {
        const res = await fetch('/api/admin/user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'userGroup',
            groupAction: action,
            groupName,
            enabledApis,
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `操作失败: ${res.status}`);
        }

        await refreshConfig();

        if (action === 'add') {
          setNewUserGroup({ name: '', enabledApis: [] });
          setShowAddUserGroupForm(false);
        } else if (action === 'edit') {
          setEditingUserGroup(null);
          setShowEditUserGroupForm(false);
        }

        showSuccess(
          action === 'add'
            ? '用户组添加成功'
            : action === 'edit'
              ? '用户组更新成功'
              : '用户组删除成功',
          showAlert,
        );
      } catch (err) {
        showError(err instanceof Error ? err.message : '操作失败', showAlert);
        throw err;
      }
    });
  };

  const handleAddUserGroup = () => {
    if (!newUserGroup.name.trim()) return;
    handleUserGroupAction('add', newUserGroup.name, newUserGroup.enabledApis);
  };

  const handleEditUserGroup = () => {
    if (!editingUserGroup?.name.trim()) return;
    handleUserGroupAction(
      'edit',
      editingUserGroup.name,
      editingUserGroup.enabledApis,
    );
  };

  const handleDeleteUserGroup = (groupName: string) => {
    const affectedUsers =
      config?.UserConfig?.Users?.filter(
        (user) => user.tags && user.tags.includes(groupName),
      ) || [];

    setDeletingUserGroup({
      name: groupName,
      affectedUsers: affectedUsers.map((u) => ({
        username: u.username,
        role: u.role,
      })),
    });
    setShowDeleteUserGroupModal(true);
  };

  const handleConfirmDeleteUserGroup = async () => {
    if (!deletingUserGroup) return;

    try {
      await handleUserGroupAction('delete', deletingUserGroup.name);
      setShowDeleteUserGroupModal(false);
      setDeletingUserGroup(null);
    } catch {
      // 错误处理已在 handleUserGroupAction 中处理
    }
  };

  const handleStartEditUserGroup = (group: EditingUserGroupState) => {
    setEditingUserGroup({ ...group });
    setShowEditUserGroupForm(true);
    setShowAddUserGroupForm(false);
  };

  const handleToggleAddUserGroupForm = () => {
    setShowAddUserGroupForm((prev) => !prev);
    if (showEditUserGroupForm) {
      setShowEditUserGroupForm(false);
      setEditingUserGroup(null);
    }
  };

  // 为用户分配用户组
  const handleAssignUserGroup = async (username: string, groups: string[]) => {
    return withLoading(`assignUserGroup_${username}`, async () => {
      try {
        const res = await fetch('/api/admin/user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUsername: username,
            action: 'updateUserGroups',
            userGroups: groups,
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `操作失败: ${res.status}`);
        }

        await refreshConfig();
        showSuccess('用户组分配成功', showAlert);
      } catch (err) {
        showError(err instanceof Error ? err.message : '操作失败', showAlert);
        throw err;
      }
    });
  };

  const handleBanUser = async (uname: string) => {
    await withLoading(`banUser_${uname}`, async () => {
      try {
        await handleUserAction('ban', uname);
      } catch {
        // 错误处理已在 handleUserAction 中弹窗提示
      }
    });
  };

  const handleUnbanUser = async (uname: string) => {
    await withLoading(`unbanUser_${uname}`, async () => {
      try {
        await handleUserAction('unban', uname);
      } catch {
        // 错误处理已在 handleUserAction 中弹窗提示
      }
    });
  };

  const handleSetAdmin = async (uname: string) => {
    await withLoading(`setAdmin_${uname}`, async () => {
      try {
        await handleUserAction('setAdmin', uname);
      } catch {
        // 错误处理已在 handleUserAction 中弹窗提示
      }
    });
  };

  const handleRemoveAdmin = async (uname: string) => {
    await withLoading(`removeAdmin_${uname}`, async () => {
      try {
        await handleUserAction('cancelAdmin', uname);
      } catch {
        // 错误处理已在 handleUserAction 中弹窗提示
      }
    });
  };

  const handleAddUser = async () => {
    if (!newUser.username || !newUser.password) return;
    await withLoading('addUser', async () => {
      try {
        await handleUserAction(
          'add',
          newUser.username,
          newUser.password,
          newUser.userGroup,
        );
        setNewUser({ username: '', password: '', userGroup: '' });
        setShowAddUserForm(false);
      } catch {
        // 失败时保留表单内容与弹窗状态，错误已由 handleUserAction 提示
      }
    });
  };

  const handleToggleAddUserForm = () => {
    setShowAddUserForm((prev) => !prev);
    if (showChangePasswordForm) {
      setShowChangePasswordForm(false);
      setChangePasswordUser({ username: '', password: '' });
    }
  };

  const handleChangePassword = async () => {
    if (!changePasswordUser.username || !changePasswordUser.password) return;
    await withLoading(
      `changePassword_${changePasswordUser.username}`,
      async () => {
        try {
          await handleUserAction(
            'changePassword',
            changePasswordUser.username,
            changePasswordUser.password,
          );
          setChangePasswordUser({ username: '', password: '' });
          setShowChangePasswordForm(false);
        } catch {
          // 失败时保留输入便于用户重试，错误已由 handleUserAction 提示
        }
      },
    );
  };

  const handleShowChangePasswordForm = (username: string) => {
    setChangePasswordUser({ username, password: '' });
    setShowChangePasswordForm(true);
    setShowAddUserForm(false);
  };

  const handleCancelChangePassword = () => {
    setShowChangePasswordForm(false);
    setChangePasswordUser({ username: '', password: '' });
  };

  const handleDeleteUser = (username: string) => {
    setDeletingUser(username);
    setShowDeleteUserModal(true);
  };

  const handleConfirmDeleteUser = async () => {
    if (!deletingUser) return;

    await withLoading(`deleteUser_${deletingUser}`, async () => {
      try {
        await handleUserAction('deleteUser', deletingUser);
        setShowDeleteUserModal(false);
        setDeletingUser(null);
      } catch {
        // 错误处理已在 handleUserAction 中处理
      }
    });
  };

  const handleConfigureUserApis = (user: SelectedUserForApis) => {
    setSelectedUser(user);
    setSelectedApis(user.enabledApis || []);
    setShowConfigureApisModal(true);
  };

  const closeConfigureApisModal = () => {
    setShowConfigureApisModal(false);
    setSelectedUser(null);
    setSelectedApis([]);
  };

  const handleSaveUserApis = async () => {
    if (!selectedUser) return;

    await withLoading(`saveUserApis_${selectedUser.username}`, async () => {
      try {
        const res = await fetch('/api/admin/user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUsername: selectedUser.username,
            action: 'updateUserApis',
            enabledApis: selectedApis,
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `操作失败: ${res.status}`);
        }

        await refreshConfig();
        closeConfigureApisModal();
      } catch (err) {
        showError(err instanceof Error ? err.message : '操作失败', showAlert);
        throw err;
      }
    });
  };

  const handleConfigureUserGroup = (user: SelectedUserForGroup) => {
    setSelectedUserForGroup(user);
    setSelectedUserGroups(user.tags || []);
    setShowConfigureUserGroupModal(true);
  };

  const closeConfigureUserGroupModal = () => {
    setShowConfigureUserGroupModal(false);
    setSelectedUserForGroup(null);
    setSelectedUserGroups([]);
  };

  const handleSaveUserGroups = async () => {
    if (!selectedUserForGroup) return;

    await withLoading(
      `saveUserGroups_${selectedUserForGroup.username}`,
      async () => {
        try {
          await handleAssignUserGroup(
            selectedUserForGroup.username,
            selectedUserGroups,
          );
          closeConfigureUserGroupModal();
        } catch {
          // 错误处理已在 handleAssignUserGroup 中处理
        }
      },
    );
  };

  const handleSelectUser = useCallback((username: string, checked: boolean) => {
    setSelectedUsers((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(username);
      } else {
        next.delete(username);
      }
      return next;
    });
  }, []);

  const handleSelectAllUsers = useCallback(
    (checked: boolean) => {
      if (checked) {
        const selectableUsernames =
          config?.UserConfig?.Users?.filter(
            (user) =>
              role === 'owner' ||
              (role === 'admin' &&
                (user.role === 'user' || user.username === currentUsername)),
          ).map((u) => u.username) || [];
        setSelectedUsers(new Set(selectableUsernames));
      } else {
        setSelectedUsers(new Set());
      }
    },
    [config?.UserConfig?.Users, role, currentUsername],
  );

  const handleBatchSetUserGroup = async (userGroup: string) => {
    if (selectedUsers.size === 0) return;

    await withLoading('batchSetUserGroup', async () => {
      try {
        const res = await fetch('/api/admin/user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'batchUpdateUserGroups',
            usernames: Array.from(selectedUsers),
            userGroups: userGroup === '' ? [] : [userGroup],
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `操作失败: ${res.status}`);
        }

        const userCount = selectedUsers.size;
        setSelectedUsers(new Set());
        setShowBatchUserGroupModal(false);
        setSelectedUserGroup('');
        showSuccess(
          `已为 ${userCount} 个用户设置用户组: ${userGroup}`,
          showAlert,
        );

        await refreshConfig();
      } catch (err) {
        showError('批量设置用户组失败', showAlert);
        throw err;
      }
    });
  };

  const handleOpenTVBoxModal = (user: TVBoxTokenUserState) => {
    setTVBoxTokenUser({
      username: user.username,
      tvboxToken: user.tvboxToken,
      tvboxEnabledSources: user.tvboxEnabledSources,
    });
    setSelectedTVBoxSources(user.tvboxEnabledSources || []);
    setShowTVBoxTokenModal(true);
  };

  const closeTVBoxModal = () => {
    setShowTVBoxTokenModal(false);
    setTVBoxTokenUser(null);
    setSelectedTVBoxSources([]);
  };

  const closeAddUserGroupModal = () => {
    setShowAddUserGroupForm(false);
    setNewUserGroup({ name: '', enabledApis: [] });
  };

  const closeEditUserGroupModal = () => {
    setShowEditUserGroupForm(false);
    setEditingUserGroup(null);
  };

  const closeDeleteUserGroupModal = () => {
    setShowDeleteUserGroupModal(false);
    setDeletingUserGroup(null);
  };

  const closeDeleteUserModal = () => {
    setShowDeleteUserModal(false);
    setDeletingUser(null);
  };

  const closeBatchUserGroupModal = () => {
    setShowBatchUserGroupModal(false);
    setSelectedUserGroup('');
  };

  return {
    alertModal,
    showAlert,
    hideAlert,
    isLoading,
    withLoading,
    currentUsername,
    userGroups,
    selectAllUsers,
    selectedUsers,
    showAddUserForm,
    showChangePasswordForm,
    showAddUserGroupForm,
    showEditUserGroupForm,
    showConfigureApisModal,
    showConfigureUserGroupModal,
    showBatchUserGroupModal,
    setShowBatchUserGroupModal,
    showDeleteUserGroupModal,
    showDeleteUserModal,
    showTVBoxTokenModal,
    newUser,
    setNewUser,
    changePasswordUser,
    setChangePasswordUser,
    newUserGroup,
    setNewUserGroup,
    editingUserGroup,
    setEditingUserGroup,
    selectedUser,
    selectedApis,
    setSelectedApis,
    selectedUserForGroup,
    selectedUserGroups,
    setSelectedUserGroups,
    selectedUserGroup,
    setSelectedUserGroup,
    deletingUserGroup,
    deletingUser,
    tvboxTokenUser,
    selectedTVBoxSources,
    handleAddUserGroup,
    handleEditUserGroup,
    handleDeleteUserGroup,
    handleConfirmDeleteUserGroup,
    handleStartEditUserGroup,
    handleToggleAddUserGroupForm,
    handleBanUser,
    handleUnbanUser,
    handleSetAdmin,
    handleRemoveAdmin,
    handleAddUser,
    handleToggleAddUserForm,
    handleChangePassword,
    handleShowChangePasswordForm,
    handleCancelChangePassword,
    handleDeleteUser,
    handleConfirmDeleteUser,
    handleConfigureUserApis,
    closeConfigureApisModal,
    handleSaveUserApis,
    handleConfigureUserGroup,
    closeConfigureUserGroupModal,
    handleSaveUserGroups,
    handleSelectUser,
    handleSelectAllUsers,
    handleBatchSetUserGroup,
    handleOpenTVBoxModal,
    closeTVBoxModal,
    closeAddUserGroupModal,
    closeEditUserGroupModal,
    closeDeleteUserGroupModal,
    closeDeleteUserModal,
    closeBatchUserGroupModal,
  };
}
