import { McAnsiText } from './Mc';
import ItemIcon from './ItemIcon';
import type { FC } from 'react';
import { Fragment, memo } from 'react';
import { Tooltip, Typography } from 'antd';
import type { WindowItem } from './Inventory';
import botEvents from '../../../../../utils/botEvents';

type ItemSlotProps = {
  index: number;
  slot: WindowItem;
  selected?: boolean;
  onHoverSlot?: (slot: number | null) => void;
  botId: number;
  /** Right-clicking this slot uses its item, like right-clicking in game. */
  onUse?: () => void;
};

const TOOLTIP_CLASS_NAMES = { root: 'item-tooltip tooltip-mc-text' };
const TOOLTIP_STYLES = {
  container: {
    background: 'transparent',
    padding: 0,
    border: 0,
    pointerEvents: 'none' as const,
    width: 'max-content',
  },
  root: { maxWidth: '800px', fontSize: '1em' },
};
const TOOLTIP_ALIGN = { offset: [10, -25] };
const COUNT_TEXT_STYLE: React.CSSProperties = {
  fontSize: '1.2em',
  fontWeight: '800',
  position: 'absolute',
  transform: 'translate(15px, 20px)',
  color: 'black',
  zIndex: 97,
};

const ItemSlot: FC<ItemSlotProps> = ({
  index,
  slot,
  selected,
  onHoverSlot,
  botId,
  onUse,
}) => {
  const handleLeftClick = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      botEvents.action(botId, 'inventoryClick', {
        slot: index,
        button: 0,
        mode: 1,
      });
    } else {
      botEvents.action(botId, 'inventoryClick', { slot: index, button: 0 });
    }
  };
  const handleRightClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (onUse && !e.shiftKey) onUse();
    else if (e.shiftKey) {
      botEvents.action(botId, 'inventoryClick', {
        slot: index,
        button: 1,
        mode: 1,
      });
    } else {
      botEvents.action(botId, 'inventoryClick', { slot: index, button: 1 });
    }
  };

  const handleMouseEnter = () => onHoverSlot?.(index);
  const handleMouseLeave = () => onHoverSlot?.(null);

  const renderTooltip = slot
    ? () => (
        <div style={{ pointerEvents: 'none' }}>
          <McAnsiText
            text={slot.display?.name || slot.displayName}
            fontSize={16}
          />
          <br />

          {(slot.display?.lore ? slot.display.lore.split('\n') : []).map(
            (info, i) => (
              <Fragment key={i}>
                <McAnsiText text={info} fontSize={16} />
                <br />
              </Fragment>
            ),
          )}
        </div>
      )
    : null;

  return (
    <Tooltip
      classNames={TOOLTIP_CLASS_NAMES}
      styles={TOOLTIP_STYLES}
      mouseEnterDelay={0}
      mouseLeaveDelay={0}
      arrow={false}
      placement="rightTop"
      align={TOOLTIP_ALIGN}
      title={renderTooltip}
    >
      <div>
        <div
          className={'item-slot ' + (selected ? 'item-slot-selected' : '')}
          onClick={handleLeftClick}
          onContextMenu={handleRightClick}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <ItemIcon name={slot?.name} size={45} alt={slot?.displayName} />
          <Typography.Text className="unselectable" style={COUNT_TEXT_STYLE}>
            {slot?.count > 1 ? slot.count : ''}
          </Typography.Text>
        </div>
      </div>
    </Tooltip>
  );
};

export default memo(ItemSlot);
