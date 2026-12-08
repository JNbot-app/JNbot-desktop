import path from 'node:path';
import StorageModule from '../../storage/Storage';
import type { ModFile, ModpackIndex, ModSettings } from './MinecraftLauncherTypes';
import fs from 'fs/promises';
import AdmZip from 'adm-zip';
import Modrinth from './Modrinth';
import type { ModpackInfo, ModInfo, ModList } from '../../../types';

class ModHandler {
  public readonly modDirectoryPath: string;
  public readonly modPackPath: string;

  private readonly modSettings: StorageModule<ModSettings>;

  constructor(public minecraftRoot: string) {
    this.modDirectoryPath = path.join(minecraftRoot, 'libraries/jnbot/mods');
    this.modPackPath = path.join(minecraftRoot, 'libraries/jnbot/modpacks');

    this.modSettings = new StorageModule<ModSettings>(
      path.join(this.minecraftRoot, 'libraries/jnbot/modSettings.json'),
      this.generateModSettings.bind(this),
    );
  }

  /**
   * Hands out the pre-installation per-version active lists once, so they can
   * move onto installations, and forgets them.
   */
  public takeLegacyActive(): ModSettings['active'] {
    const active = this.settings.active;
    if (!active) return undefined;
    delete this.settings.active;
    this.saveSettings();
    return active;
  }

  public async loadMod(modId: string, mcVersion: string): Promise<ModInfo> {
    const modInfo = await this.modIdToModInfo(modId, mcVersion);
    await this.installMod(modInfo);
    return modInfo;
  }

  public async loadModPack(
    modPackId: string,
    mcVersion: string,
  ): Promise<{ modpackInfo: ModpackInfo; modInfoList: ModInfo[] }> {
    const modpackInfo = await this.modpackIdToModInfo(modPackId, mcVersion);
    const modInfoList = await this.installModPack(modpackInfo);
    return {
      modpackInfo: modpackInfo,
      modInfoList: modInfoList,
    };
  }

  /** Installs the given mods and modpacks and returns every jar to load. */
  public async loadMods(
    mcVersion: string,
    active: { mods: string[]; modPacks: string[] },
  ): Promise<string[]> {
    const [loadedMods, loadedModPacks] = await Promise.all([
      Promise.all(active.mods.map((m) => this.loadMod(m, mcVersion))),
      Promise.all(active.modPacks.map((mp) => this.loadModPack(mp, mcVersion))),
    ]);

    const files = new Set(loadedMods.map((mod) => mod.file.filename));
    for (const modPack of loadedModPacks)
      for (const mod of modPack.modInfoList) files.add(mod.file.filename);

    return [...files].map((file) =>
      path.join(this.modDirectoryPath, mcVersion, file),
    );
  }

  private async readModPackIndexFile(
    modPackId: string,
    version: string,
  ): Promise<ModpackIndex | null> {
    const modpack = this.settings.modpacks[version]?.[modPackId];
    if (!modpack) return null;
    const modPackIndexFile = path.join(
      this.modPackPath,
      version,
      modpack.id,
      'modrinth.index.json',
    );
    const content = await fs
      .readFile(modPackIndexFile, 'utf-8')
      .catch(() => null);
    if (!content) return null;
    return JSON.parse(content);
  }

  public async getModsFromModPack(
    modPackId: string,
    version: string,
  ): Promise<ModFile[]> {
    const indexFile = await this.readModPackIndexFile(modPackId, version);
    if (!indexFile) return [];
    indexFile.files.forEach((file) => {
      file.path = path.basename(file.path);
    });
    return indexFile.files;
  }

  public async installMod(modInfo: ModInfo) {
    const destination = path.join(
      this.modDirectoryPath,
      modInfo.mcVersion,
      modInfo.file.filename,
    );

    if (await fs.stat(destination).catch(() => false)) return; // already installed

    const response = await fetch(modInfo.file.url);
    const buffer = await response.arrayBuffer();

    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, new Uint8Array(buffer));

