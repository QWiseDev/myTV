'use client';

import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';

import type { AdminConfig } from '@/lib/admin.types';

import { TVBoxTokenModal } from '@/components/TVBoxTokenManager';

import { BatchUserGroupModal } from './BatchUserGroupModal';
import { ConfigureUserApisModal } from './ConfigureUserApisModal';
import { ConfigureUserGroupModal } from './ConfigureUserGroupModal';
import { DeleteUserGroupModal } from './DeleteUserGroupModal';
import { DeleteUserModal } from './DeleteUserModal';
import { UserGroupModal } from './UserGroupModal';
import type {
  DeletingUserGroupState,
  EditingUserGroupState,
  SelectedUserForApis,
  SelectedUserForGroup,
  TVBoxTokenUserState,
} from './useUserConfigActions';
import { AlertModal, type AlertModalState } from '../adminShared';

interface UserConfigModalsProps {
  config: AdminConfig;
  userGroups: Array<{ name: string; enabledApis: string[] }>;
  isLoading: (key: string) => boolean;
  refreshConfig: () => Promise<void>;
  alertModal: AlertModalState;
  onCloseAlert: () => void;
  showConfigureApisModal: boolean;
  selectedUser: SelectedUserForApis | null;
  selectedApis: string[];
  setSelectedApis: Dispatch<SetStateAction<string[]>>;
  onCloseConfigureApis: () => void;
  onSaveUserApis: () => void;
  showAddUserGroupForm: boolean;
  newUserGroup: { name: string; enabledApis: string[] };
  setNewUserGroup: Dispatch<
    SetStateAction<{ name: string; enabledApis: string[] }>
  >;
  onCloseAddUserGroup: () => void;
  onAddUserGroup: () => void;
  showEditUserGroupForm: boolean;
  editingUserGroup: EditingUserGroupState | null;
  setEditingUserGroup: Dispatch<SetStateAction<EditingUserGroupState | null>>;
  onCloseEditUserGroup: () => void;
  onEditUserGroup: () => void;
  showConfigureUserGroupModal: boolean;
  selectedUserForGroup: SelectedUserForGroup | null;
  selectedUserGroups: string[];
  setSelectedUserGroups: Dispatch<SetStateAction<string[]>>;
  onCloseConfigureUserGroup: () => void;
  onSaveUserGroups: () => void;
  showDeleteUserGroupModal: boolean;
  deletingUserGroup: DeletingUserGroupState | null;
  onCloseDeleteUserGroup: () => void;
  onConfirmDeleteUserGroup: () => void;
  showDeleteUserModal: boolean;
  deletingUser: string | null;
  onCloseDeleteUser: () => void;
  onConfirmDeleteUser: () => void;
  showTVBoxTokenModal: boolean;
  tvboxTokenUser: TVBoxTokenUserState | null;
  selectedTVBoxSources: string[];
  onCloseTVBoxModal: () => void;
  showBatchUserGroupModal: boolean;
  selectedUsersCount: number;
  selectedUserGroup: string;
  setSelectedUserGroup: Dispatch<SetStateAction<string>>;
  onCloseBatchUserGroup: () => void;
  onBatchSetUserGroup: (group: string) => void;
}

