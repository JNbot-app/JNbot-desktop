import { Button, Checkbox, Flex, Select, Typography, theme } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { JOIN_KIND_LABELS } from '../../../common/joinBehaviour';
import type { ServerDetection } from '../../../common/serverDetection';
import { selectSharedAlts, useSettingsStore } from '../../redux/settings';

const { Text } = Typography;

interface Props {
  host: string;
  port: number;
  /** Add the chosen gamemodes (and the detected version and premium mode) to the profile. */
  onApply: (detection: ServerDetection, names: string[]) => void;
}

type State =
  | { step: 'idle' }
  | { step: 'running' }
  | { step: 'error'; error: string }
  | { step: 'done'; detection: ServerDetection; chosen: string[] };

/** A bot joins the server, opens its gamemode menu and offers what it finds. */
const ServerGamemodeFinder = ({ host, port, onApply }: Props) => {
  const { token } = theme.useToken();
  const alts = useSettingsStore(selectSharedAlts);
  const [state, setState] = useState<State>({ step: 'idle' });
  const [account, setAccount] = useState<string>();

  const find = async (withAccount?: string) => {
    setState({ step: 'running' });
    try {
      const detection = await window.ipcRenderer.get<ServerDetection>('DETECT_SERVER', { host, port, account: withAccount });
      setState({ step: 'done', detection, chosen: detection.gamemodes.map(({ name }) => name) });
    } catch (error) {
      setState({ step: 'error', error: error instanceof Error ? error.message : 'Could not look around this server.' });
    }
  };

  const apply = (detection: ServerDetection, names: string[]) => {
    onApply(detection, names);
    setState({ step: 'idle' });
  };

  if (state.step === 'idle' || state.step === 'running' || state.step === 'error')
    return (
      <Flex vertical gap={token.marginXXS} align="flex-start" style={{ marginBottom: token.marginLG }}>
        <Button
          icon={<SearchOutlined />}
          loading={state.step === 'running'}
          disabled={!host}
          onClick={() => void find(account)}
        >
          {state.step === 'running' ? 'Looking around the server…' : 'Find gamemodes on the server'}
        </Button>
        <Text type={state.step === 'error' ? 'danger' : 'secondary'}>
          {state.step === 'error'
            ? state.error
            : state.step === 'running'
              ? `A bot is joining ${host} to open its gamemode menu. This takes up to a minute.`
              : !host && 'Enter the server address first.'}
        </Text>
      </Flex>
    );

  const { detection, chosen } = state;
  return (
    <Flex
      vertical
      gap={token.marginSM}
      style={{
        marginBottom: token.marginLG,
        padding: token.padding,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
      }}
    >
      <Text>{detection.summary}</Text>

      {detection.needsAccount && (
        <Flex gap={token.marginXS}>
          <Select
            showSearch
            value={account}
            placeholder="Premium alt"
            options={alts.map(({ username }) => ({ value: username, label: username }))}
            onChange={setAccount}
            style={{ minWidth: 200 }}
          />
          <Button disabled={!account} onClick={() => void find(account)}>
            Look again
          </Button>
        </Flex>
      )}

      {detection.gamemodes.length > 0 && (
        <Checkbox.Group
          value={chosen}
          onChange={(next) => setState({ ...state, chosen: next as string[] })}
          style={{ display: 'flex', flexDirection: 'column', gap: token.marginXXS }}
        >
          {detection.gamemodes.map(({ name, join }) => (
            <Checkbox key={name} value={name}>
              {name} <Text type="secondary">· {JOIN_KIND_LABELS[join.kind]}</Text>
            </Checkbox>
          ))}
        </Checkbox.Group>
      )}

      <Flex gap={token.marginXS}>
        {detection.gamemodes.length > 0 ? (
          <Button type="primary" disabled={!chosen.length} onClick={() => apply(detection, chosen)}>
            Add {chosen.length} gamemode{chosen.length === 1 ? '' : 's'}
          </Button>
        ) : (
          !detection.needsAccount && (
            <Button type="primary" onClick={() => apply(detection, [])}>
              OK
            </Button>
          )
        )}
        <Button type="text" onClick={() => setState({ step: 'idle' })}>
          Cancel
        </Button>
      </Flex>
    </Flex>
  );
};

export default ServerGamemodeFinder;
