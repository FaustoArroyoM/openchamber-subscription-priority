// OpenChamber's extension pages can't ask OpenCode which subscriptions are connected,
// so the plugin, which can, leaves the answer in a file the page reads.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export const catalogPath = (home = homedir()) => path.join(home, '.config', 'opencode-subscription-priority', 'catalog.json');

export function buildCatalog(providers, models) {
  return providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    models: models
      .filter((model) => model.providerID === provider.id && model.enabled !== false && (model.type ?? 'language') === 'language')
      .sort((a, b) => (b.time?.released ?? 0) - (a.time?.released ?? 0) || a.id.localeCompare(b.id))
      .map((model) => ({ id: model.id, name: model.name, variants: (model.variants ?? []).map((variant) => variant.id) })),
  })).filter((provider) => provider.models.length > 0);
}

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
  const catalog = buildCatalog(providers.data ?? providers, models.data ?? models);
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
