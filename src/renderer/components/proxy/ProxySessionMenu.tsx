import React, { useState } from 'react';
import { Badge, Button, Dropdown, type MenuProps } from 'antd';
import {
  BugOutlined,
  DisconnectOutlined,
  MoreOutlined,
  ShareAltOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import useAppApi from '../../hooks/useAppApi';
import type { ProxySessionInfo } from '../../../common/types/proxyApi';
import { ProxySharePopover, type ProxyRequest } from './ProxyShare';

type Participant = ProxySessionInfo['participants'][number];

/** The less used actions of a session; `solo` is its only participant, whose actions join the menu. */
const ProxySessionMenu: React.FC<{
  session: ProxySessionInfo;
  solo?: Participant;
  blocked?: string;
  send: (event: string, data: Record<string, unknown>) => void;
  request: ProxyRequest;
}> = ({ session, solo, blocked, send, request }) => {
  const { modal } = useAppApi();
  const [sharing, setSharing] = useState(false);
  const recording = !!session.debugRecording;

  const items: MenuProps['items'] = [
    {
      key: 'takeover',
      icon: <SwapOutlined />,
      label: 'Take over',
      disabled: !!blocked,
      title:
        blocked ?? 'Let the next client that connects take over this session',
      onClick: () => send('PROXY:ARM_SWITCH', { sessionId: session.id }),
    },
    {
      key: 'share',
      icon: <ShareAltOutlined />,
      label: 'Share',
      onClick: () => setSharing(true),
    },
    {
      key: 'debug',
      icon: <BugOutlined />,
      label: recording ? 'Stop debug recording' : 'Debug recording',
      danger: recording,
      onClick: () =>
        send(
          recording
            ? 'PROXY:STOP_DEBUG_RECORDING'
            : 'PROXY:START_DEBUG_RECORDING',
          {
            sessionId: session.id,
          },
        ),
    },
  ];
  if (solo)
    items.push(
      { type: 'divider' },
      ...(solo.role === 'spectator'
        ? [
            {
              key: 'control',
              icon: <SwapOutlined />,
              label: 'Give control',
              onClick: () => send('PROXY:SWITCH', { participantId: solo.id }),
            },
          ]
        : []),
      {
        key: 'kick',
        icon: <DisconnectOutlined />,
        label: 'Kick',
        danger: true,
        onClick: () =>
          modal.confirm({
            title: `Kick ${solo.username}?`,
            okText: 'Kick',
            okButtonProps: { danger: true },
            onOk: () => send('PROXY:KICK', { participantId: solo.id }),
          }),
      },
    );

  return (
    <ProxySharePopover
      sessionId={session.id}
      request={request}
      open={sharing}
      onClose={() => setSharing(false)}
    >
      <Dropdown menu={{ items }} trigger={['click']} placement="bottomRight">
        <Badge dot={recording}>
          <Button size="small" icon={<MoreOutlined />} />
        </Badge>
      </Dropdown>
    </ProxySharePopover>
  );
};

export default ProxySessionMenu;
