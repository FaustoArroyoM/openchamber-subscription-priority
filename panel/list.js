// Same shape the plugin accepts: "provider/model" or "provider/model#variant".
const ENTRY = /^([^/\s]+)\/([^#\s]+)(?:#(\S+))?$/;
export function parsePriority(value) {
  const entries = Array.isArray(value) ? value : String(value ?? '').split(',');
  return entries.map((entry) => String(entry).trim()).filter(Boolean).map((entry) => {
    const match = ENTRY.exec(entry);
    return match
      ? { providerID: match[1], modelID: match[2], variant: match[3] ?? '' }
      : { invalid: entry };
  });
}

export const serialize = (rows) => rows.map((row) => row.invalid
  ?? `${row.providerID}/${row.modelID}${row.variant ? `#${row.variant}` : ''}`).join(', ');

export function move(list, from, to) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item);
  return next;
}

/** A limit covers a whole subscription, so a second model from it is never reached. */
export const describe = (rows) => rows.map((row, index) => {
  if (row.invalid) return 'Not a model. Remove it and add one.';
  const first = rows.findIndex((other) => other.providerID === row.providerID);
  return first < index ? `Never used: same subscription as ${first + 1}.` : '';
});

export function parseCatalog(text) {
  try {
    const { providers } = JSON.parse(text);
    return Array.isArray(providers) ? providers : null;
  } catch {
    return null;
  }
}

export const unused = (rows, catalog) => catalog.filter((provider) => !rows.some((row) => row.providerID === provider.id));

export const entryFor = (provider) => ({ providerID: provider.id, modelID: provider.models[0].id, variant: '' });

export function efforts(row, catalog) {
  const model = catalog.find((provider) => provider.id === row.providerID)?.models.find((m) => m.id === row.modelID);
  const list = ['', ...(model?.variants ?? [])];
  return list.includes(row.variant) ? list : [...list, row.variant];
}
