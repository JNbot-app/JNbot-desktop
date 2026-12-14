import React, { useEffect, useState } from 'react';
import { Modal, Tabs, Input, Button, Form, Flex, Select, Popconfirm } from 'antd';
import { InfoCircleOutlined, SettingOutlined } from '@ant-design/icons';
import type { MacroInfo } from '../macros/types';

import SettingsBuilder from '../general/scriptSettings/SettingsBuilder';
import type { ScriptSettingsSection } from '../general/scriptSettings/ScriptSettingsProps.d';
import { useNavigate } from 'react-router-dom';
import { PLUGIN_DESCRIPTION_MAX, PLUGIN_NAME_MAX } from '../../../common/pluginInfoLimits';
import BannerEditor from './BannerEditor';

const { TextArea } = Input;

interface PluginSettingsModalProps {
  visible: boolean;
  onClose: () => void;
  macroData: MacroInfo;
  onSave: (updatedMacro: MacroInfo) => void;
}

const PluginSettingsModal: React.FC<PluginSettingsModalProps> = ({
  visible,
  onClose,
  macroData,
  onSave,
}) => {
  const [form] = Form.useForm();
  const [activeTab, setActiveTab] = useState('general');
  const [bannerUrl, setBannerUrl] = useState(macroData.banner || '');
  const [configSections, setConfigSections] = useState<ScriptSettingsSection[]>(
    macroData.config || [],
  );
  const navigate = useNavigate();
  const scriptType = Form.useWatch('scriptType', form);
  const name = Form.useWatch('name', form);

  // Sync the form/config from `macroData` only when the modal opens. Re-running
  // this on every `macroData` identity change (the parent recreates the object
  // on unrelated re-renders) would clobber unsaved builder edits — e.g. options
  // just added would be reverted to the last saved config.
  useEffect(() => {
    if (!visible) return;
    form.setFieldsValue({
      name: macroData.name,
      description: macroData.description,
      scriptType: macroData.scriptType,
      network: macroData.network ?? [],
    });
    setBannerUrl(macroData.banner || '');
    setConfigSections(macroData.config || []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const handleSave = () => {
    form.validateFields().then((values) => {
      const updatedMacro: MacroInfo = {
        ...macroData,
        name: values.name.trim(),
        description: values.description,
        scriptType: values.scriptType,
        banner: bannerUrl || undefined,
        config: configSections.length > 0 ? configSections : undefined,
        network: values.scriptType === 'profileUi' && values.network?.length ? values.network : undefined,
      };
      onSave(updatedMacro);
      onClose();
    }, () => {
      // Invalid fields already show their error; jump to the tab holding them.
      setActiveTab('general');
    });
  };

  const deleteMacro = () => {
    if (!macroData) return;
    window.ipcRenderer.get('DELETE_MACRO', macroData);
    setTimeout(() => navigate('/plugins'), 250);
  };

  return (
    <Modal
      title={`Edit Plugin: ${macroData.name}`}
      open={visible}
      onCancel={onClose}
      footer={[
        <Popconfirm
          key="delete"
          title="Are you sure to delete this plugin?"
          onConfirm={deleteMacro}
          okText="Delete"
          cancelText="No"
          okButtonProps={{ danger: true }}
        >
          <Button danger>Delete</Button>
        </Popconfirm>,
        <Button key="cancel" onClick={onClose}>
          Cancel
        </Button>,
        <Button key="save" type="primary" onClick={handleSave}>
          Save Changes
        </Button>,
      ]}
      width={860}
      styles={{ body: { padding: '12px 0 0' } }}
    >
      <Form form={form} layout="vertical">
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'general',
              forceRender: true,
              label: (
                <span>
                  <InfoCircleOutlined /> General
                </span>
              ),
              children: (
                <div style={{ padding: '0 24px' }}>
                  <BannerEditor name={name || macroData.name} value={bannerUrl} onChange={setBannerUrl} />

                  <Flex gap={16}>
                    <Form.Item
                      name="name"
                      label="Name"
                      style={{ flex: 1 }}
                      rules={[
                        { required: true, message: 'Please enter a plugin name' },
                        { max: PLUGIN_NAME_MAX, message: `Name must be ${PLUGIN_NAME_MAX} characters or fewer` },
                        { whitespace: true, message: 'Name cannot be blank' },
                      ]}
                    >
                      <Input placeholder="Enter plugin name" showCount maxLength={PLUGIN_NAME_MAX} />
                    </Form.Item>

                    <Form.Item name="scriptType" label="Type" style={{ width: 200 }}>
                      <Select>
                        <Select.Option value="script">Plugin</Select.Option>
                        <Select.Option value="action">Action</Select.Option>
                        <Select.Option value="profileUi">Profile UI</Select.Option>
                        <Select.Option value="botExtension" disabled>Bot extension (deprecated)</Select.Option>
                      </Select>
                    </Form.Item>
                  </Flex>

                  <Form.Item
                    name="description"
                    label="Description"
                    rules={[
                      { max: PLUGIN_DESCRIPTION_MAX, message: `Description must be ${PLUGIN_DESCRIPTION_MAX} characters or fewer` },
                    ]}
                  >
                    <TextArea
                      rows={4}
                      placeholder="Describe what your plugin does..."
                      showCount
                      maxLength={PLUGIN_DESCRIPTION_MAX}
                    />
                  </Form.Item>

                  {scriptType === 'profileUi' && (
                    <Form.Item
                      name="network"
                      label="Allowed sites"
                      tooltip="The only sites this extension may fetch from. Use *.example.com to include subdomains."
                      rules={[
                        {
                          validator: (_, hosts: string[] = []) =>
                            hosts.every((host) => /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host))
                              ? Promise.resolve()
                              : Promise.reject(new Error('Enter host names like api.example.com')),
                        },
                      ]}
                    >
                      <Select mode="tags" placeholder="api.example.com" tokenSeparators={[',', ' ']} open={false} />
                    </Form.Item>
                  )}
                </div>
              ),
            },
            {
              key: 'config',
              forceRender: true,
              label: (
                <span>
                  <SettingOutlined /> Configuration
                </span>
              ),
              children: (
                <div style={{ padding: '0 24px' }}>
                  <SettingsBuilder
                    sections={configSections}
                    onChange={setConfigSections}
                    title="Plugin Configuration"
                    description="Define settings that users can customize when using your plugin"
                  />
                </div>
              ),
            },
          ]}
        />
      </Form>
    </Modal>
  );
};

export default PluginSettingsModal;
