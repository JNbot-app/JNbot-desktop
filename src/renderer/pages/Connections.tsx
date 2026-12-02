import React from 'react';
import { Flex, theme } from 'antd';
import Devices from '../components/connections/Devices';
import Host from '../components/connections/Host';
import RemoteWelcome from '../components/connections/RemoteWelcome';
import { useWelcome } from '../components/other/FeatureWelcome';
import { ServerTypes } from '../components/connections/connectionUtils';
import { selectDevices, useSettingsStore } from '../redux/settings';

const Connections: React.FC = () => {
  const status = useSettingsStore(selectDevices);
  const [welcome, start] = useWelcome(
    !status[ServerTypes.PEER2PEER]?.status && !status.devices?.length,
  );
  return welcome ? <RemoteWelcome onStart={start} /> : <ConnectionsContent />;
};

const ConnectionsContent = () => {
  const { token } = theme.useToken();
  return (
    <Flex vertical gap={token.marginLG} style={{ width: '100%' }}>
      <Host />
      <Devices />
    </Flex>
  );
};

export default Connections;
