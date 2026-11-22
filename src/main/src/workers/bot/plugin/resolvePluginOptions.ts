import type { MacroInfo } from '../../../types';
import {
  DEFAULT_PRESET,
  pluginPresets,
  presetValues,
  selectedPresetId,
} from '../../../../../common/pluginPresets';
import { overrideValue } from '../../../../../common/cooldowns';
import { storedPluginSettings } from '../../../../../common/chains';
import workerScript from '../../lib/workerScript';

const hasValue = (value: unknown) => value !== undefined && value !== '';

/** Where to report a required option that has no value. */
export type OptionErrorReporter = (field: string, message: string) => void;

/**
 * The values a run of `plugin` gets: `overrides` on top of its saved settings
 * (of the selected preset), resolved the same way the override editors show
 * them. Stops the script when a required option is empty: by default the error
 * opens the plugin's settings, `reportOverrideError` takes errors the
 * overrides caused (the field or the option it depends on was overridden),
 * since the plugin's own settings can't show that context.
 */
export function resolvePluginOptions(
  plugin: MacroInfo,
  overrides: Record<string, any> = {},
  reportOverrideError?: OptionErrorReporter,
): Record<string, any> {
  const definitions =
    plugin.config?.flatMap((section) => section.options) ?? [];
  const stored = storedPluginSettings(global.settings?.scripts, plugin.pluginId);
  const presetId = selectedPresetId(stored, overrides);
  if (presetId !== DEFAULT_PRESET && !pluginPresets(stored)[presetId])
    global.log(
      `The preset of ${plugin.name} no longer exists, using Default`,
      'warning',
    );
  const saved = presetValues(stored, presetId);
  const values: Record<string, any> = {};
  let invalid = false;

  for (const definition of definitions) {
    const value = overrideValue(definition, definitions, saved, overrides);
    if (definition.required && !hasValue(value)) {
      invalid = true;
      const message = 'This field is required';
      const overridden = [definition.id, definition.valueByFieldId].some(
        (id) => id !== undefined && id in overrides,
      );
      if (overridden && reportOverrideError) reportOverrideError(definition.id, message);
      else workerScript.optionError({ field: definition.id, message }, plugin);
    }
    values[definition.id] = value;
  }

  if (invalid) {
    global.log(`${plugin.name} has missing required options`, 'error');
    workerScript.stop();
  }
  return values;
}

export default resolvePluginOptions;
