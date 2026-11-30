import { Popover, Typography } from 'antd';
import { BulbOutlined } from '@ant-design/icons';
import { explainConnectionError } from '../../../common/connectionErrors';

/** Plain-language explanation under a log line with a network error code (ENOTFOUND, ECONNRESET, ...). */
const ConnectionErrorHint = ({ message }: { message: string }) => {
  const explanation = explainConnectionError(message, 'desktop');
  if (!explanation) return null;

  const content = (
    <div style={{ maxWidth: 420 }}>
      <Typography.Paragraph>{explanation.summary}</Typography.Paragraph>
      <ul style={{ paddingLeft: 18, margin: 0 }}>
        {explanation.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
    </div>
  );

  return (
    <Popover content={content} title={explanation.title} trigger="click">
      <Typography.Link style={{ fontSize: 13 }}>
        <BulbOutlined /> {explanation.title} ({explanation.code}): what does this mean?
      </Typography.Link>
    </Popover>
  );
};

export default ConnectionErrorHint;
