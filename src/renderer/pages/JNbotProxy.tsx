import React, { useEffect } from 'react';
import { Col, Flex, Row, theme } from 'antd';
import ProxyHeader from '../components/proxy/ProxyHeader';
import ProxyCard from '../components/proxy/ProxyCard';
import RecordingList from '../components/proxy/RecordingList';
import ProxyWelcome from '../components/proxy/ProxyWelcome';
import { useWelcome } from '../components/other/FeatureWelcome';
import {
  useSettingsStore,
  selectScripts,
  selectJNbotProxyInfo,
} from '../redux/settings';
import type { ProxyInfo } from '../redux/store';
import JoinShareCard from '../components/proxy/JoinShareCard';

const JNbotProxy: React.FC = () => {
  const { token } = theme.useToken();
  const scripts = useSettingsStore(selectScripts);
  const proxyInfo: ProxyInfo | null = useSettingsStore(selectJNbotProxyInfo);
  const sessions = proxyInfo?.sessions ?? [];
  const proxyInstanceId = scripts.getInstanceIdsByName('jnbotproxy')[0];
  const isActive = !!proxyInstanceId;
  const [welcome, dismissWelcome] = useWelcome(!isActive, 'proxy');

  useEffect(() => {
    const scriptInstanceId = scripts.getInstanceIdsByName('jnbotproxy')[0];
    if (proxyInfo === null && isActive && scriptInstanceId) {
      scripts.send(scriptInstanceId, 'PROXY:GET_INFO', {});
    }
  }, [proxyInfo, scripts, isActive]);

  const startProxy = async () => {
    await scripts.startScript({ script: 'jnbotproxy', arguments: {} });
  };

  const stopProxy = () => {
    scripts.stop(proxyInstanceId);
  };

  if (welcome) return <ProxyWelcome onStart={dismissWelcome} />;

  return (
    <Flex vertical gap={token.marginLG} style={{ width: '100%' }}>
      <ProxyHeader
        isActive={isActive}
        connectedCount={sessions.reduce(
          (count, session) => count + session.participants.length,
          0,
        )}
        onStartProxy={startProxy}
        onStopProxy={stopProxy}
      />

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10} xl={9}>
          <Flex vertical gap={token.marginMD}>
            <ProxyCard
              isProxyActive={isActive}
              sessions={sessions}
              shares={proxyInfo?.shares ?? []}
              scriptInstanceId={proxyInstanceId}
              onStartProxy={startProxy}
            />
            <JoinShareCard />
          </Flex>
        </Col>

        <Col xs={24} lg={14} xl={15}>
          <RecordingList />
        </Col>
      </Row>
    </Flex>
  );
};

export default JNbotProxy;
