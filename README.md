# Subscription Priority for OpenChamber


List your model subscriptions in order.
When a chat hits a subscription's usage limit, the plugin switches to the next one and OpenCode retries the same reply, so you don't send anything again.
It works in every OpenCode V2 client, including OpenChamber.

## Set up in OpenChamber

Needs OpenChamber 2.12.1 or later with the OpenCode it manages.

1. Open **Settings → Extensions**, paste this repository's URL into **Folder, ZIP, or URL** and choose **Add**.
2. Approve **Add a plugin to OpenCode**.
3. Open **Subscription Priority** under **Pages** in the left sidebar (or its icon in the right rail).
4. Your connected subscriptions are listed. Press **Add** on each one you want.
5. Drag them into order. Changes save by themselves.

### A second Claude account

OpenChamber connects one Claude account.
The plugin also finds other signed-in folders such as `~/.claude-work` (or the extra folders in the Claude provider's `configDir` setting), lists each as its own subscription, and adds its models to the model picker, for example **Claude Opus (claude-work)**.
It only checks that the sign-in files exist and never reads them.
Chats left on such a model need the extension to stay enabled.

Each row shows its default model, and you don't have to choose one.
**Automatic** follows your last used model; pick a model under the name to fix it instead.
A chat that switches between two accounts of one provider keeps its model. Otherwise it gets the model you last used on that subscription, or its newest regular model if you have not used it since installing.

The list of subscriptions is written by the plugin to `~/.config/opencode-subscription-priority/catalog.json` (provider names only, no keys), and the page is allowed to read that one file.

The extension's settings screen shows the same list as one line of text.

## Set up in OpenCode alone

Add the `plugin` folder to `~/.config/opencode/opencode.jsonc`:

```jsonc
"plugins": [
  {
    "package": "/path/to/openchamber-subscription-priority/plugin",
    "options": { "priority": ["claude-agent", "openai"] }
  }
]
```

Each entry is a subscription (provider ID). To pin a model, write `provider/model` or `provider/model#variant`.
The list needs at least two entries.

## What it does

- It acts only on usage limits (`provider.quota`), not on short rate limits, outages or sign-in errors.
- The chat shows OpenCode's own "model switched" entry, so you can see which model continued.
- A limit that hits halfway through a reply keeps the half already written and answers again on the next model.
- A provider already known to be at its limit is skipped before your prompt is sent to it.
- On your first message after the limit resets, the chat returns to the model it started on, unless you picked another model in between.
- It takes the reset time from the provider's error.
- If a provider gives no reset time, it is tried again after one hour.
- It stops when every listed provider is at its limit.

## Limits

- A limit is treated as covering the whole provider, even if it applies to one model only.
- Switching for subagent chats has not been tested.
- It is tested with OpenCode's Claude Agent and OpenAI code receiving simulated limit replies, not yet with a real Claude or ChatGPT limit.
- The next model receives the conversation history, so switching sends it to that provider.

## Test

`npm install`, `npm run build`, `npm test`, `npm run check`.
