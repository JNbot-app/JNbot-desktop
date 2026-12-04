import React from 'react';
import { Flex, Select, theme } from 'antd';
import { FaPlay } from 'react-icons/fa';
import Card from '../Card';
import AccountButton from './AccountButton';
import PlayButton from './PlayButton';
import { LoaderIcon } from './InstallationRail';
import { useLauncherSettings } from '../../hooks/useLauncherSettings';

/** Dashboard shortcut to the launcher: installation, alt and Play. */
const QuickPlayCard: React.FC = () => {
  const { token } = theme.useToken();
  const { launcher, installation, update } = useLauncherSettings();

  return (
    <Card icon={<FaPlay />} title="Play Minecraft">
      <Flex vertical gap={token.marginSM}>
        <Flex gap={token.marginXS}>
          <Select
            aria-label="Installation"
            value={installation.id}
            onChange={(selected) => update({ selected })}
            style={{ flex: 1, minWidth: 0 }}
            options={launcher.installations.map((i) => ({
              value: i.id,
              label: (
                <Flex align="center" gap={token.marginXS}>
                  <LoaderIcon flags={i.launcherFlags} size={12} />
                  {i.name}
                </Flex>
              ),
            }))}
          />
          <AccountButton
            size="middle"
            username={launcher.username}
            onSelect={(username) => update({ username })}
          />
        </Flex>
        <PlayButton size="default" installationId={installation.id} username={launcher.username} />
      </Flex>
    </Card>
  );
};

export default QuickPlayCard;
