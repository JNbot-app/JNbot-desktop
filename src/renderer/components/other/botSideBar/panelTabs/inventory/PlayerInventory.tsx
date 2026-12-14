import React from 'react';
import { Row, Col, Typography } from 'antd';
import { MdArrowForward } from 'react-icons/md';
import { playerSkinUrl } from 'common/uiExtension';
import ItemSlot from './ItemSlot';
import type { WindowItem } from './Inventory';

interface PlayerInventoryProps {
  items: WindowItem[];
  botId: number;
  username?: string;
}

const PlayerInventory: React.FC<PlayerInventoryProps> = ({ items, botId, username }) => {
  return (
    <Row gutter={16}>
      <div style={{marginLeft:"0.5rem"}}>
        <div >
          <Row gutter={[0, 0]}>
            <div>

             <ItemSlot slot={items[5]} index={5} botId={botId} />
            <ItemSlot slot={items[6]} index={6} botId={botId} />
            <ItemSlot slot={items[7]} index={7} botId={botId} />
            <ItemSlot slot={items[8]} index={8} botId={botId} />

            </div>
          </Row>
        </div>
      </div>
      <div>
        <div
          style={{
            height: '230px',
            width: '156px',
            background: '#000',
            border: '3px solid',
            borderColor: '#373737 #fff #fff #373737',
          }}
        >
          {username && (
            <img
              height="200px"
              style={{ display: 'block', margin: '12px auto 0', imageRendering: 'pixelated' }}
              src={playerSkinUrl(username)}
              referrerPolicy="no-referrer"
              alt={username}
            />
          )}
        </div>
      </div>
      <div>
        <div style={{ position: 'relative', top: '175px', height: '55px' }}>
          <ItemSlot slot={items[45]} index={45} botId={botId} />
        </div>
      </div>
      <Col md={6}>
        <div style={{ position: 'relative', marginLeft: '2px' }}>
          <Typography.Text type="secondary" className="mc-font" style={{ position: 'absolute', marginTop: '0.5rem' }}>
            Crafting
          </Typography.Text>
          <Row gutter={[8, 8]} style={{ position: 'relative', top: '2.7rem',left:"0.5rem" }}>
            <div>
              <ItemSlot slot={items[1]} index={1} botId={botId} />
              <ItemSlot slot={items[3]} index={3} botId={botId} />
            </div>
            <div>
              <ItemSlot slot={items[2]} index={2} botId={botId} />
              <ItemSlot slot={items[4]} index={4} botId={botId} />
            </div>
          </Row>
        </div>
      </Col>
      <Col md={1}>
        <Typography.Text type="secondary" style={{ position: 'relative', top: '5rem', left: '-1.2rem', fontSize: 40 }}>
          <MdArrowForward aria-hidden />
        </Typography.Text>
      </Col>
         <div style={{ position: 'relative', left: '5px', top: '4.5rem' }}>
          <ItemSlot slot={items[0]} index={0} botId={botId} />
        </div>
      <Col md={5}>

      </Col>
    </Row>
  );
};

export default PlayerInventory;
