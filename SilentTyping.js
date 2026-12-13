/*
 * Silent Typing for Distra (single-file plugin).
 *
 * Distra installs a plugin whose URL ends in .js as a single-file plugin: it
 * downloads this file, evaluates it, and expects it to call
 * window.enmity.plugins.registerPlugin(plugin) exactly once. It reads the
 * display data (name, description, version) straight from the source text, so
 * those three fields are plain string literals and come first in the file.
 *
 * 1. Typing hide: while the switch is on, Discord's startTyping(channelId) call
 *    is swallowed, so the typing event is never sent to the server and nobody
 *    sees an is-typing indicator for you. Messages, read state and presence are
 *    untouched. With the switch off, the original function runs.
 *
 * 2. Floating window (optional): a small draggable ON/OFF pill drawn over the
 *    app. Tap it to switch Silent Typing, drag it to move it. The state and the
 *    position are kept in the plugin settings. It is mounted by wrapping
 *    View.render and adding one element to the root view that hosts Discord's
 *    main navigator, and it is switched off again when the plugin stops. If it
 *    cannot be mounted, typing hide keeps working.
 */
(function () {
  'use strict';

  var enmity = (typeof window !== 'undefined' && window.enmity) || globalThis.enmity;
  if (!enmity) {
    throw new Error('Silent Typing: the plugin API (window.enmity) is not available in this client.');
  }

  var plugin = {
    name: 'Silent Typing',
    version: '2.1.0',
    description: 'Stops your typing indicator from being sent, so others never see you typing. On/off switch in settings plus an optional floating, draggable ON/OFF button.',
    authors: [{ name: 'kkaixzz' }],
    patches: [],

    onStart: function () {
      var typing = findModule('startTyping', 'stopTyping');
      if (!typing || typeof typing.startTyping !== 'function') {
        throw new Error(
          'Silent Typing could not find the typing module of Discord, so this Discord version is not supported by the plugin yet.'
        );
      }

      // Replace startTyping. With the switch on we return without calling the
      // original, so no typing event is sent. With it off we call straight
      // through, so behaviour is exactly stock Discord.
      Patcher.instead(typing, 'startTyping', function (self, args, original) {
        if (isEnabled()) return undefined;
        return original.apply(self, args);
      });

      // The floating window is an extra. Whatever happens here, typing hide above
      // is already active.
      alive = true;
      overlayFailed = false;
      overlayOwner = null;
      try {
        mountOverlay();
      } catch (e) {
        overlayState.reason = 'mount failed';
        log('the floating window could not be mounted, typing hide still works', e);
      }
      emit();
    },

    onStop: function () {
      alive = false;
      overlayOwner = null;
      overlayState.mounted = false;
      try {
        Patcher.unpatchAll();
      } finally {
        // Tells a still-mounted pill to render nothing, then drops every listener.
        emit();
        listeners = [];
      }
    },

    getSettingsPanel: function () {
      return enmity.modules.common.React.createElement(SettingsPanel, null);
    },
  };

  // The settings file and the patcher are both keyed by the plugin name.
  var PLUGIN_NAME = plugin.name;
  var SETTING_KEY = 'enabled';
  var WINDOW_KEY = 'showWindow';
  var POS_X_KEY = 'overlayX';
  var POS_Y_KEY = 'overlayY';
  var LABEL = 'Hide my typing indicator';
  var HINT = 'While on, others will not see that you are typing when you write a message. Takes effect immediately. Your messages are still sent normally.';
  var WINDOW_LABEL = 'Show floating window';

  var PILL_W = 96;
  var PILL_H = 34;
  var EDGE = 4;
  var TOP_INSET = 48;
  var BOTTOM_INSET = 40;
  var COLOR_ON = '#23A55A';
  var COLOR_OFF = '#DA373C';
  var OVERLAY_KEY = 'silent-typing-overlay';

  var Patcher = enmity.patcher.create(PLUGIN_NAME);

  var alive = false;
  var overlayFailed = false;
  var overlayOwner = null;
  var overlayState = { mounted: false, reason: '' };
  var listeners = [];
  var Boundary = null;

  // ---- storage and sync ---------------------------------------------------

  // On by default once the plugin is installed.
  function isEnabled() {
    return enmity.settings.getBoolean(PLUGIN_NAME, SETTING_KEY, true);
  }

  function isWindowShown() {
    return enmity.settings.getBoolean(PLUGIN_NAME, WINDOW_KEY, true);
  }

  // Every change goes through here, so the settings page and the floating pill
  // always show the same state.
  function setEnabled(value) {
    enmity.settings.set(PLUGIN_NAME, SETTING_KEY, !!value);
    emit();
  }

  function setWindowShown(value) {
    enmity.settings.set(PLUGIN_NAME, WINDOW_KEY, !!value);
    emit();
  }

  function subscribe(listener) {
    listeners.push(listener);
    return function () {
      var index = listeners.indexOf(listener);
      if (index !== -1) listeners.splice(index, 1);
    };
  }

  function emit() {
    var copy = listeners.slice();
    for (var i = 0; i < copy.length; i++) {
      try {
        copy[i]();
      } catch (e) {
        // one broken listener must not stop the others
      }
    }
  }

  // Re-renders the calling component whenever emit() runs.
  function useStoreSync() {
    var React = enmity.modules.common.React;
    var bump = React.useState(0)[1];
    React.useEffect(function () {
      return subscribe(function () {
        bump(function (n) {
          return n + 1;
        });
      });
    }, []);
  }

  function log(message, error) {
    try {
      var detail = error ? ': ' + (error.message ? error.message : String(error)) : '';
      console.warn('[Silent Typing] ' + message + detail);
    } catch (e) {
      // nothing to do
    }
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

  // ---- floating window: position ------------------------------------------

  function windowSize() {
    var d = enmity.modules.common.ReactNative.Dimensions.get('window');
    return { width: d.width, height: d.height };
  }

  function clampPosition(x, y) {
    var d = windowSize();
    var maxX = Math.max(EDGE, d.width - PILL_W - EDGE);
    var maxY = Math.max(TOP_INSET, d.height - PILL_H - BOTTOM_INSET);
    return {
      x: Math.min(Math.max(x, EDGE), maxX),
      y: Math.min(Math.max(y, TOP_INSET), maxY),
    };
  }

  function loadPosition() {
    var d = windowSize();
    var x = enmity.settings.get(PLUGIN_NAME, POS_X_KEY, null);
    var y = enmity.settings.get(PLUGIN_NAME, POS_Y_KEY, null);
    if (typeof x !== 'number' || !isFinite(x)) x = d.width - PILL_W - 12;
    if (typeof y !== 'number' || !isFinite(y)) y = Math.round(d.height * 0.35);
    return clampPosition(x, y);
  }

  function savePosition(position) {
    enmity.settings.set(PLUGIN_NAME, POS_X_KEY, Math.round(position.x));
    enmity.settings.set(PLUGIN_NAME, POS_Y_KEY, Math.round(position.y));
  }

  // ---- floating window: components ----------------------------------------

  // The pill itself: drag to move, tap to toggle.
  function Pill() {
    var React = enmity.modules.common.React;
    var RN = enmity.modules.common.ReactNative;
    var h = React.createElement;
    useStoreSync();

    var holder = React.useRef(null);
    if (holder.current === null) {
      var start = loadPosition();
      var pan = new RN.Animated.ValueXY({ x: start.x, y: start.y });
      var current = { x: start.x, y: start.y };
      var origin = { x: start.x, y: start.y };

      var finish = function (gesture, allowTap) {
        savePosition(current);
        var moved = Math.abs(gesture.dx) >= 8 || Math.abs(gesture.dy) >= 8;
        if (allowTap && !moved) setEnabled(!isEnabled());
      };

      var responder = RN.PanResponder.create({
        onStartShouldSetPanResponder: function () {
          return true;
        },
        onMoveShouldSetPanResponder: function () {
          return true;
        },
        onPanResponderTerminationRequest: function () {
          return false;
        },
        onPanResponderGrant: function () {
          origin = { x: current.x, y: current.y };
        },
        onPanResponderMove: function (event, gesture) {
          current = clampPosition(origin.x + gesture.dx, origin.y + gesture.dy);
          pan.setValue(current);
        },
        onPanResponderRelease: function (event, gesture) {
          finish(gesture, true);
        },
        onPanResponderTerminate: function (event, gesture) {
          finish(gesture, false);
        },
      });

      holder.current = { pan: pan, responder: responder };
    }

    var enabled = isEnabled();
    var props = Object.assign({}, holder.current.responder.panHandlers, {
      accessibilityRole: 'button',
      accessibilityLabel: enabled ? 'Silent Typing is on. Tap to turn off.' : 'Silent Typing is off. Tap to turn on.',
      style: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: PILL_W,
        height: PILL_H,
        borderRadius: PILL_H / 2,
        backgroundColor: enabled ? COLOR_ON : COLOR_OFF,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: 0.93,
        shadowColor: '#000000',
        shadowOpacity: 0.35,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 2 },
        elevation: 6,
        transform: holder.current.pan.getTranslateTransform(),
      },
    });

    return h(
      RN.Animated.View,
      props,
      h(
        RN.Text,
        {
          pointerEvents: 'none',
          numberOfLines: 1,
          allowFontScaling: false,
          style: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
        },
        enabled ? 'Silent: ON' : 'Silent: OFF'
      )
    );
  }

  // Full-screen layer that lets every touch through except those on the pill.
  function OverlayRoot() {
    var React = enmity.modules.common.React;
    var RN = enmity.modules.common.ReactNative;
    var h = React.createElement;
    useStoreSync();

    var token = React.useRef(null);
    if (token.current === null) token.current = {};
    React.useEffect(function () {
      overlayState.mounted = true;
      return function () {
        overlayState.mounted = false;
        if (overlayOwner === token.current) overlayOwner = null;
      };
    }, []);

    // Only one copy may draw, even if more than one matching host view exists.
    if (overlayOwner === null) overlayOwner = token.current;
    if (overlayOwner !== token.current) return null;
    if (!alive || !isWindowShown()) return null;

    return h(
      RN.View,
      {
        pointerEvents: 'box-none',
        style: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
      },
      h(Pill, null)
    );
  }

  // A crash inside the overlay must never take Discord down with it: the
  // boundary hides the overlay and switches it off for this session.
  function getBoundary() {
    if (Boundary) return Boundary;
    var React = enmity.modules.common.React;
    class SilentTypingOverlayBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { failed: false };
      }
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch(error) {
        overlayFailed = true;
        log('the floating window crashed and was switched off', error);
      }
      render() {
        return this.state.failed ? null : this.props.children;
      }
    }
    Boundary = SilentTypingOverlayBoundary;
    return Boundary;
  }

  // ---- floating window: mounting ------------------------------------------

  function isStackInner(node) {
    if (!node || typeof node !== 'object' || !node.type || node.type.name !== 'NativeStackViewInner') return false;
    var state = node.props && node.props.state;
    var routes = state && state.routeNames;
    return Array.isArray(routes) && routes.indexOf('main') !== -1 && routes.indexOf('modal') !== -1;
  }

  function hasFlexOne(style) {
    for (var i = 0; i < style.length; i++) {
      var entry = style[i];
      if (entry && entry.flex === 1) return true;
    }
    return false;
  }

  // Returns new props with the overlay added when these props belong to the
  // root view that hosts the main navigator, otherwise null. The incoming
  // props object is never modified.
  function withOverlay(props) {
    if (!props || !Array.isArray(props.style) || !props.children) return null;
    if (!hasFlexOne(props.style)) return null;

    var children = props.children;
    var found = false;
    if (Array.isArray(children)) {
      for (var i = 0; i < children.length; i++) {
        if (isStackInner(children[i])) {
          found = true;
          break;
        }
      }
    } else {
      found = isStackInner(children);
    }
    if (!found) return null;

    var React = enmity.modules.common.React;
    var element = React.createElement(getBoundary(), { key: OVERLAY_KEY }, React.createElement(OverlayRoot, null));
    var next = {};
    for (var key in props) {
      if (Object.prototype.hasOwnProperty.call(props, key)) next[key] = props[key];
    }
    next.children = (Array.isArray(children) ? children : [children]).concat([element]);
    return next;
  }

  function mountOverlay() {
    var RN = enmity.modules.common.ReactNative;
    var View = RN && RN.View;
    if (!View || typeof View.render !== 'function') {
      overlayState.reason = 'unsupported';
      log('View.render cannot be patched here, so the floating window is disabled');
      return;
    }
    Patcher.before(View, 'render', function (self, args) {
      if (!alive || overlayFailed) return undefined;
      try {
        var next = withOverlay(args[0]);
        if (next) {
          args[0] = next;
          return args;
        }
      } catch (e) {
        overlayFailed = true;
        log('adding the floating window failed and it was switched off', e);
      }
      return undefined;
    });
  }

  // ---- settings page ------------------------------------------------------

  function windowHint() {
    var base = 'A small draggable ON/OFF button over Discord. Tap it to switch Silent Typing, drag it anywhere. Its position is remembered.';
    if (overlayState.mounted || !isWindowShown()) return base;
    return base + ' It has not appeared yet. It shows up the next time Discord redraws its main screen, and always after restarting Discord.';
  }

  // Settings page: the typing switch and the floating window switch. Uses
  // Discord's current design-system rows when they can be found, then the legacy
  // form rows, then plain React Native.
  function SettingsPanel() {
    var React = enmity.modules.common.React;
    var h = React.createElement;
    useStoreSync();

    var View = component('View');
    var Text = component('Text');
    var Switch = component('Switch');
    var ScrollView = component('ScrollView') || View;
    var design = findModule('TableSwitchRow', 'TableRowGroup');
    var FormRow = component('FormRow');
    var FormSection = component('FormSection');

    var rows = [
      { key: 'enabled', label: LABEL, hint: HINT, value: isEnabled(), onChange: setEnabled },
      { key: 'window', label: WINDOW_LABEL, hint: windowHint(), value: isWindowShown(), onChange: setWindowShown },
    ];

    var content;
    if (design && design.TableSwitchRow && design.TableRowGroup) {
      content = h(
        View,
        { style: { paddingHorizontal: 16, paddingTop: 16 } },
        h(
          design.TableRowGroup,
          { title: PLUGIN_NAME },
          rows.map(function (row) {
            return h(design.TableSwitchRow, {
              key: row.key,
              label: row.label,
              subLabel: row.hint,
              value: row.value,
              onValueChange: row.onChange,
            });
          })
        )
      );
    } else if (FormRow && Switch) {
      var formRows = rows.map(function (row) {
        return h(FormRow, {
          key: row.key,
          label: row.label,
          subLabel: row.hint,
          trailing: h(Switch, { value: row.value, onValueChange: row.onChange }),
        });
      });
      content = FormSection ? h(FormSection, { title: PLUGIN_NAME }, formRows) : h(View, null, formRows);
    } else {
      content = h(
        View,
        { style: { padding: 16 } },
        rows.map(function (row) {
          return h(
            View,
            { key: row.key, style: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 } },
            h(Text, { style: { flex: 1 } }, row.label),
            h(Switch, { value: row.value, onValueChange: row.onChange })
          );
        })
      );
    }

    return h(ScrollView, { style: { flex: 1 } }, content);
  }

  enmity.plugins.registerPlugin(plugin);
})();
