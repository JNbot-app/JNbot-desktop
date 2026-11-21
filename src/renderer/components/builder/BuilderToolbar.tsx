import { App, Button, Dropdown, Flex, Popover, Select, Table, Tooltip, Typography, Upload } from 'antd';
import { DownloadOutlined, ReloadOutlined, UploadOutlined, UnorderedListOutlined } from '@ant-design/icons';
import type { Blueprint } from 'common/builder/blueprint';
import { EXAMPLE_SPECS } from 'common/builder/examples';
import { exportSchematic, importSchematic, SCHEMATIC_EXTENSIONS, type SchematicFormat } from 'common/builder/schematic';
import { downloadBlob } from '../../utils/download';

type Props = {
  blueprint?: Blueprint;
  onExample: (id: string) => void;
  onReroll?: () => void;
  onImport: (blueprint: Blueprint) => void;
};

const EXAMPLES = Object.entries(EXAMPLE_SPECS).map(([value, spec]) => ({ value, label: spec.name ?? value }));

const BuilderToolbar = ({ blueprint, onExample, onReroll, onImport }: Props) => {
  const { message } = App.useApp();

  const exportAs = async (format: SchematicFormat) => {
    if (!blueprint) return;
    const data = await exportSchematic(blueprint, format);
    const name = (blueprint.meta.name ?? 'build').replace(/[^\w-]+/g, '_').toLowerCase();
    downloadBlob(new Blob([data]), `${name}.${format}`);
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
    <Flex gap="small" align="center" wrap>
      <Select placeholder="Example" options={EXAMPLES} onChange={onExample} style={{ width: 150 }} value={null} />
      <Tooltip title="New seed">
        <Button icon={<ReloadOutlined />} onClick={onReroll} disabled={!onReroll} />
      </Tooltip>
      <Flex flex={1} />
      {blueprint && (
        <Typography.Text type="secondary">
          {blueprint.size.join(' × ')} · {blueprint.blockCount.toLocaleString()} blocks
        </Typography.Text>
      )}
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
      <Upload accept={SCHEMATIC_EXTENSIONS.join(',')} showUploadList={false} beforeUpload={importFile}>
        <Button icon={<UploadOutlined />}>Import</Button>
      </Upload>
      <Dropdown
        disabled={!blueprint}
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
    </Flex>
  );
};

export default BuilderToolbar;
