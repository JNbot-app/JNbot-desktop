import type { FC, ReactNode } from 'react';
import { Typography } from 'antd';

const SectionLabel: FC<{ children: ReactNode }> = ({ children }) => (
  <Typography.Text
    type="secondary"
    style={{
      fontSize: 10,
      fontWeight: 600,
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      marginBottom: 2,
    }}
  >
    {children}
  </Typography.Text>
);

export default SectionLabel;
