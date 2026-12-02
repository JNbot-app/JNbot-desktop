import type ScriptHandler from '../ScriptHandler';
import { McpInputError } from '../../../../common/mcp';
import { setSettingsEntry } from './McpChanges';

export const APP_PAGES = [
  'dashboard',
  'alts',
  'bots',
  'plugins',
  'triggers',
  'marketplace',
  'launcher',
  'discord',
  'proxy',
  'mcp',
  'mc_server',
  'builder',
  'code',
  'recording',
  'proxy_recording',
  'connections',
] as const;

export type AppPage = (typeof APP_PAGES)[number];

const STATIC_ROUTES: Partial<Record<AppPage, string>> = {
  dashboard: '/',
  alts: '/alts',
  bots: '/bot',
  plugins: '/plugins',
  triggers: '/triggers',
  marketplace: '/marketplace',
  launcher: '/launcher',
  discord: '/discord',
  proxy: '/jnbotproxy',
  mcp: '/mcp',
  builder: '/builder',
  connections: '/jnbotserver',
};

export function resolveAppRoute(page: AppPage, id?: string): string {
  if (page === 'mc_server') {
    return id ? `/mc-server/${encodeURIComponent(id)}` : '/mc-server';
  }
  if (page === 'code') {
    if (!id) throw new McpInputError('page "code" requires id (pluginId).', { field: 'id' });
    return `/code/${encodeURIComponent(id)}`;
  }
  if (page === 'recording') {
    if (!id) throw new McpInputError('page "recording" requires id (recording pluginId).', { field: 'id' });
    return `/recordings/${encodeURIComponent(id)}`;
  }
  if (page === 'proxy_recording') {
    if (!id) throw new McpInputError('page "proxy_recording" requires id.', { field: 'id' });
    return `/jnbotproxy/recordings/${encodeURIComponent(id)}`;
  }
  return STATIC_ROUTES[page] ?? '/';
}

export class McpAppServices {
  constructor(private readonly scriptHandler: ScriptHandler) {}

  navigate(page: AppPage, id?: string) {
    const path = resolveAppRoute(page, id);
    this.scriptHandler.windowHandler.sendToAll('APP_NAVIGATE', { path });
    return { navigated: true, page, path };
  }

  proxyStatus(profileId: number, profileKey: string) {
    const runtime = this.scriptHandler.getRuntime(profileId);
    const active = runtime.activeScripts.getScriptsByName('jnbotproxy');
    const port = Number(this.scriptHandler.settings.getProfileSettings(profileKey).scripts?.jnbotproxy?.port) || 25565;
    return {
      service: 'proxy',
      profileKey,
      running: active.length > 0,
      runIds: active.map((s) => s.instanceId),
      port,
    };
  }

  async startProxy(profileId: number, profileKey: string) {
    const runtime = this.scriptHandler.getRuntime(profileId);
    const existing = runtime.activeScripts.getScriptsByName('jnbotproxy');
    if (existing.length > 0) return { ...this.proxyStatus(profileId, profileKey), alreadyRunning: true };
    await this.scriptHandler.runScript(profileId, { script: 'jnbotproxy', arguments: {} });
    return this.proxyStatus(profileId, profileKey);
  }

  async stopProxy(profileId: number, profileKey: string) {
    const runtime = this.scriptHandler.getRuntime(profileId);
    const active = runtime.activeScripts.getScriptsByName('jnbotproxy');
    await Promise.all(active.map((s) => s.stop()));
    return { ...this.proxyStatus(profileId, profileKey), stopped: active.length };
  }

  discordStatus(profileId: number, profileKey: string) {
    const runtime = this.scriptHandler.getRuntime(profileId);
    const active = runtime.activeScripts.getScriptsByName('discordBot');
    const discord = (this.scriptHandler.settings.getProfileSettings(profileKey).scripts?.discord ?? {}) as {
      token?: string;
      roles?: string[];
      blockedRoles?: string[];
    };
    return {
      service: 'discord',
      profileKey,
      running: active.length > 0,
      runIds: active.map((s) => s.instanceId),
      hasToken: Boolean(typeof discord.token === 'string' && discord.token.trim()),
      roles: Array.isArray(discord.roles) ? discord.roles : [],
      blockedRoles: Array.isArray(discord.blockedRoles) ? discord.blockedRoles : [],
    };
  }

  async startDiscord(profileId: number, profileKey: string) {
    const status = this.discordStatus(profileId, profileKey);
    if (status.running) return { ...status, alreadyRunning: true };
    if (!status.hasToken) {
      throw new McpInputError('Discord bot token is not configured. Ask the user to add their bot token on the Discord page first.');
    }
    await this.scriptHandler.runScript(profileId, { script: 'discordBot', arguments: {} });
    return this.discordStatus(profileId, profileKey);
  }

  async stopDiscord(profileId: number, profileKey: string) {
    const runtime = this.scriptHandler.getRuntime(profileId);
    const active = runtime.activeScripts.getScriptsByName('discordBot');
    await Promise.all(active.map((s) => s.stop()));
    return { ...this.discordStatus(profileId, profileKey), stopped: active.length };
  }

  setDiscordRoles(profileId: number, profileKey: string, roles?: string[], blockedRoles?: string[]) {
    if (roles === undefined && blockedRoles === undefined) {
      throw new McpInputError('Provide roles and/or blockedRoles.', { field: 'roles' });
    }
    const draft = structuredClone(this.scriptHandler.settings.getProfileSettings(profileKey));
    if (roles !== undefined) {
      setSettingsEntry(draft, ['scripts', 'discord', 'roles'], roles);
    }
    if (blockedRoles !== undefined) {
      setSettingsEntry(draft, ['scripts', 'discord', 'blockedRoles'], blockedRoles);
    }
    this.scriptHandler.settings.replaceProfileSettings(profileKey, draft);
    return this.discordStatus(profileId, profileKey);
  }
}
