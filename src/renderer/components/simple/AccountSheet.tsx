import React from 'react';
import { Flex, Popconfirm, theme } from 'antd';
import { DeleteOutlined, EditOutlined, LoginOutlined } from '@ant-design/icons';
import { useSettingsStore, deleteAlt } from '../../redux/settings';
import { usePanelContext } from '../other/botSideBar/SidePanelContextProvider';
import { ALT_EDITOR_TAB } from '../other/botSideBar/panelTabs';
import { Press, Sheet, Skin } from './ui';
import { useJoin } from './useJoin';

/** One account: see it, join with it, edit or remove it. */
const AccountSheet: React.FC<{ username: string; onClose: () => void }> = ({ username, onClose }) => {
  const { token } = theme.useToken();
  const { setPanel } = usePanelContext();
  const { join, joining } = useJoin();
  const online = useSettingsStore((s) => s.activeBots.some((b) => b.username === username));

  return (
    <Sheet open onClose={onClose} title={username} width={420}>
      <Flex vertical align="center" gap={token.marginLG}>
        <Skin username={username} kind="body" size={256} className="sp-idle" />
        <Press
          block
          size={56}
          tone="primary"
          icon={<LoginOutlined />}
          disabled={online || joining}
          onClick={() => join(username).then(onClose)}
        >
          {online ? 'Already playing' : 'Join'}
        </Press>
        <Flex gap={token.marginSM} style={{ width: '100%' }}>
          <Press
            tone="soft"
            size={44}
            icon={<EditOutlined />}
            style={{ flex: 1 }}
            onClick={() => setPanel({ active: true, tab: ALT_EDITOR_TAB, data: { originalUsername: username } })}
          >
            Edit
          </Press>
          <Popconfirm
            title={`Remove ${username}?`}
            okText="Remove"
            okButtonProps={{ danger: true }}
            onConfirm={() => {
              deleteAlt(username);
              onClose();
            }}
          >
            <Press tone="soft" size={44} icon={<DeleteOutlined />} style={{ flex: 1, color: token.colorError }}>
              Remove
            </Press>
          </Popconfirm>
        </Flex>
      </Flex>
    </Sheet>
  );
};

export default AccountSheet;
