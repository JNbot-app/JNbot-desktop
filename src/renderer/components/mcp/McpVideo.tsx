import React, { useState } from 'react';
import { Flex, Typography, theme } from 'antd';
import { PlayCircleFilled } from '@ant-design/icons';

const VIDEO_ID = 'P7op2CjSrrQ';
/** The video showing how to connect an AI assistant and what it can do. */
export const MCP_VIDEO_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;

/**
 * Thumbnail that opens the video in the browser. YouTube's embedded player
 * refuses to play from the packaged app (file://, no referrer), so no iframe.
 */
const McpVideo: React.FC = () => {
  const { token } = theme.useToken();
  const [hover, setHover] = useState(false);
  return (
    <a
      href={MCP_VIDEO_URL}
      target="_blank"
      rel="noreferrer noopener"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'relative',
        display: 'block',
        width: '100%',
        aspectRatio: '16 / 9',
        overflow: 'hidden',
        borderRadius: token.borderRadiusLG,
        background: token.colorFillQuaternary,
        boxShadow: hover ? token.boxShadowSecondary : token.boxShadowTertiary,
        transition: `box-shadow ${token.motionDurationMid}`,
      }}
    >
      <img
        src={`https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`}
        alt="Video: chat with your bots"
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: hover ? 'scale(1.03)' : undefined,
          transition: `transform ${token.motionDurationSlow}`,
        }}
      />
      <Flex
        align="center"
        justify="center"
        style={{ position: 'absolute', inset: 0, background: token.colorBgMask }}
      >
        <PlayCircleFilled style={{ fontSize: token.controlHeightLG * 1.5, color: token.colorTextLightSolid }} />
      </Flex>
      <Typography.Text
        strong
        style={{
          position: 'absolute',
          insetInlineStart: token.padding,
          insetBlockEnd: token.paddingSM,
          color: token.colorTextLightSolid,
        }}
      >
        Watch how it works
      </Typography.Text>
    </a>
  );
};

export default McpVideo;
