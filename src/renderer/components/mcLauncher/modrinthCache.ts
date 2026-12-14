import type { Project, SearchProjectOptions, SearchResultHit } from '@xmcl/modrinth';

/*
 * Session cache for Modrinth lookups, so the mods panel and mod pages open
 * instantly once seen (or prefetched). Failed lookups are forgotten.
 */

type Entry<T> = { promise: Promise<T>; value?: T };

const cached = <T>(store: Map<string, Entry<T>>, key: string, load: () => Promise<T>): Entry<T> => {
  let entry = store.get(key);
  if (!entry) {
    const created: Entry<T> = {
      promise: load().then(
        (value) => (created.value = value),
        (error) => {
          store.delete(key);
          throw error;
        },
      ),
    };
    entry = created;
    store.set(key, entry);
  }
  return entry;
};

const searches = new Map<string, Entry<SearchResultHit[]>>();
const projects = new Map<string, Entry<Project>>();

const searchKey = (version: string, loader: string, query: string) => `${version}|${loader}|${query}`;

/** Already loaded search results, without starting a search. */
export const cachedMods = (version: string, loader: string, query: string) =>
  searches.get(searchKey(version, loader, query))?.value;

/** Mods for a version and loader; an empty query lists the most downloaded. */
export const searchMods = (version: string, loader: string, query: string) =>
  cached(searches, searchKey(version, loader, query), () => {
    const options: SearchProjectOptions = {
      query: query || undefined,
      limit: 30,
      index: query ? 'relevance' : 'downloads',
      facets: JSON.stringify([['project_type:mod'], [`versions:${version}`], [`categories:${loader}`]]),
    };
    return window.ipcRenderer
      .get<{ hits: SearchResultHit[] }>('SEARCH_MINECRAFT_MODS', options)
      .then((res) => res.hits ?? []);
  });

/** A Modrinth project's page. */
export const modProject = (projectId: string) =>
  cached(projects, projectId, () => window.ipcRenderer.get<Project>('GET_MOD_PROJECT', projectId));
