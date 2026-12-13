# Silent Typing

A single-file plugin for **[Distra](https://github.com/OMetaVR/Distra)**, the iOS Discord mod, that stops your typing indicator from being sent. Other people no longer see "*you* is typing..." while you write. Your messages are sent as normal; only the live indicator is hidden.

There is an on/off switch in the plugin's settings page (on by default), so you can turn it off again without uninstalling.

## Install in Distra

Plugin file (raw URL):

```
https://raw.githubusercontent.com/kkaixzz/distra-silent-typing/main/SilentTyping.js
```

1. In Discord open **Settings > Distra > Plugins**.
2. Tap **Install plugin** and paste the URL above.
3. Distra sees that the URL ends in `.js` and installs it as a single-file plugin (the Enmity/Aliucord type in Distra's "Plugin type" list). If you used the advanced install and it asks for the type, pick that one.
4. Enable **Silent Typing**, then open its settings page to use the **Hide my typing indicator** switch.

The button labels can differ between Distra versions. The install prompt in Distra's source reads "Plugin URL (folder with manifest.json, or a .js file)".

To try it, type in a DM from your phone while a friend watches the same chat on another device. They should not see a typing indicator.

### If you installed the earlier version

The first version of this repo was a folder plugin (`manifest.json` + `index.js`, installed from a folder URL). That layout has been removed. Uninstall the old entry in Distra and install `SilentTyping.js` as above.

## How Distra loads a single `.js` plugin

This is taken from Distra's source (`src/plugins/manager.ts`, `src/plugins/flavors/enmity.ts` and `src/compat/enmity.ts`):

- A URL ending in `.js` is installed as a single-file plugin. Nothing else is downloaded; there is no `manifest.json`.
- Distra evaluates the file, and the file must call `window.enmity.plugins.registerPlugin(plugin)`.
- Distra reads the plugin's `name`, `description` and `version` straight from the source text, so they are plain string literals at the top of the plugin object.
- The plugin object has `onStart()`, `onStop()` and `getSettingsPanel()`. The settings page is that panel, and the switch value is stored with Enmity's settings API under the plugin name.
- With auto-update on (the default), Distra re-downloads the file when it checks for updates.

`SilentTyping.js` is plain ES5-style JavaScript with no imports and no build step.

## How it works

When you type, Discord calls `startTyping(channelId)` on its typing module, which tells the server you are typing. The plugin finds that module with `getByProps("startTyping", "stopTyping")` and replaces `startTyping` with the patcher's `instead`. While the switch is on the call returns without doing anything, so no event is sent. While it is off, the original function runs unchanged. Stopping the plugin removes the patch. If the typing module can't be found, the plugin fails to start with a clear error instead of doing nothing silently.

It does not touch your messages, read state, presence or any other account behaviour.

## Files

| File | Purpose |
| --- | --- |
| `SilentTyping.js` | The whole plugin, including its name, version, description, author and settings panel. |
| `LICENSE` | MIT license. |

## Status and caveats

- **Not tested on a device.** The format was checked by reading Distra's source and a real compiled Enmity plugin, but I have not run this plugin in Discord or in Distra. Please open an issue if something is wrong on your Discord version.
- The settings page tries Discord's current design-system switch row first, then legacy form rows, then a plain React Native switch. Which one appears depends on your Discord version and has not been checked on a device.
- Compatibility is only claimed for **Distra**. The file uses the Enmity plugin format, which Distra implements, but it has not been tried on any other client.
- Distra ships a built-in plugin called **No typing** that patches the same function. Do not enable both.
- Client mods are unofficial and are against Discord's Terms of Service. Use them at your own risk.

## Credits and license

MIT licensed, see [LICENSE](LICENSE). Distra is by [OMetaVR](https://github.com/OMetaVR/Distra). The idea of patching `startTyping` is the same one used by other "no typing" plugins such as redstonekasi's; this is an independent implementation with a settings switch. This project is not affiliated with Discord or Distra.
