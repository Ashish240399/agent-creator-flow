/*!
 * agentstudio widget for Agent Creator. No dependencies.
 *
 *   <script src="https://YOUR-APP/agentstudio.js" defer></script>
 *   <agentstudio-chatbot flow-id="FLOW_ID"></agentstudio-chatbot>
 *
 * or
 *
 *   <script src="https://YOUR-APP/agentstudio.js"></script>
 *   <script>AgentStudio.init({ flowId: "FLOW_ID", mode: "popup", theme: { primaryColor: "#4f46e5" } });</script>
 *
 * Options (attributes in kebab-case, or keys of the init object):
 *   flowId (required), apiHost (defaults to the host serving this script), apiKey (only for key-protected flows;
 *   a page cannot keep it secret, so prefer Allowed domains), mode ("popup" or "full"), theme { primaryColor,
 *   title, welcomeMessage, placeholder, colorScheme: "auto" | "light" | "dark", position: "right" | "left" },
 *   starterPrompts, overrideConfig, target (element or selector for full mode).
 */
(function () {
  "use strict";
  if (typeof window === "undefined" || window.AgentStudio) return;

  var currentScript = document.currentScript;
  var scriptHost = currentScript && currentScript.src ? new URL(currentScript.src, location.href).origin : location.origin;
  var TAG = "agentstudio-chatbot";
  var MAX_STORED_MESSAGES = 60;

  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }
  function storageSet(key, value) {
    try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, value); } catch (error) { /* storage blocked */ }
  }
  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === undefined || value === null || value === false) return;
        if (key === "text") node.textContent = value;
        else if (key === "class") node.className = value;
        else if (key.indexOf("on") === 0) node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value === true ? "" : String(value));
      });
    }
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }
  function validColor(value) {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : "";
  }

  var ICONS = {
    chat: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>',
    up: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.4 22H7V10l4-8a3 3 0 0 1 4 3.9Z"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 14V2"/><path d="M9 18.1 10 14H4.2a2 2 0 0 1-2-2.3l1.4-8A2 2 0 0 1 5.6 2H17v12l-4 8a3 3 0 0 1-4-3.9Z"/></svg>'
  };

  var STYLES = [
    ":host{--as-primary:#4f46e5;--as-on-primary:#fff;--as-bg:#fff;--as-surface:#f4f4f6;--as-text:#18181b;--as-muted:#6b6b76;--as-border:#e4e4e7;--as-danger:#b91c1c;--as-shadow:0 18px 50px rgba(15,15,30,.18);all:initial;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:var(--as-text);font-size:14px;line-height:1.5}",
    ":host([data-scheme=dark]){--as-bg:#18181b;--as-surface:#26262b;--as-text:#f4f4f5;--as-muted:#a1a1aa;--as-border:#3f3f46;--as-danger:#f87171;--as-shadow:0 18px 50px rgba(0,0,0,.5)}",
    "@media (prefers-color-scheme:dark){:host([data-scheme=auto]){--as-bg:#18181b;--as-surface:#26262b;--as-text:#f4f4f5;--as-muted:#a1a1aa;--as-border:#3f3f46;--as-danger:#f87171;--as-shadow:0 18px 50px rgba(0,0,0,.5)}}",
    ":host([mode=full]){display:block;height:100%;min-height:320px}",
    "*{box-sizing:border-box}",
    "button{font:inherit;cursor:pointer}button:disabled{cursor:not-allowed;opacity:.55}",
    "button:focus-visible,textarea:focus-visible{outline:2px solid var(--as-primary);outline-offset:2px}",
    ".launcher{position:fixed;bottom:20px;right:20px;z-index:2147483000;width:56px;height:56px;border-radius:50%;border:0;background:var(--as-primary);color:var(--as-on-primary);display:grid;place-items:center;box-shadow:var(--as-shadow);transition:transform .15s}",
    ".launcher:hover{transform:scale(1.05)}",
    ":host([data-position=left]) .launcher{right:auto;left:20px}",
    ".panel{display:flex;flex-direction:column;background:var(--as-bg);color:var(--as-text);overflow:hidden}",
    ".panel.popup{position:fixed;z-index:2147483001;bottom:88px;right:20px;width:min(390px,calc(100vw - 32px));height:min(620px,calc(100vh - 120px));border:1px solid var(--as-border);border-radius:16px;box-shadow:var(--as-shadow)}",
    ":host([data-position=left]) .panel.popup{right:auto;left:20px}",
    ".panel.full{height:100%;border:1px solid var(--as-border);border-radius:12px}",
    ".panel[hidden]{display:none}",
    "@media (max-width:480px){.panel.popup{inset:0;width:100%;height:100%;border-radius:0;border:0}}",
    ".header{display:flex;align-items:center;gap:8px;padding:12px 14px;background:var(--as-primary);color:var(--as-on-primary)}",
    ".title{flex:1;min-width:0;font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".icon-btn{display:grid;place-items:center;width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:inherit}",
    ".icon-btn:hover{background:rgba(255,255,255,.18)}",
    ".log{flex:1;overflow-y:auto;padding:16px 14px;display:flex;flex-direction:column;gap:12px}",
    ".welcome{color:var(--as-muted);font-size:13px;white-space:pre-wrap}",
    ".starters{display:grid;gap:8px}",
    ".starter{text-align:left;padding:9px 12px;border-radius:10px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-text);font-size:13px}",
    ".starter:hover{border-color:var(--as-primary)}",
    ".row{display:flex}.row.user{justify-content:flex-end}",
    ".bubble{max-width:85%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}",
    ".user .bubble{background:var(--as-primary);color:var(--as-on-primary);border-bottom-right-radius:4px}",
    ".bot .bubble{background:var(--as-surface);border-bottom-left-radius:4px}",
    ".bot .bubble.error{color:var(--as-danger)}",
    ".bot .bubble.stopped{color:var(--as-muted);font-style:italic}",
    ".meta{display:grid;gap:6px;max-width:85%;margin-top:6px}",
    ".sources{font-size:12px;color:var(--as-muted)}",
    ".feedback{display:flex;gap:4px}",
    ".fb{display:grid;place-items:center;width:26px;height:26px;border-radius:6px;border:1px solid transparent;background:transparent;color:var(--as-muted)}",
    ".fb:hover,.fb[aria-pressed=true]{border-color:var(--as-border);color:var(--as-text)}",
    ".action{display:grid;gap:8px;padding:10px;border:1px solid var(--as-border);border-radius:10px;background:var(--as-bg)}",
    ".action code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--as-muted);overflow-wrap:anywhere}",
    ".action textarea{width:100%;min-height:52px;resize:vertical;padding:8px;border-radius:8px;border:1px solid var(--as-border);background:var(--as-surface);color:var(--as-text);font:inherit;font-size:13px}",
    ".action .buttons{display:flex;gap:8px;flex-wrap:wrap}",
    ".btn{padding:7px 14px;border-radius:8px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-text);font-size:13px;font-weight:500}",
    ".btn.primary{background:var(--as-primary);border-color:var(--as-primary);color:var(--as-on-primary)}",
    ".answered{font-size:12px;color:var(--as-muted)}",
    ".typing{display:inline-flex;gap:4px}.typing i{width:6px;height:6px;border-radius:50%;background:var(--as-muted);animation:as-b 1s infinite ease-in-out}.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}",
    "@keyframes as-b{0%,80%,100%{opacity:.3;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}",
    "@media (prefers-reduced-motion:reduce){.typing i{animation:none}.launcher{transition:none}}",
    ".composer{display:flex;gap:8px;align-items:flex-end;padding:10px 12px;border-top:1px solid var(--as-border)}",
    ".composer textarea{flex:1;min-height:40px;max-height:140px;resize:none;padding:9px 11px;border-radius:10px;border:1px solid var(--as-border);background:var(--as-bg);color:var(--as-text);font:inherit;font-size:14px}",
    ".send{display:grid;place-items:center;width:40px;height:40px;border-radius:10px;border:0;background:var(--as-primary);color:var(--as-on-primary)}",
    ".notice{margin:auto;max-width:280px;text-align:center;color:var(--as-muted);font-size:13px}",
    ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}"
  ].join("\n");

  function readEvents(response, onEvent) {
    var reader = response.body.getReader();
    var decoder = new TextDecoder();
    var buffer = "";
    function consume(frame) {
      var event = "message";
      var data = [];
      frame.split("\n").forEach(function (line) {
        if (line.indexOf("event:") === 0) event = line.slice(6).trim();
        if (line.indexOf("data:") === 0) data.push(line.slice(5).trim());
      });
      if (!data.length) return;
      try { onEvent(event, JSON.parse(data.join("\n"))); } catch (error) { /* ignore a malformed frame */ }
    }
    function pump() {
      return reader.read().then(function (result) {
        buffer = (buffer + decoder.decode(result.value || new Uint8Array(), { stream: !result.done })).replace(/\r\n/g, "\n");
        var frames = buffer.split("\n\n");
        buffer = frames.pop() || "";
        frames.forEach(consume);
        if (result.done) { if (buffer.trim()) consume(buffer); return; }
        return pump();
      });
    }
    return pump();
  }

  class AgentStudioChatbot extends HTMLElement {}

  AgentStudioChatbot.prototype.connectedCallback = function () {
    if (this._ready) return;
    this._ready = true;
    var self = this;
    var options = this.config || {};
    var attr = function (name) { return self.getAttribute(name) || undefined; };
    var theme = options.theme || {};
    this.opts = {
      flowId: options.flowId || attr("flow-id"),
      apiHost: String(options.apiHost || attr("api-host") || scriptHost).replace(/\/+$/, ""),
      apiKey: options.apiKey || attr("api-key"),
      mode: (options.mode || attr("mode")) === "full" ? "full" : "popup",
      theme: {
        primaryColor: validColor(theme.primaryColor || attr("primary-color")),
        title: theme.title || attr("title"),
        welcomeMessage: theme.welcomeMessage || attr("welcome-message"),
        placeholder: theme.placeholder || attr("placeholder"),
        colorScheme: theme.colorScheme || attr("color-scheme") || "auto",
        position: theme.position || attr("position") || "right"
      },
      starterPrompts: Array.isArray(options.starterPrompts) ? options.starterPrompts : undefined,
      overrideConfig: options.overrideConfig,
      open: options.open === true || this.hasAttribute("open")
    };
    this.setAttribute("mode", this.opts.mode);
    this.setAttribute("data-scheme", ["light", "dark"].indexOf(this.opts.theme.colorScheme) >= 0 ? this.opts.theme.colorScheme : "auto");
    this.setAttribute("data-position", this.opts.theme.position === "left" ? "left" : "right");
    this.root = this.attachShadow({ mode: "open" });
    this.root.appendChild(el("style", { text: STYLES }));
    if (!this.opts.flowId) {
      this.root.appendChild(el("p", { class: "notice", text: "agentstudio: set flow-id to the ID of your flow." }));
      return;
    }
    this.storageKey = "agentstudio:" + this.opts.flowId;
    this.chatId = storageGet(this.storageKey + ":chatId") || uuid();
    storageSet(this.storageKey + ":chatId", this.chatId);
    this.messages = [];
    try { this.messages = JSON.parse(storageGet(this.storageKey + ":messages") || "[]").slice(-MAX_STORED_MESSAGES); } catch (error) { this.messages = []; }
    this.busy = false;
    this.settings = { title: "Chat", welcomeMessage: "", placeholder: "Type a message", starterPrompts: [], chatFeedback: false };
    this.build();
    this.loadSettings();
  };

  AgentStudioChatbot.prototype.disconnectedCallback = function () {
    if (this.controller) this.controller.abort();
  };

  AgentStudioChatbot.prototype.headers = function (json) {
    var headers = {};
    if (json) headers["Content-Type"] = "application/json";
    if (this.opts.apiKey) headers.Authorization = "Bearer " + this.opts.apiKey;
    return headers;
  };

  AgentStudioChatbot.prototype.url = function (path) {
    return this.opts.apiHost + path;
  };

  AgentStudioChatbot.prototype.loadSettings = function () {
    var self = this;
    fetch(this.url("/api/v1/public-chatbotConfig/" + encodeURIComponent(this.opts.flowId)), { headers: this.headers(false) })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          if (!response.ok) throw new Error(body.message || "This chat is not available.");
          return body;
        });
      })
      .then(function (body) {
        self.settings = {
          title: body.title || "Chat",
          welcomeMessage: body.welcomeMessage || "",
          placeholder: body.placeholder || "Type a message",
          starterPrompts: Array.isArray(body.starterPrompts) ? body.starterPrompts : [],
          chatFeedback: body.chatFeedback === true,
          primaryColor: validColor(body.primaryColor)
        };
        self.applyTheme();
        self.render();
      })
      .catch(function (error) {
        self.unavailable = error.message || "This chat is not available.";
        self.render();
      });
  };

  AgentStudioChatbot.prototype.applyTheme = function () {
    var color = this.opts.theme.primaryColor || this.settings.primaryColor;
    if (color) this.style.setProperty("--as-primary", color);
    this.titleNode.textContent = this.opts.theme.title || this.settings.title;
    this.input.placeholder = this.opts.theme.placeholder || this.settings.placeholder;
  };

  AgentStudioChatbot.prototype.build = function () {
    var self = this;
    var popup = this.opts.mode === "popup";
    this.titleNode = el("div", { class: "title", text: this.opts.theme.title || "Chat" });
    this.log = el("div", { class: "log", role: "log", "aria-live": "polite", "aria-label": "Conversation" });
    this.input = el("textarea", { rows: "1", "aria-label": "Message", maxlength: "20000", placeholder: "Type a message" });
    this.input.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); self.submit(); }
    });
    this.input.addEventListener("input", function () {
      self.input.style.height = "auto";
      self.input.style.height = Math.min(140, self.input.scrollHeight) + "px";
    });
    this.sendButton = el("button", { class: "send", type: "button", "aria-label": "Send message", onclick: function () { if (self.busy) self.stop(); else self.submit(); } });
    this.sendButton.innerHTML = ICONS.send;
    var reset = el("button", { class: "icon-btn", type: "button", title: "Start a new conversation", "aria-label": "Start a new conversation", onclick: function () { self.reset(); } });
    reset.innerHTML = ICONS.refresh;
    var header = el("div", { class: "header" }, [this.titleNode, reset]);
    if (popup) {
      var close = el("button", { class: "icon-btn", type: "button", "aria-label": "Close chat", onclick: function () { self.toggle(false); } });
      close.innerHTML = ICONS.close;
      header.appendChild(close);
    }
    this.panel = el("div", { class: "panel " + this.opts.mode, role: popup ? "dialog" : "region", "aria-label": "Chat" }, [
      header,
      this.log,
      el("div", { class: "composer" }, [this.input, this.sendButton])
    ]);
    if (popup) {
      this.launcher = el("button", { class: "launcher", type: "button", "aria-label": "Open chat", "aria-expanded": "false", onclick: function () { self.toggle(); } });
      this.launcher.innerHTML = ICONS.chat;
      this.root.appendChild(this.launcher);
      this.panel.hidden = !this.opts.open;
      if (this.opts.open) this.launcher.setAttribute("aria-expanded", "true");
      this.panel.addEventListener("keydown", function (event) { if (event.key === "Escape") self.toggle(false); });
    }
    this.root.appendChild(this.panel);
    this.render();
  };

  AgentStudioChatbot.prototype.toggle = function (open) {
    if (!this.launcher) return;
    var next = typeof open === "boolean" ? open : this.panel.hidden;
    this.panel.hidden = !next;
    this.launcher.setAttribute("aria-expanded", String(next));
    this.launcher.innerHTML = next ? ICONS.close : ICONS.chat;
    this.launcher.setAttribute("aria-label", next ? "Close chat" : "Open chat");
    if (next) { this.input.focus(); this.scrollDown(); } else this.launcher.focus();
  };

  AgentStudioChatbot.prototype.persist = function () {
    var saved = this.messages.slice(-MAX_STORED_MESSAGES).map(function (message) {
      var copy = Object.assign({}, message);
      delete copy.pending;
      return copy;
    });
    storageSet(this.storageKey + ":messages", JSON.stringify(saved));
  };

  AgentStudioChatbot.prototype.reset = function () {
    if (this.busy) this.stop();
    this.chatId = uuid();
    storageSet(this.storageKey + ":chatId", this.chatId);
    this.messages = [];
    this.persist();
    this.render();
    this.input.focus();
  };

  AgentStudioChatbot.prototype.scrollDown = function () {
    var log = this.log;
    window.requestAnimationFrame(function () { log.scrollTop = log.scrollHeight; });
  };

  AgentStudioChatbot.prototype.setBusy = function (busy) {
    this.busy = busy;
    this.sendButton.innerHTML = busy ? ICONS.stop : ICONS.send;
    this.sendButton.setAttribute("aria-label", busy ? "Stop" : "Send message");
  };

  AgentStudioChatbot.prototype.waitingAction = function () {
    var last = this.messages[this.messages.length - 1];
    return last && last.role === "bot" && last.action && !last.answered ? last : null;
  };

  AgentStudioChatbot.prototype.render = function () {
    var self = this;
    var log = this.log;
    log.textContent = "";
    if (this.unavailable) {
      log.appendChild(el("p", { class: "notice", role: "alert", text: this.unavailable }));
      this.input.disabled = true;
      this.sendButton.disabled = true;
      return;
    }
    this.input.disabled = false;
    this.sendButton.disabled = false;
    if (!this.messages.length) {
      var welcome = this.opts.theme.welcomeMessage || this.settings.welcomeMessage;
      if (welcome) log.appendChild(el("p", { class: "welcome", text: welcome }));
      var prompts = this.opts.starterPrompts || this.settings.starterPrompts;
      if (prompts.length) {
        log.appendChild(el("div", { class: "starters" }, prompts.slice(0, 10).map(function (prompt) {
          return el("button", { class: "starter", type: "button", text: prompt, onclick: function () { self.send(prompt); } });
        })));
      }
    }
    this.messages.forEach(function (message) { log.appendChild(self.renderMessage(message)); });
    this.scrollDown();
  };

  AgentStudioChatbot.prototype.renderMessage = function (message) {
    var self = this;
    var row = el("div", { class: "row " + (message.role === "user" ? "user" : "bot") });
    var column = el("div", { style: "display:grid;justify-items:" + (message.role === "user" ? "end" : "start") + ";min-width:0;width:100%" });
    var bubble = el("div", { class: "bubble" + (message.outcome ? " " + message.outcome : "") });
    if (message.pending && !message.text) {
      bubble.appendChild(el("span", { class: "typing", "aria-label": "Assistant is typing" }, [el("i"), el("i"), el("i")]));
    } else {
      bubble.textContent = message.text;
    }
    column.appendChild(bubble);
    if (message.role === "bot" && !message.pending) {
      var meta = el("div", { class: "meta" });
      if (message.sources && message.sources.length) {
        var names = [];
        message.sources.forEach(function (source) { if (names.indexOf(source.name) < 0) names.push(source.name); });
        meta.appendChild(el("div", { class: "sources", text: "Sources: " + names.join(", ") }));
      }
      if (message.action) meta.appendChild(this.renderAction(message));
      if (this.settings.chatFeedback && message.messageId && !message.outcome && !message.action) {
        var up = el("button", { class: "fb", type: "button", "aria-label": "Helpful", "aria-pressed": String(message.rating === "THUMBS_UP"), onclick: function () { self.rate(message, "THUMBS_UP"); } });
        up.innerHTML = ICONS.up;
        var down = el("button", { class: "fb", type: "button", "aria-label": "Not helpful", "aria-pressed": String(message.rating === "THUMBS_DOWN"), onclick: function () { self.rate(message, "THUMBS_DOWN"); } });
        down.innerHTML = ICONS.down;
        meta.appendChild(el("div", { class: "feedback" }, [up, down]));
      }
      if (meta.childNodes.length) column.appendChild(meta);
    }
    row.appendChild(column);
    return row;
  };

  AgentStudioChatbot.prototype.renderAction = function (message) {
    var self = this;
    var action = message.action;
    if (message.answered) return el("div", { class: "answered", text: "You chose " + message.answered + "." });
    var box = el("div", { class: "action", role: "group", "aria-label": "Your decision" });
    (action.toolCalls || []).forEach(function (call) {
      box.appendChild(el("code", { text: call.name + " " + JSON.stringify(call.args || {}) }));
    });
    var note = null;
    if (action.feedback) {
      note = el("textarea", { "aria-label": "Optional feedback", placeholder: "Optional feedback", maxlength: "4000" });
      box.appendChild(note);
    }
    box.appendChild(el("div", { class: "buttons" }, (action.buttons || []).map(function (button) {
      return el("button", {
        class: "btn" + (button.type === "proceed" ? " primary" : ""),
        type: "button",
        text: button.label,
        disabled: self.busy,
        onclick: function () { self.answer(message, button, note ? note.value : ""); }
      });
    })));
    return box;
  };

  AgentStudioChatbot.prototype.rate = function (message, rating) {
    var previous = message.rating;
    message.rating = rating;
    this.persist();
    this.render();
    var self = this;
    fetch(this.url("/api/v1/feedback?flowId=" + encodeURIComponent(this.opts.flowId)), {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify({ chatflowid: this.opts.flowId, chatId: this.chatId, messageId: message.messageId, rating: rating })
    }).then(function (response) { if (!response.ok) throw new Error(); }).catch(function () {
      message.rating = previous;
      self.persist();
      self.render();
    });
  };

  AgentStudioChatbot.prototype.submit = function () {
    var text = this.input.value.trim();
    if (!text || this.busy) return;
    this.input.value = "";
    this.input.style.height = "auto";
    this.send(text);
  };

  AgentStudioChatbot.prototype.send = function (question) {
    if (this.busy) return;
    if (this.waitingAction()) {
      this.messages.push({ role: "bot", text: "Please choose one of the options above first.", outcome: "stopped", local: true });
      this.render();
      return;
    }
    var body = { question: question, streaming: true, chatId: this.chatId };
    if (this.opts.overrideConfig) body.overrideConfig = this.opts.overrideConfig;
    this.stream(body, question);
  };

  AgentStudioChatbot.prototype.answer = function (message, button, feedback) {
    if (this.busy) return;
    var note = (feedback || "").trim();
    message.answered = button.label;
    this.stream({
      streaming: true,
      chatId: this.chatId,
      humanInput: { type: button.type, feedback: note || undefined, actionId: message.action.id }
    }, note ? button.label + ": " + note : button.label);
  };

  AgentStudioChatbot.prototype.stop = function () {
    if (this.controller) this.controller.abort();
    fetch(this.url("/api/v1/chatmessage/abort/" + encodeURIComponent(this.opts.flowId) + "/" + encodeURIComponent(this.chatId)), { method: "PUT", headers: this.headers(false) }).catch(function () {});
  };

  AgentStudioChatbot.prototype.stream = function (body, userText) {
    var self = this;
    this.messages = this.messages.filter(function (message) { return !message.local; });
    this.messages.push({ role: "user", text: userText });
    var reply = { role: "bot", text: "", pending: true };
    this.messages.push(reply);
    this.setBusy(true);
    this.render();
    var controller = new AbortController();
    this.controller = controller;
    var update = function () {
      var last = self.log.lastElementChild;
      if (last) self.log.replaceChild(self.renderMessage(reply), last);
      self.scrollDown();
    };

    fetch(this.url("/api/v1/prediction/" + encodeURIComponent(this.opts.flowId)), {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(body),
      signal: controller.signal
    }).then(function (response) {
      if (!response.ok || !response.body) {
        return response.json().catch(function () { return {}; }).then(function (result) {
          throw new Error(result.message || "The assistant could not answer.");
        });
      }
      return readEvents(response, function (event, data) {
        if (event === "token" && typeof data.token === "string") { reply.text += data.token; update(); }
        else if (event === "metadata" && data.chatMessageId) reply.messageId = data.chatMessageId;
        else if (event === "sourceDocuments" && Array.isArray(data)) reply.sources = data;
        else if (event === "action" && data && data.id) { reply.action = data; if (!reply.text) reply.text = data.message; }
        else if (event === "error" || event === "abort") { reply.text = reply.text || data.message || "Something went wrong."; reply.outcome = event === "abort" ? "stopped" : "error"; }
        else if (event === "end" && typeof data.text === "string" && !reply.text) reply.text = data.text;
      });
    }).catch(function (error) {
      if (controller.signal.aborted) { reply.text = reply.text || "Stopped."; reply.outcome = reply.outcome || "stopped"; }
      else { reply.text = reply.text || error.message || "The assistant could not answer."; reply.outcome = "error"; }
    }).then(function () {
      reply.pending = false;
      if (!reply.text) { reply.text = "No answer was returned."; reply.outcome = "error"; }
      self.controller = null;
      self.setBusy(false);
      self.persist();
      self.render();
    });
  };

  if (!window.customElements.get(TAG)) window.customElements.define(TAG, AgentStudioChatbot);

  var instances = [];
  window.AgentStudio = {
    version: "1.0.0",
    /** Adds a chatbot to the page and returns its element. */
    init: function (config) {
      if (!config || !config.flowId) throw new Error("AgentStudio.init needs a flowId");
      var node = document.createElement(TAG);
      node.config = config;
      var target = config.target ? (typeof config.target === "string" ? document.querySelector(config.target) : config.target) : null;
      if (config.mode === "full" && !target) throw new Error("AgentStudio.init in full mode needs a target element");
      (target || document.body).appendChild(node);
      instances.push(node);
      return node;
    },
    /** Removes every chatbot added with init. */
    destroy: function () {
      instances.splice(0).forEach(function (node) { node.remove(); });
    }
  };
})();
