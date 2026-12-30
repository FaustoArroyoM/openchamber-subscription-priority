// A plain { id, setup } export is a complete OpenCode V2 plugin, so there is nothing to install.

import { writeCatalog } from './catalog.js';
import { addAccountModels, CLAUDE, extraAccounts, subscriptionOf } from './accounts.js';
import { canChat, newestFirst } from './models.js';

const FALLBACK_COOLDOWN_MS = 60 * 60 * 1000;
// A reset time that is already past must not let two exhausted providers hand a chat back and forth.
const MIN_COOLDOWN_MS = 60 * 1000;

function parseEntry(entry) {
  const match = /^([^/#\s]+)(?:\/([^#\s]+)(?:#(\S+))?)?$/.exec(typeof entry === 'string' ? entry : '');
  if (!match) throw new Error(`subscription-priority: "${entry}" is not a subscription such as "openai"`);
  const [, providerID, id, variant] = match;
  // Naming a model as well pins it; a subscription alone follows the user's own choice.
  // "claude-agent@claude-b" names a second account.
  const subscription = id ? subscriptionOf({ providerID, id }) : providerID;
  return { subscription, providerID: providerID.split('@')[0], ...(id ? { id } : {}), ...(variant ? { variant } : {}) };
}

const sameModel = (a, b) => a?.providerID === b.providerID && a.id === b.id;
const refOf = ({ providerID, id, variant }) => ({ providerID, id, ...(variant ? { variant } : {}) });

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
    if (ctx.model?.transform) {
      try {
        const claude = await ctx.provider.get({ providerID: CLAUDE }).catch(() => null);
        const accounts = await extraAccounts((claude?.data ?? claude)?.settings?.configDir);
        if (accounts.length > 0) await ctx.model.transform((editor) => addAccountModels(editor, accounts));
      } catch (error) {
        console.error('subscription-priority: could not add the other Claude accounts', error);
      }
    }
    const publishCatalog = (keepKnown) => writeCatalog(ctx, undefined, { keepKnown }).catch((error) => {
      console.error('subscription-priority: could not list subscriptions', error);
    });
    if (ctx.provider && ctx.model) {
      for (const delay of [1_000, 8_000, 30_000]) setTimeout(() => void publishCatalog(true), delay).unref();
    }

    // OpenChamber's settings screen stores one comma-separated line; an opencode.json list also works.
    const configured = ctx.options.priority ?? [];
    const entries = Array.isArray(configured)
      ? configured
      : String(configured).split(',').map((entry) => entry.trim()).filter(Boolean);
    const priority = entries.map(parseEntry);

    // A limit covers one subscription: a provider, or one of several accounts with it.
    const listed = (model) => priority.some((entry) => entry.subscription === subscriptionOf(model));
    const available = async (subscription) => ((await ctx.storage.get(`exhausted:${subscription}`)) ?? 0) <= Date.now();
    async function modelFor(entry, current) {
      if (entry.id) return refOf(entry);
      const response = await ctx.model.list();
      const offered = (response.data ?? response).filter((model) => subscriptionOf(model) === entry.subscription && canChat(model));
      const find = (id) => offered.find((model) => model.id === id);
      // Another account of the same provider carries on with the very same model.
      if (current?.providerID === entry.providerID) {
        const account = entry.subscription.split('@')[1];
        const twin = find(`${current.id.split('@')[0]}${account ? `@${account}` : ''}`);
        if (twin) return refOf({ providerID: entry.providerID, id: twin.id, variant: current.variant });
      }
      const last = await ctx.storage.get(`last:${entry.subscription}`);
      if (last && find(last.id)) return last;
      const [newest] = offered.sort(newestFirst);
      return newest && { providerID: entry.providerID, id: newest.id };
    }
    const firstAvailable = async (current) => {
      for (const entry of priority) {
        if (entry.subscription === subscriptionOf(current) || !(await available(entry.subscription))) continue;
        const model = await modelFor(entry, current);
        if (model) return model;
      }
    };
    const remember = async (model) => {
      if (model) await ctx.storage.set(`last:${subscriptionOf(model)}`, model);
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
        await remember(event.model);
        const cooldown = Math.max(MIN_COOLDOWN_MS, cooldownFor(event.error));
        await ctx.storage.set(`exhausted:${subscriptionOf(event.model)}`, Date.now() + cooldown);
        const next = await firstAvailable(event.model);
        if (!next) return;
        await moveTo(event.sessionID, event.model, next);
        event.decision = { retry: true, delay: 0 };
      } catch (error) {
        console.error('subscription-priority: could not switch models', error);
      }
    });

    async function onPrompt(sessionID) {
      try {
        const key = `switched:${sessionID}`;
        const switched = await ctx.storage.get(key);
        const session = await ctx.session.get({ sessionID });
        // A model this plugin picked says nothing about what the user likes.
        if (!switched || !sameModel(session.model, switched.to)) await remember(session.model);
        if (switched && !sameModel(session.model, switched.to)) {
          // The user picked another model since; theirs stands.
          await ctx.storage.remove(key);
        } else if (switched && (await available(subscriptionOf(switched.from)))) {
          await ctx.session.switchModel({ sessionID, model: switched.from });
          await ctx.storage.remove(key);
          return;
        }
        // A provider already known to be exhausted is skipped without sending it the prompt.
        if (!listed(session.model) || (await available(subscriptionOf(session.model)))) return;
        const next = await firstAvailable(session.model);
        if (next) await moveTo(sessionID, session.model, next);
      } catch (error) {
        console.error('subscription-priority: could not choose a model for the prompt', error);
      }
    }
    await ctx.session.hook('prompt', async ({ sessionID }) => {
      await onPrompt(sessionID);
      // By the time someone sends a message every provider is loaded.
      if (ctx.provider && ctx.model) void publishCatalog(false);
    });
  },
};
