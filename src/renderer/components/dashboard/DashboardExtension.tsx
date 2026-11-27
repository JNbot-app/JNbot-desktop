import { FC } from 'react';
import { theme } from 'antd';
import ExtensionSurface from '../uiExtension/ExtensionSurface';
import { useExtensionSurfaces } from '../uiExtension/useExtensionSurfaces';

/** The active profile's own dashboard, when its UI extension has one. */
const DashboardExtension: FC = () => {
  const { token } = theme.useToken();
  const { profileKey, surfaces } = useExtensionSurfaces();
  if (!surfaces?.includes('dashboard')) return null;
  return (
    <div style={{ marginTop: token.margin }}>
      <ExtensionSurface profileKey={profileKey} surface="dashboard" />
    </div>
  );
};

export default DashboardExtension;
