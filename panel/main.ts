import { connectHost, HostRequestError } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import { modelChoices, move, parseCatalog, parsePriority, serialize, unused } from './list.js';

type Provider = { id: string; name: string; auto?: { id: string; variant?: string }; models?: { id: string; name: string }[] };
type Row = { id: string; model: string; variant: string };

const host = connectHost();
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const list = byId('rows');
const CATALOG = '~/.config/opencode-subscription-priority/catalog.json';

let rows: Row[] = [];
// The model chosen for a subscription that isn't in the order yet.
const picked = new Map<string, string>();
let catalog: Provider[] | null = null;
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

const providerOf = (id: string) => catalog?.find((provider) => provider.id === id);
const nameOf = (id: string) => providerOf(id)?.name ?? id;

function info(id: string, model: string, onModel: (next: string) => void) {
  const node = element('div', 'name');
  node.append(element('strong', '', nameOf(id)));
  if (catalog && !providerOf(id)) {
    node.append(element('span', '', 'Not connected right now'));
    return node;
  }
  const select = element('select', 'model');
  select.setAttribute('aria-label', `Default model for ${nameOf(id)}`);
  for (const choice of modelChoices(providerOf(id), model)) {
    select.append(new Option(choice.text, choice.value, false, choice.value === model));
  }
  select.addEventListener('change', () => {
    select.blur();
    onModel(select.value);
  });
  node.append(select);
  return node;
}

function rowElement(row: Row, index: number) {
  const item = element('li');
  const grip = element('button', 'grip', '⠿');
  grip.type = 'button';
  grip.setAttribute('aria-label', `Reorder ${nameOf(row.id)}. Drag, or use the up and down arrow keys.`);
  grip.addEventListener('pointerdown', (event) => startDrag(event, item));
  grip.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    const to = index + step;
    if (!step || to < 0 || to >= rows.length) return;
    event.preventDefault();
    change(move(rows, index, to), to);
  });

  const remove = element('button', 'remove', '✕');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Stop using ${nameOf(row.id)}`);
  remove.addEventListener('click', () => change(rows.filter((other) => other.id !== row.id)));

  const fix = (model: string) => change(rows.map((other) => (other.id === row.id ? { id: row.id, model, variant: '' } : other)));
  item.append(grip, element('span', 'rank', String(index + 1)), info(row.id, row.model, fix), remove);
  return item;
}

function unusedElement(provider: Provider) {
  const item = element('li', 'idle');
  const use = element('button', 'use', 'Add');
  use.type = 'button';
  use.setAttribute('aria-label', `Add ${provider.name} to the priority order`);
  use.addEventListener('click', () => change([...rows, { id: provider.id, model: picked.get(provider.id) ?? '', variant: '' }]));
  item.append(info(provider.id, picked.get(provider.id) ?? '', (model) => picked.set(provider.id, model)), use);
  return item;
}

function render() {
  // Redrawing would close a model list the user has open.
  if (dragging || document.activeElement instanceof HTMLSelectElement) return;
  list.replaceChildren(...rows.map(rowElement));
  const others: Provider[] = catalog ? unused(rows, catalog) : [];
  byId('others').replaceChildren(...others.map(unusedElement));
  byId('others-title').hidden = others.length === 0;
  byId('empty').hidden = !loaded || rows.length > 0;
  byId('note').textContent = [
    message,
    loaded && rows.length === 1 ? 'Nothing switches until you add a second subscription.' : '',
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
