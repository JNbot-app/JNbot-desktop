import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, Flex, Space, Tabs, Typography, theme } from 'antd';
import { YoutubeOutlined } from '@ant-design/icons';
import type { McpApprovalRequest, McpClientGrant } from '../../common/mcp';
import useAppApi from '../hooks/useAppApi';
import useMcp, { refreshMcp } from '../hooks/useMcp';
import { usePanelContext } from '../components/other/botSideBar/SidePanelContextProvider';
import McpHeader from '../components/mcp/McpHeader';
import McpClientsTab from '../components/mcp/McpClientsTab';
import McpApprovalQueue from '../components/mcp/McpApprovalQueue';
import type { ApprovalDecision } from '../components/mcp/McpApprovalItem';
import McpActivityTab from '../components/mcp/McpActivityTab';
import McpConnectModal from '../components/mcp/McpConnectModal';
import McpAccessKeyModal from '../components/mcp/McpAccessKeyModal';
import McpClientPermissionsContent from '../components/mcp/McpClientPermissionsContent';
import McpWelcome from '../components/mcp/McpWelcome';
import { MCP_VIDEO_URL } from '../components/mcp/McpVideo';
import McpConnectOptions from '../components/mcp/McpConnectOptions';
import type { PairingResult } from '../components/mcp/types';