    return modInfo;
  }

  private async installModpackConfigs(
    sourceConfigPath: string,
    destinationConfigPath: string,
  ) {
    const files = await fs.readdir(sourceConfigPath, { withFileTypes: true });
    let promisses = [];
    for (const file of files) {
      if (file.isDirectory()) {
        await fs.mkdir(path.join(destinationConfigPath, file.name), {
          recursive: true,
        });
        promisses.push(
          this.installModpackConfigs(
            path.join(sourceConfigPath, file.name),
            path.join(destinationConfigPath, file.name),
          ),
        );
      } else {
        const sourcePath = path.join(sourceConfigPath, file.name);
        const destPath = path.join(destinationConfigPath, file.name);
        if (await fs.stat(destPath).catch(() => false)) continue; // don't overwrite existing config files
        promisses.push(fs.copyFile(sourcePath, destPath).catch(() => null));
      }
    }
    await Promise.all(promisses);
  }

  private async installMrpack(url: string, destination: string) {
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const response = await fetch(url);
    const buffer = await response.arrayBuffer();

    const zip = new AdmZip(Buffer.from(buffer));
    zip.extractAllTo(destination, true);

    if (await fs.stat(path.join(destination, 'config')).catch(() => false)) {
      await fs.mkdir(path.join(this.minecraftRoot, 'config'), {
        recursive: true,
      });

      await this.installModpackConfigs(
        path.join(destination, 'config'),
        path.join(this.minecraftRoot, 'config'),
      );
    }
  }

  public async installModPack(modpackInfo: ModpackInfo) {
    const destination = path.join(
      this.modPackPath,
      modpackInfo.mcVersion,
      modpackInfo.id,
    );
    // Check if directory exists
    if (!(await fs.stat(destination).catch(() => false))) {
      await this.installMrpack(modpackInfo.file.url, destination);
    }

    const mods = await this.getModsFromModPack(
      modpackInfo.id,
      modpackInfo.mcVersion,
    );

    const installPromisses = mods.map(async (mod) => {
      const modInfo = await this.modFileToModInfo(mod, modpackInfo.mcVersion);
      await this.installMod(modInfo);
      return modInfo;
    });
    const result = await Promise.all(installPromisses);
    this.addMod(modpackInfo);
    return result;
  }

  private addMod(modInfo: ModInfo) {
    this.settings.mods[modInfo.mcVersion] ??= {};
    this.settings.mods[modInfo.mcVersion][modInfo.id] = modInfo;
    this.saveSettings();
  }

  private addModPack(modpackInfo: ModpackInfo) {
    this.settings.modpacks[modpackInfo.mcVersion] ??= {};
    this.settings.modpacks[modpackInfo.mcVersion][modpackInfo.id] = modpackInfo;
    this.saveSettings();
  }

  /** Fetches (and caches) a mod or modpack by Modrinth project or version id and returns its id. */
  public async resolve(params: {
    modId: string;
    type: 'mod' | 'modpack';
    isProject: boolean;
    mcVersion: string;
    loader: string;
  }): Promise<string> {
    const { modId, mcVersion, loader } = params;
    const info =
      params.type === 'modpack'
        ? params.isProject
          ? await this.modpackProjectIdToModInfo(modId, mcVersion, loader)
          : await this.modpackIdToModInfo(modId, mcVersion)
        : params.isProject
          ? await this.modProjectIdToModInfo(modId, mcVersion, loader)
          : await this.modIdToModInfo(modId, mcVersion);
    return info.id;
  }

  /** Cached mod or modpack info by id. */
  public info(id: string, type: 'mod' | 'modpack', mcVersion: string) {
    return (type === 'modpack' ? this.settings.modpacks : this.settings.mods)[mcVersion]?.[id];
  }

  /** Ids of cached mods or modpacks that are `idOrProject` or one of its versions. */
  public matchingIds(
    idOrProject: string,
    type: 'mod' | 'modpack',
    mcVersion: string,
  ): Set<string> {
    const cached =
      type === 'modpack'
        ? this.settings.modpacks[mcVersion]
        : this.settings.mods[mcVersion];
    const ids = new Set([idOrProject]);
    for (const info of Object.values(cached ?? {}))
      if (info.projectId === idOrProject) ids.add(info.id);
    return ids;
  }

  private generateModSettings(): ModSettings {
    return { modpacks: {}, mods: {} };
  }

  public async modpackIdToModInfo(
    modPackId: string,
    mcVersion: string,
  ): Promise<ModpackInfo> {
    if (this.settings.modpacks[mcVersion]?.[modPackId]) {
      return this.settings.modpacks[mcVersion][modPackId];
    }

    const client = await Modrinth.fromProjectVersion(modPackId, mcVersion);
    if (!client)
      throw new Error('Failed to fetch modrinth version data for modpack file');

    const modpackInfo = client.toModPackInfo();

    this.addModPack(modpackInfo);
    return modpackInfo;
  }

  public async modpackProjectIdToModInfo(
    projectId: string,
    mcVersion: string,
    loader: string
  ): Promise<ModpackInfo> {
    const client = await Modrinth.fromProjectId(projectId, mcVersion, [loader]);
    if (!client)
      throw new Error('Failed to fetch modrinth version data for modpack file');

    const modpackInfo = client.toModPackInfo();

    this.addModPack(modpackInfo);
    return modpackInfo;
  }

  public async modProjectIdToModInfo(
    projectId: string,
    mcVersion: string,
    loader: string,
  ): Promise<ModInfo> {
    const client = await Modrinth.fromProjectId(projectId, mcVersion, [loader]);
    if (!client)
      throw new Error('Failed to fetch modrinth version data for modpack file');
    const modInfo = client.toModInfo();
    this.addMod(modInfo);
    return modInfo;
  }

  public async modIdToModInfo(
    modId: string,
    mcVersion: string,
  ): Promise<ModInfo> {
    if (this.settings.mods[mcVersion]?.[modId]) {
      return this.settings.mods[mcVersion][modId];
    }

    const client = await Modrinth.fromProjectVersion(modId, mcVersion);
    if (!client)
      throw new Error('Failed to fetch modrinth version data for modpack file');
    const modInfo = client.toModInfo();
    this.addMod(modInfo);
    return modInfo;
  }

  private async modFileToModInfo(
    modFile: ModFile,
    mcVersion: string,
  ): Promise<ModInfo> {
    const downloadURL = modFile.downloads.find((url) =>
      url.includes('cdn.modrinth.com'),
    );
    if (!downloadURL)
      throw new Error('No valid download URL found for modpack file');
    const modId = downloadURL.match(/versions\/([a-zA-Z0-9_-]+)\//)?.[1];
    if (!modId) throw new Error('No valid version ID found in download URL');
    return this.modIdToModInfo(modId, mcVersion);
  }

  public getModList(
    mcVersion: string,
    active: { mods: string[]; modPacks: string[] },
  ): ModList {
    return {
      mods: Object.values(this.settings.mods[mcVersion] || {}),
      modpacks: Object.values(this.settings.modpacks[mcVersion] || {}),
      activeMods: active.mods,
      activeModPacks: active.modPacks,
      mcVersion,
    };
  }

  get settings() {
    return this.modSettings.get();
  }

  private saveSettings() {
    this.modSettings.requestSave();
  }
}

export default ModHandler;
