# Subscription Priority for OpenChamber


List your model subscriptions in order.
When a chat hits a subscription's usage limit, the plugin moves it to the next one and continues the request.
It works in every OpenCode V2 client, including OpenChamber.

## Set up in OpenChamber

Needs OpenChamber 2.12.1 or later with the OpenCode it manages.

1. Open **Settings → Extensions**, paste this repository's URL into **Folder, ZIP, or URL** and choose **Add**.
2. Approve **Add a plugin to OpenCode**.
3. On the extension's screen, enter your models in order, for example `claude-agent/sonnet, openai/gpt-6.3-astra`.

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
- It adds a note to the chat saying which provider ran out and which model continues.
- On your first message after the limit resets, the chat returns to the model it started on, unless you picked another model in between.
- If a provider gives no reset time, it is tried again after one hour.
- It stops when every listed provider is at its limit.

## Limits

- A limit is treated as covering the whole provider, even if it applies to one model only.
- Subagent chats are not switched.
- It is tested against a stand-in provider that reports a usage limit, not yet against a real Claude or ChatGPT limit.
- OpenChamber may show the failed attempt's error card under the new reply until the chat is reloaded.
- The next model receives the conversation history, so switching sends it to that provider.

## Test

`npm test`
