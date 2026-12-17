import React, { useState } from 'react';
import { Button, Flex, Popover, Segmented, Tag, Typography, theme } from 'antd';
import { ShareAltOutlined } from '@ant-design/icons';
import useAppApi from '../../hooks/useAppApi';
import type {
  ProxyShareAccess,
  ProxyShareInfo,
  ProxyShareMinutes,
} from '../../../common/proxyShare';

const { Text } = Typography;

export type ProxyRequest = <T>(
  event: string,
  data: Record<string, unknown>,
) => Promise<T>;

const SHARE_ACCESS: {
  label: string;
  value: ProxyShareAccess;
  description: string;
}[] = [
  {
    label: 'Watch',
    value: 'watch',
    description: 'They spectate, you keep control.',
  },
  {
    label: 'Play',
    value: 'play',
    description:
      'They take control when they join. The bot pauses until they leave.',
  },
];

const SHARE_MINUTES: { label: string; value: ProxyShareMinutes }[] = [
  { label: '30 min', value: 30 },
  { label: '2 h', value: 120 },
  { label: '24 h', value: 1440 },
];

export const accessLabel = (access: ProxyShareAccess) =>
  SHARE_ACCESS.find((option) => option.value === access)?.label;

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Creates a single-use, expiring invite link to one proxy session, in a popover around `children`. */
export const ProxySharePopover: React.FC<{
  sessionId: string;
  request: ProxyRequest;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ sessionId, request, open, onClose, children }) => {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const [access, setAccess] = useState<ProxyShareAccess>('watch');
  const [minutes, setMinutes] = useState<ProxyShareMinutes>(120);
  const [link, setLink] = useState<{ url: string; expiresAt: number }>();
  const [loading, setLoading] = useState(false);

  const create = async () => {
    setLoading(true);
    try {
      const url = await request<string>('PROXY:SHARE', {
        sessionId,
        access,
        minutes,
      });
      setLink({ url, expiresAt: Date.now() + minutes * 60_000 });
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : 'Could not share the session',
      );
    } finally {
      setLoading(false);
    }
  };

  const hint = (text: string) => (
    <Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
      {text}
    </Text>
  );

  const content = link ? (
    <Flex vertical gap={token.marginXS} style={{ width: 280 }}>
      <Text code copyable ellipsis>
        {link.url}
      </Text>
      {hint(
        `Send this link. Clicking it, or pasting it anywhere in JNbot, lets them join with Play. It works for one person, until ${time(link.expiresAt)}.`,
      )}
    </Flex>
  ) : (
    <Flex vertical gap={token.marginSM} style={{ width: 280 }}>
      {hint(
        'Let someone join this session in their own Minecraft through a link. Your login stays on this computer.',
      )}
      <Segmented
        block
        value={access}
        onChange={setAccess}
        options={SHARE_ACCESS.map(({ label, value }) => ({ label, value }))}
      />
      {hint(
        SHARE_ACCESS.find((option) => option.value === access)!.description,
      )}
      <Segmented
        block
        value={minutes}
        onChange={setMinutes}
        options={SHARE_MINUTES}
      />
      <Button type="primary" loading={loading} onClick={create}>
        Create link
      </Button>
    </Flex>
  );

  return (
    <Popover
      trigger="click"
      open={open}
      title="Share session"
      content={content}
      destroyOnHidden
      placement="bottomRight"
      onOpenChange={(next) => {
        if (next) return;
        setLink(undefined);
        onClose();
      }}
    >
      {children}
    </Popover>
  );
};

/** Open invites of a session, each with who used it. */
export const ProxyShareList: React.FC<{
  shares: ProxyShareInfo[];
  send: (event: string, data: Record<string, unknown>) => void;
}> = ({ shares, send }) => {
  const { token } = theme.useToken();
  return shares.map((share) => (
    <Flex
      key={share.id}
      align="center"
      justify="space-between"
      gap={token.marginSM}
    >
      <Flex align="center" gap={token.marginXS} style={{ minWidth: 0 }}>
        <ShareAltOutlined style={{ color: token.colorTextTertiary }} />
        <Text ellipsis type={share.guest ? undefined : 'secondary'}>
          {share.guest ?? 'Invite not used yet'}
        </Text>
        <Tag style={{ margin: 0 }}>{accessLabel(share.access)}</Tag>
        <Text type="secondary">until {time(share.expiresAt)}</Text>
      </Flex>
      <Button
        size="small"
        type="text"
        danger
        onClick={() => send('PROXY:SHARE_REVOKE', { shareId: share.id })}
      >
        Revoke
      </Button>
    </Flex>
  ));
};
