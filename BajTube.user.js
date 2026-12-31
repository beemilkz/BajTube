// ==UserScript==
// @name         BajTube
// @namespace    https://github.com/beemilkz/BajTube
// @version      1.6.1
// @description  Forsen's Twitch, BTTV and 7TV emotes in YouTube comments, with an emote picker and Tab autocomplete.
// @author       beemilkz
// @icon         https://raw.githubusercontent.com/beemilkz/BajTube/main/icon.png
// @homepageURL  https://github.com/beemilkz/BajTube
// @supportURL   https://github.com/beemilkz/BajTube/issues
// @downloadURL  https://github.com/beemilkz/BajTube/raw/main/BajTube.user.js
// @updateURL    https://github.com/beemilkz/BajTube/raw/main/BajTube.user.js
// @match        https://www.youtube.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @connect      7tv.io
// @connect      api.betterttv.net
// @connect      emotes.adamcy.pl
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  // Emote codes you never want replaced, e.g. ['Clap', 'Stare', 'Aware'].
  const IGNORED_CODES = [];

  const TWITCH_ID = '22484632';
  const TWITCH_LOGIN = 'forsen';
  const FORSEN_7TV_SET = '01HQEH68BR0007V5J7WCNKKMMA'; // community-made "forsen's emotes"

  const CACHE_KEY = 'emoteCache';
  const CACHE_TTL = 24 * 60 * 60 * 1000;
  const RETRY_DELAY = 10 * 60 * 1000; // used instead of the TTL when a source fails

  const RECENT_KEY = 'recentEmotes';
  const RECENT_LIMIT = 24; // two full rows in the picker
  const FAVORITES_KEY = 'favoriteEmotes';

  const SETTINGS_KEY = 'settings';
  const DEFAULT_SETTINGS = {
    disabledSets: [], // names of the emote sets hidden from the picker and autocomplete
    autocomplete: true,
    livePreview: true,
    bigEmotes: true,
    videoText: true,
    closeOnOutsideClick: true,
  };

  const PARSED_ATTR = 'data-emotes-parsed';
  const EMOTE_ONLY_ATTR = 'data-emotes-only';
  const EMOTE_ONLY_LIMIT = 10; // comments with more emotes than this are not enlarged
  const COMMENT_SELECTOR =
    'ytd-comment-view-model #content-text, ytd-comment-renderer #content-text';
  const TITLE_SELECTOR = 'ytd-watch-metadata #title h1 yt-formatted-string';
  const VIDEO_TEXT_SELECTOR = [
    TITLE_SELECTOR,
    'ytd-watch-metadata ytd-text-inline-expander #expanded',
    'ytd-watch-metadata ytd-text-inline-expander #snippet-text',
  ].join(', ');
  const TEXT_SELECTOR = `${COMMENT_SELECTOR}, ${VIDEO_TEXT_SELECTOR}`;
  const EMOTE_STYLE =
    'height: 1.5em; width: auto; vertical-align: middle; margin: 0 2px; display: inline-block;';

  // --------------------------------------------------------------- settings

  // Always read from storage, so tabs that are open side by side stay in sync.
  const getSettings = () => ({ ...DEFAULT_SETTINGS, ...GM_getValue(SETTINGS_KEY, {}) });
  const changeSetting = (key, value) =>
    GM_setValue(SETTINGS_KEY, { ...GM_getValue(SETTINGS_KEY, {}), [key]: value });

  // ---------------------------------------------------------------- sources

  // Each parser returns an array of [code, imageUrl] pairs.
  const parse7tv = (set) =>
    (set?.emotes ?? [])
      .filter((e) => e.data?.host?.url)
      .map((e) => [e.name, `https:${e.data.host.url}/2x.webp`]);

  const parseBttv = (list) =>
    (list ?? [])
      .filter((e) => !e.modifier) // "w!", "h!" etc. are effects, not emotes
      .map((e) => [e.code, `https://cdn.betterttv.net/emote/${e.id}/2x`]);

  const parseTwitch = (list) =>
    (list ?? [])
      .filter((e) => /^[A-Za-z0-9]+$/.test(e.code)) // leave smileys like :) and o_O alone
      .map((e) => [e.code, (e.urls.find((u) => u.size === '2x') ?? e.urls[0]).url]);

  // When two sources share a code, the one with the higher priority is rendered.
  // The array order is the order of the categories in the picker.
  const SOURCES = [
    {
      name: 'Twitch: Forsen',
      priority: 7,
      url: `https://emotes.adamcy.pl/v1/channel/${TWITCH_LOGIN}/emotes/twitch`,
      parse: parseTwitch,
    },
    {
      name: 'BTTV: Forsen',
      priority: 6,
      url: `https://api.betterttv.net/3/cached/users/twitch/${TWITCH_ID}`,
      parse: (user) => [...parseBttv(user.channelEmotes), ...parseBttv(user.sharedEmotes)],
    },
    {
      name: '7TV: Forsen',
      priority: 4,
      url: `https://7tv.io/v3/emote-sets/${FORSEN_7TV_SET}`,
      parse: parse7tv,
    },
    // Forsen had no 7TV account when this was written, so this returns 404.
    // It is treated as "no emotes" and will start working if he ever joins.
    {
      name: '7TV: Forsen (official)',
      priority: 5,
      url: `https://7tv.io/v3/users/twitch/${TWITCH_ID}`,
      parse: (user) => parse7tv(user.emote_set),
    },
    {
      name: 'Twitch: Global',
      priority: 3,
      url: 'https://emotes.adamcy.pl/v1/global/emotes/twitch',
      parse: parseTwitch,
    },
    {
      name: 'BTTV: Global',
      priority: 2,
      url: 'https://api.betterttv.net/3/cached/emotes/global',
      parse: parseBttv,
    },
    {
      name: '7TV: Global',
      priority: 1,
      url: 'https://7tv.io/v3/emote-sets/global',
      parse: parse7tv,
    },
  ];

  function fetchSource({ url, parse }) {
    return new Promise((resolve, reject) => {
      const fail = (reason) => reject(new Error(`${url}: ${reason}`));
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        anonymous: true,
        timeout: 15000,
        onload: (res) => {
          if (res.status === 404) return resolve([]);
          if (res.status !== 200) return fail(`HTTP ${res.status}`);
          try {
            resolve(parse(JSON.parse(res.responseText)));
          } catch (err) {
            fail(err.message);
          }
        },
        onerror: () => fail('network error'),
        ontimeout: () => fail('timed out'),
      });
    });
  }

  // ------------------------------------------------------------------ cache

  let categories = []; // [{ name, emotes: Map(code -> image URL) }], for the picker
  let emotes = new Map(); // code -> image URL, for rendering comments
  let symbolCodes = []; // the few codes with symbols in them, such as ":tf:" and "D:"
  let expiresAt = 0;
  let refreshing = false;
  let emotesVersion = 0; // goes up whenever the emotes change, so the picker knows it is outdated

  // `sources` maps each source name to its [code, imageUrl] pairs.
  function setEmotes(sources) {
    const load = ({ name, priority }) => {
      const map = new Map(sources[name] ?? []);
      IGNORED_CODES.forEach((code) => map.delete(code));
      return { name, priority, emotes: map };
    };
    categories = SOURCES.map(load).filter((category) => category.emotes.size);
    emotes = new Map(
      [...categories]
        .sort((a, b) => a.priority - b.priority)
        .flatMap((category) => [...category.emotes])
    );
    emotesVersion++;
    symbolCodes = [...emotes.keys()].filter((code) => /[^\p{L}\p{N}_]/u.test(code));
  }

  // Sets turned off in the settings still render in comments. They are only
  // left out of the picker and autocomplete. An emote that is in several sets is
  // only listed in the first one that is turned on.
  function enabledCategories() {
    const { disabledSets } = getSettings();
    const listed = new Set();
    const result = [];
    for (const category of categories) {
      if (disabledSets.includes(category.name)) continue;
      const codes = [...category.emotes.keys()].filter((code) => !listed.has(code));
      codes.forEach((code) => listed.add(code));
      // Use the image that comments show, which may come from another set.
      const unique = new Map(codes.map((code) => [code, emotes.get(code)]));
      if (unique.size) result.push({ name: category.name, emotes: unique });
    }
    return result;
  }

  const enabledCodes = () =>
    new Set(enabledCategories().flatMap((category) => [...category.emotes.keys()]));

  function loadCache() {
    const cache = GM_getValue(CACHE_KEY, null);
    if (!cache?.sources) return; // empty, or written by version 1.0.0
    setEmotes(cache.sources);
    expiresAt = cache.expiresAt;
  }

  async function refreshIfExpired() {
    if (refreshing || Date.now() < expiresAt) return;
    refreshing = true;

    const results = await Promise.allSettled(SOURCES.map(fetchSource));
    const previous = GM_getValue(CACHE_KEY, null)?.sources ?? {};
    const sources = {};
    let failed = false;
    results.forEach((result, i) => {
      const { name } = SOURCES[i];
      if (result.status === 'fulfilled') {
        sources[name] = result.value;
      } else {
        // Keep what we had for this source and retry soon.
        console.warn('[BajTube]', result.reason.message);
        sources[name] = previous[name] ?? [];
        failed = true;
      }
    });

    expiresAt = Date.now() + (failed ? RETRY_DELAY : CACHE_TTL);
    GM_setValue(CACHE_KEY, { expiresAt, sources });
    setEmotes(sources);
    refreshing = false;

    console.info(`[BajTube] Loaded ${emotes.size} emotes`);
    document.querySelectorAll(TEXT_SELECTOR).forEach(parseText);
    document.querySelectorAll(EDITORS_SELECTOR).forEach(updateLivePreview);
  }

  // -------------------------------------------------------------- rendering

  function createEmote(code, url) {
    const img = document.createElement('img');
    img.className = 'fe-img';
    img.alt = code;
    img.title = code;
    img.style.cssText = EMOTE_STYLE;
    img.referrerPolicy = 'no-referrer';
    img.src = url;
    return img;
  }

  // What may touch an emote: any symbols, but not @mentions, #hashtags, $names or
  // paths. Letters and digits never may, so "forsenEE" stays text.
  const SYMBOLS = String.raw`[^\p{L}\p{N}_@#$/\\]*`;
  const ONLY_SYMBOLS = new RegExp(`^${SYMBOLS}$`, 'u');
  const WORD_IN_SYMBOLS = new RegExp(`^(${SYMBOLS})([\\p{L}\\p{N}_]+)${SYMBOLS}$`, 'u');

  // Finds the emote in a word such as "forsenE!" or "(Kappa)".
  function findEmote(word) {
    if (emotes.has(word)) return { code: word, start: 0 };
    for (const code of symbolCodes) {
      const start = word.indexOf(code);
      if (start < 0) continue;
      const after = word.slice(start + code.length);
      if (ONLY_SYMBOLS.test(word.slice(0, start)) && ONLY_SYMBOLS.test(after)) {
        return { code, start };
      }
    }
    const [, before, code] = word.match(WORD_IN_SYMBOLS) ?? [];
    return emotes.has(code) ? { code, start: before.length } : null;
  }

  // Splits text into [{ text, isEmote }]. Joined together, the parts are always
  // exactly the original text.
  function splitEmotes(text) {
    const parts = [];
    let plain = '';
    const flush = () => {
      if (plain) parts.push({ text: plain, isEmote: false });
      plain = '';
    };
    // The capture group keeps the whitespace, so spacing and newlines survive.
    for (const word of text.split(/(\s+)/)) {
      const found = findEmote(word);
      if (!found) {
        plain += word;
        continue;
      }
      plain += word.slice(0, found.start);
      flush();
      parts.push({ text: found.code, isEmote: true });
      plain = word.slice(found.start + found.code.length);
    }
    flush();
    return parts;
  }

  function replaceEmotes(root) {
    // Collect first: replacing nodes while walking would derail the walker.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    for (const textNode of textNodes) {
      const parts = splitEmotes(textNode.data);
      if (!parts.some((part) => part.isEmote)) continue;
      textNode.replaceWith(
        ...parts.map(({ text, isEmote }) =>
          isEmote ? createEmote(text, emotes.get(text)) : document.createTextNode(text)
        )
      );
    }
  }

  // Marks text that is nothing but a few emotes, which the CSS then enlarges.
  function markEmoteOnly(element) {
    const images = [...element.querySelectorAll('img')];
    const emoteOnly =
      images.length > 0 &&
      images.length <= EMOTE_ONLY_LIMIT &&
      images.every((img) => img.classList.contains('fe-img')) &&
      !element.textContent.trim();
    element.toggleAttribute(EMOTE_ONLY_ATTR, emoteOnly);
  }

  // YouTube holds on to the text nodes of the title, and leaves the old title
  // behind on the next video if they are replaced. So the title itself is only
  // hidden, and a copy with the emotes is shown next to it.
  function updateTitle(title) {
    title.parentElement.querySelector('.fe-title')?.remove();
    const copy = el('span', { className: 'fe-title' });
    if (getSettings().videoText) {
      copy.append(...title.cloneNode(true).childNodes);
      replaceEmotes(copy);
    }
    const hasEmotes = copy.querySelector('.fe-img') !== null;
    title.toggleAttribute('data-fe-hidden', hasEmotes);
    if (hasEmotes) title.after(copy);
  }

  // Handles a comment, a video title or a description.
  function parseText(element) {
    if (!emotes.size) return; // not loaded yet; refreshIfExpired() rescans
    if (element.matches(TITLE_SELECTOR)) {
      updateTitle(element);
      return;
    }
    const isComment = element.matches(COMMENT_SELECTOR);
    if (!isComment && !getSettings().videoText) return;
    element.setAttribute(PARSED_ATTR, 'true');
    replaceEmotes(element);
    if (isComment) markEmoteOnly(element);
  }

  function parseNewText(root) {
    root.querySelectorAll(TEXT_SELECTOR).forEach((element) => {
      if (!element.hasAttribute(PARSED_ATTR)) parseText(element);
    });
  }

  // Makes the page match the settings after one of them was changed.
  function applySettings() {
    const { bigEmotes, videoText, livePreview } = getSettings();
    document.documentElement.toggleAttribute('data-fe-big', bigEmotes);
    document.querySelectorAll(VIDEO_TEXT_SELECTOR).forEach((element) => {
      if (videoText || element.matches(TITLE_SELECTOR)) {
        parseText(element);
      } else {
        element.querySelectorAll('.fe-img').forEach((img) => img.replaceWith(img.alt));
        element.removeAttribute(PARSED_ATTR);
      }
    });
    document.querySelectorAll(EDITORS_SELECTOR).forEach(updateLivePreview);
    if (!livePreview) emoteHighlight?.clear();
  }

  // ----------------------------------------------------------------- picker

  const FOOTER_SELECTOR = 'ytd-commentbox #footer';
  const EDITOR_SELECTOR = '#contenteditable-root';
  const EDITORS_SELECTOR = `ytd-commentbox ${EDITOR_SELECTOR}`;
  const RECENT_NAME = 'Recently used';
  const FAVORITES_NAME = 'Favorites';
  const PICKER_ICON = 'https://static-cdn.jtvnw.net/emoticons/v2/521050/default/light/2.0'; // forsenE

  const CSS_TEXT = `
    html[data-fe-big] [${EMOTE_ONLY_ATTR}] .fe-img { height: 3em !important; }
    ytd-watch-metadata h1 [data-fe-hidden] { display: none !important; }
    ytd-watch-metadata h1 .fe-img { height: 1.3em !important; }
    ::highlight(fe-emotes) { background-color: rgba(145, 70, 255, .35); }

    .fe-button {
      flex: none; width: 40px; height: 40px; padding: 8px; border: 0; border-radius: 50%;
      background: none; cursor: pointer;
    }
    .fe-button img { display: block; width: 24px; height: 24px; object-fit: contain; }
    .fe-button:hover, .fe-button[aria-expanded="true"] { background: rgba(145, 70, 255, .3); }

    .fe-picker, .fe-suggest, .fe-live {
      --fe-bg: #fff; --fe-text: #0f0f0f; --fe-muted: #606060; --fe-line: rgba(0, 0, 0, .12);
      box-sizing: border-box; width: 100%; max-width: 560px; margin: 8px 0;
      border: 1px solid var(--fe-line); border-radius: 12px; overflow: hidden;
      background: var(--fe-bg); color: var(--fe-text); font: 14px Roboto, Arial, sans-serif;
    }
    html[dark] .fe-picker, html[dark] .fe-suggest, html[dark] .fe-live {
      --fe-bg: #212121; --fe-text: #f1f1f1; --fe-muted: #aaa; --fe-line: rgba(255, 255, 255, .15);
    }
    .fe-picker [hidden] { display: none !important; }
    .fe-picker button { font: inherit; color: inherit; cursor: pointer; }
    .fe-picker :focus-visible, .fe-button:focus-visible { outline: 2px solid #9146ff; outline-offset: -2px; }

    .fe-top { display: flex; gap: 8px; padding: 8px; }
    .fe-search {
      box-sizing: border-box; flex: 1; min-width: 0; padding: 8px 12px;
      border: 1px solid var(--fe-line); border-radius: 8px;
      background: transparent; color: inherit; font: inherit;
    }
    .fe-cog { flex: none; width: 36px; border: 0; border-radius: 8px; background: none; font-size: 18px !important; }
    .fe-cog:hover, .fe-cog[aria-expanded="true"] { background: rgba(145, 70, 255, .3); }
    .fe-settings { max-height: 370px; padding: 0 16px 12px; overflow-y: auto; border-top: 1px solid var(--fe-line); }
    .fe-settings h4 { margin: 14px 0 4px; font-size: 14px; font-weight: 700; }
    .fe-note { color: var(--fe-muted); font-size: 12px; line-height: 16px; }
    .fe-settings h4 + .fe-note { margin-bottom: 4px; }
    .fe-settings label { display: flex; align-items: flex-start; gap: 10px; padding: 5px 0; cursor: pointer; }
    .fe-settings input { flex: none; width: 16px; height: 16px; margin: 1px 0 0; accent-color: #9146ff; cursor: pointer; }
    .fe-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 8px 8px; }
    .fe-tabs button {
      padding: 4px 10px; border: 1px solid var(--fe-line); border-radius: 8px;
      background: none; font-size: 12px;
    }
    .fe-tabs button:hover { background: rgba(145, 70, 255, .3); }

    .fe-list {
      position: relative; height: 280px; overflow-y: auto; overscroll-behavior: contain; overflow-anchor: none;
      border-top: 1px solid var(--fe-line);
    }
    /* Skips the layout of categories that are scrolled out of view. */
    .fe-section { content-visibility: auto; }
    .fe-heading {
      position: sticky; top: 0; z-index: 1; padding: 8px;
      background: var(--fe-bg); color: var(--fe-muted); font-size: 12px; font-weight: 500; line-height: 14px;
    }
    .fe-clear { float: right; padding: 0 4px; border: 0; background: none; text-decoration: underline; }
    .fe-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(44px, 1fr)); padding: 0 4px 8px; }
    .fe-emote { position: relative; height: 44px; padding: 6px; border: 0; border-radius: 8px; background: none; }
    .fe-emote:hover, .fe-emote:focus-visible { background: rgba(145, 70, 255, .3); }
    .fe-emote img { display: block; width: 100%; height: 32px; object-fit: contain; }
    .fe-emote[data-favorite]::after {
      content: '\\2605'; position: absolute; top: 1px; right: 3px;
      color: #ffc83d; font-size: 12px; line-height: 12px; text-shadow: 0 0 2px #000, 0 0 2px #000;
    }
    .fe-message { padding: 24px; color: var(--fe-muted); text-align: center; }

    .fe-preview {
      display: flex; align-items: center; gap: 12px; height: 48px; padding: 0 12px;
      border-top: 1px solid var(--fe-line); font-weight: 500;
    }
    .fe-preview img { max-width: 96px; height: 36px; object-fit: contain; }

    .fe-tip { margin-left: auto; color: var(--fe-muted); font-size: 11px; font-weight: 400; }

    .fe-live { padding: 8px 12px 10px; }
    .fe-live-label { margin-bottom: 4px; color: var(--fe-muted); font-size: 11px; }
    .fe-live-text {
      max-height: 200px; overflow-y: auto; line-height: 20px; white-space: pre-wrap; overflow-wrap: anywhere;
    }
    .fe-live-text * { pointer-events: none; }
    .fe-live-text img { max-width: 100%; pointer-events: auto; }
    .fe-live-text img:not(.fe-img) { height: 1.5em; width: auto; vertical-align: middle; }

    .fe-matches { position: relative; display: flex; gap: 4px; padding: 6px; overflow-x: auto; scrollbar-width: thin; }
    .fe-match {
      flex: none; min-width: 56px; padding: 6px 8px; border: 0; border-radius: 8px;
      background: none; color: inherit; font: inherit; font-size: 11px; text-align: center; cursor: pointer;
    }
    .fe-match img { display: block; height: 28px; min-width: 28px; margin: 0 auto 4px; object-fit: contain; }
    .fe-match:hover { background: rgba(145, 70, 255, .15); }
    .fe-match[aria-current="true"] { background: rgba(145, 70, 255, .35); }
    .fe-hint { padding: 0 12px 6px; color: var(--fe-muted); font-size: 11px; }
  `;

  function el(tag, props = {}, children = []) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  // Loads images only once they scroll into view. The browser's own lazy loading
  // starts far too early for this: it fetched hundreds of emotes at once.
  function createLazyLoader(root) {
    const load = (img) => {
      observer.unobserve(img);
      img.src = img.dataset.src;
    };
    const observer = new IntersectionObserver(
      (entries) => entries.filter((entry) => entry.isIntersecting).forEach(({ target }) => load(target)),
      { root, rootMargin: '100px' }
    );
    const createImage = (url) => {
      const img = el('img', { alt: '', decoding: 'async', referrerPolicy: 'no-referrer' });
      img.dataset.src = url;
      observer.observe(img);
      return img;
    };
    return { createImage, load };
  }

  // The comment's text up to the caret. YouTube puts each new line in its own
  // <div>, which Range.toString() would glue onto the previous line.
  function textBeforeCaret(editor) {
    const selection = document.getSelection();
    if (!selection.rangeCount || !editor.contains(selection.focusNode)) return '';
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.setEnd(selection.focusNode, selection.focusOffset);

    let text = '';
    const walker = document.createTreeWalker(range.cloneContents(), NodeFilter.SHOW_ALL);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === Node.TEXT_NODE) text += node.data;
      else if (/^(DIV|P|BR)$/.test(node.nodeName)) text += '\n';
    }
    return text;
  }

  // Typing in the picker's search box moves the caret out of the comment, so
  // remember where it was.
  let lastCaret = null;
  document.addEventListener('selectionchange', () => {
    const selection = document.getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const node = range.startContainer;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (element?.closest(EDITORS_SELECTOR)) lastCaret = range.cloneRange();
  });

  function insertIntoComment(editor, code) {
    const caret = lastCaret && editor.contains(lastCaret.startContainer) ? lastCaret : null;
    editor.focus();

    const range = caret ?? document.createRange();
    if (!caret) {
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    // An emote stuck to another word doesn't render, so make sure there is a
    // space before it. An opening bracket is fine.
    const space = /[^\s([]$/.test(textBeforeCaret(editor)) ? ' ' : '';

    // Goes through the normal typing path, so undo works and YouTube notices.
    document.execCommand('insertText', false, `${space}${code} `);
    // Don't wait for `selectionchange`: a quick second click may come first.
    lastCaret = selection.getRangeAt(0).cloneRange();
  }

  function addRecent(code) {
    const others = GM_getValue(RECENT_KEY, []).filter((other) => other !== code);
    GM_setValue(RECENT_KEY, [code, ...others].slice(0, RECENT_LIMIT));
  }

  function removeRecent(code) {
    GM_setValue(RECENT_KEY, GM_getValue(RECENT_KEY, []).filter((other) => other !== code));
  }

  // Adds the emote to the favorites, or removes it if it already is one.
  function toggleFavorite(code) {
    const favorites = GM_getValue(FAVORITES_KEY, []);
    const others = favorites.filter((other) => other !== code);
    GM_setValue(FAVORITES_KEY, others.length < favorites.length ? others : [...others, code]);
  }

  // The user's own rows, which are shown above the emote sets.
  function personalCategories() {
    const enabled = enabledCodes();
    const load = (name, key) => {
      const codes = GM_getValue(key, []).filter((code) => enabled.has(code));
      return { name, emotes: new Map(codes.map((code) => [code, emotes.get(code)])) };
    };
    return [load(FAVORITES_NAME, FAVORITES_KEY), load(RECENT_NAME, RECENT_KEY)].filter(
      (category) => category.emotes.size
    );
  }

  function createSettingsContent() {
    const settings = getSettings();
    const note = (text) => el('div', { className: 'fe-note', textContent: text });
    const option = (label, noteText, checked, onChange) => {
      const input = el('input', { type: 'checkbox', checked });
      input.addEventListener('change', () => onChange(input.checked));
      return el('label', {}, [input, el('div', {}, noteText ? [label, note(noteText)] : [label])]);
    };
    const toggle = (key, label, noteText) =>
      option(label, noteText, settings[key], (on) => {
        changeSetting(key, on);
        applySettings();
      });
    const setToggles = categories.map(({ name, emotes: { size } }) =>
      option(`${name} (${size})`, '', !settings.disabledSets.includes(name), (on) => {
        const others = getSettings().disabledSets.filter((other) => other !== name);
        changeSetting('disabledSets', on ? others : [...others, name]);
      })
    );
    return [
      el('h4', { textContent: 'Emotes' }),
      note('Turn sets on or off in the picker and Tab autocomplete. Emotes in several sets are listed once.'),
      ...setToggles,
      el('h4', { textContent: 'Commenting' }),
      toggle('autocomplete', 'Tab autocomplete', 'Type part of an emote name, then press Tab.'),
      toggle('livePreview', 'Live preview', 'See your emotes while you type.'),
      toggle('closeOnOutsideClick', 'Close picker on outside click'),
      el('h4', { textContent: 'Display' }),
      toggle('bigEmotes', 'Larger emotes in emote-only comments'),
      toggle('videoText', 'Emotes in titles and descriptions'),
    ];
  }

  // There is one picker for the whole page. It is built once and then moved to
  // whichever comment box it is opened in.
  function createPicker({ onPick, onEscape }) {
    const search = el('input', {
      className: 'fe-search',
      type: 'text',
      placeholder: 'Search emotes',
      autocomplete: 'off',
    });
    search.setAttribute('aria-label', 'Search emotes');
    const cog = el('button', { type: 'button', className: 'fe-cog', title: 'Settings', textContent: '\u2699\uFE0E' });
    cog.setAttribute('aria-label', 'Settings');
    cog.setAttribute('aria-expanded', 'false');
    const tabs = el('div', { className: 'fe-tabs' });
    const list = el('div', { className: 'fe-list' });
    const previewImage = el('img', { alt: '', referrerPolicy: 'no-referrer' });
    const previewName = el('span');
    const previewTip = el('span', { className: 'fe-tip' });
    const preview = el('div', { className: 'fe-preview' }, [previewImage, previewName, previewTip]);
    const browser = el('div', {}, [tabs, list, preview]);
    const settings = el('div', { className: 'fe-settings', hidden: true });
    const message = el('div', { className: 'fe-message' });
    const { createImage, load } = createLazyLoader(list);
    let sections = [];
    let builtFrom = ''; // the emotes and settings the categories were built from

    function resetPreview() {
      previewImage.hidden = true;
      previewTip.hidden = true;
      previewName.textContent = 'Hover over an emote to see its name';
    }

    function createSection({ name, emotes: categoryEmotes }) {
      const buttons = [...categoryEmotes].map(([code, url]) => {
        const button = el('button', { type: 'button', className: 'fe-emote', title: code }, [
          createImage(url),
        ]);
        button.setAttribute('aria-label', code);
        button.dataset.code = code;
        return button;
      });
      const title = el('span', { textContent: `${name} (${buttons.length})` });
      const heading = el('div', { className: 'fe-heading' }, [title]);
      const section = el('div', { className: 'fe-section' }, [heading, el('div', { className: 'fe-grid' }, buttons)]);
      const tab = el('button', { type: 'button', textContent: name });
      tab.addEventListener('click', () => {
        search.value = '';
        filter();
        list.scrollTop = section.offsetTop;
      });
      const isPersonal = name === FAVORITES_NAME || name === RECENT_NAME;
      const result = { name, isPersonal, section, buttons, tab };
      if (name === RECENT_NAME) addRecentControls(result, title, heading);
      return result;
    }

    function addRecentControls(recent, title, heading) {
      const { section, buttons, tab } = recent;
      const removeSection = () => {
        sections = sections.filter((other) => other !== recent);
        section.remove();
        tab.remove();
        resetPreview();
      };
      const clear = el('button', { type: 'button', className: 'fe-clear', textContent: 'Clear' });
      clear.addEventListener('click', () => {
        GM_setValue(RECENT_KEY, []);
        removeSection();
      });
      heading.append(clear);

      section.addEventListener('contextmenu', (event) => {
        const button = event.target.closest('.fe-emote');
        if (!button || event.ctrlKey) return; // Ctrl+right-click is for favorites
        event.preventDefault();
        removeRecent(button.dataset.code);
        button.remove();
        buttons.splice(buttons.indexOf(button), 1);
        title.textContent = `${RECENT_NAME} (${buttons.length})`;
        resetPreview();
        if (!buttons.length) removeSection();
      });
    }

    // Sets the exact height of each category. The browser only guesses it while
    // the layout is skipped, and the category buttons would scroll to the wrong
    // place. It matches the CSS: 44px per row of emotes, 38px for the rest.
    function updateHeights() {
      const columns = Math.floor((list.clientWidth - 8) / 44);
      const perRow = columns > 0 ? columns : 12; // 12 if it isn't on the page yet
      for (const { section, buttons } of sections) {
        const rows = Math.ceil(buttons.filter((button) => !button.hidden).length / perRow);
        section.style.height = `${38 + rows * 44}px`;
      }
    }

    new ResizeObserver(updateHeights).observe(list);

    // Rebuilds the user's own rows and puts them above the emote sets.
    function updatePersonal(names) {
      const isOutdated = ({ name }) => names.includes(name);
      sections.filter(isOutdated).forEach(({ section, tab }) => {
        section.remove();
        tab.remove();
      });
      const kept = sections.filter((section) => !isOutdated(section));
      const rows = personalCategories().filter(isOutdated).map(createSection);
      sections = [...rows, ...kept];
      tabs.prepend(...rows.map(({ tab }) => tab));
      list.prepend(...rows.map(({ section }) => section));
      rows.forEach(({ section }) => (section.hidden = search.value.trim() !== ''));
      updateHeights();

      const favorites = new Set(GM_getValue(FAVORITES_KEY, []));
      for (const button of sections.flatMap(({ buttons }) => buttons)) {
        button.toggleAttribute('data-favorite', favorites.has(button.dataset.code));
      }
    }

    // Brings the picker up to date. The recent row is only redone here and not on
    // every click, because that would move emotes around under the mouse.
    function refresh() {
      const from = JSON.stringify([emotesVersion, getSettings().disabledSets]);
      if (from !== builtFrom) {
        sections = enabledCategories().map(createSection);
        tabs.replaceChildren(...sections.map(({ tab }) => tab));
        list.replaceChildren(message, ...sections.map(({ section }) => section));
        builtFrom = from;
      }
      updatePersonal([FAVORITES_NAME, RECENT_NAME]);
      resetPreview();
      filter();
    }

    // Loads the emotes that are visible right after opening.
    function preload() {
      const first = sections.flatMap(({ buttons }) => buttons).slice(0, 72);
      first.forEach((button) => load(button.firstChild));
    }

    function filter() {
      const query = search.value.trim().toLowerCase();
      let found = false;
      for (const { isPersonal, section, buttons } of sections) {
        if (isPersonal) {
          section.hidden = query !== ''; // its emotes are also in the other categories
          continue;
        }
        let visible = false;
        for (const button of buttons) {
          button.hidden = !button.dataset.code.toLowerCase().includes(query);
          visible ||= !button.hidden;
        }
        section.hidden = !visible;
        found ||= visible;
      }
      if (sections.length) message.textContent = 'No emotes found';
      else if (categories.length) message.textContent = 'All emote sets are turned off in the settings.';
      else message.textContent = 'Emotes are still loading. Close this and try again in a moment.';
      message.hidden = found;
      updateHeights();
      list.scrollTop = 0;
    }

    function showSettings(show) {
      if (settings.hidden === !show) return;
      if (show) settings.replaceChildren(...createSettingsContent());
      settings.hidden = !show;
      browser.hidden = show;
      cog.setAttribute('aria-expanded', String(show));
      if (!show) refresh();
    }
    cog.addEventListener('click', () => showSettings(settings.hidden));
    search.addEventListener('input', () => {
      showSettings(false);
      filter();
    });

    const showPreview = (event) => {
      const button = event.target.closest('.fe-emote');
      if (!button) return;
      previewImage.src = button.firstChild.dataset.src;
      previewImage.hidden = false;
      previewName.textContent = button.dataset.code;
      const favoriteTip = `Ctrl+right-click: ${'favorite' in button.dataset ? 'remove favorite' : 'add favorite'}`;
      const recent = sections.find(({ name }) => name === RECENT_NAME);
      const isRecent = recent?.buttons.includes(button);
      previewTip.textContent = isRecent ? `Right-click: remove · ${favoriteTip}` : favoriteTip;
      previewTip.hidden = false;
    };
    // A normal right-click still opens the browser's menu.
    list.addEventListener('contextmenu', (event) => {
      const button = event.target.closest('.fe-emote');
      if (!button || !event.ctrlKey) return;
      event.preventDefault();
      const { code } = button.dataset;
      const top = button.getBoundingClientRect().top;
      toggleFavorite(code);
      updatePersonal([FAVORITES_NAME]);
      if (button.isConnected) {
        // Keep the emotes still under the mouse when the row above them grows.
        list.scrollTop += button.getBoundingClientRect().top - top;
      }
      previewTip.textContent = GM_getValue(FAVORITES_KEY, []).includes(code)
        ? 'Added to favorites'
        : 'Removed from favorites';
    });
    list.addEventListener('mouseover', showPreview);
    list.addEventListener('focusin', showPreview);
    list.addEventListener('click', (event) => {
      const button = event.target.closest('.fe-emote');
      if (button) onPick(button.dataset.code);
    });
    refresh();

    const top = el('div', { className: 'fe-top' }, [search, cog]);
    const element = el('div', { className: 'fe-picker' }, [top, browser, settings]);
    // Keep focus in the comment when clicking anything but the search box.
    element.addEventListener('mousedown', (event) => {
      if (event.target !== search) event.preventDefault();
    });
    // Stop keys typed in the picker from reaching YouTube's shortcuts.
    element.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') onEscape();
    });

    // Gets the picker ready to be shown again, starting from the emotes.
    function reset() {
      search.value = '';
      if (settings.hidden) refresh();
      else showSettings(false);
    }
    return { element, reset, preload };
  }

  let picker = null;
  let pickerHost = null; // the { commentBox, button } it is open in

  function buildPicker() {
    picker ??= createPicker({
      onPick: (code) => {
        const editor = pickerHost?.commentBox.querySelector(EDITOR_SELECTOR);
        if (!editor) return;
        insertIntoComment(editor, code);
        addRecent(code);
      },
      onEscape: () => {
        const { button } = pickerHost;
        closePicker();
        button.focus();
      },
    });
    return picker;
  }

  function closePicker() {
    if (!pickerHost) return;
    picker.element.remove();
    pickerHost.button.setAttribute('aria-expanded', 'false');
    pickerHost = null;
  }

  function openPicker(commentBox, button) {
    closePicker();
    buildPicker().reset();
    commentBox.querySelector('#footer').after(picker.element);
    pickerHost = { commentBox, button };
    button.setAttribute('aria-expanded', 'true');
  }

  // Builds the picker while the browser has nothing else to do, so it opens
  // right away. This waits for a comment box, as most page visits never use one.
  function preparePicker() {
    const whenIdle = window.requestIdleCallback ?? ((callback) => setTimeout(callback, 500));
    whenIdle(() => {
      if (!picker && emotes.size) buildPicker().preload();
    });
  }

  // YouTube's comment box spans the whole column, so the empty space around the
  // picker is part of it. Only clicks on these parts keep the picker open.
  const KEEP_OPEN_SELECTOR = `.fe-picker, .fe-button, .fe-suggest, .fe-live, #creation-box, ${EDITOR_SELECTOR}`;

  // Capture phase, because YouTube stops many clicks from bubbling.
  document.addEventListener(
    'click',
    (event) => {
      if (!pickerHost || !getSettings().closeOnOutsideClick) return;
      const part = event.target.closest?.(KEEP_OPEN_SELECTOR);
      if (!part || !pickerHost.commentBox.contains(part)) closePicker();
    },
    true
  );

  function addPickerButton(footer) {
    if (footer.querySelector('.fe-button')) return;
    const commentBox = footer.closest('ytd-commentbox');
    const isOpen = () => pickerHost?.commentBox === commentBox;

    const button = el('button', { type: 'button', className: 'fe-button', title: 'Forsen emotes' }, [
      el('img', { src: PICKER_ICON, alt: '', referrerPolicy: 'no-referrer' }),
    ]);
    button.setAttribute('aria-label', 'Forsen emotes');
    button.setAttribute('aria-expanded', 'false');

    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => (isOpen() ? closePicker() : openPicker(commentBox, button)));
    // Posting or cancelling the comment also closes the picker. This listens in
    // the capture phase because YouTube's buttons stop the click from bubbling.
    footer.querySelector('#buttons')?.addEventListener('click', () => isOpen() && closePicker(), true);

    const emojiButton = footer.querySelector('#emoji-button');
    if (emojiButton) emojiButton.after(button);
    else footer.prepend(button);
    preparePicker();
  }

  // ----------------------------------------------------------- live preview

  // Colours the emote names in the comment box. This only changes how the text
  // is painted, so what gets posted is untouched. Older browsers don't have it.
  const emoteHighlight =
    typeof Highlight === 'function' && CSS.highlights ? new Highlight() : null;
  if (emoteHighlight) CSS.highlights.set('fe-emotes', emoteHighlight);

  function highlightEmotes(editor) {
    if (!emoteHighlight) return;
    for (const range of [...emoteHighlight]) {
      const node = range.startContainer;
      if (!node.isConnected || editor.contains(node)) emoteHighlight.delete(range);
    }

    // Editing can split one word over several neighbouring text nodes.
    const runs = [];
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.previousSibling?.nodeType === Node.TEXT_NODE) runs.at(-1).push(node);
      else runs.push([node]);
    }
    for (const nodes of runs) {
      const find = (offset) => {
        let i = 0;
        while (offset > nodes[i].length) offset -= nodes[i++].length;
        return [nodes[i], offset];
      };
      let offset = 0;
      for (const { text, isEmote } of splitEmotes(nodes.map((node) => node.data).join(''))) {
        if (isEmote) {
          const range = document.createRange();
          range.setStart(...find(offset));
          range.setEnd(...find(offset + text.length));
          emoteHighlight.add(range);
        }
        offset += text.length;
      }
    }
  }

  function updateLivePreview(editor) {
    const commentBox = editor.closest('ytd-commentbox');
    const footer = commentBox?.querySelector('#footer');
    if (!footer) return;
    let box = commentBox.querySelector('.fe-live');

    let copy = null;
    if (getSettings().livePreview) {
      copy = editor.cloneNode(true);
      copy.normalize();
      replaceEmotes(copy);
      highlightEmotes(editor);
    }
    if (!copy?.querySelector('.fe-img')) {
      box?.remove();
      return;
    }
    if (!box) {
      box = el('div', { className: 'fe-live' }, [
        el('div', { className: 'fe-live-label', textContent: 'Preview' }),
        el('div', { className: 'fe-live-text' }),
      ]);
      footer.before(box);
    }
    box.lastChild.replaceChildren(...copy.childNodes);
    markEmoteOnly(box.lastChild);
  }

  // Redrawing hundreds of emotes on every key press makes typing lag, so long
  // emote spam is only redrawn once the typing pauses.
  const previewTimers = new WeakMap();
  function scheduleLivePreview(editor) {
    clearTimeout(previewTimers.get(editor));
    const shown = editor.closest('ytd-commentbox').querySelectorAll('.fe-live .fe-img').length;
    if (shown <= 40) updateLivePreview(editor);
    else previewTimers.set(editor, setTimeout(updateLivePreview, 300, editor));
  }

  // ----------------------------------------------------------- autocomplete

  // The completion being cycled through, or null:
  // { editor, matches, index, typed, inserted, before, strip }
  let completion = null;

  // Best matches first: same capitals, then any capitals, then codes that only
  // contain the word. Shorter codes come first within each group. Capitals are
  // ignored if the word has none, so "zul" finds ZULUL before zululDrums.
  function findMatches(word) {
    const lower = word.toLowerCase();
    const rank = (code) => {
      if (word !== lower && code.startsWith(word)) return 0;
      if (code.toLowerCase().startsWith(lower)) return 1;
      if (word.length >= 3 && code.toLowerCase().includes(lower)) return 2;
      return 3;
    };
    return [...enabledCodes()]
      .map((code) => ({ code, rank: rank(code) }))
      .filter((match) => match.rank < 3)
      .sort(
        (a, b) =>
          a.rank - b.rank || a.code.length - b.code.length || a.code.localeCompare(b.code)
      )
      .map((match) => match.code);
  }

  function replaceBeforeCaret(length, text) {
    const selection = document.getSelection();
    for (let i = 0; i < length; i++) selection.modify('extend', 'backward', 'character');
    document.execCommand('insertText', false, text);
  }

  function endCompletion() {
    if (!completion) return;
    const { editor, matches, index, strip } = completion;
    completion = null;
    strip.remove();
    // Only the emote that was kept counts as used, not those cycled past.
    if (editor.innerText.split(/\s+/).includes(matches[index])) addRecent(matches[index]);
  }

  function showMatch(index) {
    const { editor, matches, strip } = completion;
    const text = `${matches[index]} `;
    replaceBeforeCaret(completion.inserted.length, text);
    Object.assign(completion, { index, inserted: text, before: textBeforeCaret(editor) });

    const list = strip.firstChild;
    [...list.children].forEach((item, i) => item.setAttribute('aria-current', String(i === index)));
    const item = list.children[index];
    list.scrollLeft = item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2;
  }

  function startCompletion(editor) {
    if (!getSettings().autocomplete) return false;
    let typed = textBeforeCaret(editor).match(/\S+$/)?.[0];
    if (!typed || /^[@:]/.test(typed)) return false; // YouTube completes these itself
    let matches = findMatches(typed);
    if (!matches.length) {
      typed = typed.replace(/^[("'[*]+/, ''); // "(forsenL" completes to "(forsenLUL"
      if (typed) matches = findMatches(typed);
    }
    if (!matches.length || (matches.length === 1 && matches[0] === typed)) return false;

    const list = el('div', { className: 'fe-matches' });
    const { createImage } = createLazyLoader(list);
    const items = matches.map((code, i) => {
      const img = createImage(emotes.get(code));
      const item = el('button', { type: 'button', className: 'fe-match', tabIndex: -1 }, [img, code]);
      item.addEventListener('click', () => showMatch(i));
      return item;
    });
    list.append(...items);
    const strip = el('div', { className: 'fe-suggest' }, [
      list,
      el('div', { className: 'fe-hint', textContent: 'Tab: next · Shift+Tab: previous · Esc: undo' }),
    ]);
    strip.addEventListener('mousedown', (event) => event.preventDefault()); // keep the caret
    const commentBox = editor.closest('ytd-commentbox');
    (commentBox.querySelector('.fe-live') ?? commentBox.querySelector('#footer')).before(strip);

    completion = { editor, matches, index: 0, typed, inserted: typed, before: '', strip };
    // If the word is already an emote, go straight to the next one.
    showMatch(matches[0] === typed ? 1 : 0);
    return true;
  }

  function onEditorKeydown(event) {
    if (event.key === 'Enter') endCompletion(); // Ctrl+Enter posts and clears the comment
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const editor = event.target.closest?.(EDITORS_SELECTOR);
    if (!editor) return;
    if (completion && textBeforeCaret(editor) !== completion.before) endCompletion();

    let handled = false;
    if (event.key === 'Tab' && completion) {
      const { matches, index } = completion;
      // With nothing to cycle through, Tab goes back to moving the focus.
      if (matches.length > 1) {
        const step = event.shiftKey ? -1 : 1;
        showMatch((index + step + matches.length) % matches.length);
        handled = true;
      }
    } else if (event.key === 'Tab' && !event.shiftKey) {
      handled = startCompletion(editor);
    } else if (event.key === 'Escape' && completion) {
      replaceBeforeCaret(completion.inserted.length, completion.typed);
      endCompletion();
      handled = true;
    }
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  // Capture phase, so this runs before YouTube's own key handling.
  document.addEventListener('keydown', onEditorKeydown, true);
  // Typing, moving the caret or leaving the comment ends the cycle.
  document.addEventListener('selectionchange', () => {
    if (completion && textBeforeCaret(completion.editor) !== completion.before) endCompletion();
  });
  document.addEventListener('focusout', (event) => {
    if (completion && event.target === completion.editor) endCompletion();
  });

  // --------------------------------------------------------------- watching

  function scan(root) {
    parseNewText(root);
    root.querySelectorAll(FOOTER_SELECTOR).forEach(addPickerButton);
  }

  function onMutations(mutations) {
    const changed = new Set();
    const editors = new Set();
    for (const { target, addedNodes } of mutations) {
      // YouTube reuses comment elements, so text changing inside an already
      // parsed one means it needs parsing again. Our own edits also land
      // here once, find no emote text left, and stop.
      const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
      const text = element?.closest(TEXT_SELECTOR);
      if (text) {
        changed.add(text);
        continue;
      }
      const editor = element?.closest(EDITORS_SELECTOR);
      if (editor) {
        editors.add(editor);
        continue;
      }
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches(TEXT_SELECTOR)) changed.add(node);
        else if (node.matches(FOOTER_SELECTOR)) addPickerButton(node);
        else scan(node);
      }
    }
    changed.forEach(parseText);
    editors.forEach(scheduleLivePreview);
  }

  document.head.append(el('style', { textContent: CSS_TEXT }));
  loadCache();
  applySettings();
  scan(document);

  // Observing the root element survives YouTube's in-page navigation.
  new MutationObserver(onMutations).observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true,
  });

  document.addEventListener('yt-navigate-finish', () => {
    applySettings();
    scan(document);
    refreshIfExpired();
  });

  refreshIfExpired();
})();
