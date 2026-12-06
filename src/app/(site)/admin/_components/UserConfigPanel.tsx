'use client';

import type { AdminConfig } from '@/lib/admin.types';

import { buttonStyles } from './adminShared';
import { AddUserForm } from './user-config/AddUserForm';
import { ChangePasswordForm } from './user-config/ChangePasswordForm';
import { RegistrationSettings } from './user-config/RegistrationSettings';
import { UserConfigModals } from './user-config/UserConfigModals';
import { UserGroupTable } from './user-config/UserGroupTable';
import { UserListTable } from './user-config/UserListTable';
import { useUserConfigActions } from './user-config/useUserConfigActions';

interface UserConfigProps {
  config: AdminConfig | null;
  role: 'owner' | 'admin' | null;
  refreshConfig: () => Promise<void>;
}

const UserConfig = ({ config, role, refreshConfig }: UserConfigProps) => {
  const actions = useUserConfigActions({ config, role, refreshConfig });

  if (!config) {
    return (
      <div className='flex justify-center items-center py-8'>
        <div className='flex items-center gap-3 px-6 py-3 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-900/20 dark:to-indigo-900/20 rounded-xl border border-blue-200/50 dark:border-blue-700/50 shadow-md'>
          <div className='animate-spin rounded-full h-5 w-5 border-2 border-blue-300 border-t-blue-600 dark:border-blue-700 dark:border-t-blue-400'></div>
          <span className='text-sm font-medium text-gray-700 dark:text-gray-300'>
            加载配置中...
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className='space-y-6'>
      {/* 用户注册设置 - 仅站长可见 */}
      {role === 'owner' && (
        <RegistrationSettings
          config={config}
          refreshConfig={refreshConfig}
          withLoading={actions.withLoading}
          showAlert={actions.showAlert}
        />
      )}

      {/* 用户统计 */}
      <div>
        <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300 mb-3'>
          用户统计
        </h4>
        <div className='p-4 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800'>
          <div className='text-2xl font-bold text-green-800 dark:text-green-300'>
            {config.UserConfig.Users.length}
          </div>
          <div className='text-sm text-green-600 dark:text-green-400'>
            总用户数
          </div>
        </div>
      </div>

      {/* 用户组管理 */}
      <div>
        <div className='flex items-center justify-between mb-3'>
          <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
            用户组管理
          </h4>
          <button
            onClick={actions.handleToggleAddUserGroupForm}
            className={
              actions.showAddUserGroupForm
                ? buttonStyles.secondary
                : buttonStyles.primary
            }
          >
            {actions.showAddUserGroupForm ? '取消' : '添加用户组'}
          </button>
        </div>

        <UserGroupTable
          userGroups={actions.userGroups}
          isLoading={actions.isLoading}
          onEdit={actions.handleStartEditUserGroup}
          onDelete={actions.handleDeleteUserGroup}
        />
      </div>

      {/* 用户列表 */}
      <div>
        <div className='flex items-center justify-between mb-3'>
          <h4 className='text-sm font-medium text-gray-700 dark:text-gray-300'>
            用户列表
          </h4>
          <div className='flex items-center space-x-2'>
            {/* 批量操作按钮 */}
            {actions.selectedUsers.size > 0 && (
              <>
                <div className='flex items-center space-x-3'>
                  <span className='text-sm text-gray-600 dark:text-gray-400'>
                    已选择 {actions.selectedUsers.size} 个用户
                  </span>
                  <button
                    onClick={() => actions.setShowBatchUserGroupModal(true)}
                    className={buttonStyles.primary}
                  >
                    批量设置用户组
                  </button>
                </div>
                <div className='w-px h-6 bg-gray-300 dark:bg-gray-600'></div>
              </>
            )}
            <button
              onClick={actions.handleToggleAddUserForm}
              className={
                actions.showAddUserForm
                  ? buttonStyles.secondary
                  : buttonStyles.success
              }
            >
              {actions.showAddUserForm ? '取消' : '添加用户'}
            </button>
          </div>
        </div>

        {actions.showAddUserForm && (
          <AddUserForm
            newUser={actions.newUser}
            setNewUser={actions.setNewUser}
            userGroups={actions.userGroups}
            submitting={actions.isLoading('addUser')}
            onSubmit={actions.handleAddUser}
          />
        )}

        {actions.showChangePasswordForm && (
          <ChangePasswordForm
            user={actions.changePasswordUser}
            setUser={actions.setChangePasswordUser}
            submitting={actions.isLoading(
              `changePassword_${actions.changePasswordUser.username}`,
            )}
            onSubmit={actions.handleChangePassword}
            onCancel={actions.handleCancelChangePassword}
          />
        )}

        <UserListTable
          users={config.UserConfig.Users}
          role={role}
          currentUsername={actions.currentUsername}
          selectedUsers={actions.selectedUsers}
          selectAllUsers={actions.selectAllUsers}
          onSelectUser={actions.handleSelectUser}
          onSelectAllUsers={actions.handleSelectAllUsers}
          onConfigureApis={actions.handleConfigureUserApis}
          onConfigureUserGroup={actions.handleConfigureUserGroup}
          onConfigureTVBox={actions.handleOpenTVBoxModal}
          onChangePassword={actions.handleShowChangePasswordForm}
          onSetAdmin={actions.handleSetAdmin}
          onRemoveAdmin={actions.handleRemoveAdmin}
          onBanUser={actions.handleBanUser}
          onUnbanUser={actions.handleUnbanUser}
          onDeleteUser={actions.handleDeleteUser}
          isLoading={actions.isLoading}
        />
      </div>

      <UserConfigModals
        config={config}
        userGroups={actions.userGroups}
        isLoading={actions.isLoading}
        refreshConfig={refreshConfig}
        alertModal={actions.alertModal}
        onCloseAlert={actions.hideAlert}
        showConfigureApisModal={actions.showConfigureApisModal}
        selectedUser={actions.selectedUser}
        selectedApis={actions.selectedApis}
        setSelectedApis={actions.setSelectedApis}
        onCloseConfigureApis={actions.closeConfigureApisModal}
        onSaveUserApis={actions.handleSaveUserApis}
        showAddUserGroupForm={actions.showAddUserGroupForm}
        newUserGroup={actions.newUserGroup}
        setNewUserGroup={actions.setNewUserGroup}
        onCloseAddUserGroup={actions.closeAddUserGroupModal}
        onAddUserGroup={actions.handleAddUserGroup}
        showEditUserGroupForm={actions.showEditUserGroupForm}
        editingUserGroup={actions.editingUserGroup}
        setEditingUserGroup={actions.setEditingUserGroup}
        onCloseEditUserGroup={actions.closeEditUserGroupModal}
        onEditUserGroup={actions.handleEditUserGroup}
        showConfigureUserGroupModal={actions.showConfigureUserGroupModal}
        selectedUserForGroup={actions.selectedUserForGroup}
        selectedUserGroups={actions.selectedUserGroups}
        setSelectedUserGroups={actions.setSelectedUserGroups}
        onCloseConfigureUserGroup={actions.closeConfigureUserGroupModal}
        onSaveUserGroups={actions.handleSaveUserGroups}
        showDeleteUserGroupModal={actions.showDeleteUserGroupModal}
        deletingUserGroup={actions.deletingUserGroup}
        onCloseDeleteUserGroup={actions.closeDeleteUserGroupModal}
        onConfirmDeleteUserGroup={actions.handleConfirmDeleteUserGroup}
        showDeleteUserModal={actions.showDeleteUserModal}
        deletingUser={actions.deletingUser}
        onCloseDeleteUser={actions.closeDeleteUserModal}
        onConfirmDeleteUser={actions.handleConfirmDeleteUser}
        showTVBoxTokenModal={actions.showTVBoxTokenModal}
        tvboxTokenUser={actions.tvboxTokenUser}
        selectedTVBoxSources={actions.selectedTVBoxSources}
        onCloseTVBoxModal={actions.closeTVBoxModal}
        showBatchUserGroupModal={actions.showBatchUserGroupModal}
        selectedUsersCount={actions.selectedUsers.size}
        selectedUserGroup={actions.selectedUserGroup}
        setSelectedUserGroup={actions.setSelectedUserGroup}
        onCloseBatchUserGroup={actions.closeBatchUserGroupModal}
        onBatchSetUserGroup={actions.handleBatchSetUserGroup}
      />
    </div>
  );
};

export type { UserConfigProps };
export default UserConfig;
