import { connectHost, HostRequestError, type GuestModelRef } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import { describe, efforts, entryFor, move, parseCatalog, parsePriority, serialize, unused } from './list.js';

type Row = { providerID?: string; modelID?: string; variant?: string; invalid?: string };
type Provider = { id: string; name: string; models: { id: string; name: string; variants: string[] }[] };

const host = connectHost();
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const list = byId('rows');
const add = byId<HTMLButtonElement>('add');
const CATALOG = '~/.config/opencode-subscription-priority/catalog.json';

let rows: Row[] = [];
let catalog: Provider[] | null = null;
// The model shown for a subscription that isn't in the priority yet.
const picked = new Map<string, string>();
let loaded = false;
let dragging = false;
let message = '';
let saving: Promise<void> = Promise.resolve();

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function failure(error: unknown) {
  if (!(error instanceof HostRequestError)) return 'Something went wrong. Reopen the panel.';
  if (error.code === 'UNSUPPORTED') return 'This needs OpenChamber 2.12.1 or later.';
  if (error.code === 'NOT_GRANTED') return 'Approve this extension in Settings → Extensions.';
  return error.message;
}

function change(next: Row[], focus?: number) {
  rows = next;
  message = 'Saving…';
  render();
  if (focus !== undefined) list.querySelectorAll<HTMLButtonElement>('.grip')[focus]?.focus();
  const priority = serialize(rows);
  // Saves are queued so a quick second change cannot be overtaken by the first.
  saving = saving.then(async () => {
    try {
      await host.setOpenCodePluginOptions!({ priority });
      message = 'Saved.';
    } catch (error) {
      message = `Not saved. ${failure(error)}`;
    }
    render();
  });
}

function startDrag(event: PointerEvent, item: HTMLElement) {
  if (event.button !== 0) return;
  event.preventDefault();
  const from = [...list.children].indexOf(item);
  const grip = event.currentTarget as HTMLElement;
  grip.setPointerCapture(event.pointerId);
  dragging = true;
  item.dataset.dragging = 'true';
  const onMove = (moved: PointerEvent) => {
    const others = [...list.children].filter((child) => child !== item);
    const next = others.find((child) => {
      const box = child.getBoundingClientRect();
      return moved.clientY < box.top + box.height / 2;
    });
    if ((next ?? null) !== item.nextElementSibling) {
      list.insertBefore(item, next ?? null);
      // Moving a node drops its pointer capture.
      grip.setPointerCapture(moved.pointerId);
    }
  };
  const onEnd = (ended: PointerEvent) => {
    grip.removeEventListener('pointermove', onMove);
    grip.removeEventListener('pointerup', onEnd);
    grip.removeEventListener('pointercancel', onEnd);
    dragging = false;
    const to = [...list.children].indexOf(item);
    if (ended.type === 'pointerup' && to !== from) change(move(rows, from, to));
    else render();
  };
  grip.addEventListener('pointermove', onMove);
  grip.addEventListener('pointerup', onEnd);
  grip.addEventListener('pointercancel', onEnd);
}

const providerOf = (id: string | undefined) => catalog?.find((provider) => provider.id === id);

function chooser(label: string, options: { value: string; text: string }[], value: string, onChange: (next: string) => void) {
  const wrap = element('label', '', `${label} `);
  const select = element('select');
  for (const option of options) select.append(new Option(option.text, option.value, false, option.value === value));
  select.addEventListener('change', () => onChange(select.value));
  wrap.append(select);
  return wrap;
}

function modelChooser(provider: Provider | undefined, modelID: string, onChange: (next: string) => void) {
  const options = (provider?.models ?? []).map((model) => ({ value: model.id, text: model.name }));
  // A saved model that is no longer offered stays visible until the user changes it.
  if (!options.some((option) => option.value === modelID)) options.unshift({ value: modelID, text: modelID });
  return chooser('Model', options, modelID, onChange);
}

const heading = (title: string, subtitle: string) => {
  const node = element('div', 'name');
  node.append(element('strong', '', title), element('span', '', subtitle));
  return node;
};

