import type { FC, PropsWithChildren, ReactNode } from 'react';
import { Divider, Flex, theme, Typography } from 'antd';

/** `extra` is shown at the end of the heading, e.g. a button. */
const SectionHeading: FC<PropsWithChildren<{ extra?: ReactNode }>> = ({ children, extra }) => {
  const { token } = theme.useToken();
  return (
    <>
      <Flex
        align="center"
        justify="space-between"
        gap={token.marginXS}
        style={{ marginTop: token.marginXL, marginBottom: token.marginSM }}
      >
        <Typography.Title level={3} style={{ margin: 0 }}>
          {children}
        </Typography.Title>
        {extra}
      </Flex>
      <Divider style={{ marginBlock: `0 ${token.marginLG}px` }} />
    </>
  );
};

export default SectionHeading;
