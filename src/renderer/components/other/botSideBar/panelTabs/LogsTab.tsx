import { useEffect, useRef, useState } from 'react';
import { Button, Flex, Input, Tooltip, theme } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { ConsoleLogRef } from 'renderer/windows/console/ConsoleLog';
import ConsoleLog from 'renderer/windows/console/ConsoleLog';
import useAppApi from 'renderer/hooks/useAppApi';
import type { FullLogMessage } from 'main/src/types';

const LogsTab = () => {
  const consoleBoxRef = useRef<ConsoleLogRef>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const app = useAppApi();
  const { token } = theme.useToken();

  useEffect(() => {
    window.ipcRenderer.get('GET_LOGS').then((data) => {
      consoleBoxRef.current?.set(data.logs);
    });

    const removeAppendMessages = window.ipcRenderer.on(
      'LOGS',
      (data: FullLogMessage[]) => {
        consoleBoxRef.current?.addLogs(data);
      },
    );

    return () => {
      removeAppendMessages();
    };
  }, []);

  const clear = () => {
    consoleBoxRef.current?.clearConsole();
  };

  const copyLogs = async () => {
    if (!consoleBoxRef.current?.copy) {
      app.message.error('Unable to copy logs');
      return;
    }
    try {
      await consoleBoxRef.current.copy();
      app.message.success('Logs copied to clipboard');
    } catch (e) {
      app.message.error('Unable to copy logs');
    }
  };

  return (
    <Flex vertical gap={token.marginXS} style={{ height: '100%' }}>
      <Flex align="center" gap={2}>
        <Input
          aria-label="Search logs"
          placeholder="Search logs"
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          allowClear
          variant="filled"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          style={{ flex: 1, minWidth: 0, marginRight: token.marginXXS }}
        />
        <Tooltip title="Clear">
          <Button type="text" icon={<DeleteOutlined />} onClick={clear} aria-label="Clear logs" />
        </Tooltip>
        <Tooltip title="Copy">
          <Button type="text" icon={<CopyOutlined />} onClick={copyLogs} aria-label="Copy logs" />
        </Tooltip>
      </Flex>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          borderRadius: token.borderRadiusLG,
          background: token.colorBgLayout,
          padding: token.paddingXS,
          overflow: 'hidden',
        }}
      >
        <ConsoleLog ref={consoleBoxRef} searchQuery={searchQuery} />
      </div>
    </Flex>
  );
};

export default LogsTab;