const AIControl: React.FC = () => {
  const { message, modal } = useAppApi();
  const { panel, setPanel } = usePanelContext();
  const { token } = theme.useToken();

  const { snapshot, loaded } = useMcp();
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'local' | 'remote'>('remote');

  const [connectOpen, setConnectOpen] = useState(false);
  const [pairingResult, setPairingResult] = useState<PairingResult>();
  const [permissionsClient, setPermissionsClient] = useState<McpClientGrant>();
  /** Ids of the clients that existed when the setup guide opened; undefined while it is closed. */
  const [guideFrom, setGuideFrom] = useState<string[]>();
  /** First run: the welcome preview stays up until "Get started". */
  const [started, setStarted] = useState(false);

  const [activeTab, setActiveTab] = useState(() =>
    new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('tab') ===
    'activity'
      ? 'activity'
      : 'connections',
  );

  const refresh = useCallback(async () => {
    try {
      await refreshMcp();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : 'Could not load AI access status',
      );
    }
  }, [message]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const statusMode = snapshot.status.mode;
  useEffect(() => {
    if (statusMode !== 'off') setMode(statusMode);
  }, [statusMode]);

  // Nothing connected yet: the setup guide is the page.
  const noClients = loaded && snapshot.clients.length === 0;
  useEffect(() => {
    if (noClients) setGuideFrom((current) => current ?? []);
  }, [noClients]);

  const guideClient = guideFrom
    ? snapshot.clients.find(({ id }) => !guideFrom.includes(id))
    : undefined;

  const pendingApprovals = useMemo(
    () => snapshot.approvals.filter(({ status }) => status === 'pending'),
    [snapshot.approvals],
  );
  const pairings = useMemo(
    () => pendingApprovals.filter(({ tool }) => tool === 'pair_mcp_client'),
    [pendingApprovals],
  );

  const toggleEnabled = async (enabled: boolean, nextMode = mode) => {
    setBusy(true);
    try {
      if (snapshot.status.enabled) {
        await window.ipcRenderer.get('MCP_DISABLE');
      }
      if (enabled) {
        await window.ipcRenderer.get('MCP_ENABLE', { mode: nextMode });
      }
      await refresh();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : 'Could not update AI access',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConnectClient = async (name: string, profiles: string[]) => {
    setBusy(true);
    try {
      const result = await window.ipcRenderer.get<PairingResult>(
        'MCP_PAIR_CLIENT',
        {
          name,
          provider: 'custom',
          profileKeys: profiles,
        },
      );
      setPairingResult(result);
      setConnectOpen(false);
      message.success('AI client connected');
      await refresh();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : 'Could not create access key',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateClient = useCallback(
    async (client: McpClientGrant, update: Partial<McpClientGrant>) => {
      try {
        await window.ipcRenderer.get('MCP_UPDATE_CLIENT', {
          clientId: client.id,
          update,
        });
        setPermissionsClient((current) =>
          current && current.id === client.id ? { ...current, ...update } : current,
        );
        await refresh();
      } catch (error) {
        message.error(
          error instanceof Error ? error.message : 'Could not update client',
        );
      }
    },
    [message, refresh],
  );

  const handleTestConnection = useCallback(
    async (client: McpClientGrant) => {
      try {
        const result = await window.ipcRenderer.get<{
          ok: boolean;
          message: string;
        }>('MCP_TEST_CLIENT', { clientId: client.id });
        if (result.ok) {
          message.success(result.message);
        } else {
          message.error(result.message);
        }
      } catch (error) {
        message.error(
          error instanceof Error ? error.message : 'Connection test failed',
        );
      }
    },
    [message],
  );

  const handleRotateToken = useCallback(
    async (client: McpClientGrant) => {
      try {
        const result = await window.ipcRenderer.get<{
          token: string;
          endpoint?: string;
          stdio: Record<string, unknown>;
        }>('MCP_ROTATE_TOKEN', { clientId: client.id });
        setPairingResult({ client, ...result });
      } catch (error) {
        message.error(
          error instanceof Error ? error.message : 'Could not rotate access key',
        );
      }
    },
    [message],
  );

  const handleRemoveClient = useCallback(
    (client: McpClientGrant) => {
      modal.confirm({
        title: `Remove ${client.name}?`,
        content: 'Its access token will be invalidated immediately.',
        okText: 'Remove',
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            await window.ipcRenderer.get('MCP_REMOVE_CLIENT', {
              clientId: client.id,
            });
            if (permissionsClient?.id === client.id) {
              setPermissionsClient(undefined);
            }
            message.success('Client removed');
            await refresh();
          } catch (error) {
            message.error(
              error instanceof Error ? error.message : 'Could not remove client',
            );
          }
        },
      });
    },
    [message, modal, permissionsClient?.id, refresh],
  );

  const handleDecideApproval = async (
    approval: McpApprovalRequest,
    { approved, remember, profileKeys }: ApprovalDecision,
  ) => {
    try {
      await window.ipcRenderer.get('MCP_DECIDE_APPROVAL', {
        approvalId: approval.id,
        approved,
        rememberFor15Minutes: remember,
        profileKeys,
      });
      if (approved) {
        message.success('Request approved');
      } else {
        message.info('Request denied');
      }
      await refresh();
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : 'Could not decide approval',
      );
    }
  };

  const handleClearAudit = () => {
    modal.confirm({
      title: 'Clear AI Activity History?',
      content: 'All past logged events will be cleared.',
      okText: 'Clear',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await window.ipcRenderer.get('MCP_CLEAR_AUDIT');
          message.success('History cleared');
          await refresh();
        } catch (error) {
          message.error(
            error instanceof Error ? error.message : 'Could not clear history',
          );
        }
      },
    });
  };

  const handleResetLink = () => {
    modal.confirm({
      title: 'Reset your JNbot link?',
      content: 'The old link stops working. Add the new link to your AI apps again.',
      okText: 'Reset',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await window.ipcRenderer.get('MCP_RESET_LINK');
          message.success('New link created');
          await refresh();
        } catch (error) {
          message.error(error instanceof Error ? error.message : 'Could not reset link');
        }
      },
    });
  };

  const handleCopy = async (value: string, label = 'Copied') => {
    await navigator.clipboard.writeText(value);
    message.success(label);
  };

  const handleOpenPermissions = (client: McpClientGrant) => {
    setPermissionsClient(client);
    setPanel({
      active: true,
      tab: 'mcp-client-access',
      data: {
        label: `${client.name} access`,
        content: (
          <McpClientPermissionsContent
            client={client}
            onUpdateClient={handleUpdateClient}
          />
        ),
      },
    });
  };

  // Sync side panel if open
  useEffect(() => {
    if (panel.tab !== 'mcp-client-access') return;
    if (!permissionsClient) {
      if (panel.active) {
        setPanel((current) => ({ ...current, active: false }));
      }
      return;
    }
    const label = `${permissionsClient.name} access`;
    setPanel((current) => ({
      ...current,
      data: {
        label,
        content: (
          <McpClientPermissionsContent
            client={permissionsClient}
            onUpdateClient={handleUpdateClient}
          />
        ),
      },
    }));
  }, [handleUpdateClient, panel.active, panel.tab, permissionsClient, setPanel]);

  const connectionEndpoint =
    snapshot.status.remoteEndpoint ?? snapshot.status.endpoint;

  const modals = (
    <>
      <McpConnectModal
        open={connectOpen}
        busy={busy}
        onCancel={() => setConnectOpen(false)}
        onConnect={handleConnectClient}
      />
      <McpAccessKeyModal
        pairingResult={pairingResult}
        connectionEndpoint={connectionEndpoint}
        onClose={() => setPairingResult(undefined)}
        onCopy={handleCopy}
      />
    </>
  );

  if (noClients && !started) {
    return <McpWelcome onStart={() => setStarted(true)} />;
  }

  if (guideFrom) {
    return (
      <Flex vertical gap={token.marginLG} style={{ width: '100%', maxWidth: 760, margin: '0 auto' }}>
        <Flex justify="space-between" align="center" gap={token.marginMD}>
          <Typography.Title level={3} style={{ margin: 0 }}>
            Connect an AI assistant
          </Typography.Title>
          <Space>
            <Button icon={<YoutubeOutlined />} href={MCP_VIDEO_URL} target="_blank" rel="noreferrer noopener">
              Watch video
            </Button>
            <Button onClick={() => (noClients ? setStarted(false) : setGuideFrom(undefined))}>Back</Button>
          </Space>
        </Flex>
        <McpApprovalQueue
          approvals={pendingApprovals.filter(({ tool }) => tool !== 'pair_mcp_client')}
          onDecide={handleDecideApproval}
        />
        <McpConnectOptions
          status={snapshot.status}
          pairings={pairings}
          connected={guideClient}
          busy={busy}
          onEnableRemote={() => void toggleEnabled(true, 'remote')}
          onDecide={handleDecideApproval}
          onCreateAccessKey={() => setConnectOpen(true)}
          onDone={() => setGuideFrom(undefined)}
        />
        {modals}
      </Flex>
    );
  }

  const localOnly = mode === 'local';

  return (
    <div style={{ width: '100%' }}>
      <Flex vertical gap={token.marginLG}>
        <McpHeader
          status={snapshot.status}
          localOnly={localOnly}
          busy={busy || !loaded}
          onConnect={() => setGuideFrom(snapshot.clients.map(({ id }) => id))}
          onToggleEnabled={(enabled) => void toggleEnabled(enabled)}
          onToggleLocalOnly={() => {
            const next = localOnly ? 'remote' : 'local';
            if (snapshot.status.enabled) void toggleEnabled(true, next);
            else setMode(next);
          }}
          onCopy={handleCopy}
          onResetLink={handleResetLink}
        />

        <McpApprovalQueue
          approvals={pendingApprovals}
          onDecide={handleDecideApproval}
        />

        <Card styles={{ body: { paddingTop: token.paddingXS } }}>
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              {
                key: 'connections',
                label: (
                  <Space size={6}>
                    Clients
                    <Badge
                      count={snapshot.clients.length}
                      color={token.colorFillSecondary}
                      style={{ color: token.colorTextSecondary }}
                    />
                  </Space>
                ),
                children: (
                  <McpClientsTab
                    clients={snapshot.clients}
                    onOpenPermissions={handleOpenPermissions}
                    onTestConnection={handleTestConnection}
                    onRotateToken={handleRotateToken}
                    onRemoveClient={handleRemoveClient}
                  />
                ),
              },
              {
                key: 'activity',
                label: 'Activity',
                children: (
                  <McpActivityTab
                    snapshot={snapshot}
                    onRefresh={refresh}
                    onClearAudit={handleClearAudit}
                  />
                ),
              },
            ]}
          />
        </Card>
      </Flex>

      {modals}
    </div>
  );
};

export default AIControl;
