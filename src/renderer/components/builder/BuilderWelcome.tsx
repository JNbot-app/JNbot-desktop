import React, { useMemo } from 'react';
import { Flex, theme } from 'antd';
import { buildFromSpec } from 'common/builder/engine';
import { EXAMPLE_SPECS } from 'common/builder/examples';
import FeatureWelcome, { ChatBubble } from '../other/FeatureWelcome';
import BlueprintPreview from './BlueprintPreview';

const BuilderWelcome: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const { token } = theme.useToken();
  const { blueprint } = useMemo(() => buildFromSpec(EXAMPLE_SPECS.manor), []);
  return (
    <FeatureWelcome
      title="Describe it, see it built"
      description="Tell an AI what you want to build and see it right away in 3D. Then take it into Minecraft."
      note="Works with Litematica and WorldEdit."
      onStart={onStart}
    >
      <Flex vertical gap={token.marginLG}>
        <ChatBubble from="you" text="Build a medieval manor with a tower" />
        <div style={{ height: 280, borderRadius: token.borderRadiusLG, overflow: 'hidden' }}>
          <BlueprintPreview blueprint={blueprint} maxY={blueprint.size[1] - 1} />
        </div>
      </Flex>
    </FeatureWelcome>
  );
};

export default BuilderWelcome;
