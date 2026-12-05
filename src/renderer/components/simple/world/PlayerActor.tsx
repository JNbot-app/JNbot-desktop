import React, { useEffect, useRef } from 'react';
import { Popover, theme } from 'antd';
import { AltGrid } from '../../mcLauncher/AccountButton';
import BotModel, { P } from './BotModel';
import { lookHead, turnModel, useLife, type Spot } from './BotActor';

/**
 * You, on the Play tab: the alt you play as, standing in the world. Click it to
 * play as another. While the game starts it turns and walks into the world.
 */
const PlayerActor: React.FC<{
  username: string;
  spot: Spot;
  moving: boolean;
  launching: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (username: string) => void;
}> = ({ username, spot, moving, launching, open, onOpenChange, onPick }) => {
  const { token } = theme.useToken();
  const model = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const m = model.current;
    m?.classList.toggle('jn-walking', launching);
    turnModel(m, launching ? 180 : 0);
    lookHead(m);
  }, [launching]);
  useLife(model, moving && !launching);

  return (
    <div className="jn-actor" style={{ transform: `translate(${spot.x}px, ${spot.y}px)` }}>
      <Popover
        open={open}
        onOpenChange={onOpenChange}
        trigger="click"
        placement="top"
        destroyOnHidden
        content={
          <AltGrid
            username={username}
            onSelect={(name) => {
              onOpenChange(false);
              onPick(name);
            }}
          />
        }
      >
        <div
          className={`jn-bot${launching ? '' : ' jn-you'}${open ? ' jn-open' : ''}`}
          data-world="player"
          style={{ left: -8 * P, top: -32 * P, width: 16 * P, height: 32 * P }}
        >
          <span className="jn-shadow" />
          <span className="jn-nameplate" style={{ background: token.colorBgSpotlight, color: token.colorTextLightSolid }}>
            {username || 'Pick an alt'}
          </span>
          <div className="jn-view">
            <BotModel ref={model} username={username || 'MHF_Steve'} />
          </div>
        </div>
      </Popover>
    </div>
  );
};

export default PlayerActor;
