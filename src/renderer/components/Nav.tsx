import React, { useState, useRef } from 'react';
import { Dropdown, Button, Flex, MenuProps } from 'antd';
import {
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
import { LuEllipsis, LuPanelRight } from 'react-icons/lu';
import { TOP_BAR_GAP } from './PageHeader';
import DropboxStorageIndicator from './other/DropboxStorageIndicator';
import HelpNavButton from './other/HelpNavButton';
import ConnectRemote from './connections/ConnectRemote';
import { switchToLocal } from '../../common/desktopRemote';

const Nav: React.FC = () => {
  const [openDialog, setOpenDialog] = useState<null | number>(null);
  const [connectRemoteOpen, setConnectRemoteOpen] = useState(false);
  const serverStatusRef = useRef<any>(null);
  const sidePanel = usePanelContext();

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
    <Flex className="no-drag" align="center" gap={TOP_BAR_GAP}>
      <UpdateApp />
      <DropboxStorageIndicator />
      <HelpNavButton />
      <Notifications />
      <Dropdown menu={{ items }} trigger={['click']} placement="bottomRight">
        <Button type="text" size="small" icon={<LuEllipsis />} aria-label="More options" />
      </Dropdown>
      <Button
        type="text"
        size="small"
        icon={<LuPanelRight />}
        aria-label="Toggle side panel"
        onClick={openTerminal}
      />

      <ServerStatus ref={serverStatusRef} />
      <BugReport open={openDialog} toggle={toggleBugReport} />
      <ConnectRemote open={connectRemoteOpen} onClose={() => setConnectRemoteOpen(false)} />
    </Flex>
  );
};

export default Nav;
