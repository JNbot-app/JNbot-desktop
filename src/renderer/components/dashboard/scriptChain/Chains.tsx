import YourChains from './YourChains';
import ScriptChain from './ScriptChain';
import { CHAIN_OPTIONS_TAB, type ChainOptionsPanelData } from 'renderer/components/other/botSideBar/panelTabs';
import { usePanelContext } from '../../other/botSideBar/SidePanelContextProvider';
import { useState } from 'react';
import type { Chain } from '../../../../main/src/types';
import { Col, Row } from 'antd';
import { setChain } from '../../../redux/settings';

export type SelectedChain = Chain | null;

const Chains = () => {
  const [selectedChain, setSelectedChain] = useState('');
  const { setPanel } = usePanelContext();

  const saveChain = (next: SelectedChain) => {
    if (next) setChain(next);
  };

  const openPanel = (data: ChainOptionsPanelData) =>
    setPanel({ active: true, tab: CHAIN_OPTIONS_TAB, data });

  const create = () =>
    openPanel({ id: Date.now().toString(), creating: true, onCreated: setSelectedChain });

  const edit = (view: ChainOptionsPanelData['view']) => {
    if (selectedChain) openPanel({ id: selectedChain, view });
  };

  return (
    <Row gutter={[16, 16]}>
      <Col md={8} sm={12} xs={24}>
        <YourChains
          selectedChainId={selectedChain}
          setSelectedChain={setSelectedChain}
          onCreate={create}
        />
      </Col>
      <Col md={16} sm={12} xs={24}>
        <ScriptChain
          selectedChainId={selectedChain}
          setSelectedChain={setSelectedChain}
          onSaveChain={saveChain}
          onEditSettings={() => edit('settings')}
          onEditOptions={() => edit('options')}
        />
      </Col>
    </Row>
  );
};

export default Chains;
