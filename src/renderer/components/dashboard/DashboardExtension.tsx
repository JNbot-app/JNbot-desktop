import { FC } from 'react';
import ExtensionOptionsButton from '../uiExtension/ExtensionOptionsButton';
import ExtensionSurface from '../uiExtension/ExtensionSurface';
import { useExtensionSurfaces } from '../uiExtension/useExtensionSurfaces';
import SectionHeading from './SectionHeading';

/** The active profile's own dashboard section, when its UI extension has one. */
const DashboardExtension: FC = () => {
  const { profileKey, name, surfaces } = useExtensionSurfaces();
  if (!surfaces?.includes('dashboard')) return null;
  return (
    <>
      <SectionHeading extra={<ExtensionOptionsButton />}>{name || 'Profile'}</SectionHeading>
      <ExtensionSurface profileKey={profileKey} surface="dashboard" />
    </>
  );
};

export default DashboardExtension;
