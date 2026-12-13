# Silent Typing (toolkit) for Distra

A single-file JavaScript plugin for [Distra](https://github.com/OMetaVR/Distra), the iOS Discord mod.

**Version 3.0.0.** Silent Typing still works exactly as before and is **on by default**. On top of it there are **99 optional features** (100 in total). Every one of them is switched on or off **only from the plugin's settings page**, and all the new ones start **off**.

> The floating ON/OFF window from 2.1.0 has been removed, along with its "Show floating window" switch.

## Install / update

The install link has not changed. If you already have the plugin, update it in Distra (or remove it and add it again). If not:

1. Open Discord with Distra, go to **Settings > Distra > Plugins**.
2. Tap **+** (install plugin) and paste:

   ```
   https://raw.githubusercontent.com/kkaixzz/distra-silent-typing/main/SilentTyping.js
   ```

3. Distra sees the `.js` link and installs it as a single-file plugin. If it asks for a plugin type, choose **Enmity**.
4. Enable **Silent Typing**, then tap it to open its settings.

There is no build step. `SilentTyping.js` is the whole plugin.

## Settings page

- A **search box** filters the features by name or description.
- **Turn all off** turns every feature off, Silent Typing included.
- **Reset to defaults** turns Silent Typing back on, everything else off, and clears the signature and keyword fields.
- Every feature has its own switch and a one-line description. Changes apply immediately, with no restart.
- If a feature cannot hook into your Discord version, its description shows **"Not available on this Discord version"**. The other features carry on as normal.

Each feature has its own patches and is started and stopped separately inside try/catch, so one broken feature cannot break the others or Silent Typing. Failures are only logged quietly to the console.

## The 100 features

### Privacy (4)
| Feature | What it does |
|---|---|
| Silent Typing (on by default) | Others never see that you are typing |
| Strip tracking from links | Removes utm_*, fbclid, gclid, si (YouTube/Spotify), s/t (X), TikTok and Reddit share params from links you send or edit |
| Defuse @everyone and @here | Sends them as plain text so they never ping |
| Never show as idle | Discord won't switch you to idle (same approach as the NoIdle plugin) |

### Links you send (9)
fxtwitter for X/Twitter posts, vxtiktok for TikTok videos, rxddit for Reddit posts, fxbsky for Bluesky posts, YouTube Shorts turned into normal watch links, short Amazon `/dp/ID` links, unwrapped Google AMP links, desktop Wikipedia links, and sending links without previews (wrapped in `< >`).

### Writing helpers (12)
Capitalize first letter, capitalize sentences, end with a period, capitalize a lone "i", tidy spaces, straight quotes, fix about 30 common typos, calm punctuation (`!!!!` becomes `!`), typographic arrows, emoticons to emoji, clean language (masks swear words), and a message signature (with a text field).

### Text styles, fun (19)
UwU, small caps, fullwidth, mocking case, reverse, upside down, leetspeak, bubble letters, clap between words, pirate speak, all lowercase, ALL CAPS, bold, italic, strikethrough, spoiler, quote, sparkles, and "actually" (☝️🤓).

All writing helpers and styles leave code blocks, links, mentions, custom emoji and timestamps alone. If you turn on several styles at once, they stack.

### Appearance and clutter (14)
Hide others typing, hide blocked users' messages, hide ignored users' messages, hide bot messages, hide join, boost, pin, thread and call notices, hide link previews, hide stickers, a keyword filter (with a text field), hide the gift button and hide the thread button in the chat bar.

### Chat and notifications (2)
A toast when someone @mentions you, and replies that start with the reply ping switched off (same approach as NoAutoReplyMention).

### Slash commands (40)
Each command is its own feature. Once switched on, it shows up under **Silent Typing** when you type `/`. Every command has an optional `send` option. Utility and text-tool commands reply only to you by default. Fun commands post in chat by default.

- **Utility (14):** `/calc`, `/timestamp`, `/now`, `/uuid`, `/convert`, `/snowflake`, `/channelinfo`, `/accountage`, `/remindme` (works while Discord stays open), `/color`, `/randomcolor`, `/tip`, `/percent`, `/cleanlink`
- **Text tools (13):** `/base64`, `/unbase64`, `/morse` (both ways), `/binary` (both ways), `/hex`, `/rot13`, `/caesar`, `/reverse`, `/wordcount`, `/charinfo`, `/urlencode`, `/urldecode`, `/lorem`
- **Fun (13):** `/roll`, `/flip`, `/8ball`, `/choose`, `/random`, `/kaomoji`, `/mock`, `/spaced`, `/rps`, `/rate`, `/emojify`, `/shuffle`, `/yesno`

## How it works

- **Format:** Distra installs a URL ending in `.js` as a single-file (Enmity-style) plugin. The file calls `window.enmity.plugins.registerPlugin(plugin)`, and Distra reads the name, version and description from it.
- **Outgoing tools** hook Discord's `sendMessage` (and `editMessage` for link cleaning), the same way the clean-urls plugin does.
- **Filters** hook the Flux dispatcher, the way HideBlockedAndIgnoredMessages and NoIdle do. The chat-bar buttons are removed the way HideGiftButton does it.
- **Commands** are registered through Distra's command API and removed again when switched off.

## Notes

- Distra ships a built-in "No typing" plugin. Keep only one of the two enabled.
- Message filters only hide messages on your device, and they apply to messages loaded after you switch them on. Re-open the channel to refresh it.
- Nothing here automates your account, scrapes data or gets around Discord's safety features. Every command runs only when you use it.

## Credits and license

Written by kkaixzz for Distra. Several approaches follow open-source Vendetta/Revenge plugins bundled with Distra: NoIdle, NoAutoReplyMention and HideGiftButton (amsryq), HideBlockedAndIgnoredMessages (shipwr3ckd), clean-urls (nexpid) and no-typing (redstonekasi). Released under the MIT License, see [LICENSE](LICENSE).