export function UserConfigModals({
  config,
  userGroups,
  isLoading,
  refreshConfig,
  alertModal,
  onCloseAlert,
  showConfigureApisModal,
  selectedUser,
  selectedApis,
  setSelectedApis,
  onCloseConfigureApis,
  onSaveUserApis,
  showAddUserGroupForm,
  newUserGroup,
  setNewUserGroup,
  onCloseAddUserGroup,
  onAddUserGroup,
  showEditUserGroupForm,
  editingUserGroup,
  setEditingUserGroup,
  onCloseEditUserGroup,
  onEditUserGroup,
  showConfigureUserGroupModal,
  selectedUserForGroup,
  selectedUserGroups,
  setSelectedUserGroups,
  onCloseConfigureUserGroup,
  onSaveUserGroups,
  showDeleteUserGroupModal,
  deletingUserGroup,
  onCloseDeleteUserGroup,
  onConfirmDeleteUserGroup,
  showDeleteUserModal,
  deletingUser,
  onCloseDeleteUser,
  onConfirmDeleteUser,
  showTVBoxTokenModal,
  tvboxTokenUser,
  selectedTVBoxSources,
  onCloseTVBoxModal,
  showBatchUserGroupModal,
  selectedUsersCount,
  selectedUserGroup,
  setSelectedUserGroup,
  onCloseBatchUserGroup,
  onBatchSetUserGroup,
}: UserConfigModalsProps) {
  return (
    <>
      {/* 配置用户采集源权限弹窗 */}
      {showConfigureApisModal &&
        selectedUser &&
        createPortal(
          <ConfigureUserApisModal
            username={selectedUser.username}
            selectedApis={selectedApis}
            onToggleApi={(api, checked) => {
              if (checked) {
                setSelectedApis([...selectedApis, api]);
              } else {
                setSelectedApis(selectedApis.filter((a) => a !== api));
              }
            }}
            onSetApis={setSelectedApis}
            onClose={onCloseConfigureApis}
            onSave={onSaveUserApis}
            loading={isLoading(`saveUserApis_${selectedUser.username}`)}
            sourceConfig={config.SourceConfig}
          />,
          document.body,
        )}

      {/* 添加用户组弹窗 */}
      {showAddUserGroupForm &&
        createPortal(
          <UserGroupModal
            title='添加新用户组'
            name={newUserGroup.name}
            onNameChange={(name) =>
              setNewUserGroup((prev) => ({ ...prev, name }))
            }
            enabledApis={newUserGroup.enabledApis}
            onToggleApi={(api, checked) =>
              setNewUserGroup((prev) => ({
                ...prev,
                enabledApis: checked
                  ? [...prev.enabledApis, api]
                  : prev.enabledApis.filter((a) => a !== api),
              }))
            }
            onSetEnabledApis={(apis) =>
              setNewUserGroup((prev) => ({ ...prev, enabledApis: apis }))
            }
            onClose={onCloseAddUserGroup}
            onSubmit={onAddUserGroup}
            submitLabel='添加用户组'
            submittingLabel='添加中...'
            submitDisabled={
              !newUserGroup.name.trim() ||
              isLoading(`userGroup_add_${newUserGroup.name}`)
            }
            loading={isLoading(`userGroup_add_${newUserGroup.name}`)}
            sourceConfig={config.SourceConfig}
            checkboxAccent='blue'
          />,
          document.body,
        )}

      {/* 编辑用户组弹窗 */}
      {showEditUserGroupForm &&
        editingUserGroup &&
        createPortal(
          <UserGroupModal
            title={`编辑用户组 - ${editingUserGroup.name}`}
            enabledApis={editingUserGroup.enabledApis}
            onToggleApi={(api, checked) =>
              setEditingUserGroup((prev) =>
                prev
                  ? {
                      ...prev,
                      enabledApis: checked
                        ? [...prev.enabledApis, api]
                        : prev.enabledApis.filter((a) => a !== api),
                    }
                  : null,
              )
            }
            onSetEnabledApis={(apis) =>
              setEditingUserGroup((prev) =>
                prev ? { ...prev, enabledApis: apis } : null,
              )
            }
            onClose={onCloseEditUserGroup}
            onSubmit={onEditUserGroup}
            submitLabel='保存修改'
            submittingLabel='保存中...'
            submitDisabled={isLoading(
              `userGroup_edit_${editingUserGroup.name}`,
            )}
            loading={isLoading(`userGroup_edit_${editingUserGroup.name}`)}
            sourceConfig={config.SourceConfig}
            checkboxAccent='purple'
          />,
          document.body,
        )}

      {/* 配置用户组弹窗 */}
      {showConfigureUserGroupModal &&
        selectedUserForGroup &&
        createPortal(
          <ConfigureUserGroupModal
            username={selectedUserForGroup.username}
            userGroups={userGroups}
            selectedUserGroups={selectedUserGroups}
            onSelectGroup={(value) =>
              setSelectedUserGroups(value ? [value] : [])
            }
            onClose={onCloseConfigureUserGroup}
            onSave={onSaveUserGroups}
            loading={isLoading(
              `saveUserGroups_${selectedUserForGroup.username}`,
            )}
          />,
          document.body,
        )}

      {/* 删除用户组确认弹窗 */}
      {showDeleteUserGroupModal &&
        deletingUserGroup &&
        createPortal(
          <DeleteUserGroupModal
            groupName={deletingUserGroup.name}
            affectedUsers={deletingUserGroup.affectedUsers}
            onClose={onCloseDeleteUserGroup}
            onConfirm={onConfirmDeleteUserGroup}
            loading={isLoading(`userGroup_delete_${deletingUserGroup.name}`)}
          />,
          document.body,
        )}

      {/* 删除用户确认弹窗 */}
      {showDeleteUserModal &&
        deletingUser &&
        createPortal(
          <DeleteUserModal
            username={deletingUser}
            onClose={onCloseDeleteUser}
            onConfirm={onConfirmDeleteUser}
          />,
          document.body,
        )}

      {/* TVBox Token 管理弹窗 */}
      {showTVBoxTokenModal &&
        tvboxTokenUser &&
        createPortal(
          <TVBoxTokenModal
            username={tvboxTokenUser.username}
            tvboxToken={tvboxTokenUser.tvboxToken}
            tvboxEnabledSources={selectedTVBoxSources}
            allSources={(config.SourceConfig || [])
              .filter((s) => !s.disabled)
              .map((s) => ({ key: s.key, name: s.name }))}
            onClose={onCloseTVBoxModal}
            onUpdate={refreshConfig}
          />,
          document.body,
        )}

      {/* 批量设置用户组弹窗 */}
      {showBatchUserGroupModal &&
        createPortal(
          <BatchUserGroupModal
            selectedCount={selectedUsersCount}
            userGroups={userGroups}
            selectedUserGroup={selectedUserGroup}
            onSelectGroup={setSelectedUserGroup}
            onClose={onCloseBatchUserGroup}
            onConfirm={() => onBatchSetUserGroup(selectedUserGroup)}
            loading={isLoading('batchSetUserGroup')}
          />,
          document.body,
        )}

      {/* 通用弹窗组件 */}
      <AlertModal
        isOpen={alertModal.isOpen}
        onClose={onCloseAlert}
        type={alertModal.type}
        title={alertModal.title}
        message={alertModal.message}
        timer={alertModal.timer}
        showConfirm={alertModal.showConfirm}
      />
    </>
  );
}
