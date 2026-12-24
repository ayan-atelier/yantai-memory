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

test('v0.5.5 ST 1.20.1 characterFilter migration never deadlocks save(), upgrades to array format, and protects genuine unsaved edits', async () => {
  const metadata = { world_info: '砚台记忆-宋仲庭-怀孕线' };
  const state = C.emptyState('chat-st120');
  state.enabled = true;
  state.revision = 'rev-old-1';
  const diskBook = {
    entries: {
      0: {
        uid: 0,
        comment: '砚台记忆 · 剧情正文（由砚台动态启用）',
        disable: true,
        content: '旧记忆正文',
        characterFilter: { isExclude: false, names: [], tags: [] },
        extra: { [TAG]: { owner: 'chat-st120', kind: 'body', version: '0.5.4', revision: 'rev-old-1' } },
      },
      1: {
        uid: 1,
        comment: '砚台记忆 · 内部备份（请保持关闭）',
        disable: true,
        content: JSON.stringify(state),
        characterFilter: { isExclude: false, names: [], tags: [] },
        extra: { [TAG]: { owner: 'chat-st120', kind: 'state', version: '0.5.4', revision: 'rev-old-1' } },
      },
      2: {
        uid: 2,
        comment: '玩家自定义条目',
        disable: false,
        content: '原设定内容',
        characterFilter: { isExclude: false, names: ['宋仲庭'], tags: [] },
      },
    },
  };
  const worldBooks = new Map([['砚台记忆-宋仲庭-怀孕线', structuredClone(diskBook)]]);

  // Simulate ST 1.20.1 worldInfoCache where migrateWorldInfoData already migrated legacy object characterFilter -> array!
  const migratedCacheBook = structuredClone(diskBook);
  migratedCacheBook.entries[0].characterFilter = [];
  migratedCacheBook.entries[1].characterFilter = [];
  migratedCacheBook.entries[2].characterFilter = [{ type: 'character', name: '宋仲庭', state: 'oneOf' }];

  const chat = {
    key: 'chat-st120',
    id: 'chat-st120',
    name: '宋仲庭',
    avatar: 'szt.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'szt.png', name: '宋仲庭', data: { extensions: { world: '' } } }],
      extensionSettings: {},
      loadWorldInfo: async () => structuredClone(migratedCacheBook),
    },
    messages: [],
  };

  let saveWorldInfoCalls = 0;
  let lastImmediateFlag = false;
  const cacheBridge = {
    worldInfoCache: new Map([['砚台记忆-宋仲庭-怀孕线', migratedCacheBook]]),
    newWorldInfoEntryDefinition: { characterFilter: { default: [], type: 'array' } },
    async saveWorldInfo(name, data, immediately) {
      saveWorldInfoCalls += 1;
      lastImmediateFlag = Boolean(immediately);
      worldBooks.set(name, structuredClone(data));
      this.worldInfoCache.set(name, structuredClone(data));
    },
  };
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') return structuredClone(worldBooks.get(options.body.name));
      throw new Error(`unexpected request: ${path}`);
    },
  };
  const storage = createStorage(host, () => ({ frequency: 3, autoEnableNewChats: true }), {
    context: () => chat,
    lightContext: () => chat,
    alive: () => true,
    cacheBridge,
  });

  const loaded = await storage.load(chat);
  const saved = await storage.save(chat, { ...loaded.state, note: 'ST 1.20.1 正常保存' }, loaded);
  assert.equal(saved.note, 'ST 1.20.1 正常保存');
  assert.equal(saveWorldInfoCalls, 1, '应走宿主 saveWorldInfo(..., true) 立即写盘并取消残留防抖迁移计时器');
  assert.equal(lastImmediateFlag, true);
  const persisted = worldBooks.get('砚台记忆-宋仲庭-怀孕线');
  assert.ok(Array.isArray(persisted.entries[0].characterFilter), 'ST 1.20.1 下应自动写出新版数组格式 characterFilter: []');
  assert.ok(Array.isArray(persisted.entries[1].characterFilter));

  // Genuine unsaved edit to a user entry in worldInfoCache MUST still be protected!
  const dirtyCached = structuredClone(persisted);
  dirtyCached.entries[2].content = '用户刚改但尚未保存的新设定';
  cacheBridge.worldInfoCache.set('砚台记忆-宋仲庭-怀孕线', dirtyCached);
  const loaded2 = await storage.load(chat);
  await assert.rejects(
    storage.save(chat, { ...loaded2.state, note: '不应覆盖未保存手改' }, loaded2),
    /世界书存在尚未保存的修改/,
  );
});

