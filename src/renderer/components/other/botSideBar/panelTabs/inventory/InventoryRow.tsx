import React from 'react';
import { Row, Col } from 'antd';
import ItemSlot from './ItemSlot';
import type { WindowItem } from './Inventory';



interface InventoryRowProps {
  startIndex: number;
  br?: boolean;
  items: WindowItem[];
  selected?: number;
  onHoverSlot?: (slot: number | null) => void;
  botId: number;
  /** Uses the item in the selected slot when that slot is right-clicked. */
  onUse?: () => void;
}

const InventoryRow: React.FC<InventoryRowProps> = ({ startIndex, br, items, selected, onHoverSlot, botId, onUse }) => {
  return (
    <Row gutter={[0, br ? 24 : 0]} style={{ marginTop: br ? '1.5rem' : 0 }}>
      {new Array(9).fill(0).map((_, i) => {
        const isSelected = typeof selected === 'number' && !isNaN(selected) && selected === (i + startIndex) % 9;
        return (
          <Col span={24 / 9} key={i}>
            <ItemSlot
              selected={isSelected}
              onUse={isSelected ? onUse : undefined}
              slot={items[i + startIndex]}
              index={i + startIndex}
              onHoverSlot={onHoverSlot}
              botId={botId}
            />
          </Col>
        );
      })}
    </Row>
  );
};

export default InventoryRow;
