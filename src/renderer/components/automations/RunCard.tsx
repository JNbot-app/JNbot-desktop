import type { ReactNode } from 'react';
import { Button, Card, Collapse, Flex, Tooltip, Typography, theme } from 'antd';
import { PlayCircleOutlined, RobotOutlined } from '@ant-design/icons';
import type { AutomationSessionStatus } from '../../../common/automation';
import RunStatus from './RunStatus';

const { Text } = Typography;

interface RunCardProps {
  /** a running replay, AI run or practice */
  session?: AutomationSessionStatus;
  hasSteps: boolean;
  /** e.g. "Take 2" */
  takeLabel?: string;
  /** "Play with AI", folded away so exact replay stays the obvious choice */
  ai: ReactNode;
  onReplay: () => void;
  onControl: (action: 'pause' | 'resume' | 'stop') => void;
}

/** Runs what was recorded: exact replay up front, playing with AI one click further. */
export default function RunCard({
  session,
  hasSteps,
  takeLabel,
  ai,
  onReplay,
  onControl,
}: RunCardProps) {
  const { token } = theme.useToken();

  return (
    <Card title="Run" style={{ borderColor: token.colorBorderSecondary }}>
      <Flex vertical gap={token.marginMD}>
        {session && <RunStatus session={session} onControl={onControl} />}

        <Flex vertical gap={token.marginXXS}>
          <Tooltip title={session ? 'Stop what is running first' : undefined}>
            <Button
              type="primary"
              block
              icon={<PlayCircleOutlined />}
              disabled={!hasSteps || !!session}
              onClick={onReplay}
            >
              Replay exactly
            </Button>
          </Tooltip>
          <Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
            {hasSteps
              ? `Repeats ${takeLabel ?? 'the steps'} from the same spot`
              : 'Record a take first'}
          </Text>
        </Flex>

        <Collapse
          size="small"
          items={[
            {
              key: 'ai',
              label: (
                <Flex align="center" gap={token.marginXS}>
                  <RobotOutlined style={{ color: token.colorPrimary }} />
                  <Text>Play with AI</Text>
                </Flex>
              ),
              children: ai,
            },
          ]}
        />
      </Flex>
    </Card>
  );
}
