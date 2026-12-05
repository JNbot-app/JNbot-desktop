import type MinecraftBridgeManager from './MinecraftBridgeManager';

export type McMouseButton = 'left' | 'right';

/** A client's hands-off input: buttons held down, and clicks per second (0 = off). */
export type McClientControlState = {
  held: Record<McMouseButton, boolean>;
  cps: Record<McMouseButton, number>;
};

export type McClientControl =
  | { action: 'state' }
  | { action: 'chat'; message: string }
  | { action: 'hold'; button: McMouseButton; held: boolean }
  | { action: 'autoClick'; button: McMouseButton; cps: number };

export type McClientControlRequest = McClientControl & { clientId: string };

const KEY = { left: 'attack', right: 'use' } as const;
const MAX_CPS = 20;

type Entry = McClientControlState & { timers: Partial<Record<McMouseButton, NodeJS.Timeout>> };

/**
 * Lets the player hand off their own JNbot client from the app: hold a mouse
 * button, auto click, or send chat. Runs here rather than in the window, so it
 * keeps clicking while the app is in the background.
 */
export default class McClientControls {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly bridge: MinecraftBridgeManager) {
    bridge.onClientDisconnected((clientId) => this.clear(clientId));
  }

  async handle(request: McClientControlRequest): Promise<McClientControlState> {
    const { clientId } = request;
    switch (request.action) {
      case 'chat': {
        const message = String(request.message ?? '').trim();
        if (message) await this.bridge.getClient(clientId).chat(message);
        break;
      }
      case 'hold':
        this.stopClicking(clientId, request.button);
        await this.bridge.getClient(clientId).setKey({ key: KEY[request.button], pressed: !!request.held });
        this.entry(clientId).held[request.button] = !!request.held;
        break;
      case 'autoClick':
        await this.autoClick(clientId, request.button, request.cps);
        break;
      default:
        break;
    }
    return this.state(clientId);
  }

  private state(clientId: string): McClientControlState {
    const entry = this.entries.get(clientId);
    return {
      held: { ...(entry?.held ?? { left: false, right: false }) },
      cps: { ...(entry?.cps ?? { left: 0, right: 0 }) },
    };
  }

  private entry(clientId: string): Entry {
    let entry = this.entries.get(clientId);
    if (!entry) {
      entry = { held: { left: false, right: false }, cps: { left: 0, right: 0 }, timers: {} };
      this.entries.set(clientId, entry);
    }
    return entry;
  }

  private async autoClick(clientId: string, button: McMouseButton, cps: number) {
    const client = this.bridge.getClient(clientId);
    const entry = this.entry(clientId);
    // Clicking and holding the same button fight each other.
    if (entry.held[button]) {
      await client.setKey({ key: KEY[button], pressed: false });
      entry.held[button] = false;
    }
    this.stopClicking(clientId, button);
    const rate = Math.min(MAX_CPS, Math.max(0, Math.round(Number(cps) || 0)));
    if (!rate) return;
    entry.cps[button] = rate;
    entry.timers[button] = setInterval(() => {
      // A client that stopped answering stops being clicked.
      client.click(button).catch(() => this.stopClicking(clientId, button));
    }, 1000 / rate);
  }

  private stopClicking(clientId: string, button: McMouseButton) {
    const entry = this.entries.get(clientId);
    if (!entry) return;
    clearInterval(entry.timers[button]);
    delete entry.timers[button];
    entry.cps[button] = 0;
  }

  private clear(clientId: string) {
    this.stopClicking(clientId, 'left');
    this.stopClicking(clientId, 'right');
    this.entries.delete(clientId);
  }
}
