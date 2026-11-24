/** Name/description limits shared by every place that creates or edits a plugin (UI and MCP). */
export const PLUGIN_NAME_MAX = 60;
export const PLUGIN_DESCRIPTION_MAX = 300;

/** First problem with a plugin's name/description, or null when both are valid. */
export function pluginInfoError(
  name: string | undefined,
  description: string | undefined,
): { name?: string; description?: string } | null {
  if (!name?.trim()) return { name: 'Name is required' };
  if (name.length > PLUGIN_NAME_MAX)
    return { name: `Name must be ${PLUGIN_NAME_MAX} characters or fewer` };
  if ((description?.length ?? 0) > PLUGIN_DESCRIPTION_MAX)
    return {
      description: `Description must be ${PLUGIN_DESCRIPTION_MAX} characters or fewer`,
    };
  return null;
}
