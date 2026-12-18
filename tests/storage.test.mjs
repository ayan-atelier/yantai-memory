import assert from 'node:assert/strict';
import test from 'node:test';
import C from '../src/modules/memory/core.js';
import { AUTO_ENABLE_OPT_IN, AUTO_ENABLE_OPT_OUT, TAG, createStorage } from '../src/modules/memory/storage.js';

function harness({ book = '', data = { entries: {} }, autoEnableNewChats = true, frequency = 3, messages = [], charWorld = '' } = {}) {
  const metadata = book ? { world_info: book } : {};
  const chat = {
    key: 'chat-key',
    id: 'chat-id',
    name: '测试角色',
    avatar: 'char.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'char.png', name: '测试角色', data: { extensions: { world: charWorld } } }],
      extensionSettings: {},
    },
    messages,
  };
  const worldBooks = new Map(book ? [[book, structuredClone(data)]] : []);
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') {
        return structuredClone(worldBooks.get(options?.body?.name) || data);
      }
      if (path === '/api/worldinfo/edit') {
        worldBooks.set(options.body.name, structuredClone(options.body.data));
        return { ok: true };
      }
      if (path === '/api/worldinfo/delete') {
        worldBooks.delete(options.body.name);
        return { ok: true };
      }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected request: ${path}`);
    },
  };
  const cacheBridge = { worldInfoCache: new Map() };
  const storage = createStorage(host, () => ({ autoEnableNewChats, frequency }), {
    context: () => chat,
    alive: () => true,
    cacheBridge,
  });
  return { chat, storage, worldBooks };
}

test('new chat stays auto-enabled across Round 0 -> Round 1 -> Round 2 -> Round 3 and coexists with character worldbook', async () => {
  const { chat, storage } = harness({ charWorld: '裴敬之｜全剧目设定集' });

  // Round 0 (greeting only)
  const r0 = await storage.load(chat);
  assert.equal(r0.state.enabled, true);
  assert.equal(r0.autoEnabled, true);
  assert.deepEqual(r0.charBooks, ['裴敬之｜全剧目设定集']);
  assert.equal(chat.metadata[AUTO_ENABLE_OPT_IN], true);

  // Round 1 completed (no worldbook created yet because frequency = 3!)
  chat.messages.push(
    { mes: '玩家第1句', is_user: true, name: 'User', is_system: false },
    { mes: '角色第1句', is_user: false, name: 'Char', is_system: false },
  );
  const r1 = await storage.load(chat);
  assert.equal(r1.state.enabled, true, 'Must remain enabled after Round 1!');

  // Round 2 completed
  chat.messages.push(
    { mes: '玩家第2句', is_user: true, name: 'User', is_system: false },
    { mes: '角色第2句', is_user: false, name: 'Char', is_system: false },
  );
  const r2 = await storage.load(chat);
  assert.equal(r2.state.enabled, true, 'Must remain enabled after Round 2!');

  // Even if opened fresh at Round 2 (e.g. plugin just enabled), <= max(frequency, 5) keeps it enabled!
  delete chat.metadata[AUTO_ENABLE_OPT_IN];
  const r2Fresh = await storage.load(chat);
  assert.equal(r2Fresh.state.enabled, true);

  // Opt-out persists cleanly in chat_metadata
  await storage.save(chat, { ...r2Fresh.state, enabled: false }, r2Fresh);
  const afterOptOut = await storage.load(chat);
  assert.equal(chat.metadata[AUTO_ENABLE_OPT_OUT], true);
  assert.equal(afterOptOut.state.enabled, false);
});

test('ancient unbound archive (> 5 rounds and never latched) is not silently opted in', async () => {
  const messages = [];
  for (let i = 1; i <= 8; i++) {
    messages.push(
      { mes: `用户第${i}句`, is_user: true, name: 'User', is_system: false },
      { mes: `角色第${i}句`, is_user: false, name: 'Char', is_system: false },
    );
  }
  const { chat, storage } = harness({ messages });
  const loaded = await storage.load(chat);
  assert.equal(loaded.state.enabled, false);
  assert.equal(loaded.autoEnabled, false);
});

test('a chat with an existing non-memory chat worldbook stays disabled until confirmed', async () => {
  const { chat, storage } = harness({ book: 'shared-book' });
  const loaded = await storage.load(chat);
  assert.equal(loaded.state.enabled, false);
  assert.equal(loaded.owned, false);
  await assert.rejects(storage.save(chat, { ...loaded.state, enabled: true }, loaded), /请先在记忆面板确认/);
});

test('stored states, fork copies, and global autoEnableNewChats=false behave deterministically', async () => {
  const state = C.emptyState('chat-key');
  state.enabled = true;
  const data = { entries: { 1: { uid: 1, content: JSON.stringify(state), extra: { [TAG]: { kind: 'state' } } } } };
  const owned = harness({ book: 'memory-book', data });
  const loaded = await owned.storage.load(owned.chat);
  assert.equal(loaded.owned, true);
  assert.equal(loaded.state.enabled, true);

  const forkState = { ...state, owner: 'other-chat' };
  const fork = harness({ book: 'memory-book', data: { entries: { 1: { uid: 1, content: JSON.stringify(forkState), extra: { [TAG]: { kind: 'state' } } } } } });
  const forkLoaded = await fork.storage.load(fork.chat);
  assert.equal(forkLoaded.fork, true);
  assert.equal(forkLoaded.state.enabled, false);

  const disabledGlobal = harness({ autoEnableNewChats: false });
  const disabledLoaded = await disabledGlobal.storage.load(disabledGlobal.chat);
  assert.equal(disabledLoaded.state.enabled, false);
});

test('toggling enabled ON/OFF on 0-round chat never creates empty worldbook until first summary or note', async () => {
  const { chat, storage, worldBooks } = harness({ autoEnableNewChats: false });
  const r0 = await storage.load(chat);
  assert.equal(r0.state.enabled, false);
  assert.equal(worldBooks.size, 0);

  // Manually enabling on Round 0 only latches chat_metadata, zero worldbook files created!
  await storage.save(chat, { ...r0.state, enabled: true }, r0);
  assert.equal(worldBooks.size, 0, 'Must NOT create empty worldbook on Round 0 toggle!');
  assert.equal(chat.metadata[AUTO_ENABLE_OPT_IN], true);

  const r0Reloaded = await storage.load(chat);
  assert.equal(r0Reloaded.state.enabled, true);
  assert.equal(r0Reloaded.owned, false);

  // Pre-naming branch before Round 3 still keeps worldBooks empty
  chat.context.extensionSettings.jingdu_bookshelf = { aliases: {} };
  const preNamed = await storage.renameBranchAndBook(chat, '黑狼犬AU线');
  assert.equal(preNamed.renamedBook, false);
  assert.equal(preNamed.previewBook, '砚台记忆-测试角色-黑狼犬AU线');
  assert.equal(worldBooks.size, 0);

  // Once first batch (or note) is saved, worldbook is created with the named branch!
  const withNote = await storage.load(chat);
  await storage.save(chat, { ...withNote.state, note: '记住她在雪夜递了伞' }, withNote);
  assert.equal(worldBooks.has('砚台记忆-测试角色-黑狼犬AU线'), true);
  assert.equal(chat.metadata.world_info, '砚台记忆-测试角色-黑狼犬AU线');

  // Renaming existing bound memory worldbook migrates entries & cleans up old book
  const renamed = await storage.renameBranchAndBook(chat, '开场白3·雪夜');
  assert.equal(renamed.renamedBook, true);
  assert.equal(renamed.book, '砚台记忆-测试角色-开场白3·雪夜');
  assert.equal(chat.metadata.world_info, '砚台记忆-测试角色-开场白3·雪夜');
  assert.equal(worldBooks.has('砚台记忆-测试角色-开场白3·雪夜'), true);
  assert.equal(worldBooks.has('砚台记忆-测试角色-黑狼犬AU线'), false);
  assert.equal(
    chat.context.extensionSettings.jingdu_bookshelf.aliases[JSON.stringify(['char:char.png', 'chat-id'])],
    '开场白3·雪夜',
  );
});

test('v0.5.3 recovers full memory, avoids duplicate books, and injects lore even when TauriTavern strips entry.extra on restart', async () => {
  const metadata = {};
  let activeChat = {
    key: JSON.stringify(['char.png', 'chat-2026']),
    id: 'chat-2026',
    name: '周之逸',
    avatar: 'char.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'char.png', name: '周之逸', data: { extensions: { world: '' } } }],
      extensionSettings: {},
    },
    messages: [],
  };
  const worldBooks = new Map();
  const host = {
    context: () => activeChat.context,
    currentChat: () => activeChat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') {
        return structuredClone(worldBooks.get(options?.body?.name) || { entries: {} });
      }
      if (path === '/api/worldinfo/edit') {
        worldBooks.set(options.body.name, structuredClone(options.body.data));
        return { ok: true };
      }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected request: ${path}`);
    },
  };
  const cacheBridge = { worldInfoCache: new Map() };
  const storage = createStorage(
    host,
    () => ({ frequency: 3, autoEnableNewChats: true, historyRounds: 2, depth: 4 }),
    { context: () => activeChat, alive: () => true, cacheBridge },
  );

  // First organize & persist memory worldbook using genuine core batch schema
  const initial = await storage.load(activeChat);
  const delta = C.validateDelta({
    events: [{ round: 1, who: ['周之逸', '我'], summary: '两人摊牌并约定次日再谈', where: '公寓', when: '雨夜' }],
    summary: '两人雨夜摊牌并约定次日再谈，关系进入冷静期。',
    scene: { when: '雨夜', where: '公寓', who: ['周之逸', '我'], status: '分手后重逢' },
  }, C.emptyMemory(), [1]);
  const batch = C.makeBatch(delta, [{ signature: 'sig1' }], 0);
  const savedState = await storage.save(activeChat, {
    ...initial.state,
    enabled: true,
    history: [batch],
  }, initial);
  const bookName = activeChat.metadata.world_info;
  assert.ok(bookName.startsWith('砚台记忆-周之逸-'));

  // Simulate iOS TauriTavern cold restart stripping non-standard `entry.extra` from every worldbook entry
  const persisted = worldBooks.get(bookName);
  for (const entry of Object.values(persisted.entries)) {
    delete entry.extra;
  }
  cacheBridge.worldInfoCache.clear();
  storage.forget(activeChat.key);

  // Also test `.jsonl` suffix difference on chat id doesn't cause a false fork
  activeChat = {
    ...activeChat,
    id: `${activeChat.id}.jsonl`,
    key: JSON.stringify([activeChat.avatar, `${activeChat.id}.jsonl`]),
  };

  const recovered = await storage.load(activeChat);
  assert.equal(recovered.owned, true, '即使 entry.extra 被 TT 剥离，也应无损认回自有记忆书而非新建重复书');
  assert.equal(recovered.fork, false, '仅相差 .jsonl 后缀不应误判为分支副本');
  assert.equal(recovered.state.enabled, true, '重启后启用状态应保持开启而非回退暂停');
  assert.equal(recovered.state.history.length, 1, '已记轮数与历史记录应 100% 完整找回');
  assert.equal(recovered.state.revision, savedState.revision);

  // filterLore should still dynamically enable body entry and strip internal JSON state entry even without `extra`
  const loreEntries = Object.values(persisted.entries).map(e => structuredClone(e));
  const lores = { globalLore: [], characterLore: [], chatLore: loreEntries, personaLore: [] };
  storage.filterLore(lores);
  assert.equal(lores.chatLore.length, 1, 'filterLore 应剔除内部备份 JSON，仅放行剧情正文条目');
  assert.equal(lores.chatLore[0].disable, false, '剧情正文条目应被动态启用注入');
  assert.ok(lores.chatLore[0].content.includes('两人摊牌并约定次日再谈'));

  // Subsequent save updates in-place with zero duplicate entries and zero new worldbooks
  const nextSaved = await storage.save(activeChat, { ...recovered.state, note: '续写备注' }, recovered);
  assert.equal(worldBooks.size, 1, '续写更新绝不应产生第二本重复记忆书');
  assert.equal(Object.keys(worldBooks.get(bookName).entries).length, 2, '原位更新正文与备份，不重复叠加条目');
  assert.equal(nextSaved.note, '续写备注');
});
