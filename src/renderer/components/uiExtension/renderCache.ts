import type { UiNode } from 'common/uiExtension';

/** Views remembered; each tree is capped by the host (UI_LIMITS), so this stays small. */
const MAX_VIEWS = 16;
const views = new Map<string, UiNode | null>();

/**
 * The last tree each recent view showed, so reopening it (e.g. going back to
 * the dashboard) shows that tree at once while the extension renders again.
 */
export const renderCache = {
  get: (key: string) => views.get(key),
  set(key: string, tree: UiNode | null) {
    views.delete(key);
    views.set(key, tree);
    if (views.size > MAX_VIEWS) views.delete(views.keys().next().value!);
  },
  delete: (key: string) => void views.delete(key),
};
