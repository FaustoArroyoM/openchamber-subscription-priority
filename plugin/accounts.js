// OpenCode connects one Claude account. A model can be pinned to another account's folder,
// so every extra account gets its own copies of the Claude models.
import { access, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export const CLAUDE = 'claude-agent';

export function subscriptionOf(model) {
  const account = model?.providerID === CLAUDE ? model.id?.split('@')[1] : undefined;
  return account ? `${model.providerID}@${account}` : model?.providerID;
}

const signedIn = (dir) => Promise.any(['.credentials.json', '.claude.json'].map((file) => access(path.join(dir, file))))
  .then(() => true, () => false);

/** `configured` is the Claude provider's own `configDir` setting; its first folder is the normal account. */
export async function extraAccounts(configured, home = homedir()) {
  const listed = (Array.isArray(configured) ? configured : [configured]).filter((dir) => typeof dir === 'string');
  let dirs = listed.slice(1).map((dir) => path.resolve(home, dir.replace(/^~\//, '')));
  if (listed.length === 0) {
    const names = await readdir(home).catch(() => []);
    const found = await Promise.all(names.filter((name) => name.startsWith('.claude-')).sort()
      .map(async (name) => (await signedIn(path.join(home, name)) ? path.join(home, name) : null)));
    dirs = found.filter(Boolean);
  }
  return dirs.map((dir) => ({ name: path.basename(dir).replace(/^\./, '').replace(/[^\w-]/g, '-'), dir }));
}

export function addAccountModels(editor, accounts) {
  const own = editor.list(CLAUDE).filter((model) => !model.id.includes('@'));
  for (const account of accounts) {
    for (const model of own) {
      editor.update(CLAUDE, `${model.id}@${account.name}`, (copy) => {
        Object.assign(copy, structuredClone(model), {
          id: `${model.id}@${account.name}`,
          modelID: model.modelID ?? model.id,
          name: `${model.name} (${account.name})`,
        });
        copy.settings = { ...copy.settings, configDir: account.dir };
      });
    }
  }
}
