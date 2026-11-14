import type { ChainOptionsPanelData } from 'renderer/components/other/botSideBar/panelTabs';
import { Button, Flex, Form, Input, Space } from 'antd';
import {
  useSettingsStore,
  setChain,
  setChainOptions,
} from '../../../redux/settings';
import ScriptSettings from '../../general/scriptSettings/ScriptSettings';
import { usePanelContext } from '../../other/botSideBar/SidePanelContextProvider';
import {
  DEFAULT_CHAIN_OPTIONS,
  chainOptionSections,
  toChainOptions,
} from './chainOptionsScheme';

type SettingsFields = { name: string; description?: string };

/** The chain's name and description, saved with a button. */
function ChainSettingsForm({ id, creating, onCreated }: ChainOptionsPanelData) {
  const { setPanel } = usePanelContext();
  const chain = useSettingsStore((state) => state.settings.scripts?.chains?.[id]);
  const stored = useSettingsStore((state) => state.settings.scripts?.[id]);
  const [form] = Form.useForm<SettingsFields>();

  const close = () =>
    setPanel((current) => ({ ...current, active: false, data: undefined }));

  const save = ({ name, description }: SettingsFields) => {
    const current = stored ?? (chain ? toChainOptions(chain) : DEFAULT_CHAIN_OPTIONS);
    setChainOptions(id, { ...current, name: name.trim(), description: description?.trim() });
    if (!creating) return close();
    setChain({ id, name: name.trim(), chains: [] });
    onCreated?.(id);
    // Continue with the new chain's options.
    setPanel((panel) => ({ ...panel, data: { id, view: 'options' } satisfies ChainOptionsPanelData }));
  };

  return (
    <Flex vertical gap={16} style={{ minHeight: '100%' }}>
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          name: creating ? '' : stored?.name ?? chain?.name ?? '',
          description: creating ? '' : stored?.description ?? '',
        }}
        onFinish={save}
      >
        <Form.Item
          name="name"
          label="Chain name"
          rules={[{ required: true, whitespace: true, message: 'Enter a chain name.' }]}
        >
          <Input placeholder="e.g. Daily rewards" />
        </Form.Item>
        <Form.Item name="description" label="Description">
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 5 }}
            maxLength={300}
            placeholder="What does this chain do?"
          />
        </Form.Item>
      </Form>
      <Space style={{ marginTop: 'auto', justifyContent: 'flex-end' }}>
        <Button onClick={close}>Cancel</Button>
        <Button type="primary" onClick={() => form.submit()}>
          {creating ? 'Create chain' : 'Save settings'}
        </Button>
      </Space>
    </Flex>
  );
}

/** A chain's settings, or like a plugin, its auto-saved options. */
export default function ChainOptions(data: ChainOptionsPanelData) {
  const { id, creating, view } = data;
  const { optionErrors, clearOptionError } = usePanelContext();
  const chain = useSettingsStore((state) => state.settings.scripts?.chains?.[id]);

  if (creating || view !== 'options') return <ChainSettingsForm {...data} />;

  return (
    <ScriptSettings
      options={chainOptionSections(chain)}
      scriptName={id}
      errors={optionErrors[id]}
      onClearError={(field) => clearOptionError(id, field)}
    />
  );
}
