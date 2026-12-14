import { useState } from 'react';
import { Button, Flex, Typography, theme } from 'antd';
import { BulbOutlined, DownOutlined } from '@ant-design/icons';
import type {
  ConnectionErrorExplanation,
} from '../../../common/connectionErrors';
import {
  explainConnectionError,
} from '../../../common/connectionErrors';

/** Toggle that reveals {@link ConnectionErrorDetails}. */
export const HowToFixButton = ({
  open,
  onToggle,
  label = 'How to fix',
}: {
  open: boolean;
  onToggle: () => void;
  label?: React.ReactNode;
}) => (
  <Button
    size="small"
    icon={<BulbOutlined />}
    aria-expanded={open}
    onClick={onToggle}
  >
    {label}
    <DownOutlined rotate={open ? 180 : 0} style={{ fontSize: 10 }} />
  </Button>
);

/** What the error means and what to try. */
export const ConnectionErrorDetails = ({
  explanation,
}: {
  explanation: ConnectionErrorExplanation;
}) => {
  const { token } = theme.useToken();
  return (
    <Flex
      vertical
      gap={token.marginXXS}
      style={{ fontSize: token.fontSizeSM, maxWidth: 520 }}
    >
      <Typography.Text type="secondary">{explanation.summary}</Typography.Text>
      <ul style={{ paddingLeft: token.paddingMD, margin: 0 }}>
        {explanation.steps.map((step) => (
          <li key={step}>
            <Typography.Text type="secondary">{step}</Typography.Text>
          </li>
        ))}
      </ul>
    </Flex>
  );
};

/** Plain-language explanation under a log line with a network error code (ENOTFOUND, ECONNRESET, ...). */
const ConnectionErrorHint = ({ message }: { message: string }) => {
  const [open, setOpen] = useState(false);
  const { token } = theme.useToken();
  const explanation = explainConnectionError(message, 'desktop');
  if (!explanation) return null;

  return (
    <Flex
      vertical
      align="flex-start"
      gap={token.marginXS}
      style={{ marginTop: token.marginXXS, fontFamily: token.fontFamily }}
    >
      <HowToFixButton
        open={open}
        onToggle={() => setOpen((value) => !value)}
        label={`${explanation.title}: how to fix`}
      />
      {open && <ConnectionErrorDetails explanation={explanation} />}
    </Flex>
  );
};

export default ConnectionErrorHint;
