// A row is a subscription, optionally with a fixed model. The saved line is the plugin's format:
// "claude-agent@claude-b", "openai/gpt-6-sol" or "claude-agent/opus@claude-b#high".
export function parsePriority(value) {
  const entries = Array.isArray(value) ? value : String(value ?? '').split(',');
  const rows = entries.map((entry) => String(entry).trim()).filter(Boolean).map((entry) => {
    const [head, ...rest] = entry.split('/');
    if (rest.length === 0) return { id: head, model: '', variant: '' };
    const [model, variant = ''] = rest.join('/').split('#');
    const account = head === 'claude-agent' ? model.split('@')[1] : undefined;
    return { id: account ? `${head}@${account}` : head, model, variant };
  });
  return rows.filter((row, index) => rows.findIndex((other) => other.id === row.id) === index);
}

export const serialize = (rows) => rows.map(({ id, model, variant }) => (model
  ? `${id.split('@')[0]}/${model}${variant ? `#${variant}` : ''}`
  : id)).join(', ');

export function move(list, from, to) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item);
  return next;
}

export function parseCatalog(text) {
  try {
    const { providers } = JSON.parse(text);
    return Array.isArray(providers) ? providers : null;
  } catch {
    return null;
  }
}

export const unused = (rows, catalog) => catalog.filter((provider) => !rows.some((row) => row.id === provider.id));

/** The choices under a subscription's name; "" follows the last model used. */
export function modelChoices(provider, pinned) {
  const models = provider?.models ?? [];
  const nameOf = (id) => models.find((model) => model.id === id)?.name ?? id;
  const auto = provider?.auto;
  const choices = [{
    value: '',
    text: auto ? `Automatic: ${nameOf(auto.id)}${auto.variant && auto.variant !== 'default' ? ` · ${auto.variant}` : ''}` : 'Automatic',
  }, ...models.map((model) => ({ value: model.id, text: model.name }))];
  // A fixed model that is no longer offered stays visible until it is changed.
  if (pinned && !models.some((model) => model.id === pinned)) choices.push({ value: pinned, text: pinned });
  return choices;
}
