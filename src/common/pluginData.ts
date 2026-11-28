/** Folder name of a plugin's `script.files` storage under `<userData>/plugin-data/`. */
export const pluginDataFolder = (pluginId: string) =>
  pluginId.replace(/[^\w.-]/g, '_');
