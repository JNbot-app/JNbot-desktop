import type { FC } from 'react';
import { Empty, Flex, Typography, theme } from 'antd';
import { useParams } from 'react-router-dom';
import ExtensionOptionsButton from '../components/uiExtension/ExtensionOptionsButton';
import ExtensionSurface from '../components/uiExtension/ExtensionSurface';
import { useSurfaceExtensions } from '../components/uiExtension/useExtensions';

/** Full-page view for a UI extension exporting a `page` surface. */
const ExtensionPage: FC = () => {
  const { pluginId = '' } = useParams<{ pluginId: string }>();
  const { profileKey, extensions } = useSurfaceExtensions('page');
  const { token } = theme.useToken();
  const extension = extensions?.find((candidate) => candidate.pluginId === pluginId);

  if (extensions && !extension) {
    return (
      <Flex align="center" justify="center" style={{ minHeight: '60vh' }}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="This extension is not enabled on the current profile." />
      </Flex>
    );
  }

  return (
    <Flex vertical gap={token.marginMD} style={{ padding: token.paddingLG, minWidth: 0 }}>
      {extension && (
        <Flex align="center" justify="space-between" gap={token.marginSM}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {extension.title}
          </Typography.Title>
          <ExtensionOptionsButton extension={extension} />
        </Flex>
      )}
      {profileKey && pluginId && (
        <ExtensionSurface profileKey={profileKey} pluginId={pluginId} surface="page" />
      )}
    </Flex>
  );
};

export default ExtensionPage;
