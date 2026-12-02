import React from 'react';
import { Flex, theme } from 'antd';
import type { McpClientGrant } from '../../../common/mcp';
import McpClientCard from './McpClientCard';

interface McpClientsTabProps {
  clients: McpClientGrant[];
  onOpenPermissions: (client: McpClientGrant) => void;
  onTestConnection: (client: McpClientGrant) => void;
  onRotateToken: (client: McpClientGrant) => void;
  onRemoveClient: (client: McpClientGrant) => void;
}

const McpClientsTab: React.FC<McpClientsTabProps> = ({ clients, ...cardActions }) => {
  const { token } = theme.useToken();
  return (
    <Flex vertical gap={token.marginSM}>
      {clients.map((client) => (
        <McpClientCard key={client.id} client={client} {...cardActions} />
      ))}
    </Flex>
  );
};

export default McpClientsTab;
