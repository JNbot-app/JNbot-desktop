import React from 'react';
import InventoryRow from './InventoryRow';
import { Typography } from 'antd';
import type { WindowItem } from './Inventory';

interface ChestWindowProps {
  endIndex: number;
  items: WindowItem[];
  botId: number;
}

const ChestWindow: React.FC<ChestWindowProps> = ({ endIndex, items, botId }) => {
  return (
    <>
      {new Array(Math.ceil(endIndex / 9)).fill(0).map((_, i) => (
        <InventoryRow key={i} items={items} startIndex={i * 9} botId={botId} />
      ))}
      <Typography.Text type="secondary" className="mc-font" style={{ display: 'block', marginTop: '0.5rem' }}>
        Inventory
      </Typography.Text>
    </>
  );
};

export default ChestWindow;