function rowElement(row: Row, index: number, warning: string) {
  const item = element('li');
  const grip = element('button', 'grip', '⠿');
  grip.type = 'button';
  grip.setAttribute('aria-label', `Reorder item ${index + 1}. Drag, or use the up and down arrow keys.`);
  grip.addEventListener('pointerdown', (event) => startDrag(event, item));
  grip.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    const to = index + step;
    if (!step || to < 0 || to >= rows.length) return;
    event.preventDefault();
    change(move(rows, index, to), to);
  });

  const provider = providerOf(row.providerID);
  const name = row.invalid
    ? heading(row.invalid, 'Unreadable entry')
    : heading(provider?.name ?? row.providerID ?? '', provider ? row.providerID ?? '' : 'Not connected right now');

  const remove = element('button', 'remove', '✕');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Stop using item ${index + 1}`);
  remove.addEventListener('click', () => change(rows.filter((_, at) => at !== index)));

  const replace = (next: Row) => change(rows.map((other, at) => (at === index ? next : other)));
  const details = element('div', 'effort');
  if (!row.invalid) {
    details.append(modelChooser(provider, row.modelID ?? '', (modelID) => replace({ ...row, modelID, variant: '' })));
    const levels: string[] = efforts(row, catalog ?? []);
    if (levels.length > 1) {
      details.append(chooser('Effort', levels.map((level) => ({ value: level, text: level || 'Default' })), row.variant ?? '',
        (variant) => replace({ ...row, variant })));
    }
  }
  if (warning) details.append(element('span', 'warning', warning));

  item.append(grip, element('span', 'rank', String(index + 1)), name, remove, details);
  return item;
}

function unusedElement(provider: Provider) {
  const item = element('li', 'idle');
  const modelID = picked.get(provider.id) ?? entryFor(provider).modelID;
  const use = element('button', 'use', 'Use');
  use.type = 'button';
  use.setAttribute('aria-label', `Add ${provider.name} to the priority order`);
  use.addEventListener('click', () => change([...rows, { providerID: provider.id, modelID, variant: '' }]));
  const details = element('div', 'effort');
  details.append(modelChooser(provider, modelID, (next) => picked.set(provider.id, next)));
  item.append(heading(provider.name, provider.id), use, details);
  return item;
}

function render() {
  if (dragging) return;
  const warnings = describe(rows);
  list.replaceChildren(...rows.map((row, index) => rowElement(row, index, warnings[index] ?? '')));
  const others: Provider[] = catalog ? unused(rows, catalog) : [];
  byId('others').replaceChildren(...others.map(unusedElement));
  byId('others-title').hidden = others.length === 0;
  byId('empty').hidden = !loaded || rows.length > 0;
  // The picker is only needed while the subscription list isn't there yet.
  add.hidden = catalog !== null;
  add.disabled = !loaded;
  const subscriptions = new Set(rows.filter((row) => !row.invalid).map((row) => row.providerID)).size;
  byId('note').textContent = [
    message,
    loaded && rows.length > 0 && subscriptions < 2 ? 'Nothing switches until you add a second subscription.' : '',
    loaded && !catalog ? 'Your subscriptions appear here after you send a message in any chat.' : '',
  ].filter(Boolean).join(' ');
}

async function loadCatalog() {
  try {
    const next = parseCatalog((await host.readFile(CATALOG)).content);
    if (!next || JSON.stringify(next) === JSON.stringify(catalog)) return;
    catalog = next;
    render();
  } catch {
    // Not written yet; the next poll tries again.
  }
}

add.addEventListener('click', async () => {
  let model: GuestModelRef | null;
  try {
    model = await host.pickModel!();
  } catch (error) {
    message = failure(error);
    render();
    return;
  }
  if (!model) return;
  const { providerID, modelID } = model;
  if (rows.some((row) => row.providerID === providerID && row.modelID === modelID)) {
    message = 'That model is already in the list.';
    render();
    return;
  }
  change([...rows, { providerID, modelID, variant: '' }]);
});

async function load() {
  try {
    const snapshot = await host.getOpenCodePluginOptions!();
    rows = parsePriority(snapshot.options.priority);
    loaded = true;
    message = '';
  } catch (error) {
    message = failure(error);
  }
  render();
}

let started = false;
host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  if (started) return;
  started = true;
  // The settings screen edits the same list.
  host.onOpenCodePluginOptions!((snapshot) => {
    if (!loaded) return;
    rows = parsePriority(snapshot.options.priority);
    render();
  });
  void load();
  void loadCatalog();
  window.setInterval(() => void loadCatalog(), 5000);
});
window.addEventListener('pagehide', () => host.dispose());
