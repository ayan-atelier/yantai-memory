import assert from 'node:assert/strict';
import test from 'node:test';
import C from '../src/modules/memory/core.js';
import { createMemory, CADENCE_PRESETS, detectCadencePreset } from '../src/modules/memory.js';

class MiniEl {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this._text = '';
    this._innerHTML = '';
    this.className = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.type = '';
    this.title = '';
    this.id = '';
    this.isConnected = true;
    const self = this;
    this.classList = {
      add(...cls) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cls.forEach(c => set.add(c));
        self.className = [...set].join(' ');
      },
      remove(...cls) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        cls.forEach(c => set.delete(c));
        self.className = [...set].join(' ');
      },
      toggle(c, force) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        const has = set.has(c);
        const next = force === undefined ? !has : Boolean(force);
        if (next) set.add(c); else set.delete(c);
        self.className = [...set].join(' ');
        return next;
      },
      contains(c) {
        return self.className.split(/\s+/).includes(c);
      },
    };
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map(c => c.textContent).join('');
  }
  set textContent(v) {
    this._text = String(v ?? '');
    this.children = [];
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = String(v ?? ''); }
  append(...items) {
    for (const item of items) {
      if (!item) continue;
      if (typeof item === 'string') {
        this._text += item;
      } else {
        item.parentNode = this;
        this.children.push(item);
      }
    }
  }
  replaceChildren(...items) {
    this.children = [];
    this._text = '';
    this.append(...items);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, extra = {}) {
    const list = this.listeners.get(type) || [];
    const ev = { type, currentTarget: this, target: this, preventDefault() {}, ...extra };
    return Promise.all(list.map(fn => fn(ev)));
  }
  focus() {}
  contains(node) {
    if (node === this) return true;
    return this.children.some(c => c.contains?.(node));
  }
  matches(sel) {
    if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
    if (sel.startsWith('[')) {
      const m = sel.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
      if (m) return m[2] === undefined ? this.attributes.has(m[1]) : this.attributes.get(m[1]) === m[2];
    }
    if (sel.includes(':not(')) {
      const [tag, neg] = sel.split(':not(');
      const negCls = neg.replace(/\)$/, '');
      return (!tag || this.tagName === tag.toUpperCase()) && !this.matches(negCls);
    }
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = el => {
      for (const ch of el.children) {
        if (ch.matches?.(sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

test('v0.5.0 UI renders all 4 tabs cleanly (Overview + Health Card + Pinned Facts, Story-Journal Archive, AI Editor Diff Preview, Settings Presets & Test Connection)', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: tag => new MiniEl(tag),
    getElementById: () => null,
    querySelectorAll: () => [],
  };

  try {
    assert.equal(detectCadencePreset(CADENCE_PRESETS[0].values), 'light');
    assert.equal(detectCadencePreset(CADENCE_PRESETS[1].values), 'balanced');
    assert.equal(detectCadencePreset(CADENCE_PRESETS[2].values), 'rich');
    assert.equal(detectCadencePreset({ frequency: 4, historyRounds: 6, chapterSpan: 24 }), 'custom');

    const rounds = C.roundsFrom([
      { mes: 'u1', is_user: true, name: '清砚' }, { mes: 'a1', is_user: false, name: '裴敬之' },
      { mes: 'u2', is_user: true, name: '清砚' }, { mes: 'a2', is_user: false, name: '裴敬之' },
      { mes: 'u3', is_user: true, name: '清砚' }, { mes: 'a3', is_user: false, name: '裴敬之' },
    ]);
    let state = { ...C.emptyState('ui-chat'), enabled: true, revision: 'rev-1' };
    state = C.updatePinnedFacts(state, [{ id: 'pin-1', text: '清砚对花生严重过敏' }]).state;
    const d1 = C.validateDelta({
      scene: { time: '冬夜', location: '澹园书房', present: ['裴敬之', '清砚'], secrets: ['暗格密信未拆'] },
      events: [
        { round: 1, description: '初入澹园。' },
        { round: 2, description: '书房奉茶。', item: { name: '青铜钥匙', reason: '交予清砚贴身收存' } },
        { round: 3, description: '雪夜约定三日后再见。' },
      ],
      chapterTitle: '初入澹园',
      chapterSummary: '冬夜初入澹园，裴敬之交付青铜钥匙并约定三日后再见。',
      threads: {
        upsert: [{ id: 't-1', kind: '约定', title: '三日后书房再见', content: '三日后戌时书房议事', status: '进行中' }],
        resolve: [],
      },
    }, C.materialize(state), [1, 2, 3], 'b1');
    state.history.push(C.makeBatch(d1, rounds, 0));

    const metadata = { world_info: '砚台记忆-裴敬之-测试' };
    const bookData = {
      entries: {
        0: { uid: 0, content: JSON.stringify(state), extra: { yantai_narrative_memory_v1: { kind: 'state', owner: 'ui-chat', revision: 'rev-1' } } },
      },
    };
    const chat = {
      key: 'ui-chat',
      id: '2026-12-14',
      name: '裴敬之',
      avatar: 'pei.png',
      characterId: 0,
      metadata,
      context: {
        chatMetadata: metadata,
        characters: [{ avatar: 'pei.png', name: '裴敬之', data: { extensions: { world: '裴敬之设定集' } } }],
        mainApi: 'openai',
        chatCompletionSettings: { chat_completion_source: 'custom' },
        getChatCompletionModel: () => 'gemini-2.5-flash',
        ChatCompletionService: { presetToGeneratePayload: async () => ({}) },
        updateWorldInfoList: async () => {},
      },
      messages: [
        { mes: '开场白', is_user: false, name: '裴敬之', is_system: false },
        { mes: 'u1', is_user: true, name: '清砚', is_system: false }, { mes: 'a1', is_user: false, name: '裴敬之', is_system: false },
        { mes: 'u2', is_user: true, name: '清砚', is_system: false }, { mes: 'a2', is_user: false, name: '裴敬之', is_system: false },
        { mes: 'u3', is_user: true, name: '清砚', is_system: false }, { mes: 'a3', is_user: false, name: '裴敬之', is_system: false },
      ],
    };

    const storeData = { memory: { v4ChapteredMigrated: true, apiMode: 'main', frequency: 3, historyRounds: 5, chapterSpan: 24, depth: 12 } };
    const store = {
      get: () => storeData,
      async updateModule(k, patch) { storeData[k] = { ...(storeData[k] || {}), ...patch }; },
    };
    const host = {
      context: () => chat.context,
      currentChat: () => chat,
      saveMetadata: async () => {},
      toast: () => {},
      download: () => {},
      on: () => () => {},
      async request(path, options) {
        if (path === '/api/worldinfo/get') return structuredClone(bookData);
        if (path === '/api/worldinfo/edit') {
          Object.assign(bookData, structuredClone(options.body.data));
          return { ok: true };
        }
        if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
        if (path === '/api/backends/chat-completions/generate') {
          const userMsg = options?.body?.messages?.at(-1)?.content || '';
          if (userMsg.includes('用户修改要求')) {
            return {
              choices: [{
                message: {
                  content: JSON.stringify({
                    reply: '已准备新增一条置顶铁律。',
                    pinnedFactUpdates: [{ op: 'add', text: '清砚习惯用左手写字' }],
                  }),
                },
              }],
            };
          }
          return { choices: [{ message: { content: 'OK' } }] };
        }
        throw new Error(`unexpected host.request: ${path}`);
      },
    };
    const ui = { confirm: async () => true };

    const mod = await createMemory({ host, store, ui });
    const root = new MiniEl('div');

    // Tab 1: Overview (Health Card + Pinned Facts)
    await mod.render(root);
    assert.match(root.textContent, /已记住前 3 轮 · 自动护航中/);
    assert.match(root.textContent, /置顶铁律/);
    assert.match(root.textContent, /清砚对花生严重过敏/);
    assert.match(root.textContent, /重整最近一批/);

    // Switch to Tab 2: Records (Story-Journal Cards, zero <table>!)
    const tabs = root.querySelectorAll('[role="tab"]');
    assert.equal(tabs.length, 4);
    await tabs[1].dispatch('click');
    assert.equal(root.querySelectorAll('table').length, 0, 'Archive must use story-journal cards instead of rigid HTML tables');
    assert.match(root.textContent, /澹园书房/);
    assert.match(root.textContent, /暗格密信未拆/);
    assert.match(root.textContent, /青铜钥匙/);
    assert.match(root.textContent, /三日后书房再见/);

    // Switch to Tab 3: Assistant (AI Editor -> generate diff preview -> check apply button label!)
    const tabs2 = root.querySelectorAll('[role="tab"]');
    await tabs2[2].dispatch('click');
    assert.match(root.textContent, /AI 记忆编辑助手/);
    const editArea = root.querySelectorAll('textarea')[0];
    editArea.value = '新增一条置顶铁律：清砚习惯用左手写字';
    await editArea.dispatch('input');
    const genBtn = root.querySelectorAll('button').find(b => b.textContent.includes('生成修改方案'));
    assert.ok(genBtn);
    await genBtn.dispatch('click');
    assert.match(root.textContent, /已准备新增一条置顶铁律/);
    assert.match(root.textContent, /清砚习惯用左手写字/);
    assert.match(root.textContent, /确认应用已选改动（1 \/ 1 项/);

    // Switch to Tab 4: Settings (Cadence Presets + One-Click Connection Test + Full Name SillyTavern 伴侣)
    const tabs3 = root.querySelectorAll('[role="tab"]');
    await tabs3[3].dispatch('click');
    assert.match(root.textContent, /省流轻量/);
    assert.match(root.textContent, /标准均衡/);
    assert.match(root.textContent, /细腻长线/);
    assert.match(root.textContent, /SillyTavern 伴侣/);
    assert.doesNotMatch(root.textContent, /ST伴侣/);

    const testBtn = root.querySelectorAll('button').find(b => b.textContent.includes('一键测试连接'));
    assert.ok(testBtn);
    await testBtn.dispatch('click');
    assert.match(root.textContent, /连接正常/);

    mod.destroy();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});
