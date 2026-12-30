// Same shape the plugin accepts: "provider/model" or "provider/model#variant".
const ENTRY = /^([^/\s]+)\/([^#\s]+)(?:#(\S+))?$/;
const NAMES = {
  'claude-agent': 'Claude subscription',
  anthropic: 'Anthropic API',
  openai: 'OpenAI',
  google: 'Google',
  openrouter: 'OpenRouter',
  'github-copilot': 'GitHub Copilot',
};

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

export const providerName = (id) => NAMES[id] ?? id;
