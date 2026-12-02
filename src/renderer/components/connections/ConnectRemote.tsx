import { useState } from 'react';
import { Input, Modal, Typography } from 'antd';
import { connectToRemote } from '../../../common/desktopRemote';

interface ConnectRemoteProps {
  open: boolean;
  onClose: () => void;
}

/** Switches this desktop app to control another JNbot through its access link. */
const ConnectRemote = ({ open, onClose }: ConnectRemoteProps) => {
  const [link, setLink] = useState('');
  const [error, setError] = useState('');

  const connect = () => {
    try {
      connectToRemote(link);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Modal
      title="Connect to remote JNbot"
      open={open}
      okText="Connect"
      okButtonProps={{ disabled: !link.trim() }}
      onOk={connect}
      onCancel={onClose}
      destroyOnHidden
    >
      <Input
        autoFocus
        placeholder="Access link"
        value={link}
        status={error ? 'error' : undefined}
        onChange={(e) => {
          setLink(e.target.value);
          setError('');
        }}
        onPressEnter={connect}
      />
      {error && <div style={{ marginTop: 4 }}><Typography.Text type="danger">{error}</Typography.Text></div>}
    </Modal>
  );
};

export default ConnectRemote;
