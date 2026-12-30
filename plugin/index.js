// A plain { id, setup } export is a complete OpenCode V2 plugin, so there is nothing to install.

import { writeCatalog } from './catalog.js';

const FALLBACK_COOLDOWN_MS = 60 * 60 * 1000;
// A reset time that is already past must not let two exhausted providers hand a chat back and forth.
const MIN_COOLDOWN_MS = 60 * 1000;

function parseEntry(entry) {
  const match = /^([^/\s]+)\/([^#\s]+)(?:#(\S+))?$/.exec(typeof entry === 'string' ? entry : '');
  if (!match) throw new Error(`subscription-priority: "${entry}" is not "provider/model" or "provider/model#variant"`);
  const [, providerID, id, variant] = match;
  return { providerID, id, ...(variant ? { variant } : {}) };
}

const sameModel = (a, b) => a?.providerID === b.providerID && a.id === b.id;

// Claude Code reports the reset as `retryAfterMs`. ChatGPT puts it in the error body only.
function cooldownFor(error) {
  if (Number.isFinite(error.retryAfterMs)) return error.retryAfterMs;
  try {
    const parsed = JSON.parse(error.response?.body);
    const details = parsed.error ?? parsed;
    if (Number.isFinite(details.resets_in_seconds)) return details.resets_in_seconds * 1000;
    const resetsAt = details.resets_at ?? details.resetsAt;
    if (Number.isFinite(resetsAt)) return resetsAt * 1000 - Date.now();
  } catch {
    // No readable body: fall back to the default wait.
  }
  return FALLBACK_COOLDOWN_MS;
}

export default {
  id: 'subscription-priority',
  async setup(ctx) {
    const publishCatalog = (keepKnown) => writeCatalog(ctx, undefined, { keepKnown }).catch((error) => {
      console.error('subscription-priority: could not list subscriptions', error);
    });
    if (ctx.provider && ctx.model) {
      for (const delay of [1_000, 8_000, 30_000]) setTimeout(() => void publishCatalog(true), delay).unref();
      // By the time someone sends a message every provider is loaded.
      await ctx.session.hook('prompt', () => void publishCatalog(false));
    }

    // OpenChamber's settings screen stores one comma-separated line; an opencode.json list also works.
    const configured = ctx.options.priority ?? [];
    const entries = Array.isArray(configured)
      ? configured
      : String(configured).split(',').map((entry) => entry.trim()).filter(Boolean);
    const priority = entries.map(parseEntry);
    if (priority.length < 2) return;

    // A subscription limit covers the whole provider, so it is tracked per provider.
    const listed = (model) => priority.some((entry) => entry.providerID === model?.providerID);
    const available = async (providerID) => ((await ctx.storage.get(`exhausted:${providerID}`)) ?? 0) <= Date.now();
    const firstAvailable = async (except) => {
      for (const model of priority) {
        if (model.providerID !== except && (await available(model.providerID))) return model;
      }
    };

    async function moveTo(sessionID, current, next) {
      const key = `switched:${sessionID}`;
      const previous = await ctx.storage.get(key);
      // After a second fallback the chat still returns to the model it started on.
      await ctx.storage.set(key, { from: previous?.from ?? current, to: next });
      await ctx.session.switchModel({ sessionID, model: next });
    }

    // Switching inside OpenCode's retry decision continues the same reply, also when the
    // limit hits halfway through it.
    await ctx.session.hook('retry', async (event) => {
      if (event.error.type !== 'provider.quota' || !listed(event.model)) return;
      try {
        const cooldown = Math.max(MIN_COOLDOWN_MS, cooldownFor(event.error));
        await ctx.storage.set(`exhausted:${event.model.providerID}`, Date.now() + cooldown);
        const next = await firstAvailable(event.model.providerID);
        if (!next) return;
        await moveTo(event.sessionID, event.model, next);
        event.decision = { retry: true, delay: 0 };
      } catch (error) {
        console.error('subscription-priority: could not switch models', error);
      }
    });

    await ctx.session.hook('prompt', async ({ sessionID }) => {
      try {
        const key = `switched:${sessionID}`;
        const switched = await ctx.storage.get(key);
        const session = await ctx.session.get({ sessionID });
        if (switched && !sameModel(session.model, switched.to)) {
          // The user picked another model since; theirs stands.
          await ctx.storage.remove(key);
        } else if (switched && (await available(switched.from.providerID))) {
          await ctx.session.switchModel({ sessionID, model: switched.from });
          await ctx.storage.remove(key);
          return;
        }
        // A provider already known to be exhausted is skipped without sending it the prompt.
        if (!listed(session.model) || (await available(session.model.providerID))) return;
        const next = await firstAvailable(session.model.providerID);
        if (next) await moveTo(sessionID, session.model, next);
      } catch (error) {
        console.error('subscription-priority: could not choose a model for the prompt', error);
      }
    });
  },
};
