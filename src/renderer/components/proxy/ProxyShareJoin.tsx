import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Button, Flex, Input, Modal, Typography, theme } from 'antd';
import { RocketOutlined, UserOutlined } from '@ant-design/icons';
import useAppApi from '../../hooks/useAppApi';
import { selectAlts, useSettingsStore } from '../../redux/settings';
import type { LaunchMinecraftOptions } from '../../../main/src/types';
import {
  PROXY_SHARE_INVITE_PREFIX,
  type JoinedProxyShare,
} from '../../../common/proxyShare';

const { Text } = Typography;

const OPEN_EVENT = 'proxy-share-open';
const CHANGED_EVENT = 'proxy-shares-changed';

const ACCESS_TEXT = {
  watch: 'You spectate; they keep control.',
  play: 'You take control when you join.',
};

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || !!target.closest('input, textarea'));

/** Open the popup to paste a share link. */
export const openShareJoin = () => window.dispatchEvent(new Event(OPEN_EVENT));

export const leaveShare = async (id: string) => {
  await window.ipcRenderer.get('PROXY_SHARE_LEAVE', { id });
  window.dispatchEvent(new Event(CHANGED_EVENT));
};

/** Sessions this app joined as a guest. */
export function useJoinedShares(): JoinedProxyShare[] {
  const [joined, setJoined] = useState<JoinedProxyShare[]>([]);
  useEffect(() => {
    if (window.web) return;
    const refresh = () =>
      void window.ipcRenderer
        .get<JoinedProxyShare[]>('PROXY_SHARES_JOINED')
        .then(setJoined);
    refresh();
    window.addEventListener(CHANGED_EVENT, refresh);
    return () => window.removeEventListener(CHANGED_EVENT, refresh);
  }, []);
  return joined.filter((share) => share.expiresAt > Date.now());
}

/** Launch Minecraft into a joined share. Any name works; your own first alt keeps your skin. */
export function useSharePlay() {
  const { message } = useAppApi();
  const name = useSettingsStore(selectAlts)[0]?.username ?? 'Guest';
  const [launching, setLaunching] = useState<string>();
  const play = async (share: JoinedProxyShare) => {
    setLaunching(share.id);
    try {
      await window.ipcRenderer.get('LAUNCH_MINECRAFT', {
        username: name,
        version: share.version,
        server: `127.0.0.1:${share.port}`,
      } satisfies LaunchMinecraftOptions);
      return true;
    } catch (error) {
      message.error(errorText(error, 'Failed to launch Minecraft'));
      return false;
    } finally {
      setLaunching(undefined);
    }
  };
  return { name, launching, play };
}

/**
 * Joins a proxy session someone shared: its `jnbot://session/` link opened,
 * pasted anywhere in the app or into this popup (`openShareJoin`).
 */
const ProxyShareJoin: React.FC = () => {
  const { token } = theme.useToken();
  const { message } = useAppApi();
  const { name, launching, play } = useSharePlay();
  const [open, setOpen] = useState(false);
  const [share, setShare] = useState<JoinedProxyShare>();
  const [link, setLink] = useState('');
  const [joining, setJoining] = useState(false);
  const joinRef = useRef<((link: string | null) => void) | null>(null);

  const close = () => {
    setOpen(false);
    setShare(undefined);
    setLink('');
  };

  joinRef.current = (value) => {
    if (!value?.trim()) return;
    setOpen(true);
    setJoining(true);
    window.ipcRenderer
      .get<JoinedProxyShare>('PROXY_SHARE_JOIN', value.trim())
      .then(
        (joined) => {
          setShare(joined);
          window.dispatchEvent(new Event(CHANGED_EVENT));
        },
        (error) =>
          message.error(errorText(error, 'Could not join the session')),
      )
      .finally(() => setJoining(false));
  };

  useEffect(() => {
    if (window.web) return;
    const join = (value: string | null) => joinRef.current?.(value);
    const pull = () =>
      void window.ipcRenderer
        .invoke<string | null>('proxy-share-link-pending')
        .then(join);
    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text').trim() ?? '';
      if (
        isEditable(event.target) ||
        !text.startsWith(PROXY_SHARE_INVITE_PREFIX)
      )
        return;
      event.preventDefault();
      join(text);
    };
    const onOpen = () => setOpen(true);
    pull();
    document.addEventListener('paste', onPaste);
    window.addEventListener(OPEN_EVENT, onOpen);
    const off = window.ipcRenderer.on('proxy-share-link', pull);
    return () => {
      document.removeEventListener('paste', onPaste);
      window.removeEventListener(OPEN_EVENT, onOpen);
      off();
    };
  }, []);

  if (!share)
    return (
      <Modal
        open={open}
        width={400}
        title="Join a shared session"
        okText="Join"
        okButtonProps={{ disabled: !link.trim(), loading: joining }}
        onOk={() => joinRef.current?.(link)}
        onCancel={close}
        destroyOnHidden
      >
        <Flex vertical gap={token.marginXS}>
          <Text type="secondary">
            Paste the link someone shared with you to watch or play their
            session in Minecraft. You never need their login.
          </Text>
          <Input
            autoFocus
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onPressEnter={() => joinRef.current?.(link)}
            placeholder="jnbot://session/…"
          />
        </Flex>
      </Modal>
    );

  const address = `127.0.0.1:${share.port}`;

  return (
    <Modal
      open
      width={400}
      title={
        <Flex align="center" gap={token.marginSM}>
          <Avatar
            shape="square"
            size={28}
            src={`https://crafthead.net/avatar/${share.account}`}
            icon={<UserOutlined />}
          />
          {share.account}
        </Flex>
      }
      onCancel={close}
      footer={
        <Button
          type="primary"
          icon={<RocketOutlined />}
          loading={launching === share.id}
          onClick={() => void play(share).then((ok) => ok && close())}
        >
          Play
        </Button>
      }
    >
      <Flex vertical gap={token.marginXS}>
        <Text>
          Someone shared this {share.version} session with you.{' '}
          {ACCESS_TEXT[share.access]}
        </Text>
        <Text type="secondary">
          Play opens Minecraft as {name}. You can also connect your own client
          to <Text copyable>{address}</Text>
        </Text>
      </Flex>
    </Modal>
  );
};

export default ProxyShareJoin;
