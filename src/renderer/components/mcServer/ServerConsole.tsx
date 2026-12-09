import { useEffect, useRef, useState } from 'react';
import { Alert, Empty, Flex, Input, Skeleton, theme } from 'antd';
import { CodeOutlined } from '@ant-design/icons';
import VirtualList, { type ListRef } from 'rc-virtual-list';
import type { MinecraftServerSummary } from '../../../common/minecraftServers';
import useAppApi from '../../hooks/useAppApi';

interface ServerConsoleProps {
  server: MinecraftServerSummary;
}

interface ConsoleLine {
  id: number;
  text: string;
}

const MAX_LINES = 2000;
const LINE_HEIGHT = 20;

const ServerConsole = ({ server }: ServerConsoleProps) => {
  const { message } = useAppApi();
  const [command, setCommand] = useState('');
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [listHeight, setListHeight] = useState(400);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<ListRef>(null);
  const nextIdRef = useRef(1);
  const { token } = theme.useToken();
  const serverId = server.id;
  const canSendCommand =
    server.role === 'host' && server.source === 'dedicated';

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const inner = el.clientHeight - token.paddingMD * 2;
      if (inner > 40) setListHeight(inner);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [token.paddingMD]);

  useEffect(() => {
    let active = true;
    setLines([]);
    setLoadError(undefined);
    setLoading(true);

    const disposeLog = window.ipcRenderer.on(
      'MC_SERVER_LOG',
      ({ id, line }: { id: string; line: string }) => {
        if (id !== serverId) return;
        const entry: ConsoleLine = { id: nextIdRef.current++, text: line };
        setLines((current) => [...current.slice(-(MAX_LINES - 1)), entry]);
      },
    );

    const loadInitialLines = async () => {
      try {
        const initialLines = (await window.ipcRenderer.get(
          'MC_SERVER_CONSOLE_LINES',
          { id: serverId },
        )) as string[];
        if (active) {
          const mapped: ConsoleLine[] = initialLines.map((text) => ({
            id: nextIdRef.current++,
            text,
          }));
          setLines((current) => [...mapped, ...current].slice(-MAX_LINES));
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadInitialLines().catch((error: unknown) => {
      if (active) {
        setLoadError(error instanceof Error ? error.message : String(error));
        message.error(error instanceof Error ? error.message : String(error));
      }
      return undefined;
    });

    return () => {
      active = false;
      disposeLog?.();
    };
  }, [serverId, message]);

  useEffect(() => {
    if (lines.length > 0) {
      listRef.current?.scrollTo({ index: lines.length - 1, align: 'bottom' });
    }
  }, [lines.length]);

  const send = async () => {
    if (!command.trim()) return;
    try {
      await window.ipcRenderer.get('MC_SERVER_CONSOLE_COMMAND', {
        id: server.id,
        command: command.trim(),
      });
      setCommand('');
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <Flex vertical gap="middle" style={{ height: '100%' }}>
      <div
        ref={containerRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'hidden',
          padding: token.paddingMD,
          background: token.colorBgLayout,
          borderRadius: token.borderRadius,
          border: `${token.lineWidth}px solid ${token.colorBorderSecondary}`,
        }}
      >
        {loading ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : loadError ? (
          <Alert
            type="error"
            showIcon
            title="Console output could not be loaded"
            description={loadError}
          />
        ) : lines.length ? (
          <VirtualList
            ref={listRef}
            data={lines}
            height={listHeight}
            itemHeight={LINE_HEIGHT}
            itemKey="id"
          >
            {(item) => (
              <div
                style={{
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  fontFamily: token.fontFamilyCode,
                  color: token.colorText,
                  lineHeight: `${LINE_HEIGHT}px`,
                }}
              >
                {item.text || ' '}
              </div>
            )}
          </VirtualList>
        ) : (
          <Empty
            image={
              <CodeOutlined style={{ fontSize: token.fontSizeHeading2 }} />
            }
            description="No output yet"
          />
        )}
      </div>
      {canSendCommand && (
        <Input.Search
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          onSearch={send}
          enterButton="Send"
          maxLength={4096}
          placeholder={
            server.state === 'online'
              ? 'Enter a server command'
              : 'Start the server to send commands'
          }
          disabled={server.state !== 'online'}
        />
      )}
    </Flex>
  );
};

export default ServerConsole;
