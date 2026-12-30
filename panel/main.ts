import { connectHost, HostRequestError, type GuestModelRef } from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import { describe, move, parsePriority, providerName, serialize } from './list.js';

type Row = { providerID?: string; modelID?: string; variant?: string; invalid?: string };

const host = connectHost();
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const list = byId('rows');
const add = byId<HTMLButtonElement>('add');
const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];

let rows: Row[] = [];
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

  const name = element('div', 'name');
  name.append(
    element('strong', '', row.invalid ?? row.modelID ?? ''),
    element('span', '', row.invalid ? 'Unreadable entry' : providerName(row.providerID ?? '')),
  );

  const remove = element('button', 'remove', '✕');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Remove item ${index + 1}`);
  remove.addEventListener('click', () => change(rows.filter((_, at) => at !== index)));

  const details = element('div', 'effort');
  if (!row.invalid) {
    const label = element('label', '', 'Effort ');
    const select = element('select');
    for (const value of EFFORTS.includes(row.variant ?? '') ? EFFORTS : [...EFFORTS, row.variant ?? '']) {
      select.append(new Option(value || 'Default', value, false, value === (row.variant ?? '')));
    }
    select.addEventListener('change', () => change(rows.map((other, at) => (at === index ? { ...other, variant: select.value } : other))));
    label.append(select);
    details.append(label);
  }
  if (warning) details.append(element('span', 'warning', warning));

  item.append(grip, element('span', 'rank', String(index + 1)), name, remove, details);
  return item;
}

function render() {
  if (dragging) return;
  const warnings = describe(rows);
  list.replaceChildren(...rows.map((row, index) => rowElement(row, index, warnings[index] ?? '')));
  byId('empty').hidden = !loaded || rows.length > 0;
  add.disabled = !loaded;
  const subscriptions = new Set(rows.filter((row) => !row.invalid).map((row) => row.providerID)).size;
  byId('note').textContent = [
    message,
    loaded && rows.length > 0 && subscriptions < 2 ? 'Nothing switches until you add a second subscription.' : '',
  ].filter(Boolean).join(' ');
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
});
window.addEventListener('pagehide', () => host.dispose());
