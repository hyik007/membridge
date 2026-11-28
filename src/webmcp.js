(function (root) {
  'use strict';

  function buildWebMCPTools(engine, studio) {
    const { CATEGORY_ORDER, TARGETS, parseInput, formatForTarget, redactSecrets } = engine;
    const targetIds = Object.keys(TARGETS);

    return [
      {
        name: 'membridge_list',
        description:
          'List the currently active portable user memories in the MemBridge Web Studio (secrets redacted by default).',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            category: {
              type: 'string',
              enum: CATEGORY_ORDER,
              description: 'Optional category filter.',
            },
            redact: {
              type: 'boolean',
              description: 'Mask API keys, tokens, and emails (default true).',
            },
          },
        },
        execute: async (args = {}) => {
          const redact = args.redact !== false;
          const all = studio ? studio.getMemories() : [];
          const filtered = all
            .filter((m) => m && m.enabled !== false)
            .filter((m) => !args.category || m.category === args.category)
            .map((m) => ({
              id: m.id,
              category: m.category,
              text: redact ? redactSecrets(m.text) : m.text,
            }));
          return {
            content: [{ type: 'text', text: JSON.stringify({ count: filtered.length, memories: filtered }, null, 2) }],
          };
        },
      },
      {
        name: 'membridge_extract',
        description:
          'Extract and categorize portable memories from raw text, Markdown, or ChatGPT/Claude JSON exports, and optionally load or merge them into MemBridge Web Studio.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['text'],
          properties: {
            text: { type: 'string', description: 'Raw text, Markdown, or JSON chat export.' },
            merge: { type: 'boolean', description: 'Merge with existing memories instead of replacing (default true).' },
            redact: { type: 'boolean', description: 'Mask secrets in returned summary (default true).' },
          },
        },
        execute: async (args = {}) => {
          const text = String(args.text || '');
          const redact = args.redact !== false;
          const parsed = parseInput(text, 'webmcp-input.txt');
          if (studio && typeof studio.importText === 'function') {
            studio.importText(text, args.merge !== false);
          }
          const items = parsed.items.map((m) => ({
            category: m.category,
            text: redact ? redactSecrets(m.text) : m.text,
          }));
          return {
            content: [{ type: 'text', text: JSON.stringify({ format: parsed.format, count: items.length, items }, null, 2) }],
          };
        },
      },
      {
        name: 'membridge_format',
        description:
          'Format the current MemBridge Brain (or provided text) into a ready-to-paste memory pack for Claude, ChatGPT, Gemini, DeepSeek, Markdown, or JSON.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['target'],
          properties: {
            target: { type: 'string', enum: targetIds, description: 'Destination AI platform format.' },
            text: { type: 'string', description: 'Optional raw text to parse instead of using the current studio Brain.' },
            redact: { type: 'boolean', description: 'Mask API keys, tokens, and emails (default true).' },
          },
        },
        execute: async (args = {}) => {
          const target = targetIds.includes(args.target) ? args.target : 'claude';
          const redact = args.redact !== false;
          const memories =
            typeof args.text === 'string' && args.text.trim()
              ? parseInput(args.text, 'webmcp-input.txt').items
              : studio
              ? studio.getMemories()
              : [];
          const formatted = formatForTarget(memories, target, { redact });
          return {
            content: [{ type: 'text', text: formatted.output }],
          };
        },
      },
      {
        name: 'membridge_redact',
        description: 'Redact sensitive API keys, tokens, and email addresses from text locally.',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['text'],
          properties: {
            text: { type: 'string', description: 'Text to scan and redact.' },
          },
        },
        execute: async (args = {}) => {
          return {
            content: [{ type: 'text', text: redactSecrets(String(args.text || '')) }],
          };
        },
      },
    ];
  }

  function registerMemBridgeWebMCP(doc, engine, studio) {
    const modelContext = doc && doc.modelContext;
    if (!modelContext || typeof modelContext.registerTool !== 'function') {
      return { supported: false, registered: 0 };
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tools = buildWebMCPTools(engine, studio);

    const state = {
      supported: true,
      registered: tools.length,
      isReady: false,
      readyPromise: null,
      controller,
    };

    // Use Promise.allSettled() so one failed registration never prematurely resolves waitForToolsUntil()
    const readyPromise = Promise.allSettled(
      tools.map((tool) =>
        Promise.resolve().then(() =>
          modelContext.registerTool(tool, controller ? { signal: controller.signal } : undefined)
        )
      )
    ).then((results) => {
      state.isReady = true;
      if (doc && typeof doc.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        doc.dispatchEvent(new CustomEvent('membridge:webmcp-ready', { detail: { count: results.length } }));
      }
      return results;
    });

    state.readyPromise = readyPromise;

    if (typeof modelContext.waitForToolsUntil === 'function') {
      modelContext.waitForToolsUntil(readyPromise);
    }

    if (typeof root.addEventListener === 'function' && controller) {
      root.addEventListener('beforeunload', () => controller.abort(), { once: true });
    }

    const badge = doc.getElementById && doc.getElementById('webmcp-badge');
    if (badge) {
      badge.hidden = false;
    }

    return state;
  }

  const api = { buildWebMCPTools, registerMemBridgeWebMCP };
  root.MemBridgeWebMCP = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  // Auto-register in browser when document.modelContext is available
  if (typeof document !== 'undefined' && root.MemBridge) {
    registerMemBridgeWebMCP(document, root.MemBridge, root.MemBridgeStudio || null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
