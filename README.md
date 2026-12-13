# Silent Typing

A single-file plugin for **[Distra](https://github.com/OMetaVR/Distra)**, the iOS Discord mod, that stops your typing indicator from being sent. Other people no longer see "*you* is typing..." while you write. Your messages are sent as normal; only the live indicator is hidden.

- **On/off switch** in the plugin's settings page (on by default).
- **Floating window** (new in 2.1.0): a small draggable `Silent: ON` / `Silent: OFF` pill over Discord. Tap it to switch Silent Typing without opening Settings, drag it anywhere. It can be hidden from the plugin settings.

## Install in Distra

Plugin file (raw URL):

```
https://raw.githubusercontent.com/kkaixzz/distra-silent-typing/main/SilentTyping.js
```

1. In Discord open **Settings > Distra > Plugins**.
2. Tap **Install plugin** and paste the URL above.
3. Distra sees that the URL ends in `.js` and installs it as a single-file plugin (the Enmity/Aliucord type in Distra's "Plugin type" list). If you used the advanced install and it asks for the type, pick that one.
4. Enable **Silent Typing**. Open its settings page for the switches.

The button labels can differ between Distra versions. The install prompt in Distra's source reads "Plugin URL (folder with manifest.json, or a .js file)".

### Updating from an earlier version

Open the plugin's page in Distra and use its update button. That re-downloads `SilentTyping.js` and restarts the plugin. Distra only reads the version from the file's text, so the version shown changes from `2.0.0` to `2.1.0`. If the floating window does not show up right after the update, restart Discord once. GitHub's raw files can be cached for a few minutes, so an update pushed a moment ago may take a little while to arrive.

If you installed the very first version of this repo (a folder with `manifest.json` and `index.js`), uninstall it and install `SilentTyping.js` as above.

## Using the floating window

- It shows **Silent: ON** (green) or **Silent: OFF** (red).
- **Tap** it to switch typing hide on or off. The settings switch follows immediately, and the other way round.
- **Drag** it anywhere on the screen. It stays inside the screen edges. Where you leave it is remembered.
- The on/off state and the position are saved in the plugin settings, so they survive restarts.
- Turn it off with **Show floating window** in the plugin settings. Typing hide is not affected by that setting.

To try typing hide, type in a DM from your phone while a friend watches the same chat on another device. They should not see a typing indicator.

## How Distra loads a single `.js` plugin

This is taken from Distra's source (`src/plugins/manager.ts`, `src/plugins/flavors/enmity.ts` and `src/compat/enmity.ts`):

- A URL ending in `.js` is installed as a single-file plugin. Nothing else is downloaded; there is no `manifest.json` and therefore no manifest hash to update. Updates are picked up by downloading the file again.
- Distra evaluates the file, and the file must call `window.enmity.plugins.registerPlugin(plugin)`.
- Distra reads the plugin's `name`, `description` and `version` straight from the source text, so they are plain string literals at the top of the plugin object.
- The plugin object has `onStart()`, `onStop()` and `getSettingsPanel()`. Settings are stored with Enmity's settings API under the plugin name.

`SilentTyping.js` is plain JavaScript with no imports and no build step.

## How it works

### Typing hide

When you type, Discord calls `startTyping(channelId)` on its typing module, which tells the server you are typing. The plugin finds that module with `getByProps("startTyping", "stopTyping")` and replaces `startTyping` with the patcher's `instead`. While the switch is on the call returns without doing anything, so no event is sent. While it is off, the original function runs unchanged. If the typing module can't be found, the plugin fails to start with a clear error. It does not touch your messages, read state, presence or any other account behaviour.

### Floating window: how it is mounted

The plugin does not create a native window. It adds one React element to Discord's own view tree:

1. It wraps React Native's `View.render` with the patcher's `before`. For every View render it does a few cheap checks and returns straight away unless the View is the root view (`style` is an array containing `flex: 1`) whose child is the main navigator (`NativeStackViewInner` with the routes `main` and `modal`).
2. For that one root view it returns copies of the props with an extra last child: a full-screen layer with `pointerEvents="box-none"` (touches pass through) holding the pill. The incoming props are never modified.
3. The pill is an `Animated.View` driven by a `PanResponder`. A touch that moves less than 8 points is a tap and toggles Silent Typing; anything more is a drag.
4. The position is written to the plugin settings when you let go. On load it is read back and clamped to the current screen size.
5. The pill and the settings page both listen to one small change notifier inside the plugin, so they always show the same state.

Safety and cleanup:

- The overlay is wrapped in an error boundary. If it ever throws while rendering, it hides itself and is switched off for that session; Discord and typing hide keep running.
- Mounting is done after the typing patch and inside a `try`. If `View.render` can't be patched or the host view isn't found, the plugin runs exactly like 2.0.0 and the settings page tells you the window has not appeared.
- Only one copy of the overlay can draw, even if more than one view matches.
- On stop, all patches are removed (`unpatchAll`), the overlay renders nothing, and all listeners are dropped. The plugin adds no timers, native views or global listeners of its own.

## Files

| File | Purpose |
| --- | --- |
| `SilentTyping.js` | The whole plugin: metadata, typing hide, floating window and settings panel. |
| `LICENSE` | MIT license. |

## Status and caveats

- **Typing hide** (2.0.0) was tested in Distra by the repo owner and works.
- **The floating window (2.1.0) has not been tested on a device.** It was written from Distra's source and from how another plugin bundled with Distra (Let it Snow) adds an overlay. Please open an issue if something is wrong.
- The window is attached to a specific structure of Discord's screen (the root view with the main navigator). A Discord update that changes it would stop the window from appearing; typing hide would keep working. Which settings rows are shown also depends on your Discord version.
- When you enable the plugin while Discord is already running, the window may only appear the next time Discord redraws its main screen. A restart always works.
- The settings screen is drawn with Discord's current design rows, then legacy form rows, then plain React Native, depending on what is found. This has not been checked on every version.
- Compatibility is only claimed for **Distra**. The file uses the Enmity plugin format, which Distra implements, but it has not been tried on any other client.
- Distra ships a built-in plugin called **No typing** that patches the same function. Do not enable both.
- Client mods are unofficial and are against Discord's Terms of Service. Use them at your own risk.

## Credits and license

MIT licensed, see [LICENSE](LICENSE). Distra is by [OMetaVR](https://github.com/OMetaVR/Distra). The idea of patching `startTyping` is the same one used by other "no typing" plugins such as redstonekasi's; this is an independent implementation with a settings switch and a floating toggle. The way of adding an overlay through `View.render` follows the approach of the Let it Snow plugin by Bwlok. This project is not affiliated with Discord or Distra.
