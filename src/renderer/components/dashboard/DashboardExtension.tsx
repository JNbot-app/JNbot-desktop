import type { FC } from 'react';
import { Fragment } from 'react';
import ExtensionOptionsButton from '../uiExtension/ExtensionOptionsButton';
import ExtensionSurface from '../uiExtension/ExtensionSurface';
import { useSurfaceExtensions } from '../uiExtension/useExtensions';
import SectionHeading from './SectionHeading';

/** A dashboard section per UI extension of the active profile that has one. */
const DashboardExtension: FC = () => {
  const { profileKey, extensions } = useSurfaceExtensions('dashboard');
  return (
    <>
      {extensions?.map((extension) => (
        <Fragment key={extension.pluginId}>
          <SectionHeading extra={<ExtensionOptionsButton extension={extension} />}>{extension.title}</SectionHeading>
          <ExtensionSurface profileKey={profileKey} pluginId={extension.pluginId} surface="dashboard" />
        </Fragment>
      ))}
    </>
  );
};

export default DashboardExtension;
