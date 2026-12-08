import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import type { MapEntity, MapMovement, MapPalette, MapPointer } from './WorldMapClass';
import WorldMap from './WorldMapClass';

import botActionHandler from '../../botActionHandler';

export type BotMapCanvasRef = {
  unloadChunk: (pos: { x: number; z: number }) => void;
  setPlayerPos: (pos: { x: number; y: number; z: number }) => void;
  setMovement: (movement: MapMovement) => void;
  setEntities: (entities: MapEntity[]) => void;
  updateChunk: (chunk: number[], pos: { x: number; z: number }) => void;
  onReady: (cb: () => void) => () => void;
  onClick: (cb: (pos: { x: number; y?: number; z: number }, p: MapPointer) => void) => () => void;
  onEntityClick: (cb: (entity: MapEntity) => void) => () => void;
  focusPlayer: () => void;
  rerender: () => Promise<unknown>;
};

const BotMapCanvas = forwardRef<BotMapCanvasRef, { version: string; palette: MapPalette }>(
  ({ version, palette }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const mapRef = useRef<WorldMap | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        updateChunk: (chunk, pos) => mapRef.current?.loadChunk(chunk, pos),
        unloadChunk: (pos) => mapRef.current?.unloadChunk(pos),
        setPlayerPos: (pos) => mapRef.current?.setPlayerPos(pos),
        setMovement: (movement) => mapRef.current?.setMovement(movement),
        setEntities: (entities) => mapRef.current?.setEntities(entities),
        onReady: (cb) => {
          const m = mapRef.current;
          if (m?.ready) {
            cb();
            return () => {};
          }
          m?.on('ready', cb);
          return () => m?.off('ready', cb);
        },
        onClick: (cb) => {
          const m = mapRef.current;
          m?.on('blockClick', cb);
          return () => m?.off('blockClick', cb);
        },
        onEntityClick: (cb) => {
          const m = mapRef.current;
          m?.on('entityClick', cb);
          return () => m?.off('entityClick', cb);
        },
        focusPlayer: () => mapRef.current?.focusPlayer(),
        rerender: () => {
          const known = mapRef.current?.chunkKeys() ?? new Set<string>();
          return botActionHandler('getChunkDump', {}, true)
            .then((res) => {
              const map = mapRef.current;
              if (!res || !map) return;
              const [chunks, positions, playerPos] = res as [
                number[][],
                [number, number][],
                [number, number, number],
              ];
              map.loadSnapshot(chunks ?? [], positions ?? [], known);
              if (playerPos) map.setPlayerPos({ x: playerPos[0], y: playerPos[1], z: playerPos[2] });
              map.focusPlayer();
            })
            .catch((err) => {
              console.error('Failed to rerender map:', err);
            });
        },
      }),
      [],
    );

    // Create the map once on mount; later palette changes are applied by the effect below.
    /* oxlint-disable react-hooks/exhaustive-deps */
    useLayoutEffect(() => {
      if (!canvasRef.current) return;
      const map = new WorldMap(canvasRef.current, version, palette);
      mapRef.current = map;
      map.init(botActionHandler('getMapBlockNames', {}, true) as Promise<(string | null)[]>);

      return () => {
        map.destroy();
        mapRef.current = null;
      };
    }, []);

    /* oxlint-enable react-hooks/exhaustive-deps */
    useLayoutEffect(() => {
      mapRef.current?.setPalette(palette);
    }, [palette]);

    const handleContextMenu = (event: React.MouseEvent) => {
      event.preventDefault();
    };

    return (
      <div
        id="game-container"
        onContextMenu={handleContextMenu}
        style={{ width: '100%', height: '100%' }}
      >
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </div>
    );
  },
);

export default BotMapCanvas;