test('v0.5.5 heavy chats and mobile/TauriTavern skip megabyte /api/chats/get readback during save, opt-out, and rename', async () => {
  const metadata = {};
  const messages = [];
  for (let i = 1; i <= 30; i++) {
    messages.push(
      { mes: `玩家第${i}轮长剧情消息`, is_user: true, name: '清砚', is_system: false },
      { mes: `角色第${i}轮长剧情回复`, is_user: false, name: '宋仲庭', is_system: false },
    );
  }
  const chat = {
    key: 'chat-heavy-tt',
    id: 'chat-heavy-tt',
    name: '宋仲庭',
    avatar: 'szt.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'szt.png', name: '宋仲庭', data: { extensions: { world: '' } } }],
      extensionSettings: {},
    },
    messages,
  };
  const worldBooks = new Map();
  let chatsGetCalls = 0;
  let saveMetadataCalls = 0;
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => { saveMetadataCalls += 1; },
    async request(path, options) {
      if (path === '/api/chats/get') {
        chatsGetCalls += 1;
        throw new Error('Must NOT download full /api/chats/get on heavy chat or TT!');
      }
      if (path === '/api/worldinfo/get') return structuredClone(worldBooks.get(options?.body?.name) || { entries: {} });
      if (path === '/api/worldinfo/edit') {
        worldBooks.set(options.body.name, structuredClone(options.body.data));
        return { ok: true };
      }
      if (path === '/api/worldinfo/delete') {
        worldBooks.delete(options.body.name);
        return { ok: true };
      }
      throw new Error(`unexpected request: ${path}`);
    },
  };
  const cacheBridge = { worldInfoCache: new Map() };
  const storage = createStorage(host, () => ({ frequency: 3, autoEnableNewChats: true }), {
    context: () => chat,
    lightContext: () => chat,
    alive: () => true,
    cacheBridge,
  });

  const loaded = await storage.load(chat);
  await storage.save(chat, { ...loaded.state, enabled: true, note: '首次建书绑定' }, loaded);
  assert.equal(chatsGetCalls, 0, '长聊天首次建书绑定绝不应整包拉回 /api/chats/get');
  assert.ok(saveMetadataCalls >= 1);
  assert.ok(chat.metadata.world_info.startsWith('砚台记忆-宋仲庭-'));

  const renamed = await storage.renameBranchAndBook(chat, '重逢线');
  assert.equal(renamed.book, '砚台记忆-宋仲庭-重逢线');
  assert.equal(chatsGetCalls, 0, '长聊天改名同样不应整包拉回 /api/chats/get');
});

