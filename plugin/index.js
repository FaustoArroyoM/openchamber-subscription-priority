// A plain { id, setup } export is a complete OpenCode V2 plugin, so there is nothing to install.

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
const label = (model) => `${model.providerID}/${model.id}`;

export default {
  id: 'subscription-priority',
  async setup(ctx) {
    // OpenChamber's settings screen stores one comma-separated line; an opencode.json list also works.
    const configured = ctx.options.priority ?? [];
    const entries = Array.isArray(configured)
      ? configured
      : String(configured).split(',').map((entry) => entry.trim()).filter(Boolean);
    const priority = entries.map(parseEntry);
    if (priority.length < 2) return;

    const available = async (providerID) => ((await ctx.storage.get(`exhausted:${providerID}`)) ?? 0) <= Date.now();

    async function fallOver(sessionID, error) {
      const session = await ctx.session.get({ sessionID });
      // Every open folder loads its own copy of the plugin and each copy hears every failure.
      // The event does not always name a folder, so the chat decides which copy acts.
      if (session.location.directory !== ctx.location.directory) return;
      // A subagent's failure is reported to its parent, which decides what happens next.
      if (session.parentID) return;
      const current = session.model
        ?? (await ctx.session.context({ sessionID })).findLast((message) => message.type === 'assistant')?.model;
      // A subscription limit covers the whole provider, so any of its models counts as listed.
      if (!priority.some((model) => model.providerID === current?.providerID)) return;

      const cooldown = Math.max(MIN_COOLDOWN_MS, error.retryAfterMs ?? FALLBACK_COOLDOWN_MS);
      await ctx.storage.set(`exhausted:${current.providerID}`, Date.now() + cooldown);

      let next;
      for (const model of priority) {
        if (model.providerID !== current.providerID && (await available(model.providerID))) {
          next = model;
          break;
        }
      }
      if (!next) return;

      const key = `switched:${sessionID}`;
      const previous = await ctx.storage.get(key);
      // After a second fallback the chat still returns to the model it started on.
      await ctx.storage.set(key, { from: previous?.from ?? current, to: next });
      await ctx.session.switchModel({ sessionID, model: next });
      await ctx.session.synthetic({
        sessionID,
        text: 'The previous model provider reached its usage limit. Continue the last request where it stopped.',
        description: `${current.providerID} reached its limit. Continuing on ${label(next)}.`,
      });
    }

    async function restore(sessionID) {
      const key = `switched:${sessionID}`;
      const switched = await ctx.storage.get(key);
      if (!switched || !(await available(switched.from.providerID))) return;
      const session = await ctx.session.get({ sessionID });
      if (sameModel(session.model, switched.to)) await ctx.session.switchModel({ sessionID, model: switched.from });
      await ctx.storage.remove(key);
    }

    await ctx.session.hook('prompt', async (event) => {
      try {
        await restore(event.sessionID);
      } catch (error) {
        console.error('subscription-priority: could not restore the preferred model', error);
      }
    });

    const events = ctx.event.subscribe({ types: ['session.execution.failed'] })[Symbol.asyncIterator]();
    let stopped = false;
    void (async () => {
      while (!stopped) {
        const { value, done } = await events.next();
        // Unloading cannot cancel a pending next(), so the old copy still receives one more event.
        if (done || stopped) break;
        if (value.type !== 'session.execution.failed' || value.data.error.type !== 'provider.quota') continue;
        try {
          await fallOver(value.data.sessionID, value.data.error);
        } catch (error) {
          console.error('subscription-priority: could not switch models', error);
        }
      }
    })().catch((error) => console.error('subscription-priority: stopped listening', error));

    return () => {
      stopped = true;
      void events.return?.();
    };
  },
};
