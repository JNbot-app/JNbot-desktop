import { App, Button, Dropdown, Flex, Popover, Space, Table, Tooltip, Typography, Upload, theme } from 'antd';
import { DownloadOutlined, UploadOutlined, UnorderedListOutlined } from '@ant-design/icons';
import type { Blueprint } from 'common/builder/blueprint';
import { exportSchematic, importSchematic, SCHEMATIC_EXTENSIONS, type SchematicFormat } from 'common/builder/schematic';
import { downloadBlob } from '../../utils/download';

type Props = {
  blueprint?: Blueprint;
  onImport: (blueprint: Blueprint) => void;
};

/** Overlay on the preview: build size on the left, file actions on the right. */
const BuilderToolbar = ({ blueprint, onImport }: Props) => {
  const { message } = App.useApp();
  const { token } = theme.useToken();

  const exportAs = async (format: SchematicFormat) => {
    if (!blueprint) return;
    const data = await exportSchematic(blueprint, format);
    const name = (blueprint.meta.name ?? 'build').replace(/[^\w-]+/g, '_').toLowerCase();
    downloadBlob(new Blob([new Uint8Array(data)]), `${name}.${format}`);
  };

  const importFile = async (file: File) => {
    try {
      onImport(await importSchematic(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.\w+$/, '')));
    } catch (error) {
      message.error((error as Error).message);
    }
    return false;
  };

  return (
    <Flex align="center" justify="space-between" gap="small" style={{ position: 'absolute', inset: '0 0 auto 0', padding: token.paddingXS, pointerEvents: 'none' }}>
      <Typography.Text type="secondary">
        {blueprint && `${blueprint.size.join(' × ')} · ${blueprint.blockCount.toLocaleString()} blocks`}
      </Typography.Text>
      <Space.Compact style={{ pointerEvents: 'auto' }}>
        <Popover
          trigger="click"
          placement="bottomRight"
          content={
            <Table
              size="small"
              style={{ width: 320 }}
              pagination={false}
              scroll={{ y: 360 }}
              rowKey="name"
              columns={[{ dataIndex: 'name', title: 'Block' }, { dataIndex: 'count', title: 'Count', align: 'right' }]}
              dataSource={blueprint?.materials().map(([name, count]) => ({ name, count }))}
            />
          }
        >
          <Tooltip title="Materials">
            <Button icon={<UnorderedListOutlined />} disabled={!blueprint} />
          </Tooltip>
        </Popover>
        <Tooltip title="Import schematic">
          <Upload accept={SCHEMATIC_EXTENSIONS.join(',')} showUploadList={false} beforeUpload={importFile}>
            <Button icon={<UploadOutlined />} />
          </Upload>
        </Tooltip>
        <Dropdown
          disabled={!blueprint}
          placement="bottomRight"
          menu={{
            items: [
              { key: 'litematic', label: 'Litematica (.litematic)' },
              { key: 'schem', label: 'WorldEdit (.schem)' },
            ],
            onClick: ({ key }) => exportAs(key as SchematicFormat),
          }}
        >
          <Button icon={<DownloadOutlined />}>Export</Button>
        </Dropdown>
      </Space.Compact>
    </Flex>
  );
};

export default BuilderToolbar;
