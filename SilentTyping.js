/*
 * Silent Typing for Distra: a single-file plugin with 100 switchable features.
 *
 * Distra installs a plugin whose URL ends in .js as a single-file (Enmity style)
 * plugin: it evaluates this file, which calls window.enmity.plugins.registerPlugin
 * once. Name, description and version are read from the source text, so they are
 * plain string literals near the top.
 *
 * Silent Typing works exactly as in 2.0.0 and is on by default: while it is on,
 * Discord's startTyping call is swallowed, so no typing event is sent. Every other
 * feature starts off and is switched in the plugin settings. Each feature owns its
 * patches, starts and stops on its own and is wrapped in try/catch, so one feature
 * breaking on a Discord update leaves the others and Silent Typing alone.
 */
(function () {
  'use strict';

  var enmity = (typeof window !== 'undefined' && window.enmity) || globalThis.enmity;
  if (!enmity) {
    throw new Error('Silent Typing: the plugin API (window.enmity) is not available in this client.');
  }

  var plugin = {
    name: 'Silent Typing',
    version: '3.0.0',
    description: 'Hides your typing indicator (on by default), plus 99 optional extras: link cleaning, writing helpers, text styles, chat filters and slash commands. Switch each one in the plugin settings.',
    authors: [{ name: 'kkaixzz' }],
    patches: [],
    onStart: function () { startAll(); },
    onStop: function () { stopAll(); },
    getSettingsPanel: function () {
      return enmity.modules.common.React.createElement(SettingsPanel, null);
    },
  };

  var PLUGIN_NAME = plugin.name;
  var SETTING_KEY = 'enabled';
  var COMMAND_SECTION = 'Silent Typing';
  var MAX_LEN = 2000;
  var Patcher = enmity.patcher.create(PLUGIN_NAME);
  var alive = false;
  var listeners = [];
  var running = {};
  var failed = {};
  var FEATURES = [];
  var BY_ID = {};
  var inputVersion = 0;
  var reminderTimers = [];

  // ---- helpers ------------------------------------------------------------

  function log(message, error) {
    try {
      var detail = error ? ': ' + (error.message ? error.message : String(error)) : '';
      console.warn('[Silent Typing] ' + message + detail);
    } catch (e) { }
  }

  function errorText(e) { return e && e.message ? e.message : String(e); }

  function findModule() {
    try { return enmity.modules.getByProps.apply(null, arguments); } catch (e) { return undefined; }
  }

  function findByName(name) {
    try { return enmity.modules.getByName(name); } catch (e) { return undefined; }
  }

  function component(name) {
    try {
      var found = enmity.components && enmity.components[name];
      if (found) return found;
    } catch (e) { }
    try {
      var rn = enmity.modules.common.ReactNative;
      return rn ? rn[name] : undefined;
    } catch (e2) { return undefined; }
  }

  function need(condition, what) {
    if (!condition) throw new Error(what + ' was not found');
  }

  function getSetting(key, fallback) { return enmity.settings.get(PLUGIN_NAME, key, fallback); }
  function putSetting(key, value) { enmity.settings.set(PLUGIN_NAME, key, value); }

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
      try { copy[i](); } catch (e) { }
    }
  }

  function useStoreSync() {
    var React = enmity.modules.common.React;
    var bump = React.useState(0)[1];
    React.useEffect(function () {
      return subscribe(function () { bump(function (n) { return n + 1; }); });
    }, []);
  }

  function toast(text) {
    try {
      var v = (typeof window !== 'undefined' && window.vendetta) || globalThis.vendetta;
      if (v && v.ui && v.ui.toasts && typeof v.ui.toasts.showToast === 'function') {
        v.ui.toasts.showToast(text);
        return;
      }
    } catch (e) { }
    try { enmity.modules.common.Toasts.open({ content: text }); } catch (e2) { log('could not show a toast', e2); }
  }

  function getMe() {
    try {
      var user = enmity.modules.common.Users.getCurrentUser();
      return user ? user.id : undefined;
    } catch (e) { return undefined; }
  }

  function getDispatcher() {
    try {
      var d = enmity.modules.common.Dispatcher;
      if (d && typeof d.dispatch === 'function') return d;
    } catch (e) { }
    var found = findModule('dispatch', 'subscribe', 'unsubscribe');
    return found && typeof found.dispatch === 'function' ? found : undefined;
  }

  function getMessages() { return findModule('sendMessage', 'receiveMessage'); }

  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

  function fmt(n) {
    if (typeof n !== 'number' || !isFinite(n)) return String(n);
    return String(parseFloat(n.toPrecision(12)));
  }

  function ts(ms, style) { return '<t:' + Math.floor(ms / 1000) + ':' + style + '>'; }

  // ---- Silent Typing (same behaviour as 2.0.0) ------------------------------

  function isEnabled() { return enmity.settings.getBoolean(PLUGIN_NAME, SETTING_KEY, true); }

  function setEnabled(value) { enmity.settings.set(PLUGIN_NAME, SETTING_KEY, !!value); }

  function installSilentTyping() {
    try {
      var typing = findModule('startTyping', 'stopTyping');
      if (!typing || typeof typing.startTyping !== 'function') throw new Error('the typing module was not found');
      // With the switch on we return without calling the original, so no typing
      // event is sent. With it off we call straight through (stock Discord).
      Patcher.instead(typing, 'startTyping', function (self, args, original) {
        if (isEnabled()) return undefined;
        return original.apply(self, args);
      });
      delete failed.silentTyping;
    } catch (e) {
      failed.silentTyping = errorText(e);
      log('Silent Typing is not available on this Discord version', e);
    }
  }

  // ---- feature engine -----------------------------------------------------

  function def(feature) {
    FEATURES.push(feature);
    BY_ID[feature.id] = feature;
  }

  function featureOn(id) {
    if (id === 'silentTyping') return isEnabled();
    return enmity.settings.getBoolean(PLUGIN_NAME, 'f_' + id, false);
  }

  function runCleanups(list) {
    for (var i = list.length - 1; i >= 0; i--) {
      try { list[i](); } catch (e) { log('cleanup failed', e); }
    }
    list.length = 0;
  }

  function makeContext(cleanups) {
    function patch(kind) {
      return function (module, method, callback) {
        need(module && typeof module[method] === 'function', method);
        cleanups.push(Patcher[kind](module, method, callback));
      };
    }
    return {
      before: patch('before'),
      instead: patch('instead'),
      after: patch('after'),
      command: function (command) { cleanups.push(registerCommand(command)); },
      cleanup: function (fn) { cleanups.push(fn); },
    };
  }

  function startFeature(feature) {
    if (!feature.start || running[feature.id]) return;
    var cleanups = [];
    try {
      var extra = feature.start(makeContext(cleanups));
      if (typeof extra === 'function') cleanups.push(extra);
      running[feature.id] = cleanups;
      delete failed[feature.id];
    } catch (e) {
      runCleanups(cleanups);
      failed[feature.id] = errorText(e);
      log('"' + feature.name + '" is not available on this Discord version', e);
    }
  }

  function stopFeature(feature) {
    var cleanups = running[feature.id];
    if (!cleanups) return;
    delete running[feature.id];
    runCleanups(cleanups);
  }

  function setFeature(id, value, quiet) {
    value = !!value;
    if (id === 'silentTyping') {
      setEnabled(value);
    } else {
      putSetting('f_' + id, value);
      var feature = BY_ID[id];
      if (alive && feature) {
        if (value) startFeature(feature);
        else stopFeature(feature);
      }
    }
    if (!quiet) emit();
  }

  function startAll() {
    alive = true;
    installSilentTyping();
    for (var i = 0; i < FEATURES.length; i++) {
      var feature = FEATURES[i];
      if (feature.id !== 'silentTyping' && featureOn(feature.id)) startFeature(feature);
    }
    emit();
  }

  function stopAll() {
    alive = false;
    for (var i = 0; i < FEATURES.length; i++) {
      try { stopFeature(FEATURES[i]); } catch (e) { log('stopping a feature failed', e); }
    }
    try { Patcher.unpatchAll(); } catch (e2) { log('unpatching failed', e2); }
    emit();
  }

  function registerCommand(command) {
    command.sectionName = COMMAND_SECTION;
    var v = (typeof window !== 'undefined' && window.vendetta) || globalThis.vendetta;
    if (v && v.commands && typeof v.commands.registerCommand === 'function') {
      var unregister = v.commands.registerCommand(command);
      return function () {
        if (typeof unregister === 'function') unregister();
        else v.commands.unregisterCommand(command.id || command.name);
      };
    }
    var caller = PLUGIN_NAME + ':' + command.name;
    enmity.commands.registerCommands(caller, [command]);
    return function () { enmity.commands.unregisterCommands(caller); };
  }

  // ---- outgoing messages --------------------------------------------------

  function outgoing(ctx, transform, alsoEdits) {
    var Messages = getMessages();
    need(Messages && typeof Messages.sendMessage === 'function', 'sendMessage');
    function apply(message) {
      if (!message || typeof message.content !== 'string' || !message.content.length) return;
      var out = transform(message.content);
      if (typeof out !== 'string' || !out.length || out === message.content) return;
      if (out.length > MAX_LEN && message.content.length <= MAX_LEN) return;
      message.content = out;
    }
    ctx.before(Messages, 'sendMessage', function (self, args) { apply(args[1]); });
    if (alsoEdits && typeof Messages.editMessage === 'function') {
      ctx.before(Messages, 'editMessage', function (self, args) { apply(args[2]); });
    }
  }

  // Splits text into prose (even indexes) and parts that must stay untouched
  // (odd indexes): code, links, mentions, custom emoji, timestamps, pings.
  var TOKEN_RE = /(```[\s\S]*?```|`[^`\n]*`|<[^<>\s]+>|https?:\/\/[^\s<>]+|:[A-Za-z0-9_~+-]+:|@everyone|@here)/;

  function splitText(text) { return text.split(TOKEN_RE); }

  function mapProse(text, fn) {
    var parts = splitText(text);
    for (var i = 0; i < parts.length; i += 2) {
      if (parts[i]) parts[i] = fn(parts[i], i === 0, i === parts.length - 1);
    }
    return parts.join('');
  }

  function mapTokens(text, fn) {
    var parts = splitText(text);
    for (var i = 1; i < parts.length; i += 2) parts[i] = fn(parts[i]);
    return parts.join('');
  }

  function safeCall(fn, value) {
    try {
      var out = fn(value);
      return typeof out === 'string' && out ? out : value;
    } catch (e) { return value; }
  }

  function splitTail(token) {
    var tail = '';
    var punct = /[.,!?:;'"]+$/.exec(token);
    if (punct) { tail = punct[0]; token = token.slice(0, token.length - tail.length); }
    if (/\)$/.test(token) && token.indexOf('(') === -1) { tail = ')' + tail; token = token.slice(0, -1); }
    return [token, tail];
  }

  function mapUrls(text, fn) {
    return mapTokens(text, function (token) {
      var wrapped = /^<(https?:\/\/[^>]+)>$/i.exec(token);
      if (wrapped) return '<' + safeCall(fn, wrapped[1]) + '>';
      if (!/^https?:\/\//i.test(token)) return token;
      var parts = splitTail(token);
      return safeCall(fn, parts[0]) + parts[1];
    });
  }

  function hasCodeBlock(text) { return text.indexOf('```') !== -1; }

  function mapChars(text, fn) {
    return Array.from(text).map(function (ch) { return fn(ch); }).join('');
  }

  function isLetter(ch) { return ch.toLowerCase() !== ch.toUpperCase(); }

  function keepCase(source, replacement) {
    if (source.length > 1 && source.toUpperCase() === source) return replacement.toUpperCase();
    if (source[0] !== source[0].toLowerCase()) return replacement[0].toUpperCase() + replacement.slice(1);
    return replacement;
  }

  function wordReplacer(map) {
    var re = new RegExp('\\b(' + Object.keys(map).join('|') + ')\\b', 'gi');
    return function (text) {
      return mapProse(text, function (s) {
        return s.replace(re, function (word) { return keepCase(word, map[word.toLowerCase()]); });
      });
    };
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  // Reverses the message, keeping links, mentions and code intact.
  function reverseMessage(text, charMap) {
    var parts = splitText(text);
    var out = [];
    for (var i = parts.length - 1; i >= 0; i--) {
      var part = parts[i];
      if (!part) continue;
      if (i % 2 === 0) {
        var chars = Array.from(part).reverse();
        if (charMap) chars = chars.map(function (ch) { return charMap[ch] || charMap[ch.toLowerCase()] || ch; });
        out.push(chars.join(''));
      } else {
        out.push(part);
      }
    }
    return out.join('');
  }

  function wrapAll(mark) {
    return function (text) {
      var s = text.trim();
      if (!s || hasCodeBlock(s)) return text;
      if (s.length > mark.length * 2 && s.indexOf(mark) === 0 && s.slice(-mark.length) === mark) return text;
      return mark + s + mark;
    };
  }

  // ---- links --------------------------------------------------------------

  function splitUrl(url) {
    var m = /^(https?:\/\/)([^\/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(url);
    if (!m) return null;
    return { scheme: m[1], host: m[2], path: m[3] || '', query: m[4] ? m[4].slice(1) : '', hash: m[5] || '' };
  }

  function joinUrl(p) { return p.scheme + p.host + p.path + (p.query ? '?' + p.query : '') + p.hash; }

  var TRACK_ANY = /^(utm_[a-z0-9_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|igsh|_hsenc|_hsmi|mkt_tok|yclid|twclid|ttclid|srsltid|oly_enc_id|oly_anon_id|vero_id|wickedid|rb_clickid|s_cid|ref_src|ref_url)$/i;
  var TRACK_BY_HOST = [
    [/(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/i, /^(si|feature|pp)$/i],
    [/(^|\.)(twitter\.com|x\.com)$/i, /^(s|t)$/i],
    [/(^|\.)tiktok\.com$/i, /^(_t|_r|is_from_webapp|sender_device|web_id|share_app_id|share_link_id)$/i],
    [/(^|\.)reddit\.com$/i, /^(share_id|rdt)$/i],
  ];

  function stripTracking(url) {
    var p = splitUrl(url);
    if (!p || !p.query) return url;
    var extra = [];
    for (var i = 0; i < TRACK_BY_HOST.length; i++) {
      if (TRACK_BY_HOST[i][0].test(p.host)) extra.push(TRACK_BY_HOST[i][1]);
    }
    p.query = p.query.split('&').filter(function (pair) {
      if (!pair) return false;
      var key = pair.split('=')[0];
      try { key = decodeURIComponent(key); } catch (e) { }
      if (TRACK_ANY.test(key)) return false;
      for (var j = 0; j < extra.length; j++) if (extra[j].test(key)) return false;
      return true;
    }).join('&');
    return joinUrl(p);
  }

  function swapHost(hostRe, pathRe, newHost) {
    return function (url) {
      var p = splitUrl(url);
      if (!p || !hostRe.test(p.host) || (pathRe && !pathRe.test(p.path))) return url;
      p.host = newHost;
      return joinUrl(p);
    };
  }

  var fxTwitter = swapHost(/^(www\.|mobile\.)?(twitter\.com|x\.com)$/i, /\/status\/\d+/, 'fxtwitter.com');
  var vxTiktok = swapHost(/^(www\.)?tiktok\.com$/i, /\/video\/\d+/, 'vxtiktok.com');
  var rxddit = swapHost(/^(www\.|old\.|new\.)?reddit\.com$/i, /\/comments\//, 'rxddit.com');
  var fxBsky = swapHost(/^(www\.)?bsky\.app$/i, /\/post\//, 'fxbsky.app');

  function ytShorts(url) {
    var p = splitUrl(url);
    if (!p || !/^(www\.|m\.)?youtube\.com$/i.test(p.host)) return url;
    var m = /^\/shorts\/([\w-]+)/.exec(p.path);
    return m ? 'https://www.youtube.com/watch?v=' + m[1] : url;
  }

  function amazonShort(url) {
    var p = splitUrl(url);
    if (!p) return url;
    var host = /^(?:www\.|smile\.)?amazon\.([a-z.]+)$/i.exec(p.host);
    var item = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i.exec(p.path);
    return host && item ? 'https://www.amazon.' + host[1].toLowerCase() + '/dp/' + item[1] : url;
  }

  function ampUnwrap(url) {
    var m = /^https?:\/\/(?:www\.)?google\.[a-z.]+\/amp\/s\/(.+)$/i.exec(url);
    return m ? 'https://' + m[1] : url;
  }

  function wikiDesktop(url) {
    var p = splitUrl(url);
    if (!p) return url;
    var m = /^([a-z-]+)\.m\.(wikipedia\.org|wiktionary\.org|wikimedia\.org)$/i.exec(p.host);
    if (!m) return url;
    p.host = m[1] + '.' + m[2];
    return joinUrl(p);
  }

  function cleanAnyLink(url) {
    return [stripTracking, amazonShort, ampUnwrap, ytShorts, wikiDesktop].reduce(function (u, fn) { return safeCall(fn, u); }, url);
  }

  function noEmbeds(text) {
    return mapTokens(text, function (token) {
      if (!/^https?:\/\//i.test(token)) return token;
      var parts = splitTail(token);
      return '<' + parts[0] + '>' + parts[1];
    });
  }

  // ---- text data ----------------------------------------------------------

  var ALPHABET = 'abcdefghijklmnopqrstuvwxyz';
  var SMALL_CAPS = Array.from('ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ');
  var LEET = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7' };
  var UPSIDE = {
    a: 'ɐ', b: 'q', c: 'ɔ', d: 'p', e: 'ǝ', f: 'ɟ', g: 'ƃ', h: 'ɥ', i: 'ᴉ', j: 'ɾ', k: 'ʞ', l: 'l', m: 'ɯ',
    n: 'u', o: 'o', p: 'd', q: 'b', r: 'ɹ', s: 's', t: 'ʇ', u: 'n', v: 'ʌ', w: 'ʍ', x: 'x', y: 'ʎ', z: 'z',
    '1': 'Ɩ', '2': 'ᄅ', '3': 'Ɛ', '4': 'ㄣ', '5': 'ϛ', '6': '9', '7': 'ㄥ', '8': '8', '9': '6', '0': '0',
    '.': '˙', ',': '\'', '\'': ',', '?': '¿', '!': '¡', '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{',
    '<': '>', '>': '<', '&': '⅋', '_': '‾',
  };
  var TYPOS = {
    teh: 'the', adn: 'and', recieve: 'receive', recieved: 'received', seperate: 'separate', definately: 'definitely',
    occured: 'occurred', wierd: 'weird', untill: 'until', thier: 'their', beleive: 'believe', alot: 'a lot',
    tommorow: 'tomorrow', tomorow: 'tomorrow', becuase: 'because', becasue: 'because', wich: 'which', freind: 'friend',
    goverment: 'government', truely: 'truly', accomodate: 'accommodate', existance: 'existence', enviroment: 'environment',
    arguement: 'argument', calender: 'calendar', neccessary: 'necessary', neccesary: 'necessary', occurence: 'occurrence',
    publically: 'publicly', noticable: 'noticeable',
  };
  var PIRATE = {
    hello: 'ahoy', hi: 'ahoy', hey: 'ahoy', my: 'me', you: 'ye', your: 'yer', yours: 'yers', is: 'be', are: 'be', am: 'be',
    friend: 'matey', friends: 'mateys', yes: 'aye', money: 'doubloons', stop: 'avast', wow: 'blimey', stranger: 'scallywag',
    'for': 'fer', and: 'an', boss: 'captain', treasure: 'booty',
  };
  var EMOTICONS = {
    ':)': '🙂', ':-)': '🙂', ':D': '😄', ':-D': '😄', ':(': '🙁', ':-(': '🙁', ';)': '😉', ';-)': '😉',
    ':P': '😛', ':p': '😛', ':O': '😮', ':o': '😮', '<3': '❤️', 'xD': '😆', 'XD': '😆', ':|': '😐',
  };
  var EMOTICON_RE = new RegExp('(^|\\s)(' + Object.keys(EMOTICONS).map(escapeRe).join('|') + ')(?=\\s|$)', 'g');
  var SWEARS = /\b(fuck(?:ing|ers|er|ed|s)?|shit(?:ty|s)?|bitch(?:es)?|asshole|bastard|piss(?:ed)?|crap|damn)\b/gi;
  var UWU_FACES = [' uwu', ' owo', ' >w<', ' ^w^'];
  var MORSE = {
    a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--',
    n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..',
    '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-', '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
    '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...',
    ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-', '@': '.--.-.',
  };
  var MORSE_BACK = {};
  Object.keys(MORSE).forEach(function (k) { MORSE_BACK[MORSE[k]] = k; });
  var EIGHT_BALL = [
    'It is certain.', 'It is decidedly so.', 'Without a doubt.', 'Yes, definitely.', 'You may rely on it.', 'As I see it, yes.',
    'Most likely.', 'Outlook good.', 'Yes.', 'Signs point to yes.', 'Reply hazy, try again.', 'Ask again later.',
    'Better not tell you now.', 'Cannot predict now.', 'Concentrate and ask again.', 'Do not count on it.', 'My reply is no.',
    'My sources say no.', 'Outlook not so good.', 'Very doubtful.',
  ];
  var KAOMOJI = {
    lenny: '( ͡° ͜ʖ ͡°)', disapproval: 'ಠ_ಠ', bear: 'ʕ•ᴥ•ʔ', happy: '(◕‿◕)', cry: '(ಥ﹏ಥ)',
    love: '(♥‿♥)', flex: 'ᕦ(ò_óˇ)ᕤ', dance: '┏(・o･)┛', magic: '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', sleepy: '(－_－) zzZ',
  };
  var LOREM = [
    'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.',
    'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.',
    'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
    'Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.',
    'Curabitur pretium tincidunt lacus, nulla gravida orci a odio, nullam varius turpis et commodo pharetra.',
  ];

  // ---- text helpers used by commands --------------------------------------

  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var d = str.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00); i++; }
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  function utf8Text(bytes) {
    var s = '';
    var i = 0;
    while (i < bytes.length) {
      var b = bytes[i++];
      var c;
      if (b < 0x80) c = b;
      else if (b < 0xE0) c = ((b & 31) << 6) | (bytes[i++] & 63);
      else if (b < 0xF0) c = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
      else c = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
      s += String.fromCodePoint(c > 0x10FFFF ? 0xFFFD : c);
    }
    return s;
  }

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function base64Encode(str) {
    var b = utf8Bytes(str);
    var out = '';
    for (var i = 0; i < b.length; i += 3) {
      var n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
    }
    return out;
  }

  function base64Decode(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+\/]/g, '');
    var bytes = [];
    var buffer = 0;
    var bits = 0;
    for (var i = 0; i < s.length; i++) {
      buffer = ((buffer << 6) | B64.indexOf(s[i])) & 0xFFFFFF;
      bits += 6;
      if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 255); }
    }
    return utf8Text(bytes);
  }

  function morse(text) {
    var t = String(text).trim();
    if (/^[.\-\/\s]+$/.test(t) && /[.\-]/.test(t)) {
      return t.split(/\s*\/\s*|\s{3,}/).map(function (word) {
        return word.split(/\s+/).filter(Boolean).map(function (code) { return MORSE_BACK[code] || '?'; }).join('');
      }).join(' ');
    }
    return t.toLowerCase().split(/\s+/).filter(Boolean).map(function (word) {
      return Array.from(word).map(function (ch) { return MORSE[ch] || ''; }).filter(Boolean).join(' ');
    }).filter(Boolean).join(' / ');
  }

  function binary(text) {
    var t = String(text).trim();
    if (/^[01\s]+$/.test(t) && t.replace(/\s/g, '').length % 8 === 0) {
      var bits = t.replace(/\s/g, '');
      var bytes = [];
      for (var i = 0; i < bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
      return utf8Text(bytes);
    }
    return utf8Bytes(t).map(function (b) { return ('0000000' + b.toString(2)).slice(-8); }).join(' ');
  }

  function rotate(text, shift) {
    shift = ((shift % 26) + 26) % 26;
    return String(text).replace(/[a-z]/gi, function (ch) {
      var base = ch <= 'Z' ? 65 : 97;
      return String.fromCharCode(((ch.charCodeAt(0) - base + shift) % 26) + base);
    });
  }

  function emojify(text) {
    return Array.from(String(text).toLowerCase()).map(function (ch) {
      var i = ALPHABET.indexOf(ch);
      if (i !== -1) return String.fromCodePoint(0x1F1E6 + i);
      if (/[0-9]/.test(ch)) return ch + '\uFE0F\u20E3';
      if (ch === '!') return '\u2757';
      if (ch === '?') return '\u2753';
      if (ch === ' ') return ' ';
      return ch;
    }).join(' ');
  }

  function mockText(text) {
    var upper = false;
    return mapChars(String(text), function (ch) {
      if (!isLetter(ch)) return ch;
      upper = !upper;
      return upper ? ch.toLowerCase() : ch.toUpperCase();
    });
  }

  function snowflakeTime(id) {
    if (!/^\d{15,21}$/.test(String(id))) throw new Error('that is not a Discord ID');
    return Math.floor(Number(id) / 4194304) + 1420070400000;
  }

  function parseOffset(text) {
    var total = 0;
    var found = false;
    var re = /(-?\d+(?:\.\d+)?)\s*(w|d|h|m|s)/gi;
    var m;
    var units = { w: 604800, d: 86400, h: 3600, m: 60, s: 1 };
    while ((m = re.exec(String(text))) !== null) {
      found = true;
      total += parseFloat(m[1]) * units[m[2].toLowerCase()];
    }
    if (!found && String(text).trim()) throw new Error('could not read the offset. Use something like 2h30m, 3d or -15m');
    return total * 1000;
  }

  function calculate(input) {
    var s = String(input).toLowerCase().replace(/\s+/g, '').replace(/\u00d7/g, '*').replace(/\u00f7/g, '/').replace(/\*\*/g, '^');
    var i = 0;
    var FUNCS = { sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, log: Math.log10, ln: Math.log, exp: Math.exp };
    var CONSTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };
    function fail(message) { throw new Error(message); }
    function expr() {
      var v = term();
      while (s[i] === '+' || s[i] === '-') { var op = s[i++]; var r = term(); v = op === '+' ? v + r : v - r; }
      return v;
    }
    function term() {
      var v = unary();
      while (s[i] === '*' || s[i] === '/' || s[i] === '%') { var op = s[i++]; var r = unary(); v = op === '*' ? v * r : op === '/' ? v / r : v % r; }
      return v;
    }
    function unary() {
      if (s[i] === '-') { i++; return -unary(); }
      if (s[i] === '+') { i++; return unary(); }
      return power();
    }
    function power() {
      var base = primary();
      if (s[i] === '^') { i++; return Math.pow(base, unary()); }
      return base;
    }
    function primary() {
      if (s[i] === '(') {
        i++;
        var inner = expr();
        if (s[i] !== ')') fail('missing )');
        i++;
        return inner;
      }
      var num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/.exec(s.slice(i));
      if (num) { i += num[0].length; return parseFloat(num[0]); }
      var word = /^[a-z]+/.exec(s.slice(i));
      if (word) {
        var name = word[0];
        i += name.length;
        if (FUNCS[name]) {
          if (s[i] !== '(') fail(name + ' needs brackets, like ' + name + '(2)');
          i++;
          var arg = expr();
          if (s[i] !== ')') fail('missing )');
          i++;
          return FUNCS[name](arg);
        }
        if (Object.prototype.hasOwnProperty.call(CONSTS, name)) return CONSTS[name];
        fail('unknown name ' + name);
      }
      fail(i < s.length ? 'unexpected ' + s[i] : 'unexpected end');
    }
    if (!s) fail('nothing to calculate');
    var result = expr();
    if (i < s.length) fail('unexpected ' + s[i]);
    return result;
  }

  var UNITS = {
    m: ['length', 1], km: ['length', 1000], cm: ['length', 0.01], mm: ['length', 0.001], mi: ['length', 1609.344], yd: ['length', 0.9144], ft: ['length', 0.3048], 'in': ['length', 0.0254],
    kg: ['mass', 1], g: ['mass', 0.001], mg: ['mass', 0.000001], lb: ['mass', 0.45359237], oz: ['mass', 0.028349523125], st: ['mass', 6.35029318],
    l: ['volume', 1], ml: ['volume', 0.001], gal: ['volume', 3.785411784], qt: ['volume', 0.946352946], pt: ['volume', 0.473176473], cup: ['volume', 0.2365882365], floz: ['volume', 0.0295735295625],
    kmh: ['speed', 1 / 3.6], mph: ['speed', 0.44704], mps: ['speed', 1], kn: ['speed', 0.514444],
    c: ['temperature'], f: ['temperature'], k: ['temperature'],
  };
  var UNIT_ALIASES = {
    meter: 'm', meters: 'm', metre: 'm', metres: 'm', kilometer: 'km', kilometers: 'km', kilometre: 'km', kilometres: 'km',
    centimeter: 'cm', centimeters: 'cm', millimeter: 'mm', millimeters: 'mm', mile: 'mi', miles: 'mi', yard: 'yd', yards: 'yd',
    foot: 'ft', feet: 'ft', inch: 'in', inches: 'in', kilogram: 'kg', kilograms: 'kg', kgs: 'kg', gram: 'g', grams: 'g',
    pound: 'lb', pounds: 'lb', lbs: 'lb', ounce: 'oz', ounces: 'oz', stone: 'st', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
    gallon: 'gal', gallons: 'gal', cups: 'cup', 'km/h': 'kmh', kph: 'kmh', 'm/s': 'mps', knots: 'kn', knot: 'kn',
    celsius: 'c', fahrenheit: 'f', kelvin: 'k',
  };

  function unitOf(name) {
    var key = String(name || '').trim().toLowerCase().replace(/^\u00b0/, '');
    key = UNIT_ALIASES[key] || key;
    return Object.prototype.hasOwnProperty.call(UNITS, key) ? key : null;
  }

  function convertUnits(value, from, to) {
    var a = unitOf(from);
    var b = unitOf(to);
    if (!a || !b) throw new Error('unknown unit. Try m, km, mi, ft, in, kg, lb, oz, l, ml, gal, c, f, k, kmh, mph');
    if (UNITS[a][0] !== UNITS[b][0]) throw new Error('cannot convert ' + UNITS[a][0] + ' to ' + UNITS[b][0]);
    if (UNITS[a][0] === 'temperature') {
      var c = a === 'c' ? value : a === 'f' ? (value - 32) * 5 / 9 : value - 273.15;
      return b === 'c' ? c : b === 'f' ? c * 9 / 5 + 32 : c + 273.15;
    }
    return value * UNITS[a][1] / UNITS[b][1];
  }

  function colorInfo(input) {
    var hex = String(input || '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.split('').map(function (c) { return c + c; }).join('');
    if (!/^[0-9a-f]{6}$/i.test(hex)) throw new Error('use a hex colour like #5865F2');
    var n = parseInt(hex, 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var rr = r / 255, gg = g / 255, bb = b / 255;
    var max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
    var l = (max + min) / 2, hue = 0, sat = 0;
    if (max !== min) {
      var d = max - min;
      sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      hue = max === rr ? (gg - bb) / d + (gg < bb ? 6 : 0) : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
      hue *= 60;
    }
    return '**#' + hex.toUpperCase() + '**\nRGB: ' + r + ', ' + g + ', ' + b + '\nHSL: ' + Math.round(hue) + '\u00b0, ' + Math.round(sat * 100) + '%, ' + Math.round(l * 100) + '%\nDecimal: ' + n;
  }

  // ---- message filters (Flux dispatcher) ------------------------------------

  function isMessageEvent(ev) { return ev.type === 'MESSAGE_CREATE' || ev.type === 'MESSAGE_UPDATE'; }
  function isLoadEvent(ev) { return typeof ev.type === 'string' && ev.type.indexOf('LOAD_MESSAGES') === 0 && Array.isArray(ev.messages); }
  function matchesMessage(predicate, message) {
    try { return !!(message && predicate(message)); } catch (e) { return false; }
  }

  // Drops matching messages before Discord stores them (the approach used by the
  // HideBlockedAndIgnoredMessages plugin).
  function hideMessages(ctx, predicate) {
    var D = getDispatcher();
    need(D, 'Dispatcher');
    ctx.instead(D, 'dispatch', function (self, args, original) {
      var ev = args[0];
      if (ev && ev.type) {
        if (isMessageEvent(ev) && matchesMessage(predicate, ev.message)) return Promise.resolve();
        if (isLoadEvent(ev)) ev.messages = ev.messages.filter(function (m) { return !matchesMessage(predicate, m); });
      }
      return original.apply(self, args);
    });
  }

  function editMessages(ctx, mutate) {
    var D = getDispatcher();
    need(D, 'Dispatcher');
    ctx.before(D, 'dispatch', function (self, args) {
      var ev = args[0];
      if (!ev || !ev.type) return undefined;
      if (isMessageEvent(ev) && ev.message) {
        try { mutate(ev.message); } catch (e) { }
      } else if (isLoadEvent(ev)) {
        for (var i = 0; i < ev.messages.length; i++) {
          try { mutate(ev.messages[i]); } catch (e2) { }
        }
      }
      return undefined;
    });
  }

  function fromOthers(message) {
    return !!(message.author && message.author.id && message.author.id !== getMe());
  }

  function chatBarFilter(ctx, assetName) {
    var ChatInput = findByName('ChatInput');
    need(ChatInput && ChatInput.prototype && typeof ChatInput.prototype.render === 'function', 'ChatInput');
    var id = enmity.assets.getIDByName(assetName);
    need(id !== undefined && id !== null, assetName + ' icon');
    var findInTree = enmity.utilities.findInReactTree;
    ctx.after(ChatInput.prototype, 'render', function (self, args, res) {
      var input = findInTree(res, function (t) { return t && t.props && typeof t.props === 'object' && 'forceAnimateButtons' in t.props && t.props.actions; });
      if (input && Array.isArray(input.props.actions)) {
        input.props.actions = input.props.actions.filter(function (a) { return !a || a.source !== id; });
      }
      return undefined;
    });
  }

  // ---- feature list -------------------------------------------------------

  var SECTIONS = [
    { id: 'privacy', title: 'Privacy' },
    { id: 'links', title: 'Links you send' },
    { id: 'writing', title: 'Writing helpers' },
    { id: 'styles', title: 'Text styles (fun)' },
    { id: 'clutter', title: 'Appearance and clutter' },
    { id: 'chat', title: 'Chat and notifications' },
    { id: 'utilcmd', title: 'Utility commands' },
    { id: 'textcmd', title: 'Text tool commands' },
    { id: 'funcmd', title: 'Fun commands' },
  ];

  function textFeature(id, section, name, desc, transform, alsoEdits, input) {
    def({ id: id, section: section, name: name, desc: desc, input: input, start: function (ctx) { outgoing(ctx, transform, alsoEdits); } });
  }

  function linkFeature(id, name, desc, fn) {
    textFeature(id, 'links', name, desc, function (text) { return mapUrls(text, fn); }, true);
  }

  function proseFeature(id, section, name, desc, fn) {
    textFeature(id, section, name, desc, function (text) { return mapProse(text, fn); });
  }

  function filterFeature(id, name, desc, makePredicate, input) {
    def({ id: id, section: 'clutter', name: name, desc: desc, input: input, start: function (ctx) { hideMessages(ctx, makePredicate()); } });
  }

  function typeFilter(id, name, desc, types) {
    filterFeature(id, name, desc, function () {
      return function (m) { return types.indexOf(m.type) !== -1; };
    });
  }

  // Privacy
  def({ id: 'silentTyping', section: 'privacy', name: 'Silent Typing', desc: 'Others never see that you are typing. Your messages still send normally. On by default.' });
  textFeature('stripTracking', 'privacy', 'Strip tracking from links', 'Removes utm_, fbclid, gclid, si and similar tracking parameters from links you send or edit.', function (text) { return mapUrls(text, stripTracking); }, true);
  textFeature('defuseMentions', 'privacy', 'Defuse @everyone and @here', 'Sends @everyone and @here as plain text so they never ping anyone by accident.', function (text) {
    return mapTokens(text, function (token) { return token === '@everyone' || token === '@here' ? '@\u200b' + token.slice(1) : token; });
  });
  def({
    id: 'neverIdle', section: 'privacy', name: 'Never show as idle', desc: 'Discord will not switch you to idle when you leave the app alone (the NoIdle approach).',
    start: function (ctx) {
      var D = getDispatcher();
      need(D, 'Dispatcher');
      ctx.before(D, 'dispatch', function (self, args) {
        var ev = args[0];
        if (ev && ev.type === 'IDLE' && ev.idle) {
          args[0] = Object.assign({}, ev, { idle: false });
          return args;
        }
        return undefined;
      });
    },
  });

  // Links you send
  linkFeature('fxTwitter', 'Twitter/X links to fxtwitter', 'Rewrites x.com and twitter.com post links to fxtwitter.com so they embed with media.', fxTwitter);
  linkFeature('vxTiktok', 'TikTok links to vxtiktok', 'Rewrites tiktok.com video links to vxtiktok.com for a playable embed.', vxTiktok);
  linkFeature('rxddit', 'Reddit links to rxddit', 'Rewrites reddit.com post links to rxddit.com for a better embed.', rxddit);
  linkFeature('fxBsky', 'Bluesky links to fxbsky', 'Rewrites bsky.app post links to fxbsky.app for a better embed.', fxBsky);
  linkFeature('ytShorts', 'YouTube Shorts to normal links', 'Turns youtube.com/shorts/ID links into regular watch links.', ytShorts);
  linkFeature('amazonShort', 'Short Amazon links', 'Cuts Amazon product links down to amazon.<tld>/dp/<ID>.', amazonShort);
  linkFeature('ampUnwrap', 'Unwrap Google AMP links', 'Turns google.com/amp/s/... links back into the original page link.', ampUnwrap);
  linkFeature('wikiDesktop', 'Desktop Wikipedia links', 'Turns mobile links like en.m.wikipedia.org into en.wikipedia.org.', wikiDesktop);
  textFeature('noEmbeds', 'links', 'Send links without previews', 'Wraps bare links in < > so Discord shows no embed for them.', noEmbeds);

  // Writing helpers
  proseFeature('capFirst', 'writing', 'Capitalize first letter', 'Starts every message with a capital letter.', function (s, first) {
    return first ? s.replace(/^(\s*)([a-z])/, function (m, a, b) { return a + b.toUpperCase(); }) : s;
  });
  proseFeature('sentenceCase', 'writing', 'Capitalize sentences', 'Capitalizes the first letter after . ! and ? as well as the start.', function (s, first) {
    var out = s.replace(/([.!?]\s+)([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
    return first ? out.replace(/^(\s*)([a-z])/, function (m, a, b) { return a + b.toUpperCase(); }) : out;
  });
  textFeature('autoPeriod', 'writing', 'End with a period', 'Adds a full stop when a message ends with a letter or number.', function (text) {
    var parts = splitText(text);
    return /[A-Za-z0-9]$/.test(parts[parts.length - 1]) ? text + '.' : text;
  });
  proseFeature('capitalI', 'writing', 'Capitalize "i"', 'Turns a lone i (and i\'m, i\'ll) into I.', function (s) {
    return s.replace(/(^|\s)i(?=[\s'\u2019,!?]|\.(?!\w)|$)/g, '$1I');
  });
  textFeature('tidySpaces', 'writing', 'Tidy spaces', 'Removes double spaces, trailing spaces and extra blank lines.', function (text) {
    return mapProse(text, function (s) {
      return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/(\S)[ \t]{2,}(?=\S)/g, '$1 ');
    }).trim();
  });
  proseFeature('straightQuotes', 'writing', 'Straight quotes', 'Replaces curly quotes from the iOS keyboard with plain \' and " quotes.', function (s) {
    return s.replace(/[\u2018\u2019\u201A\u201B]/g, '\'').replace(/[\u201C\u201D\u201E\u201F]/g, '"');
  });
  textFeature('fixTypos', 'writing', 'Fix common typos', 'Fixes about 30 common misspellings such as teh, recieve and definately.', wordReplacer(TYPOS));
  proseFeature('calmPunct', 'writing', 'Calm punctuation', 'Shrinks !!!!! or ????? to one mark and long dot runs to ...', function (s) {
    return s.replace(/([!?])[!?]{2,}/g, '$1').replace(/\.{4,}/g, '...');
  });
  proseFeature('arrows', 'writing', 'Typographic arrows', 'Turns ->, <-, <-> and => into real arrow characters.', function (s) {
    return s.replace(/<->/g, '\u2194').replace(/->/g, '\u2192').replace(/<-/g, '\u2190').replace(/=>/g, '\u21d2');
  });
  proseFeature('emoticons', 'writing', 'Emoticons to emoji', 'Turns :) :D :( ;) :P <3 and similar into emoji.', function (s) {
    return s.replace(EMOTICON_RE, function (m, lead, face) { return lead + EMOTICONS[face]; });
  });
  proseFeature('cleanLanguage', 'writing', 'Clean language', 'Masks common swear words in your own messages (f***).', function (s) {
    return s.replace(SWEARS, function (w) { return w[0] + w.slice(1).replace(/./g, '\\*'); });
  });
  textFeature('signature', 'writing', 'Message signature', 'Adds your signature text on a new line under every message.', function (text) {
    var sig = String(getSetting('signature', '') || '').trim();
    if (!sig || text.slice(-sig.length) === sig) return text;
    return text + '\n' + sig;
  }, false, { key: 'signature', label: 'Signature text', placeholder: 'e.g. sent from my phone' });

  // Text styles
  textFeature('uwu', 'styles', 'UwU speak', 'Turns r and l into w, adds ny and ends with a cute face.', function (text) {
    return mapProse(text, function (s) {
      return s.replace(/[rl]/g, 'w').replace(/[RL]/g, 'W').replace(/n([aeiou])/g, 'ny$1').replace(/N([aeiouAEIOU])/g, 'Ny$1').replace(/ove/g, 'uv');
    }) + pick(UWU_FACES);
  });
  proseFeature('smallCaps', 'styles', 'Small caps', 'Writes your messages in \u1d1b\u029c\u026a\ua731 \ua731\u1d1b\u028f\u029f\u1d07.', function (s) {
    return mapChars(s, function (ch) { var i = ALPHABET.indexOf(ch.toLowerCase()); return i === -1 ? ch : SMALL_CAPS[i]; });
  });
  proseFeature('fullwidth', 'styles', 'Fullwidth (vaporwave)', 'Writes your messages in \uff46\uff55\uff4c\uff4c\uff57\uff49\uff44\uff54\uff48 letters.', function (s) {
    return mapChars(s, function (ch) {
      var code = ch.charCodeAt(0);
      if (ch.length === 1 && code >= 33 && code <= 126) return String.fromCharCode(code + 0xFEE0);
      return ch === ' ' ? '\u3000' : ch;
    });
  });
  textFeature('mockCase', 'styles', 'Mocking case', 'Alternates letter case: lIkE tHiS.', function (text) {
    var upper = false;
    return mapProse(text, function (s) {
      return mapChars(s, function (ch) {
        if (!isLetter(ch)) return ch;
        upper = !upper;
        return upper ? ch.toLowerCase() : ch.toUpperCase();
      });
    });
  });
  textFeature('reverseText', 'styles', 'Reverse text', 'Sends your messages backwards (links and mentions stay intact).', function (text) { return reverseMessage(text, null); });
  textFeature('upsideDown', 'styles', 'Upside down', 'Flips your messages upside down (\u0287x\u01dd\u0287 \u01dd\u029e\u0131l).', function (text) { return reverseMessage(text, UPSIDE); });
  proseFeature('leet', 'styles', 'Leetspeak', 'Swaps letters for numbers: l337 5p34k.', function (s) {
    return mapChars(s, function (ch) { return LEET[ch.toLowerCase()] || ch; });
  });
  proseFeature('bubble', 'styles', 'Bubble letters', 'Writes letters and digits in circles: \u24d1\u24e4\u24d1\u24d1\u24db\u24d4.', function (s) {
    return mapChars(s, function (ch) {
      var lower = ALPHABET.indexOf(ch);
      if (lower !== -1) return String.fromCodePoint(0x24D0 + lower);
      var upper = ALPHABET.indexOf(ch.toLowerCase());
      if (upper !== -1) return String.fromCodePoint(0x24B6 + upper);
      if (ch === '0') return '\u24ea';
      if (/[1-9]/.test(ch)) return String.fromCodePoint(0x2460 + Number(ch) - 1);
      return ch;
    });
  });
  proseFeature('clap', 'styles', 'Clap between words', 'Puts \ud83d\udc4f between every word.', function (s) {
    return s.replace(/(\S)[ \t]+(?=\S)/g, '$1 \ud83d\udc4f ');
  });
  textFeature('pirate', 'styles', 'Pirate speak', 'Ahoy matey: swaps common words for pirate ones.', wordReplacer(PIRATE));
  proseFeature('lowercase', 'styles', 'all lowercase', 'Sends every message in lower case.', function (s) { return s.toLowerCase(); });
  proseFeature('uppercase', 'styles', 'ALL CAPS', 'Sends every message in upper case.', function (s) { return s.toUpperCase(); });
  textFeature('boldAll', 'styles', 'Bold everything', 'Wraps each message in bold.', wrapAll('**'));
  textFeature('italicAll', 'styles', 'Italic everything', 'Wraps each message in italics.', wrapAll('*'));
  textFeature('strikeAll', 'styles', 'Strike everything', 'Wraps each message in strikethrough.', wrapAll('~~'));
  textFeature('spoilerAll', 'styles', 'Spoiler everything', 'Hides each message behind a spoiler.', wrapAll('||'));
  textFeature('quoteAll', 'styles', 'Quote everything', 'Sends each line as a > quote.', function (text) {
    if (hasCodeBlock(text)) return text;
    return text.split('\n').map(function (line) { return /^>\s/.test(line) ? line : '> ' + line; }).join('\n');
  });
  textFeature('sparkles', 'styles', 'Sparkles', 'Puts \u2728 before and after each message.', function (text) { return '\u2728 ' + text + ' \u2728'; });
  textFeature('nerd', 'styles', 'Actually...', 'Starts each message with \u261d\ufe0f\ud83e\udd13.', function (text) { return '\u261d\ufe0f\ud83e\udd13 ' + text; });

  // Appearance and clutter
  def({
    id: 'hideOthersTyping', section: 'clutter', name: 'Hide others typing', desc: 'Never shows the "someone is typing" indicator for other people.',
    start: function (ctx) {
      var D = getDispatcher();
      need(D, 'Dispatcher');
      ctx.instead(D, 'dispatch', function (self, args, original) {
        var ev = args[0];
        if (ev && ev.type === 'TYPING_START' && ev.userId !== getMe()) return Promise.resolve();
        return original.apply(self, args);
      });
    },
  });
  filterFeature('hideBlocked', 'Hide blocked users', 'Removes messages from people you blocked instead of showing "blocked message".', function () {
    var store = findModule('isBlocked', 'isFriend') || findModule('isBlocked');
    need(store && typeof store.isBlocked === 'function', 'RelationshipStore');
    return function (m) { return fromOthers(m) && store.isBlocked(m.author.id); };
  });
  filterFeature('hideIgnored', 'Hide ignored users', 'Removes messages from people you ignored.', function () {
    var store = findModule('isBlocked', 'isIgnored');
    need(store && typeof store.isIgnored === 'function', 'isIgnored');
    return function (m) { return fromOthers(m) && store.isIgnored(m.author.id); };
  });
  filterFeature('hideBots', 'Hide bot messages', 'Removes messages sent by bots.', function () {
    return function (m) { return fromOthers(m) && m.author.bot === true; };
  });
  typeFilter('hideJoins', 'Hide join messages', 'Removes the "X joined the server" welcome messages.', [7]);
  typeFilter('hideBoosts', 'Hide boost messages', 'Removes the "X boosted the server" messages.', [8, 9, 10, 11]);
  typeFilter('hidePins', 'Hide pin notices', 'Removes the "X pinned a message" notices.', [6]);
  typeFilter('hideThreadNotices', 'Hide thread notices', 'Removes the "X started a thread" notices.', [18]);
  typeFilter('hideCalls', 'Hide call notices', 'Removes the "X started a call" messages in DMs.', [3]);
  def({
    id: 'hideEmbeds', section: 'clutter', name: 'Hide link previews', desc: 'Hides link preview embeds on messages.',
    start: function (ctx) { editMessages(ctx, function (m) { if (Array.isArray(m.embeds) && m.embeds.length) m.embeds = []; }); },
  });
  def({
    id: 'hideStickers', section: 'clutter', name: 'Hide stickers', desc: 'Hides stickers on messages.',
    start: function (ctx) {
      editMessages(ctx, function (m) {
        if (Array.isArray(m.sticker_items) && m.sticker_items.length) m.sticker_items = [];
        if (Array.isArray(m.stickers) && m.stickers.length) m.stickers = [];
      });
    },
  });
  filterFeature('keywordFilter', 'Keyword filter', 'Removes messages from others that contain any of your words.', function () {
    var cacheRaw = null;
    var words = [];
    return function (m) {
      var raw = String(getSetting('keywords', '') || '');
      if (raw !== cacheRaw) {
        cacheRaw = raw;
        words = raw.toLowerCase().split(',').map(function (w) { return w.trim(); }).filter(Boolean);
      }
      if (!words.length || !fromOthers(m) || typeof m.content !== 'string') return false;
      var content = m.content.toLowerCase();
      for (var i = 0; i < words.length; i++) if (content.indexOf(words[i]) !== -1) return true;
      return false;
    };
  }, { key: 'keywords', label: 'Words to hide (comma separated)', placeholder: 'spoiler, leak' });
  def({
    id: 'hideGiftButton', section: 'clutter', name: 'Hide gift button', desc: 'Removes the Nitro gift button from the chat bar (the HideGiftButton approach).',
    start: function (ctx) { chatBarFilter(ctx, 'ic_gift'); },
  });
  def({
    id: 'hideThreadButton', section: 'clutter', name: 'Hide thread button', desc: 'Removes the create-thread button from the chat bar.',
    start: function (ctx) { chatBarFilter(ctx, 'ic_thread_normal_24px'); },
  });

  // Chat and notifications
  def({
    id: 'mentionToast', section: 'chat', name: 'Mention toasts', desc: 'Shows a small toast when someone @mentions you.',
    start: function (ctx) {
      var D = getDispatcher();
      need(D, 'Dispatcher');
      ctx.before(D, 'dispatch', function (self, args) {
        var ev = args[0];
        if (!ev || ev.type !== 'MESSAGE_CREATE' || ev.optimistic || !ev.message) return undefined;
        var m = ev.message;
        var me = getMe();
        if (!me || !m.author || m.author.id === me || !Array.isArray(m.mentions)) return undefined;
        var mentioned = m.mentions.some(function (u) { return (u && u.id ? u.id : u) === me; });
        if (!mentioned) return undefined;
        var who = m.author.global_name || m.author.globalName || m.author.username || 'Someone';
        var text = typeof m.content === 'string' ? m.content.replace(/\s+/g, ' ').slice(0, 60) : '';
        toast(who + ' mentioned you' + (text ? ': ' + text : ''));
        return undefined;
      });
    },
  });
  def({
    id: 'noReplyPing', section: 'chat', name: 'No reply ping', desc: 'Replies start with the @ mention switched off (the NoAutoReplyMention approach).',
    start: function (ctx) {
      var replies = findModule('createPendingReply');
      need(replies, 'createPendingReply');
      ctx.before(replies, 'createPendingReply', function (self, args) {
        if (args[0] && typeof args[0] === 'object') args[0].shouldMention = false;
        return undefined;
      });
    },
  });

  // ---- slash commands -----------------------------------------------------

  var T = { STRING: 3, INTEGER: 4, BOOLEAN: 5, USER: 6, NUMBER: 10 };

  function opt(name, description, type, required, choices) {
    var o = { name: name, description: description, type: type, required: !!required };
    if (choices) o.choices = choices.map(function (c) { return { name: c, displayName: c, value: c }; });
    return o;
  }

  function respond(result, sendFlag, share) {
    if (result === undefined || result === null) return undefined;
    var local = false;
    var text = result;
    if (typeof result === 'object') { local = !!result.local; text = result.text; }
    text = String(text);
    if (text.length > MAX_LEN) text = text.slice(0, MAX_LEN - 1) + '\u2026';
    var send = !local && (sendFlag === undefined || sendFlag === null ? share : !!sendFlag);
    return send ? { content: text } : { type: 4, data: { content: text, flags: 64 } };
  }

  function command(id, section, name, desc, options, share, run) {
    def({
      id: id, section: section, name: '/' + name,
      desc: desc + (share ? ' Posts the result in chat.' : ' Shows the result only to you.'),
      start: function (ctx) {
        ctx.command({
          name: name,
          description: desc,
          options: options.concat([opt('send', share ? 'Post the result in chat (default: yes)' : 'Post the result in chat instead of only to you', T.BOOLEAN, false)]),
          execute: function (args, context) {
            var a = {};
            (args || []).forEach(function (x) { if (x && x.name) a[x.name] = x.value; });
            var result;
            try { result = run(a, context || {}); } catch (e) { result = { local: true, text: 'Error: ' + errorText(e) }; }
            return respond(result, a.send, share);
          },
        });
      },
    });
  }

  function err(text) { return { local: true, text: text }; }

  // Utility commands
  command('cmdCalc', 'utilcmd', 'calc', 'Calculator: + - * / % ^, brackets, sqrt, sin, log, pi and more.', [opt('expression', 'Math to work out, e.g. (2+3)*4^2', T.STRING, true)], false, function (a) {
    return '`' + String(a.expression).replace(/`/g, '') + '` = **' + fmt(calculate(a.expression)) + '**';
  });
  command('cmdTimestamp', 'utilcmd', 'timestamp', 'Makes Discord timestamp codes that show in everyone\'s own time zone.', [opt('in', 'Offset from now, e.g. 2h30m, 3d or -15m', T.STRING, false), opt('unix', 'A Unix time in seconds instead', T.INTEGER, false)], false, function (a) {
    var ms = a.unix !== undefined && a.unix !== null ? Number(a.unix) * 1000 : Date.now() + parseOffset(a['in'] || '');
    return ['t', 'T', 'd', 'D', 'f', 'F', 'R'].map(function (st) { return '`' + ts(ms, st) + '` \u2192 ' + ts(ms, st); }).join('\n');
  });
  command('cmdNow', 'utilcmd', 'now', 'Shows the current time, Unix time and UTC time.', [], false, function () {
    var now = Date.now();
    return 'Now: ' + ts(now, 'F') + '\nUnix: `' + Math.floor(now / 1000) + '`\nUTC: `' + new Date(now).toISOString() + '`';
  });
  command('cmdUuid', 'utilcmd', 'uuid', 'Generates a random UUID (v4 format).', [], false, function () {
    return '`' + 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }) + '`';
  });
  command('cmdConvert', 'utilcmd', 'convert', 'Converts units: length, weight, volume, speed and temperature.', [opt('value', 'The number to convert', T.NUMBER, true), opt('from', 'Unit to convert from, e.g. km, lb, f', T.STRING, true), opt('to', 'Unit to convert to, e.g. mi, kg, c', T.STRING, true)], false, function (a) {
    var value = Number(a.value);
    return fmt(value) + ' ' + a.from + ' = **' + fmt(convertUnits(value, a.from, a.to)) + ' ' + a.to + '**';
  });
  command('cmdSnowflake', 'utilcmd', 'snowflake', 'Shows when a Discord ID (user, message, channel, server) was created.', [opt('id', 'The Discord ID', T.STRING, true)], false, function (a) {
    var ms = snowflakeTime(String(a.id).trim());
    return '`' + String(a.id).trim() + '` was created ' + ts(ms, 'F') + ' (' + ts(ms, 'R') + ')';
  });
  command('cmdChannelInfo', 'utilcmd', 'channelinfo', 'Shows the ID, type and creation date of this channel.', [], false, function (a, ctx) {
    var ch = ctx.channel || {};
    if (!ch.id) return err('No channel information available here.');
    var lines = ['**' + (ch.name ? '#' + ch.name : 'This channel') + '**', 'ID: `' + ch.id + '`', 'Type: ' + ch.type];
    if (ch.guild_id) lines.push('Server ID: `' + ch.guild_id + '`');
    if (ch.parent_id) lines.push('Parent ID: `' + ch.parent_id + '`');
    if (ch.topic) lines.push('Topic: ' + ch.topic);
    try { lines.push('Created: ' + ts(snowflakeTime(ch.id), 'F')); } catch (e) { }
    return lines.join('\n');
  });
  command('cmdAccountAge', 'utilcmd', 'accountage', 'Shows when a user created their Discord account.', [opt('user', 'The user', T.USER, true)], false, function (a) {
    var id = String(a.user);
    var ms = snowflakeTime(id);
    return '<@' + id + '> created their account ' + ts(ms, 'F') + ' (' + ts(ms, 'R') + ')';
  });
  command('cmdRemind', 'utilcmd', 'remindme', 'Reminds you in this channel after some minutes (while Discord stays open).', [opt('minutes', 'Minutes from now (1-1440)', T.INTEGER, true), opt('text', 'What to remind you about', T.STRING, true)], false, function (a, ctx) {
    var minutes = Math.floor(Number(a.minutes));
    if (!(minutes >= 1 && minutes <= 1440)) return err('Pick between 1 and 1440 minutes.');
    var channelId = ctx.channel && ctx.channel.id;
    if (!channelId) return err('No channel to remind you in.');
    var text = String(a.text);
    var timer = setTimeout(function () {
      var index = reminderTimers.indexOf(timer);
      if (index !== -1) reminderTimers.splice(index, 1);
      try { enmity.clyde.sendReply(channelId, '\u23f0 Reminder: ' + text); } catch (e) { log('reminder message failed', e); }
      toast('Reminder: ' + text);
    }, minutes * 60000);
    reminderTimers.push(timer);
    return err('\u23f0 Okay, I will remind you ' + ts(Date.now() + minutes * 60000, 'R') + '. Reminders are lost if Discord is closed.');
  });
  command('cmdColor', 'utilcmd', 'color', 'Shows RGB, HSL and decimal values for a hex colour.', [opt('hex', 'A hex colour like #5865F2', T.STRING, true)], false, function (a) { return colorInfo(a.hex); });
  command('cmdRandomColor', 'utilcmd', 'randomcolor', 'Picks a random colour and shows its values.', [], false, function () {
    return colorInfo(('00000' + Math.floor(Math.random() * 0x1000000).toString(16)).slice(-6));
  });
  command('cmdTip', 'utilcmd', 'tip', 'Tip calculator with optional bill splitting.', [opt('amount', 'Bill amount', T.NUMBER, true), opt('percent', 'Tip percent (default 15)', T.NUMBER, false), opt('people', 'Split between this many people', T.INTEGER, false)], false, function (a) {
    var amount = Number(a.amount);
    var percent = a.percent === undefined || a.percent === null ? 15 : Number(a.percent);
    var people = Math.max(1, Math.floor(Number(a.people) || 1));
    var tip = amount * percent / 100;
    var total = amount + tip;
    var text = 'Bill: ' + total.toFixed(2).replace(/\.00$/, '') + ' total (' + amount.toFixed(2) + ' + ' + percent + '% tip of ' + tip.toFixed(2) + ')';
    if (people > 1) text += '\nEach of ' + people + ' pays **' + (total / people).toFixed(2) + '**';
    return text;
  });
  command('cmdPercent', 'utilcmd', 'percent', 'Works out what percent one number is of another.', [opt('part', 'The part', T.NUMBER, true), opt('total', 'The total', T.NUMBER, true)], false, function (a) {
    var total = Number(a.total);
    if (!total) return err('The total cannot be 0.');
    return fmt(Number(a.part)) + ' is **' + fmt(Number(a.part) / total * 100) + '%** of ' + fmt(total);
  });
  command('cmdCleanLink', 'utilcmd', 'cleanlink', 'Removes tracking from a link and shortens it where possible.', [opt('url', 'The link', T.STRING, true)], false, function (a) {
    var url = String(a.url).trim();
    if (!/^https?:\/\//i.test(url)) return err('That does not look like a link.');
    return cleanAnyLink(url);
  });

  // Text tool commands
  command('cmdBase64', 'textcmd', 'base64', 'Encodes text as Base64.', [opt('text', 'Text to encode', T.STRING, true)], false, function (a) { return base64Encode(String(a.text)); });
  command('cmdUnbase64', 'textcmd', 'unbase64', 'Decodes Base64 back into text.', [opt('text', 'Base64 to decode', T.STRING, true)], false, function (a) { return base64Decode(String(a.text)) || err('Nothing to decode.'); });
  command('cmdMorse', 'textcmd', 'morse', 'Converts text to Morse code, or Morse code back to text.', [opt('text', 'Text or Morse code', T.STRING, true)], false, function (a) { return morse(a.text) || err('Nothing to convert.'); });
  command('cmdBinary', 'textcmd', 'binary', 'Converts text to binary, or binary back to text.', [opt('text', 'Text or 8-bit binary', T.STRING, true)], false, function (a) { return binary(a.text) || err('Nothing to convert.'); });
  command('cmdHex', 'textcmd', 'hex', 'Shows the hex bytes of text (UTF-8).', [opt('text', 'Text to convert', T.STRING, true)], false, function (a) {
    return utf8Bytes(String(a.text)).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join(' ');
  });
  command('cmdRot13', 'textcmd', 'rot13', 'Applies ROT13 (run it again to decode).', [opt('text', 'Text', T.STRING, true)], false, function (a) { return rotate(a.text, 13); });
  command('cmdCaesar', 'textcmd', 'caesar', 'Caesar cipher with your own shift.', [opt('text', 'Text', T.STRING, true), opt('shift', 'Shift, default 3 (negative to decode)', T.INTEGER, false)], false, function (a) {
    return rotate(a.text, a.shift === undefined || a.shift === null ? 3 : Math.floor(Number(a.shift)));
  });
  command('cmdReverse', 'textcmd', 'reverse', 'Reverses text.', [opt('text', 'Text', T.STRING, true)], false, function (a) { return Array.from(String(a.text)).reverse().join(''); });
  command('cmdWordCount', 'textcmd', 'wordcount', 'Counts characters, words, lines and sentences.', [opt('text', 'Text to count', T.STRING, true)], false, function (a) {
    var text = String(a.text);
    var words = text.trim() ? text.trim().split(/\s+/).length : 0;
    var sentences = (text.match(/[^.!?]+[.!?]+/g) || []).length || (text.trim() ? 1 : 0);
    return 'Characters: ' + Array.from(text).length + '\nWords: ' + words + '\nLines: ' + text.split('\n').length + '\nSentences: ' + sentences;
  });
  command('cmdCharInfo', 'textcmd', 'charinfo', 'Shows the Unicode code point of each character (up to 25).', [opt('text', 'Characters to inspect', T.STRING, true)], false, function (a) {
    return Array.from(String(a.text)).slice(0, 25).map(function (ch) {
      var cp = ch.codePointAt(0).toString(16).toUpperCase();
      return (ch.trim() ? ch : '(space)') + '  U+' + ('0000' + cp).slice(-Math.max(4, cp.length));
    }).join('\n');
  });
  command('cmdUrlEncode', 'textcmd', 'urlencode', 'URL-encodes text.', [opt('text', 'Text', T.STRING, true)], false, function (a) { return encodeURIComponent(String(a.text)); });
  command('cmdUrlDecode', 'textcmd', 'urldecode', 'Decodes URL-encoded text.', [opt('text', 'Text', T.STRING, true)], false, function (a) {
    try { return decodeURIComponent(String(a.text).replace(/\+/g, ' ')); } catch (e) { return err('That text is not valid URL encoding.'); }
  });
  command('cmdLorem', 'textcmd', 'lorem', 'Placeholder lorem ipsum text.', [opt('sentences', 'How many sentences (1-5)', T.INTEGER, false)], false, function (a) {
    var count = Math.min(5, Math.max(1, Math.floor(Number(a.sentences) || 2)));
    return LOREM.slice(0, count).join(' ');
  });

  // Fun commands
  command('cmdRoll', 'funcmd', 'roll', 'Rolls dice like 1d6, 2d20 or 3d8+2.', [opt('dice', 'Dice to roll (default 1d6)', T.STRING, false)], true, function (a) {
    var spec = String(a.dice || '1d6').replace(/\s+/g, '').toLowerCase();
    var m = /^(\d*)d(\d+)([+-]\d+)?$/.exec(spec);
    if (!m) return err('Use dice like 1d6, 2d20 or 3d8+2.');
    var count = m[1] ? parseInt(m[1], 10) : 1;
    var sides = parseInt(m[2], 10);
    var bonus = m[3] ? parseInt(m[3], 10) : 0;
    if (count < 1 || count > 100 || sides < 2 || sides > 1000) return err('Use 1 to 100 dice with 2 to 1000 sides.');
    var rolls = [];
    var total = bonus;
    for (var i = 0; i < count; i++) { var r = 1 + Math.floor(Math.random() * sides); rolls.push(r); total += r; }
    var detail = count > 1 || bonus ? '[' + rolls.join(', ') + ']' + (bonus ? (bonus > 0 ? ' + ' : ' - ') + Math.abs(bonus) : '') + ' = ' : '';
    return '\ud83c\udfb2 ' + spec + ': ' + detail + '**' + total + '**';
  });
  command('cmdFlip', 'funcmd', 'flip', 'Flips a coin.', [], true, function () { return '\ud83e\ude99 **' + (Math.random() < 0.5 ? 'Heads' : 'Tails') + '**'; });
  command('cmd8ball', 'funcmd', '8ball', 'Asks the magic 8-ball.', [opt('question', 'Your question', T.STRING, false)], true, function (a) {
    return '\ud83c\udfb1 ' + (a.question ? '*' + String(a.question).replace(/\*/g, '') + '*\n' : '') + pick(EIGHT_BALL);
  });
  command('cmdChoose', 'funcmd', 'choose', 'Picks one option for you.', [opt('options', 'Choices separated by commas or the word or', T.STRING, true)], true, function (a) {
    var items = String(a.options).split(/\s*,\s*|\s+or\s+/i).map(function (s) { return s.trim(); }).filter(Boolean);
    if (items.length < 2) return err('Give at least two choices, like: pizza, tacos, sushi');
    return '\ud83e\udd14 I choose: **' + pick(items) + '**';
  });
  command('cmdRandom', 'funcmd', 'random', 'Random whole number in a range (default 1-100).', [opt('min', 'Lowest number', T.INTEGER, false), opt('max', 'Highest number', T.INTEGER, false)], true, function (a) {
    var min = a.min === undefined || a.min === null ? 1 : Math.floor(Number(a.min));
    var max = a.max === undefined || a.max === null ? 100 : Math.floor(Number(a.max));
    if (min > max) { var t = min; min = max; max = t; }
    return '\ud83d\udd22 ' + min + ' to ' + max + ': **' + (min + Math.floor(Math.random() * (max - min + 1))) + '**';
  });
  command('cmdKaomoji', 'funcmd', 'kaomoji', 'Sends a kaomoji face.', [opt('face', 'Which face', T.STRING, true, Object.keys(KAOMOJI))], true, function (a) {
    return KAOMOJI[a.face] || err('Unknown face.');
  });
  command('cmdMock', 'funcmd', 'mock', 'Sends text in mocking case: lIkE tHiS.', [opt('text', 'Text to mock', T.STRING, true)], true, function (a) { return mockText(a.text); });
  command('cmdSpaced', 'funcmd', 'spaced', 'Sends text with s p a c e d letters.', [opt('text', 'Text', T.STRING, true)], true, function (a) { return Array.from(String(a.text)).join(' '); });
  command('cmdRps', 'funcmd', 'rps', 'Plays rock, paper, scissors against you.', [opt('choice', 'Your move', T.STRING, true, ['rock', 'paper', 'scissors'])], true, function (a) {
    var moves = ['rock', 'paper', 'scissors'];
    var icons = { rock: '\ud83e\udea8', paper: '\ud83d\udcc4', scissors: '\u2702\ufe0f' };
    var you = String(a.choice).toLowerCase();
    if (moves.indexOf(you) === -1) return err('Pick rock, paper or scissors.');
    var me = pick(moves);
    var diff = (moves.indexOf(you) - moves.indexOf(me) + 3) % 3;
    var verdict = diff === 0 ? 'Draw!' : diff === 1 ? 'You win!' : 'I win!';
    return 'You: ' + icons[you] + '  Me: ' + icons[me] + '  **' + verdict + '**';
  });
  command('cmdRate', 'funcmd', 'rate', 'Rates anything out of 10.', [opt('thing', 'What to rate', T.STRING, true)], true, function (a) {
    return 'I rate **' + String(a.thing).replace(/\*/g, '') + '** a solid ' + Math.floor(Math.random() * 11) + '/10';
  });
  command('cmdEmojify', 'funcmd', 'emojify', 'Sends text as big letter emoji.', [opt('text', 'Text (letters and digits)', T.STRING, true)], true, function (a) { return emojify(a.text); });
  command('cmdShuffle', 'funcmd', 'shuffle', 'Shuffles a comma separated list.', [opt('items', 'Items separated by commas', T.STRING, true)], true, function (a) {
    var items = String(a.items).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    for (var i = items.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = items[i]; items[i] = items[j]; items[j] = t; }
    return items.length ? '\ud83d\udd00 ' + items.join(', ') : err('Give a few items separated by commas.');
  });
  command('cmdYesNo', 'funcmd', 'yesno', 'Answers yes or no at random.', [opt('question', 'Your question', T.STRING, false)], true, function (a) {
    return (a.question ? '*' + String(a.question).replace(/\*/g, '') + '*\n' : '') + (Math.random() < 0.5 ? '\u2705 **Yes.**' : '\u274c **No.**');
  });

  // ---- settings page ------------------------------------------------------

  function palette() {
    var light = false;
    try {
      var store = enmity.modules.common.Theme;
      var name = store && (store.theme || (typeof store.getState === 'function' && store.getState() && store.getState().theme));
      light = typeof name === 'string' && name.toLowerCase().indexOf('light') !== -1;
    } catch (e) { }
    return light
      ? { text: '#060607', muted: '#5C5E66', field: '#EBEDEF', border: '#D4D7DC' }
      : { text: '#F2F3F5', muted: '#B5BAC1', field: '#1E1F22', border: '#3F4147' };
  }

  function turnAllOff() {
    FEATURES.forEach(function (f) { if (featureOn(f.id)) setFeature(f.id, false, true); });
    emit();
    toast('Silent Typing: all features turned off');
  }

  function resetDefaults() {
    FEATURES.forEach(function (f) {
      var wanted = f.id === 'silentTyping';
      if (featureOn(f.id) !== wanted) setFeature(f.id, wanted, true);
      if (f.input) putSetting(f.input.key, '');
    });
    inputVersion++;
    emit();
    toast('Silent Typing: reset to defaults');
  }

  function SettingInput(props) {
    var React = enmity.modules.common.React;
    var RN = enmity.modules.common.ReactNative;
    var h = React.createElement;
    var f = props.feature;
    var c = props.colors;
    var state = React.useState(String(getSetting(f.input.key, '') || ''));
    return h(RN.View, { style: { marginTop: 8 } },
      h(RN.Text, { style: { color: c.muted, fontSize: 12, marginBottom: 4 } }, f.input.label),
      h(RN.TextInput, {
        value: state[0],
        onChangeText: function (t) { state[1](t); putSetting(f.input.key, t); },
        placeholder: f.input.placeholder,
        placeholderTextColor: c.muted,
        autoCorrect: false,
        autoCapitalize: 'none',
        style: { color: c.text, backgroundColor: c.field, borderColor: c.border, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
      }));
  }

  function renderSection(h, RN, section, items, design, FormRow, FormSection, c) {
    var inputs = [];
    var rows = items.map(function (f) {
      var value = featureOn(f.id);
      var sub = f.desc + (failed[f.id] ? ' \u26a0\ufe0f Not available on this Discord version.' : '');
      var onChange = function (v) { setFeature(f.id, v); };
      if (f.input) inputs.push(h(SettingInput, { key: 'input-' + f.id + '-' + inputVersion, feature: f, colors: c }));
      if (design) return h(design.TableSwitchRow, { key: f.id, label: f.name, subLabel: sub, value: value, onValueChange: onChange });
      if (FormRow) return h(FormRow, { key: f.id, label: f.name, subLabel: sub, trailing: h(RN.Switch, { value: value, onValueChange: onChange }) });
      return h(RN.View, { key: f.id, style: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 } },
        h(RN.View, { style: { flex: 1, paddingRight: 12 } },
          h(RN.Text, { style: { color: c.text, fontSize: 15 } }, f.name),
          h(RN.Text, { style: { color: c.muted, fontSize: 12 } }, sub)),
        h(RN.Switch, { value: value, onValueChange: onChange }));
    });
    var group;
    if (design) group = h(design.TableRowGroup, { title: section.title }, rows);
    else if (FormRow && FormSection) group = h(FormSection, { title: section.title }, rows);
    else group = h(RN.View, null, h(RN.Text, { style: { color: c.text, fontSize: 13, fontWeight: '700', marginBottom: 4 } }, section.title.toUpperCase()), rows);
    return h(RN.View, { key: 'section-' + section.id, style: { marginBottom: 20 } }, group, inputs);
  }

  function button(h, RN, label, onPress, color) {
    return h(RN.TouchableOpacity, {
      key: label,
      onPress: onPress,
      accessibilityRole: 'button',
      style: { flex: 1, marginHorizontal: 4, paddingVertical: 10, borderRadius: 8, alignItems: 'center', backgroundColor: color },
    }, h(RN.Text, { style: { color: '#FFFFFF', fontWeight: '600', fontSize: 14 } }, label));
  }

  function SettingsPanel() {
    var React = enmity.modules.common.React;
    var RN = enmity.modules.common.ReactNative;
    var h = React.createElement;
    useStoreSync();
    var search = React.useState('');
    var query = search[0];
    var c = palette();
    var design = findModule('TableSwitchRow', 'TableRowGroup');
    if (!design || !design.TableSwitchRow || !design.TableRowGroup) design = null;
    var FormRow = component('FormRow');
    var FormSection = component('FormSection');
    var q = query.trim().toLowerCase();
    var onCount = FEATURES.filter(function (f) { return featureOn(f.id); }).length;
    var body = [];
    body.push(h(RN.Text, { key: 'intro', style: { color: c.muted, fontSize: 13, marginBottom: 12 } },
      FEATURES.length + ' features, ' + onCount + ' on. Silent Typing is on by default and everything else starts off. Changes apply right away. Slash commands show up under "Silent Typing" when you type / in a chat.'));
    body.push(h(RN.TextInput, {
      key: 'search',
      value: query,
      onChangeText: search[1],
      placeholder: 'Search ' + FEATURES.length + ' features',
      placeholderTextColor: c.muted,
      autoCorrect: false,
      autoCapitalize: 'none',
      clearButtonMode: 'while-editing',
      style: { color: c.text, backgroundColor: c.field, borderColor: c.border, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, marginBottom: 12 },
    }));
    body.push(h(RN.View, { key: 'buttons', style: { flexDirection: 'row', marginHorizontal: -4, marginBottom: 16 } },
      button(h, RN, 'Turn all off', turnAllOff, '#DA373C'),
      button(h, RN, 'Reset to defaults', resetDefaults, '#5865F2')));
    var shown = 0;
    SECTIONS.forEach(function (section) {
      var items = FEATURES.filter(function (f) {
        if (f.section !== section.id) return false;
        if (!q) return true;
        return (f.name + ' ' + f.desc + ' ' + section.title).toLowerCase().indexOf(q) !== -1;
      });
      if (!items.length) return;
      shown += items.length;
      body.push(renderSection(h, RN, section, items, design, FormRow, FormSection, c));
    });
    if (!shown) body.push(h(RN.Text, { key: 'none', style: { color: c.muted, textAlign: 'center', marginTop: 24 } }, 'No features match "' + query + '".'));
    return h(RN.ScrollView, { style: { flex: 1 }, keyboardShouldPersistTaps: 'handled' },
      h(RN.View, { style: { padding: 16, paddingBottom: 64 } }, body));
  }

  enmity.plugins.registerPlugin(plugin);
})();
