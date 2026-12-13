/*
 * Silent Typing for Distra (single-file plugin).
 *
 * Distra installs a plugin whose URL ends in .js as a single-file plugin: it
 * downloads this file, evaluates it, and expects it to call
 * window.enmity.plugins.registerPlugin(plugin) exactly once. It reads the
 * plugin's display data (name, description, version) straight from the source
 * text, so those three fields are written first, as plain string literals.
 *
 * What it does: while the switch in the plugin settings is on, Discord's
 * startTyping(channelId) call is swallowed, so the typing event is never sent
 * to the server and nobody sees "is typing..." for you. Messages, read state
 * and presence are untouched. With the switch off, the original function runs.
 */
(function () {
  "use strict";

  var enmity = (typeof window !== "undefined" && window.enmity) || globalThis.enmity;
  if (!enmity) {
    throw new Error("Silent Typing: the plugin API (window.enmity) is not available in this client.");
  }

  var plugin = {
    name: "Silent Typing",
    version: "2.0.0",
    description: "Stops your typing indicator from being sent, so others never see you typing. Has an on/off switch in the plugin settings.",
    authors: [{ name: "kkaixzz" }],
    patches: [],

    onStart: function () {
      var typing = findModule("startTyping", "stopTyping");
      if (!typing || typeof typing.startTyping !== "function") {
        throw new Error(
          "Silent Typing could not find Discord's typing module, so this Discord version is not supported by the plugin yet."
        );
      }

      // Replace startTyping. With the switch on we return without calling the
      // original, so no typing event is sent. With it off we call straight
      // through, so behaviour is exactly stock Discord.
      Patcher.instead(typing, "startTyping", function (self, args, original) {
        if (isEnabled()) return undefined;
        return original.apply(self, args);
      });
    },

    onStop: function () {
      Patcher.unpatchAll();
    },

    getSettingsPanel: function () {
      return enmity.modules.common.React.createElement(SettingsPanel, null);
    },
  };

  // The settings file and the patcher are both keyed by the plugin's name.
  var PLUGIN_NAME = plugin.name;
  var SETTING_KEY = "enabled";
  var LABEL = "Hide my typing indicator";
  var HINT = "While on, others will not see \"is typing...\" when you write a message. Takes effect immediately. Your messages are still sent normally.";

  var Patcher = enmity.patcher.create(PLUGIN_NAME);

  // On by default once the plugin is installed.
  function isEnabled() {
    return enmity.settings.getBoolean(PLUGIN_NAME, SETTING_KEY, true);
  }

  function setEnabled(value) {
    enmity.settings.set(PLUGIN_NAME, SETTING_KEY, value);
  }

  function findModule() {
    try {
      return enmity.modules.getByProps.apply(null, arguments);
    } catch (e) {
      return undefined;
    }
  }

  // A React Native or legacy form component by name, or undefined.
  function component(componentName) {
    try {
      var found = enmity.components && enmity.components[componentName];
      if (found) return found;
    } catch (e) {
      // fall through to React Native
    }
    try {
      var rn = enmity.modules.common.ReactNative;
      return rn ? rn[componentName] : undefined;
    } catch (e2) {
      return undefined;
    }
  }

  // Settings page: one switch. Uses Discord's current design-system rows when
  // they can be found, then the legacy form rows, then plain React Native.
  function SettingsPanel() {
    var React = enmity.modules.common.React;
    var h = React.createElement;
    var state = React.useState(isEnabled());
    var enabled = state[0];
    var setLocal = state[1];

    function onChange(value) {
      setEnabled(value);
      setLocal(value);
    }

    var View = component("View");
    var Text = component("Text");
    var Switch = component("Switch");
    var ScrollView = component("ScrollView") || View;
    var design = findModule("TableSwitchRow", "TableRowGroup");
    var FormRow = component("FormRow");
    var FormSection = component("FormSection");
    var content;

    if (design && design.TableSwitchRow && design.TableRowGroup) {
      content = h(
        View,
        { style: { paddingHorizontal: 16, paddingTop: 16 } },
        h(
          design.TableRowGroup,
          { title: PLUGIN_NAME },
          h(design.TableSwitchRow, {
            label: LABEL,
            subLabel: HINT,
            value: enabled,
            onValueChange: onChange,
          })
        )
      );
    } else if (FormRow && Switch) {
      var row = h(FormRow, {
        label: LABEL,
        subLabel: HINT,
        trailing: h(Switch, { value: enabled, onValueChange: onChange }),
      });
      content = FormSection ? h(FormSection, { title: PLUGIN_NAME }, row) : row;
    } else {
      content = h(
        View,
        { style: { flexDirection: "row", alignItems: "center", padding: 16 } },
        h(Text, { style: { flex: 1 } }, LABEL),
        h(Switch, { value: enabled, onValueChange: onChange })
      );
    }

    return h(ScrollView, { style: { flex: 1 } }, content);
  }

  enmity.plugins.registerPlugin(plugin);
})();
