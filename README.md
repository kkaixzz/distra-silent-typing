# Silent Typing

A small plugin for **[Distra](https://github.com/OMetaVR/Distra)**, the iOS Discord mod, that stops your typing indicator from being sent. Other people no longer see "*you* is typing..." while you write. Your messages are sent as normal; only the live indicator is hidden.

There is an on/off switch in the plugin's settings, so you can turn it off again without uninstalling.

> It is written in the Vendetta plugin format, which Distra runs natively. It should also work in other Vendetta-family mods (Bunny, Revenge, Kettu, Vendetta).

## Install in Distra

1. Open Discord, then **Settings > Distra** and go to the plugins page.
2. Choose to install a plugin from a URL and paste this (keep the trailing slash):

   ```
   https://raw.githubusercontent.com/kkaixzz/distra-silent-typing/main/
   ```

3. If Distra asks which plugin type it is, pick **Vendetta**. It normally detects this from the manifest.
4. Enable **Silent Typing**. Open its settings to flip **Hide my typing indicator** (on by default).

The exact menu names can differ between Distra versions. The link above points to a folder with `manifest.json` and `index.js`, which is the format Distra's Vendetta loader installs from.

To test it, start typing in a DM from your phone while a friend watches the same chat on another device. They should see no typing indicator.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Plugin metadata the loader reads: name, description, author, entry file (`main`), `hash` and icon. |
| `index.js` | The plugin. Plain JavaScript, no build step. |
| `LICENSE` | MIT license. |

## How it works

When you type, Discord calls `startTyping(channelId)` on its typing module, which tells the server you are typing. The plugin finds that module with `findByProps("startTyping", "stopTyping")` and replaces `startTyping` using the patcher's `instead`. While the switch is on the call returns without doing anything, so no event is sent. While it is off, the original function runs unchanged. Unloading the plugin removes the patch.

It does not touch your messages, read state, presence or any other account behaviour.

## Building

Nothing to build: `index.js` is shipped as is. It is a single expression (an immediately-invoked function) because Vendetta-family loaders evaluate plugin files as `vendetta => { return <file> }`, so the file must start with `(` and not with a comment.

## Updating

Loaders compare the `hash` field in `manifest.json` to decide whether a plugin changed. If you edit `index.js`, change `hash` (for example `silent-typing-1.0.1`) and bump `version` too. GitHub's raw host can cache files for a few minutes.

## Notes and caveats

- Distra ships a built-in plugin called **No typing** that does a similar thing. Do not enable both at once; they patch the same function.
- Written against the documented Vendetta plugin API and Distra's compatibility layer. It has not been run on a device by the author, so please open an issue if it misbehaves on your Discord version. If Discord renames its typing module in a future update, the plugin logs a message and does nothing instead of crashing.
- Client mods are unofficial and are against Discord's Terms of Service. Use them at your own risk.

## Credits and license

MIT licensed, see [LICENSE](LICENSE). The plugin format and patcher API come from the [Vendetta](https://github.com/vendetta-mod) family of mods, and Distra is by [OMetaVR](https://github.com/OMetaVR/Distra). The idea of patching `startTyping` is the same one used by other "no typing" plugins such as redstonekasi's; this is an independent implementation with a settings switch. This project is not affiliated with Discord or Distra.
