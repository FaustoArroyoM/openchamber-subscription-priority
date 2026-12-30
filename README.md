# Subscription Priority for OpenChamber


List your model subscriptions in order.
When a chat hits a subscription's usage limit, the plugin switches to the next one and OpenCode retries the same reply, so you don't send anything again.
It works in every OpenCode V2 client, including OpenChamber.

## Set up in OpenChamber

Needs OpenChamber 2.12.1 or later with the OpenCode it manages.

1. Open **Settings → Extensions**, paste this repository's URL into **Folder, ZIP, or URL** and choose **Add**.
2. Approve **Add a plugin to OpenCode**.
3. Open **Subscription Priority** under **Pages** in the left sidebar (or its icon in the right rail).
4. Your connected subscriptions are listed. Choose a model for each and press **Use**.
5. Drag the rows into order, and pick an effort level if you want one. Changes save by themselves.

The list of subscriptions is written by the plugin to `~/.config/opencode-subscription-priority/catalog.json` (names of providers and models only, no keys), and the page is allowed to read that one file.

The extension's settings screen shows the same list as one line of text.

## Set up in OpenCode alone

Add the `plugin` folder to `~/.config/opencode/opencode.jsonc`:

```jsonc
"plugins": [
  {
    "package": "/path/to/openchamber-subscription-priority/plugin",
    "options": { "priority": ["claude-agent/sonnet", "openai/<model>#high"] }
  }
]
```

Each entry is `provider/model`, optionally followed by `#variant`.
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
