import React, { useState, useRef } from 'react';
import { Dropdown, Button, Flex, MenuProps, Space, theme as antTheme } from 'antd';
import {
  MoreOutlined,
  FileSearchOutlined,
  AlertOutlined,
  BugOutlined,
  CodeOutlined,
  MobileOutlined,
  CloudServerOutlined,
  DesktopOutlined,
} from '@ant-design/icons';
import BugReport from './other/ReportBug';
import { CHANGELOG_TAB } from './other/botSideBar/panelTabs';
import UpdateApp from './other/UpdateApp';
import Notifications from './other/Notifications';
import ServerStatus from './other/dialogs/ServerStatus';
import { usePanelContext } from './other/botSideBar/SidePanelContextProvider';
import { VscLayoutSidebarRightOff } from 'react-icons/vsc';
import DropboxStorageIndicator from './other/DropboxStorageIndicator';
import HelpNavButton from './other/HelpNavButton';
import ConnectRemote from './connections/ConnectRemote';
import { switchToLocal } from '../../common/desktopRemote';

const Nav: React.FC = () => {
  const [openDialog, setOpenDialog] = useState<null | number>(null);
  const [connectRemoteOpen, setConnectRemoteOpen] = useState(false);
  const serverStatusRef = useRef<any>(null);
  const sidePanel = usePanelContext();

  const {
    token: { colorBgContainer, colorBorderSecondary, controlHeight },
  } = antTheme.useToken();
  const sized = { width: controlHeight, height: controlHeight, minWidth: 0 };

  const toggleBugReport = () => {
    setOpenDialog((c) => (c ? null : 1));
  };

  const openTerminal = async () => {
    if (sidePanel.panel.active && sidePanel.panel.tab === 'logs') {
      sidePanel.setPanel({ active: false, tab: 'logs' });
    } else {
      sidePanel.setPanel({ active: true, tab: 'logs' });
    }
  };

  const exitApp = () => {
    if (window.desktopRemote) {
      switchToLocal();
    } else if (window.web) {
      localStorage.removeItem('token');
      localStorage.removeItem('id');
      location.reload();
    } else {
      window.ipcRenderer.action('EXIT_APP');
    }
  };

  const openChangelog = () => {
    sidePanel.setPanel({ active: true, tab: CHANGELOG_TAB });
  };

  const openServerStatus = () => {
    serverStatusRef.current.open();
  };
  const items: MenuProps['items'] = [
    {
      key: 'terminal',
      label: 'Open logs',
      icon: <CodeOutlined />,
      onClick: openTerminal,
    },
    {
      key: 'changelog',
      label: 'Changelog',
      icon: <FileSearchOutlined />,
      onClick: openChangelog,
    },
    // {
    //   key: 'tutorial',
    //   label: 'Tutorial',
    //   icon: <QuestionCircleOutlined />,
    //   onClick: openTutorial,
    // },
    // {
    //   key: 'suggestion',
    //   label: 'Suggestion',
    //   icon: <BulbOutlined />,
    //   onClick: openSuggestion,
    // },
    {
      key: 'bugReport',
      label: 'Report bug',
      onClick: toggleBugReport,
      icon: <BugOutlined />,
    },
    {
      key: 'mobile',
      label: (
        <a
          href="https://play.google.com/store/apps/details?id=com.jnbot.app"
          target={window.web ? '_blank' : undefined}
          rel="noopener noreferrer"
        >
          JNbot mobile
        </a>
      ),
      icon: <MobileOutlined />,
    },
    {
      key: 'serverStatus',
      label: 'Server status',
      onClick: openServerStatus,
      icon: <AlertOutlined />,
    },
    ...(!window.web
      ? [{
          key: 'connectRemote',
          label: 'Connect to remote',
          icon: <CloudServerOutlined />,
          onClick: () => setConnectRemoteOpen(true),
        }]
      : []),
    {
      key: 'exit',
      label: window.desktopRemote ? 'Back to local' : window.web ? 'Logout' : 'Exit app',
      icon: window.desktopRemote ? <DesktopOutlined /> : undefined,
      onClick: exitApp,
    },
  ];

  return (
    <Space className="no-drag">
      <DropboxStorageIndicator />
      <HelpNavButton style={sized} />

      <UpdateApp />

      <Flex
        align="center"
        gap={4}
        style={{
          boxSizing: 'border-box',
          padding: '0 3px',
          background: colorBgContainer,
          boxShadow: `inset 0 0 0 1px ${colorBorderSecondary}`,
          borderRadius: controlHeight / 2,
          height: controlHeight,
        }}
      >
        <Notifications />
        <Dropdown menu={{ items }} trigger={['click']}>
          <Button
            icon={<MoreOutlined />}
            type="text"
            shape="circle"
            size="small"
            aria-label="More options"
          />
        </Dropdown>
      </Flex>

      <Button
        className="rounded-button"
        shape="circle"
        icon={<VscLayoutSidebarRightOff />}
        style={{ ...sized, marginLeft: 'auto' }}
        onClick={() => openTerminal()}
      />

      <ServerStatus ref={serverStatusRef} />
      <BugReport open={openDialog} toggle={toggleBugReport} />
      <ConnectRemote open={connectRemoteOpen} onClose={() => setConnectRemoteOpen(false)} />
    </Space>
  );
};

export default Nav;
