import React, { useContext, useMemo, useState } from 'react';
import { Empty, Flex, Input, theme } from 'antd';
import { ImportOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useSettingsStore, selectAlts, changeAltOrder } from '../../redux/settings';
import { AppContext } from '../../redux/appContext';
import ImportAlts from '../alts/ImportAlts';
import { Page, Press, Skin } from './ui';

/** One account's head; drag it to put it somewhere else in the order. */
const AccountTile: React.FC<{ username: string; playing: boolean; onOpen: () => void }> = ({ username, playing, onOpen }) => {
  const { token } = theme.useToken();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: username });
  return (
    <button
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      type="button"
      className="sp-press"
      title={playing ? `${username} · playing` : username}
      onClick={onOpen}
      style={{
        '--sp-ledge': '2px',
        position: 'relative',
        zIndex: isDragging ? 1 : undefined,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: token.marginXS,
        padding: `${token.paddingSM}px ${token.paddingXS}px`,
        cursor: isDragging ? 'grabbing' : 'pointer',
        fontFamily: 'inherit',
        fontSize: 13,
        fontWeight: 600,
        color: token.colorText,
        borderRadius: 16,
        border: 0,
        background: isDragging ? token.colorPrimaryBg : token.colorFillQuaternary,
        transform: CSS.Translate.toString(transform),
        transition,
        contentVisibility: isDragging ? undefined : 'auto',
        containIntrinsicSize: '104px',
      } as React.CSSProperties}
    >
      <Skin username={username} size={48} style={{ borderRadius: 8 }} />
      <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{username}</span>
      {playing && (
        <span aria-label="Playing" style={{ position: 'absolute', top: 8, right: 8, width: 10, height: 10, borderRadius: '50%', background: token.colorSuccess }} />
      )}
    </button>
  );
};

/** Every account as a small head; tap one to join, edit or remove it, drag it to reorder. */
const SimpleAccounts: React.FC = () => {
  const { token } = theme.useToken();
  const alts = useSettingsStore(selectAlts);
  const playing = useSettingsStore((s) => s.activeBots);
  const { openAccountProfile, openAltEditor } = useContext(AppContext);
  const [query, setQuery] = useState('');

  const online = useMemo(() => new Set(playing.map((b) => b.username)), [playing]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? alts.filter((a) => a.username.toLowerCase().includes(q)) : alts;
  }, [alts, query]);
  // A small move before it picks up, so a tap still opens the account.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const at = (id: unknown) => alts.findIndex((a) => a.username === id);
    changeAltOrder({ source: at(active.id), destination: at(over.id) });
  };

  return (
    <Page>
      <Flex vertical gap={token.marginLG}>
        <Flex gap={token.marginSM} align="center">
          {alts.length > 12 && (
            <Input
              allowClear
              size="large"
              prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
              placeholder={`Search ${alts.length} accounts`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ maxWidth: 320, borderRadius: 14 }}
            />
          )}
          <Flex gap={token.marginXS} align="center" style={{ marginInlineStart: 'auto' }}>
            <ImportAlts
              trigger={(open) => (
                <Press size={44} icon={<ImportOutlined />} onClick={open}>
                  Import
                </Press>
              )}
            />
            <Press tone="primary" size={44} icon={<PlusOutlined />} onClick={() => openAltEditor()}>
              Add
            </Press>
          </Flex>
        </Flex>

        {shown.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={alts.length ? 'No matches' : 'No accounts yet'} />
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={shown.map((a) => a.username)} strategy={rectSortingStrategy} disabled={!!query.trim()}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: token.marginXS }}>
                {shown.map(({ username }) => (
                  <AccountTile key={username} username={username} playing={online.has(username)} onOpen={() => openAccountProfile(username)} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </Flex>
    </Page>
  );
};

export default SimpleAccounts;
