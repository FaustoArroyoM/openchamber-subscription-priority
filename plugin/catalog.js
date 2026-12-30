// OpenChamber's extension pages can't ask OpenCode which subscriptions are connected,
// so the plugin, which can, leaves the answer in a file the page reads.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { subscriptionOf } from './accounts.js';
import { canChat, newestFirst } from './models.js';

export const catalogPath = (home = homedir()) => path.join(home, '.config', 'opencode-subscription-priority', 'catalog.json');

/**
 * One row per subscription: a provider, or each account of a provider that has several.
 * `auto` is what the switcher would pick there: the last model used, else the newest.
 */
export const buildCatalog = (providers, models, last = {}) => providers.flatMap((provider) => {
  const chat = models.filter((model) => model.providerID === provider.id && canChat(model));
  const ids = [...new Set(chat.map(subscriptionOf))].sort();
  return ids.map((id) => {
    const account = id.split('@')[1] ?? (ids.length > 1 ? 'main account' : '');
    const offered = chat.filter((model) => subscriptionOf(model) === id).sort(newestFirst);
    const used = offered.find((model) => model.id === last[id]?.id);
    return {
      id,
      name: account ? `${provider.name} (${account})` : provider.name,
      auto: used ? { id: used.id, ...(last[id].variant ? { variant: last[id].variant } : {}) } : { id: offered[0].id },
      // The row already says which account it is.
      models: offered.map((model) => ({ id: model.id, name: (model.name ?? model.id).replace(` (${account})`, '') })),
    };
  });
});

async function known(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8')).providers ?? [];
  } catch {
    return [];
  }
}

/** `keepKnown` is for the moments after start, when providers are still registering. */
export async function writeCatalog(ctx, file = catalogPath(), { keepKnown = false } = {}) {
  const [providers, models] = await Promise.all([ctx.provider.list(), ctx.model.list()]);
  const offered = models.data ?? models;
  const ids = [...new Set(offered.map(subscriptionOf))];
  const used = await Promise.all(ids.map(async (id) => [id, await ctx.storage?.get(`last:${id}`)]));
  const catalog = buildCatalog(providers.data ?? providers, offered, Object.fromEntries(used));
  if (keepKnown) {
    catalog.push(...(await known(file)).filter((old) => !catalog.some((provider) => provider.id === old.id)));
  }
  if (catalog.length === 0) return;
  await mkdir(path.dirname(file), { recursive: true });
  const staging = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  catalog.sort((a, b) => a.name.localeCompare(b.name));
  await writeFile(staging, JSON.stringify({ providers: catalog }), { mode: 0o600 });
  await rename(staging, file);
}
