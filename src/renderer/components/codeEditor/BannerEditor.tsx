import React, { useState } from 'react';
import { Button, Input, Popover, Space, theme } from 'antd';
import { DeleteOutlined, PictureOutlined } from '@ant-design/icons';
import ScriptArt from '../general/ScriptArt';

const BANNER_URL_MAX = 500;

const isImageUrl = (url: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol) && url.length <= BANNER_URL_MAX;
  } catch {
    return false;
  }
};

interface BannerEditorProps {
  name: string;
  value: string;
  onChange: (url: string) => void;
}

/** The plugin's banner as a header, changed from a popover; shows the name's emblem when unset. */
const BannerEditor: React.FC<BannerEditorProps> = ({ name, value, onChange }) => {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const invalid = draft.trim() !== '' && !isImageUrl(draft.trim());

  const openChange = (next: boolean) => {
    if (next) setDraft(value);
    setOpen(next);
  };

  const apply = () => {
    if (invalid) return;
    onChange(draft.trim());
    setOpen(false);
  };

  return (
    <div
      style={{
        position: 'relative',
        height: 150,
        marginBottom: token.marginLG,
        borderRadius: token.borderRadiusLG,
        overflow: 'hidden',
        border: `1px solid ${token.colorBorderSecondary}`,
      }}
    >
      <ScriptArt name={name} banner={value || undefined} cover />
      <Space size={token.marginXS} style={{ position: 'absolute', right: token.marginSM, bottom: token.marginSM }}>
        {value && <Button size="small" icon={<DeleteOutlined />} onClick={() => onChange('')} aria-label="Remove banner" />}
        <Popover
          open={open}
          onOpenChange={openChange}
          trigger="click"
          placement="bottomRight"
          content={
            <Space.Compact style={{ width: 340 }}>
              <Input
                autoFocus
                value={draft}
                status={invalid ? 'error' : undefined}
                placeholder="https://example.com/banner.png"
                onChange={(e) => setDraft(e.target.value)}
                onPressEnter={apply}
                allowClear
              />
              <Button type="primary" disabled={invalid} onClick={apply}>
                Apply
              </Button>
            </Space.Compact>
          }
        >
          <Button size="small" icon={<PictureOutlined />}>
            {value ? 'Change banner' : 'Add banner'}
          </Button>
        </Popover>
      </Space>
    </div>
  );
};

export default BannerEditor;