test('v0.5.6 filterLore injects active chat memory even if user also enabled it in Global World Info, while strictly blocking cross-chat leaks', async () => {
  const metadata = {};
  let activeChat = {
    key: JSON.stringify(['daoyuan.png', 'chat-daoyuan-1']),
    id: 'chat-daoyuan-1',
    name: '《道渊》v5.7.1',
    avatar: 'daoyuan.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'daoyuan.png', name: '《道渊》v5.7.1', data: { extensions: { world: '' } } }],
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
      if (path === '/api/worldinfo/get') return structuredClone(worldBooks.get(options?.body?.name) || { entries: {} });
      if (path === '/api/worldinfo/edit') {
        worldBooks.set(options.body.name, structuredClone(options.body.data));
        return { ok: true };
      }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected request: ${path}`);
    },
  };
  const cacheBridge = { worldInfoCache: new Map() };
  const storage = createStorage(host, () => ({ frequency: 3, autoEnableNewChats: true, historyRounds: 2, depth: 4 }), {
    context: () => activeChat,
    lightContext: () => activeChat,
    alive: () => true,
    cacheBridge,
  });

  const initial = await storage.load(activeChat);
  const delta = C.validateDelta({
    events: [{ round: 1, who: ['主角', '道渊'], summary: '在灵渊崖底结下契约', where: '灵渊崖', when: '初秋' }],
    summary: '主角在灵渊崖底结下契约。',
    scene: { when: '初秋', where: '灵渊崖', who: ['主角', '道渊'], status: '刚结契' },
  }, C.emptyMemory(), [1]);
  const batch = C.makeBatch(delta, [{ signature: 'sig-dy-1' }], 0);
  await storage.save(activeChat, { ...initial.state, enabled: true, history: [batch] }, initial);

  const bookName = activeChat.metadata.world_info;
  const persistedEntries = Object.values(worldBooks.get(bookName).entries).map(e => ({ ...structuredClone(e), world: bookName }));

  // Case 1: User accidentally ticked `bookName` in Global World Info -> ST skips getChatLore() -> chatLore=[], globalLore=persistedEntries
  const loresGlobalDup = { globalLore: structuredClone(persistedEntries), characterLore: [], chatLore: [], personaLore: [] };
  storage.filterLore(loresGlobalDup);
  assert.equal(loresGlobalDup.globalLore.length, 1, '误勾全局世界书时仍应为本聊天放行唯一剧情正文条目并剔除内部备份');
  assert.equal(loresGlobalDup.globalLore[0].disable, false, '应动态启用剧情正文条目');
  assert.ok(loresGlobalDup.globalLore[0].content.includes('在灵渊崖底结下契约'));

  // Case 2: Both chatLore and globalLore somehow have copies -> ONLY chatLore activates, globalLore copy is stripped (no duplicate injection!)
  const loresBoth = { globalLore: structuredClone(persistedEntries), characterLore: [], chatLore: structuredClone(persistedEntries), personaLore: [] };
  storage.filterLore(loresBoth);
  assert.equal(loresBoth.chatLore.length, 1);
  assert.equal(loresBoth.chatLore[0].disable, false);
  assert.equal(loresBoth.globalLore.length, 0, 'chatLore 已启用时必须剔除 globalLore 中的重复副本');

  // Case 3: User switches to another chat -> globalLore copy MUST be 100% stripped (zero cross-chat leak!)
  activeChat = {
    ...activeChat,
    key: JSON.stringify(['other.png', 'chat-other-9']),
    id: 'chat-other-9',
    name: '别的卡',
    avatar: 'other.png',
    metadata: {},
    context: { ...activeChat.context, chatMetadata: {} },
  };
  const loresOtherChat = { globalLore: structuredClone(persistedEntries), characterLore: [], chatLore: [], personaLore: [] };
  storage.filterLore(loresOtherChat);
  assert.equal(loresOtherChat.globalLore.length, 0, '切到其他聊天时必须 100% 拦截全局中的旧记忆书，绝不串线');
});

test('v0.5.7 stale cache revision self-heals on chatLore, generateRaw never clobbers verification, and ST <1.13.2 fallback injects cleanly', async () => {
  const { createMemory, diagnoseMissingMemory } = await import('../src/modules/memory.js');

  // 1) Stale worldInfoCache revision on active chatLore refreshes with latest body while global stale copy stays blocked
  const metadata = {};
  const messages = [];
  for (let i = 1; i <= 4; i++) {
    messages.push(
      { mes: `玩家第${i}轮消息`, is_user: true, name: '玩家', is_system: false },
      { mes: `角色第${i}轮回复`, is_user: false, name: '道渊', is_system: false },
    );
  }
  const activeChat = {
    key: JSON.stringify(['daoyuan.png', 'chat-v057']),
    id: 'chat-v057',
    name: '道渊',
    avatar: 'daoyuan.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'daoyuan.png', name: '道渊', data: { extensions: { world: '' } } }],
      extensionSettings: {},
    },
    messages,
  };
  const worldBooks = new Map();
  const baseHost = {
    context: () => activeChat.context,
    currentChat: () => activeChat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') return structuredClone(worldBooks.get(options?.body?.name) || { entries: {} });
      if (path === '/api/worldinfo/edit') {
        worldBooks.set(options.body.name, structuredClone(options.body.data));
        return { ok: true };
      }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected request: ${path}`);
    },
  };
  const storage = createStorage(baseHost, () => ({ frequency: 3, autoEnableNewChats: true, historyRounds: 1, depth: 12 }), {
    context: () => activeChat,
    lightContext: () => activeChat,
    alive: () => true,
    cacheBridge: { worldInfoCache: new Map() },
  });

  const initial = await storage.load(activeChat);
  const delta = C.validateDelta({
    events: [
      { round: 1, who: ['玩家', '道渊'], summary: '初入秘境', where: '秘境', when: '清晨' },
      { round: 2, who: ['玩家', '道渊'], summary: '拿到玉简', where: '秘境', when: '正午' },
      { round: 3, who: ['玩家', '道渊'], summary: '触发古阵', where: '古阵', when: '黄昏' },
    ],
    summary: '三人探秘境得玉简并触发古阵。',
    scene: { when: '黄昏', where: '古阵', who: ['玩家', '道渊'], status: '戒备' },
  }, C.emptyMemory(), [1, 2, 3]);
  const batch = C.makeBatch(delta, C.roundsFrom(messages, true).slice(0, 3), 0);
  const savedState = await storage.save(activeChat, { ...initial.state, enabled: true, history: [batch] }, initial);
  const bookName = activeChat.metadata.world_info;

  const staleEntry = structuredClone(Object.values(worldBooks.get(bookName).entries)[0]);
  staleEntry.world = bookName;
  staleEntry.extra[TAG].revision = 'old-cached-rev';
  const loresStaleChat = { chatLore: [structuredClone(staleEntry)], globalLore: [], characterLore: [], personaLore: [] };
  const traceChat = storage.filterLore(loresStaleChat);
  assert.equal(traceChat.injected, true, 'chatLore 内缓存滞后 revision 应以最新已确认正文原位自愈启用');
  assert.equal(loresStaleChat.chatLore.length, 1);
  assert.equal(loresStaleChat.chatLore[0].disable, false);
  assert.ok(loresStaleChat.chatLore[0].content.includes(savedState.revision));

  const loresStaleGlobal = { chatLore: [], globalLore: [structuredClone(staleEntry)], characterLore: [], personaLore: [] };
  const traceGlobal = storage.filterLore(loresStaleGlobal);
  assert.equal(traceGlobal.injected, false, 'globalLore 中旧 revision 副本仍应严格拦截');
  assert.equal(traceGlobal.rejectReason, 'revision_mismatch');

  // 2) Modern ST (>=1.13.2): background generateRaw() before/during/after main generation MUST NOT clobber verification!
  function createMockRuntime({ includeLoreLoadedEvent = true } = {}) {
    const listeners = new Map();
    const extPrompts = new Map();
    const eventTypes = {
      GENERATION_STARTED: 'generation_started',
      GENERATION_AFTER_COMMANDS: 'generation_after_commands',
      GENERATION_STOPPED: 'generation_stopped',
      GENERATION_ENDED: 'generation_ended',
      CHAT_CHANGED: 'chat_changed',
      WORLD_INFO_ACTIVATED: 'world_info_activated',
      CHAT_COMPLETION_PROMPT_READY: 'chat_completion_prompt_ready',
      MESSAGE_EDITED: 'message_edited',
      MESSAGE_SWIPED: 'message_swiped',
      MESSAGE_DELETED: 'message_deleted',
      MESSAGE_SWIPE_DELETED: 'message_swipe_deleted',
      ...(includeLoreLoadedEvent ? { WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded' } : {}),
    };
    const ctx = {
      mainApi: 'openai',
      chatMetadata: metadata,
      characters: activeChat.context.characters,
      extensionSettings: {},
      extensionPromptTypes: { IN_CHAT: 1 },
      eventTypes,
      eventSource: {
        on(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev).add(fn);
        },
        off(ev, fn) { listeners.get(ev)?.delete(fn); },
        async emit(ev, ...args) {
          for (const fn of [...(listeners.get(ev) || [])]) await fn(...args);
        },
      },
      setExtensionPrompt(id, val, pos, depth, scan, role) {
        extPrompts.set(id, { val, pos, depth, scan, role });
      },
      stopGeneration() {},
    };
    const mockHost = {
      context: () => ctx,
      currentChat: () => ({ ...activeChat, context: ctx }),
      on(name, handler) {
        const ev = ctx.eventTypes[name];
        if (!ev) return () => {};
        ctx.eventSource.on(ev, handler);
        return () => ctx.eventSource.off(ev, handler);
      },
      request: baseHost.request,
      saveMetadata: async () => {},
      toast: () => {},
      capabilities: () => ({ context: true, settings: true, worldbook: true, chat: true, mainApi: true, events: true }),
    };
    const cfg = {
      frequency: 3,
      historyRounds: 1,
      depth: 12,
      autoEnableNewChats: true,
      stripCardMemory: true,
      v4ChapteredMigrated: true,
    };
    const store = {
      get: () => ({ memory: cfg }),
      patch: () => {},
      async updateModule(_name, patch) { Object.assign(cfg, patch); },
    };
    return { ctx, extPrompts, mockHost, store };
  }

  const modern = createMockRuntime({ includeLoreLoadedEvent: true });
  const memModern = await createMemory({ host: modern.mockHost, store: modern.store, ui: { confirm: async () => true } });
  const beginMark = `[YANTAI_MEMORY_BEGIN_${C.hash(activeChat.key)}_${savedState.revision}]`;
  const endMark = `[YANTAI_MEMORY_END_${C.hash(activeChat.key)}_${savedState.revision}]`;

  // Idle background generateRaw (e.g. MVU / 小手机) -> MUST NOT trigger false missing warning!
  await modern.ctx.eventSource.emit('chat_completion_prompt_ready', { chat: [{ role: 'user', content: 'mvu raw prompt' }], dryRun: false });
  assert.match(memModern.status().injection, /等待下一次生成校验/, '空闲期后台 generateRaw 不应覆写校验状态');

  // Start real main generation
  await modern.ctx.eventSource.emit('generation_started', 'normal', {}, false);
  // Pre-interceptor generateRaw during GENERATION_AFTER_COMMANDS -> MUST NOT clobber!
  await modern.ctx.eventSource.emit('chat_completion_prompt_ready', { chat: [{ role: 'user', content: 'pre-check raw' }], dryRun: false });
  assert.match(memModern.status().injection, /等待下一次生成校验/);

  const prepared = messages.map((m, index) => ({ ...m, index }));
  memModern.interceptHistory(prepared, 32000, null, 'normal');
  const lores = {
    chatLore: Object.values(worldBooks.get(bookName).entries).map(e => ({ ...structuredClone(e), world: bookName })),
    globalLore: [], characterLore: [], personaLore: [],
  };
  await modern.ctx.eventSource.emit('worldinfo_entries_loaded', lores);
  assert.equal(lores.chatLore.length, 1);
  assert.equal(lores.chatLore[0].disable, false);
  await modern.ctx.eventSource.emit('world_info_activated', lores.chatLore);
  await modern.ctx.eventSource.emit('chat_completion_prompt_ready', {
    chat: [{ role: 'system', content: `${beginMark}\n记忆内容\n${endMark}` }],
    dryRun: false,
  });
  assert.match(memModern.status().injection, /最近校验：已携带前 3 轮记忆/);

  // Mid-stream AND post-reply generateRaw() (e.g. MVU extra model / 主线时序校对) -> MUST preserve verified green state!
  await modern.ctx.eventSource.emit('chat_completion_prompt_ready', { chat: [{ role: 'user', content: 'midstream raw' }], dryRun: false });
  assert.match(memModern.status().injection, /最近校验：已携带前 3 轮记忆/, '流式期间后台 generateRaw 不得覆盖已校验结果');
  await modern.ctx.eventSource.emit('generation_ended');
  await modern.ctx.eventSource.emit('chat_completion_prompt_ready', { chat: [{ role: 'user', content: 'post-reply mvu raw' }], dryRun: false });
  assert.match(memModern.status().injection, /最近校验：已携带前 3 轮记忆/, '回复结束后后台 MVU generateRaw 不得覆盖已校验结果');
  memModern.destroy();

  // 3) Legacy ST (<1.13.2 without WORLDINFO_ENTRIES_LOADED): auto-injects via setExtensionPrompt, trims history, and cleans up!
  const legacy = createMockRuntime({ includeLoreLoadedEvent: false });
  const memLegacy = await createMemory({ host: legacy.mockHost, store: legacy.store, ui: { confirm: async () => true } });
  await legacy.ctx.eventSource.emit('generation_started', 'normal', {}, false);
  await legacy.ctx.eventSource.emit('generation_after_commands', 'normal', {}, false);
  const injectedPrompt = legacy.extPrompts.get('yantai_memory_body');
  assert.ok(injectedPrompt && injectedPrompt.val.includes(beginMark) && injectedPrompt.val.includes(endMark), '旧版酒馆应自动通过 setExtensionPrompt 直注完整记忆块');
  assert.equal(injectedPrompt.pos, 1);
  assert.equal(injectedPrompt.depth, 12);

  const legacyPrepared = messages.map((m, index) => ({ ...m, index }));
  memLegacy.interceptHistory(legacyPrepared, 32000, null, 'normal');
  await legacy.ctx.eventSource.emit('world_info_activated', [{ disable: false, content: '其他角色书条目' }]);
  assert.ok(legacyPrepared.some(m => m.extra?.[Symbol.for('ignore')]), '旧版酒馆兼容直注模式下应正常省略已记住的旧楼层');
  await legacy.ctx.eventSource.emit('chat_completion_prompt_ready', {
    chat: [{ role: 'system', content: injectedPrompt.val }],
    dryRun: false,
  });
  assert.match(memLegacy.status().injection, /已携带前 3 轮记忆（旧版酒馆兼容直注）/);

  await legacy.ctx.eventSource.emit('generation_ended');
  assert.equal(legacy.extPrompts.get('yantai_memory_body')?.val, '', '生成结束后必须立即清空兜底注入，绝不残留串线');
  memLegacy.destroy();

  // 4) Per-stage diagnostic helper gives exact Chinese cause
  assert.match(diagnoseMissingMemory({ fallbackInjected: false }, false), /缺少世界书动态加载钩子/);
  assert.match(diagnoseMissingMemory({ loreHookSeen: false }, true), /未触发酒馆世界书加载事件/);
  assert.match(diagnoseMissingMemory({ loreHookSeen: true, loreInjected: false, loreRejectReason: 'book_not_in_lores' }, true), /未进入酒馆扫描列表/);
  assert.match(diagnoseMissingMemory({ loreHookSeen: true, loreInjected: true, wiHadMemory: false }, true), /未通过酒馆世界书扫描/);
  assert.match(diagnoseMissingMemory({ loreHookSeen: true, loreInjected: true, wiHadMemory: true }, true), /最终提示词中丢失/);
});
