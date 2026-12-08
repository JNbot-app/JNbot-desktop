import type { FC } from 'react';
import { Card, Descriptions, Flex, Tag, theme } from 'antd';
import type { AltWithData } from 'main/src/types';
import { playerSkinUrl } from 'common/uiExtension';

/** Player view for profiles without a UI extension: the local alt data only. */
const DefaultPlayerView: FC<{ username: string; alt?: AltWithData }> = ({ username, alt }) => {
  const { token } = theme.useToken();
  const ranks = Object.entries(alt?.data?.ranks ?? {}).filter(([, rank]) => !!rank);
  const gkits = Object.entries(alt?.data?.gkits ?? {}).filter(([, items]) => items.length);

  return (
    <Flex vertical gap={token.margin}>
      <Flex justify="center">
        <img
          src={playerSkinUrl(username)}
          alt={username}
          referrerPolicy="no-referrer"
          style={{ height: 180, imageRendering: 'pixelated' }}
        />
      </Flex>
      {ranks.length > 0 && (
        <Card size="small" title="Ranks">
          <Descriptions
            size="small"
            column={1}
            items={ranks.map(([gamemode, rank]) => ({ key: gamemode, label: gamemode, children: rank }))}
          />
        </Card>
      )}
      {gkits.length > 0 && (
        <Card size="small" title="GKits">
          <Descriptions
            size="small"
            column={1}
            items={gkits.map(([gamemode, items]) => ({
              key: gamemode,
              label: gamemode,
              children: (
                <Flex wrap gap={token.marginXXS}>
                  {items.map((item) => (
                    <Tag key={item} style={{ marginInlineEnd: 0 }}>{item}</Tag>
                  ))}
                </Flex>
              ),
            }))}
          />
        </Card>
      )}
    </Flex>
  );
};

export default DefaultPlayerView;
