import { Button, Popconfirm, Tooltip } from 'antd';
import { CloudServerOutlined } from '@ant-design/icons';
import { switchToLocal } from '../../common/desktopRemote';

/** Top-bar marker shown while this window controls a remote JNbot. */
export default function RemoteIndicator() {
  return (
    <Popconfirm
      title="Controlling a remote JNbot"
      okText="Back to local"
      onConfirm={switchToLocal}
      placement="bottomRight"
    >
      <Tooltip title="Connected to a remote JNbot">
        <Button
          type="text"
          size="small"
          icon={<CloudServerOutlined />}
          aria-label="Remote connection"
        />
      </Tooltip>
    </Popconfirm>
  );
}
