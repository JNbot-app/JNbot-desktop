import WebRTC_client from '../../../common/WebRTC_client';
import type { Address, EndpointTransport, TransportFrame } from '../../../common/messaging';
import MessengerSocket from './MessengerSocket';

class PeerMessengerTransport implements EndpointTransport {
  private readonly receivers = new Set<(frame: TransportFrame) => void>();

  constructor(private readonly webRTC: WebRTC_client) {
    webRTC.on('messenger:frame', (frame: TransportFrame) => {
      for (const receiver of this.receivers) receiver(frame);
    });
  }

  send(frame: TransportFrame): void {
    this.webRTC.send('messenger:frame', frame);
  }

  async sendAsync(frame: TransportFrame): Promise<void> {
    this.send(frame);
  }

  subscribe(receiver: (frame: TransportFrame) => void): () => void {
    this.receivers.add(receiver);
    return () => this.receivers.delete(receiver);
  }
}

class PeerSocket extends MessengerSocket {
  private webRTC!: WebRTC_client;
  private uid: string | null = null;
  private deviceId: string | null = null;
  private password: string | null = null;
  public disconnected = true;

  async login() {
    const params = new URLSearchParams(window.location.search);

    this.uid = params.get('room');

    // get password
    this.password = params.get('token');
    // get deviceId
    this.deviceId = params.get('id');

    this.uid ??= window.localStorage.getItem('roomId');

    this.password ??= window.localStorage.getItem('roomPass');
    this.deviceId ??= window.localStorage.getItem('deviceToken');
    if (!this.uid) this.uid = prompt('Enter room id');
    if (!this.deviceId) this.deviceId = prompt('Enter device id');
    if (!this.password) this.password = prompt('Enter device token');

    if (!this.password || !this.deviceId || !this.uid) return false;
    window.localStorage.setItem('roomId', this.uid);
    window.localStorage.setItem('roomPass', this.password);
    window.localStorage.setItem('deviceToken', this.deviceId);
    return true;
  }

  async connect() {
    this.disconnected = false;
    this.login();
    if (!this.uid || !this.deviceId || !this.password)
      return console.error('Missing uid, deviceId or password');

    if (this.webRTC) {
      console.log('Terminating existing connection...');
      this.webRTC.stop();
    }
    this.webRTC = await WebRTC_client.getInstance(
      this.uid,
      this.deviceId,
      this.password,
    );
    this.webRTC.on('messenger:assigned', (address: Address) =>
      this.attach(address, new PeerMessengerTransport(this.webRTC)),
    );

    this.webRTC.on('peer:error', (error) => {
      console.log('Peer error', error);
      if (error.error) error = error.error;
      this.snackbar?.error({
        message: error,
      });
      this.setUIStatus?.('Connection error');

      if (typeof error !== 'object' || error === null) {
        this.disconnected = true;
        return;
      }
      if ('retry' in error && typeof error.retry === 'boolean') {
        this.disconnected = !error.retry;
      }
    });
    this.webRTC.on('peer:disconnected', () => {
      this.setUIStatus?.('Disconnected');
      if (!this.disconnected) {
        this.snackbar?.warning({
          message: 'Peer disconnected. Reconnecting...',
        });
        this.webRTC.reconnect();
      }
    });

    this.webRTC.on('peer:answer_sent', () =>
      this.setUIStatus?.('Waiting for peer to connect...'),
    );
    this.webRTC.on('peer:joining_room', () =>
      this.setUIStatus?.('Joining room...'),
    );

    this.webRTC.on('peer:connected', () => {
      console.log('Peer connected ');
      this.setUIStatus?.('connected');
      this.snackbar?.success({ message: 'Peer successfully connected ' });
    });
    console.log('Creating webRTC connection....');

    await this.webRTC.connect();
    await this.webRTC.enableWebRTC();
    console.log('Connected?');
  }

  public emit(event: string, data?: any) {
    if (!this.webRTC.isConnected)
      return console.error('Cannot emit because not connected');
    this.webRTC.send(event, [data]);
  }

  public on(event: string, callback: (...args: any[]) => void): Function {
    this.webRTC.on(event, callback);
    return super.on(event, callback);
  }

  public send(event: string, data: any) {
    if (this.messenger) return super.send(event, data);
    this.webRTC.send('send', [event, data]);
  }

  public action(action: string, data?: any) {
    if (this.messenger) return super.action(action, data);
    this.webRTC.send('action', [action, data]);
  }

  async get(event: string, data?: any) {
    if (this.messenger) return super.get(event, data);
    return this.sendWithAck('get', [event, data]);
  }

  async invoke(event: string, data?: any) {
    if (this.messenger) return super.invoke(event, data);
    return this.sendWithAck('invoke', [event, data]);
  }

  private sendWithAck(event: string, data: any[]) {
    return new Promise((resolve, reject) => {
      const id = event + Math.random().toString();
      const timeout = window.setTimeout(() => {
        reject(new Error(`${event} request timed out`));
      }, 30_000);
      this.webRTC.once(id, (value) => {
        window.clearTimeout(timeout);
        resolve(value);
      });
      this.webRTC.send(event, [...data, id]);
    });
  }

  removeAllListeners(event: string) {
    super.removeAllListeners(event);
    this.webRTC.removeAllListeners(event);
  }

  removeListener(event: string, callback: (...args: any[]) => void) {
    super.removeListener(event, callback);
    this.webRTC.removeListener(event, callback);
  }

  public disconnect() {
    console.log('Peersocket disconnect called');
    this.webRTC.stop();
  }

  get hasValidCredentials() {
    return this.uid && this.deviceId && this.password && true;
  }
}

export default PeerSocket;
