(() => {
  // Silent Typing: a Vendetta-family plugin (works in Distra, Bunny, Revenge,
  // Kettu and Vendetta). The loader evaluates this file as
  // `vendetta => { return <this expression> }`, so `vendetta` is in scope and
  // the object returned at the bottom is the plugin. Keep the first token of
  // this file an opening parenthesis: a comment before it would make the
  // `return` statement above end early.
  //
  // How it works: when you type in a text box, Discord calls
  // `startTyping(channelId)` on its typing module, which sends a typing event
  // to the server so others see "<you> is typing...". While the plugin is
  // enabled, that one call is swallowed, so the event is never sent.
  // Nothing else is touched: messages, reads and presence behave as usual.

  const { findByProps } = vendetta.metro;
  const { instead } = vendetta.patcher;
  const { React, ReactNative } = vendetta.metro.common;
  const { useProxy } = vendetta.storage;
  const storage = vendetta.plugin.storage;

  // Hide typing by default once the plugin is installed.
  if (storage.enabled === undefined) storage.enabled = true;

  const unpatches = [];

  const log = (message) => {
    try {
      vendetta.logger.log("[Silent Typing] " + message);
    } catch (e) {
      // logging is best effort
    }
  };

  const toast = (message) => {
    try {
      vendetta.ui.toasts.showToast(message);
    } catch (e) {
      // toasts are best effort
    }
  };

  // Settings page: one switch, bound to storage so it is saved automatically.
  function Settings() {
    useProxy(storage);

    const Forms = (vendetta.ui && vendetta.ui.components && vendetta.ui.components.Forms) || {};
    const { FormSection, FormSwitchRow, FormRow, FormText } = Forms;
    const { View, Text, Switch, ScrollView } = ReactNative;

    const title = "Hide my typing indicator";
    const subtitle =
      "While on, others will not see \"is typing...\" when you write a message. " +
      "Takes effect immediately.";
    const onChange = (value) => {
      storage.enabled = value;
    };

    let control;
    if (FormSwitchRow) {
      control = React.createElement(FormSwitchRow, {
        label: title,
        subLabel: subtitle,
        value: !!storage.enabled,
        onValueChange: onChange,
      });
    } else if (FormRow) {
      control = React.createElement(FormRow, {
        label: title,
        subLabel: subtitle,
        trailing: React.createElement(Switch, {
          value: !!storage.enabled,
          onValueChange: onChange,
        }),
      });
    } else {
      // Last resort if this client exposes no Forms components.
      control = React.createElement(
        View,
        { style: { flexDirection: "row", alignItems: "center", padding: 16 } },
        React.createElement(Text, { style: { flex: 1, color: "#ffffff" } }, title),
        React.createElement(Switch, { value: !!storage.enabled, onValueChange: onChange }),
      );
    }

    const children = [control];
    if (FormText) {
      children.push(
        React.createElement(
          FormText,
          { key: "note", style: { paddingHorizontal: 16, paddingVertical: 12 } },
          "Your messages are still sent normally. Only the live typing indicator is hidden.",
        ),
      );
    }

    const body = FormSection
      ? React.createElement(FormSection, { title: "Silent Typing" }, ...children)
      : React.createElement(View, null, ...children);

    return React.createElement(ScrollView, { style: { flex: 1 } }, body);
  }

  return {
    onLoad() {
      const typing = findByProps("startTyping", "stopTyping");
      if (!typing || typeof typing.startTyping !== "function") {
        log("Could not find Discord's typing module; the plugin is inactive.");
        toast("Silent Typing: could not find the typing module in this Discord version.");
        return;
      }

      // `instead` replaces startTyping. When the switch is on we return without
      // calling the original, so no typing event is sent. When it is off we
      // call straight through, so behaviour is exactly stock Discord.
      unpatches.push(
        instead("startTyping", typing, (args, original) => {
          if (storage.enabled) return;
          return original(...args);
        }),
      );
      log("Loaded.");
    },

    onUnload() {
      for (const unpatch of unpatches.splice(0)) {
        try {
          unpatch();
        } catch (e) {
          // already removed
        }
      }
    },

    settings: Settings,
  };
})()
