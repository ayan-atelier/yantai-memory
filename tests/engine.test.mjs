import assert from 'node:assert/strict';
import test from 'node:test';
import Engine from '../src/modules/memory/engine.js';
import C from '../src/modules/memory/core.js';
import { createStorage } from '../src/modules/memory/storage.js';
import { prepareHistoryWindow, applyHistoryWindow, HISTORY_IGNORE } from '../src/modules/memory/history-window.js';
import { createApi, writeLocalKey, readCompletionResponse, MainAPI } from '../src/modules/memory/api.js';

test('automatic run skips leading IF rounds without calling the memory API', async () => {
  const context = {
    key: 'chat',
    name: '测试',
    messages: [
      { mes: '$暂停当前剧情，生成一个if线番外。不计入记忆。', is_user: true, name: 'User', is_system: false },
      { mes: '番外内容', is_user: false, name: 'Char', is_system: false },
    ],
  };
  let state = { ...C.emptyState('chat'), enabled: true, revision: 'r1' };
  let requests = 0;
  const adapter = {
    context: () => context,
    key: () => context.key,
    isGenerating: () => false,
    async load() { return { state, fork: false, book: '', data: {}, originalRevision: state.revision, owned: true }; },
    async save(_context, next) { state = { ...next, revision: 'r2' }; return state; },
    async payload() { requests++; return {}; },
    async request() { requests++; throw new Error('should not request'); },
  };
  const configuration = () => ({
    stripCardMemory: true, frequency: 3, batchSize: 10, maxInputChars: 100000, preset: '',
  });
  const engine = new Engine(adapter, configuration);
  assert.equal(await engine.run(false), true);
  assert.equal(requests, 0);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].skip, true);
  assert.equal(C.materialize(state).through, 1);
});

test('end-to-end brand-new chat auto-summarizes at Round 3 and creates independent chat worldbook', async () => {
  const metadata = {};
  const chat = {
    key: 'new-chat-e2e',
    id: '2026-11-20',
    name: '裴敬之',
    avatar: 'pei.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'pei.png', name: '裴敬之', data: { extensions: { world: '裴敬之｜全剧目设定集' } } }],
      updateWorldInfoList: async () => {},
    },
    messages: [{ mes: '开场白', is_user: false, name: '裴敬之', is_system: false }],
  };
  const books = new Map();
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') return structuredClone(books.get(options.body.name) || { entries: {} });
      if (path === '/api/worldinfo/edit') { books.set(options.body.name, structuredClone(options.body.data)); return { ok: true }; }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected: ${path}`);
    },
  };
  const cfg = () => ({
    autoEnableNewChats: true,
    frequency: 3,
    batchSize: 10,
    chapterSpan: 24,
    historyRounds: 5,
    depth: 12,
    maxInputChars: 200000,
    timeoutSeconds: 60,
    preset: '测试预设',
  });
  const storage = createStorage(host, cfg, { context: () => chat, alive: () => true, cacheBridge: { worldInfoCache: new Map() } });
  let apiCalls = 0;
  const adapter = {
    ...storage,
    context: () => chat,
    key: () => chat.key,
    isGenerating: () => false,
    async payload(_c, messages) { return { messages }; },
    async request() {
      apiCalls++;
      return JSON.stringify({
        scene: { time: '民国二十六年冬夜', location: '澹园书房', present: ['裴敬之', '清砚'], secrets: [] },
        events: [
          { round: 1, description: '第1轮初入澹园。' },
          { round: 2, description: '第2轮书房奉茶。' },
          { round: 3, description: '第3轮交付金库副钥。', item: { name: '江东金库副钥', reason: '交清砚保管' }, importance: 'core' },
        ],
        chapterTitle: '初入澹园',
        chapterSummary: '冬夜初入澹园，裴敬之在书房将江东金库副钥交予清砚保管。',
        threads: { upsert: [], resolve: [] },
      });
    },
  };
  const engine = new Engine(adapter, cfg);

  // Round 1 finishes -> does not call API yet, STILL stays enabled!
  chat.messages.push({ mes: 'u1', is_user: true, name: '清砚' }, { mes: 'a1', is_user: false, name: '裴敬之' });
  assert.equal(await engine.run(false), false);
  assert.equal(apiCalls, 0);

  // Round 2 finishes -> does not call API yet, STILL stays enabled!
  chat.messages.push({ mes: 'u2', is_user: true, name: '清砚' }, { mes: 'a2', is_user: false, name: '裴敬之' });
  assert.equal(await engine.run(false), false);
  assert.equal(apiCalls, 0);

  // Round 3 finishes -> AUTOMATICALLY creates worldbook and summarizes Rounds 1-3 in 1 API call!
  chat.messages.push({ mes: 'u3', is_user: true, name: '清砚' }, { mes: 'a3', is_user: false, name: '裴敬之' });
  assert.equal(await engine.run(false), true);
  assert.equal(apiCalls, 1);
  assert.match(metadata.world_info, /^砚台记忆-裴敬之-/);
  const synced = await engine.sync();
  assert.equal(synced.memory.through, 3);
  assert.equal(synced.state.enabled, true);
});

test('end-to-end /hide 1-50 reproduction: hiding floors NEVER erases worldbook memory, and hidden floors can still be summarized', async () => {
  const metadata = {};
  const chat = {
    key: 'xu-jinwen-chat',
    id: '许今闻 - 2026-11-22@05h43m57s165ms',
    name: '许今闻',
    avatar: '许今闻1.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: '许今闻1.png', name: '许今闻', data: { extensions: { world: '许今闻这孩子打小就聪明' } } }],
      updateWorldInfoList: async () => {},
    },
    messages: [{ mes: '第0楼开场白', is_user: false, name: '许今闻', is_system: false }],
  };
  for (let r = 1; r <= 24; r++) {
    chat.messages.push(
      { mes: `玩家第${r}轮对白`, is_user: true, name: '清砚', is_system: false },
      { mes: `许今闻第${r}轮回复`, is_user: false, name: '许今闻', is_system: false },
    );
  }
  // latch opt-in as normal chat
  metadata.yantai_memory_auto_enable_opt_in = true;

  const books = new Map();
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') return structuredClone(books.get(options.body.name) || { entries: {} });
      if (path === '/api/worldinfo/edit') { books.set(options.body.name, structuredClone(options.body.data)); return { ok: true }; }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected: ${path}`);
    },
  };
  const cfg = () => ({
    autoEnableNewChats: true,
    frequency: 3,
    batchSize: 30,
    chapterSpan: 24,
    historyRounds: 5,
    depth: 12,
    maxInputChars: 200000,
    timeoutSeconds: 60,
    preset: '测试预设',
  });
  const storage = createStorage(host, cfg, { context: () => chat, alive: () => true, cacheBridge: { worldInfoCache: new Map() } });
  const adapter = {
    ...storage,
    context: () => chat,
    key: () => chat.key,
    isGenerating: () => false,
    async payload(_c, messages) { return { messages }; },
    async request(payload) {
      const userReq = JSON.parse(payload.messages[1].content);
      const batchRounds = userReq.本次必须输出的events轮次;
      return JSON.stringify({
        scene: { time: '深秋傍晚', location: '校门口', present: ['许今闻', '清砚'], secrets: [] },
        events: batchRounds.map(r => ({ round: r, description: `第${r}轮经过记录。` })),
        chapterTitle: '首卷纪要',
        chapterSummary: `第${batchRounds[0]}至${batchRounds.at(-1)}轮完整纪要。`,
        threads: { upsert: [], resolve: [] },
      });
    },
  };
  const engine = new Engine(adapter, cfg);

  // Step 1: Summarize all 24 rounds
  assert.equal(await engine.run(true), true);
  let snap = await engine.sync();
  assert.equal(snap.memory.through, 24);
  assert.equal(snap.memory.chapters.length, 1, '24 rounds sealed into Volume 1');

  // Step 2: User manually runs `/hide 1-50` -> marks messages 1..48 as `is_system: true`!
  for (let i = 1; i < chat.messages.length; i++) {
    chat.messages[i].is_system = true;
  }
  snap = await engine.sync();
  assert.equal(snap.memory.through, 24, '`/hide 1-50` MUST NEVER wipe the 24 rounds in the worldbook!');
  const savedBook = books.get(metadata.world_info);
  const bodyEntry = Object.values(savedBook.entries).find(e => e.comment.includes('剧情正文'));
  assert.ok(bodyEntry.content.length > 50, 'Worldbook body entry remains rich and non-empty after /hide 1-50');

  // Step 3: User runs `/unhide` on recent 3 rounds (Rounds 22-24 visible, Rounds 1-21 hidden) and plays Round 25-27 while Rounds 1-24 are hidden!
  for (let i = 1; i <= 42; i++) chat.messages[i].is_system = true;
  for (let i = 43; i < chat.messages.length; i++) chat.messages[i].is_system = false;
  // Also test historyWindow when Rounds 1-21 are already hidden by /hide and Rounds 22-24 are visible (with keepRounds=2 -> Round 22 should be ignored by window, Rounds 23-24 kept!)
  const visible = chat.messages.map((m, id) => ({ m, id })).filter(x => !x.m.is_system);
  const prepared = visible.map((v, index) => ({ index, is_user: v.m.is_user, is_system: false, name: v.m.name, mes: v.m.mes, extra: {} }));
  const plan = prepareHistoryWindow({
    prepared,
    messages: chat.messages,
    state: snap.state,
    owner: chat.key,
    keepRounds: 2,
    type: 'normal',
  });
  assert.ok(plan, 'History window still prepares cleanly alongside /hide');
  const removed = applyHistoryWindow(plan, [{ disable: false, content: bodyEntry.content }], chat.key, snap.state.revision);
  // Greeting (id=0) + Round 22 (id=43,44) = 3 visible items omitted, leaving Round 23 (id=45,46) & Round 24 (id=47,48) intact!
  assert.equal(removed, 3);
  assert.equal(Boolean(plan.prepared[0].extra[HISTORY_IGNORE]), true);
  assert.equal(Boolean(plan.prepared[1].extra[HISTORY_IGNORE]), true);
  assert.equal(Boolean(plan.prepared[2].extra[HISTORY_IGNORE]), true);
  assert.equal(Boolean(plan.prepared[3].extra[HISTORY_IGNORE]), false);

  // Step 4: Add Rounds 25-27, hide Round 25 BEFORE summarizing!
  for (let r = 25; r <= 27; r++) {
    const hidden = r === 25;
    chat.messages.push(
      { mes: `玩家第${r}轮对白`, is_user: true, name: '清砚', is_system: hidden },
      { mes: `许今闻第${r}轮回复`, is_user: false, name: '许今闻', is_system: hidden },
    );
  }
  assert.equal(await engine.run(false), true, 'Summarizes Rounds 25-27 even when Round 25 was already hidden!');
  snap = await engine.sync();
  assert.equal(snap.memory.through, 27);

  // Step 5: Simulate catastrophic user mistake (deleting 20 rounds at once -> only 3 rounds left in chat)
  chat.messages.splice(7); // Leave greeting + 3 rounds (Rounds 1-3)
  snap = await engine.sync();
  assert.equal(snap.state.holdMismatch, true, 'Catastrophic drop triggers holdMismatch lock');
  assert.equal(snap.memory.through, 27, 'All 27 rounds remain intact in worldbook!');

  // User explicitly confirms aligning to Round 3 -> 27 rounds preserved in vault, then one-click restored!
  await engine.confirmAlign();
  snap = await engine.sync();
  assert.equal(snap.memory.through, 3);
  assert.equal(snap.state.vault?.through, 27);

  await engine.restoreVault();
  snap = await engine.sync();
  assert.equal(snap.memory.through, 27, 'Vault restores all 27 rounds with zero API requests!');
});

test('engine.applyManualEdit syncs edited memory directly to worldbook with 0 API calls and persists across subsequent auto-summaries', async () => {
  const metadata = { yantai_memory_auto_enable_opt_in: true };
  const chat = {
    key: 'c:manual',
    name: '许今闻',
    id: 'manual-chat',
    avatar: 'xu.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'xu.png', name: '许今闻', data: { extensions: { world: '' } } }],
      updateWorldInfoList: async () => {},
    },
    messages: [
      { mes: '开场白', is_user: false, name: '许今闻', is_system: false },
      { mes: '玩家1', is_user: true, name: '清砚', is_system: false },
      { mes: '角色1', is_user: false, name: '许今闻', is_system: false },
      { mes: '玩家2', is_user: true, name: '清砚', is_system: false },
      { mes: '角色2', is_user: false, name: '许今闻', is_system: false },
      { mes: '玩家3', is_user: true, name: '清砚', is_system: false },
      { mes: '角色3', is_user: false, name: '许今闻', is_system: false },
    ],
  };
  const books = new Map();
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') return structuredClone(books.get(options.body.name) || { entries: {} });
      if (path === '/api/worldinfo/edit') { books.set(options.body.name, structuredClone(options.body.data)); return { ok: true }; }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected: ${path}`);
    },
  };
  const cfg = () => ({
    autoEnableNewChats: true,
    frequency: 3,
    batchSize: 10,
    chapterSpan: 24,
    historyRounds: 5,
    depth: 12,
    maxInputChars: 200000,
    timeoutSeconds: 60,
    preset: '测试预设',
  });

  let apiCalls = 0;
  let seenManualContextInNextRun = false;
  const storage = createStorage(host, cfg, { context: () => chat, alive: () => true, cacheBridge: { worldInfoCache: new Map() } });
  const adapter = {
    ...storage,
    context: () => chat,
    key: () => chat.key,
    isGenerating: () => false,
    payload: async (_c, messages) => ({ messages }),
    request: async payload => {
      apiCalls++;
      const userPrompt = payload.messages.at(-1).content;
      const userReq = JSON.parse(userPrompt);
      const rounds = userReq.本次必须输出的events轮次;
      if (apiCalls === 2) {
        seenManualContextInNextRun = userPrompt.includes('玩家手改后的精简摘要') && userPrompt.includes('手加约定');
      }
      return JSON.stringify({
        events: rounds.map(r => ({ round: r, time: `第${r}天`, place: '旧地点', description: `AI整理的第${r}轮。` })),
        chapterTitle: '初章',
        chapterSummary: rounds[0] === 1 ? 'AI写的旧摘要。' : '在用户手改摘要基础上延续第4到6轮。',
        threads: { upsert: rounds[0] === 1 ? [{ id: 'old-t', kind: '任务', title: '旧任务', content: '待删任务', status: '进行中' }] : [], resolve: [] },
      });
    },
  };

  const engine = new Engine(adapter, cfg);
  assert.equal(await engine.run(false), true);
  assert.equal(apiCalls, 1);

  const snap3 = await engine.sync();
  const oldTaskId = snap3.memory.threads.find(t => t.title === '旧任务')?.id;
  assert.ok(oldTaskId);

  // Manual edit takes 0 API calls and writes immediately into worldbook
  const res = await engine.applyManualEdit({
    openChapter: { fromRound: 1, toRound: 3, title: '手改章节', summary: '玩家手改后的精简摘要。' },
    removedThreadIds: [oldTaskId],
    threads: [{ id: 't-m-1', kind: '约定', title: '手加约定', known: '别忘带伞', status: '进行中', state: 'open' }],
    events: [{ round: 2, time: '雨夜', place: '新地点', description: '玩家手改的第2轮事件。' }],
  });
  assert.equal(res.changed, true);
  assert.equal(apiCalls, 1, 'Manual edit MUST make 0 model requests');

  const bookAfterEdit = books.get(metadata.world_info);
  const bodyAfterEdit = Object.values(bookAfterEdit.entries).find(e => e.comment.includes('剧情正文'));
  assert.match(bodyAfterEdit.content, /玩家手改后的精简摘要/);
  assert.match(bodyAfterEdit.content, /手加约定/);
  assert.doesNotMatch(bodyAfterEdit.content, /旧任务/);

  // Play Rounds 4-6 and trigger auto-summary: manual edits from Rounds 1-3 MUST persist intact!
  for (let r = 4; r <= 6; r++) {
    chat.messages.push(
      { mes: `玩家${r}`, is_user: true, name: '清砚', is_system: false },
      { mes: `角色${r}`, is_user: false, name: '许今闻', is_system: false },
    );
  }
  assert.equal(await engine.run(false), true);
  assert.equal(apiCalls, 2);
  assert.equal(seenManualContextInNextRun, true, 'Next auto-summary receives the user-edited summary & threads as baseline');
  const snap6 = await engine.sync();
  assert.equal(snap6.memory.through, 6);
  assert.equal(snap6.memory.events.find(e => e.round === 2)?.description, '玩家手改的第2轮事件。');
  assert.equal(snap6.memory.threads.some(t => t.id === oldTaskId), false);
  assert.equal(snap6.memory.threads.some(t => t.title === '手加约定'), true);
});

test('applyHistoryWindow prevents ST setOpenAIMessages sparse-array holes when a non-story/narrator floor precedes omitted rounds', () => {
  // Simulate a chat whose Floor 0 has extra.type='narrator' (not ignored by candidates)
  // followed by Rounds 1-6 (Rounds 1-3 archived, keepRounds=3 -> Rounds 1-3 should be omitted).
  const rawMessages = [
    { mes: '<style>status-bar</style>旁白开场', is_user: false, name: 'Narrator', is_system: false, extra: { type: 'narrator' } },
  ];
  for (let r = 1; r <= 6; r++) {
    rawMessages.push(
      { mes: `玩家第${r}轮`, is_user: true, name: '清砚', is_system: false, extra: {} },
      { mes: `角色第${r}轮`, is_user: false, name: '许今闻', is_system: false, extra: {} },
    );
  }
  const rounds = C.roundsFrom(rawMessages, true);
  const state = { ...C.emptyState('chat-sparse-guard'), enabled: true, revision: 'rev-1' };
  const delta = C.validateDelta({
    events: [1, 2, 3].map(r => ({ round: r, description: `第${r}轮剧情。` })),
    chapterTitle: '首章',
    chapterSummary: '前三轮摘要。',
    threads: { upsert: [], resolve: [] },
  }, C.emptyMemory(), [1, 2, 3], 'b-1');
  state.history.push(C.makeBatch(delta, rounds, 0));

  const prepared = rawMessages.map((m, index) => ({
    index,
    is_user: m.is_user,
    is_system: false,
    name: m.name,
    mes: m.mes,
    extra: { ...m.extra },
  }));

  const plan = prepareHistoryWindow({
    prepared,
    messages: rawMessages,
    state,
    owner: state.owner,
    keepRounds: 3,
    type: 'normal',
  });
  assert.ok(plan);

  const removed = applyHistoryWindow(
    plan,
    [{ disable: false, content: `${plan.begin}\n记忆正文\n${plan.end}` }],
    state.owner,
    state.revision,
  );
  assert.equal(removed, 6, 'Rounds 1-3 (6 messages) should be omitted cleanly');

  // Replicate SillyTavern public/scripts/openai.js setOpenAIMessages(coreChat) verbatim!
  const setOpenAIMessages = chat => {
    let j = 0;
    const out = [];
    for (let i = chat.length - 1; i >= 0; i--) {
      if (chat[j].extra?.[HISTORY_IGNORE]) {
        j++;
        continue;
      }
      out[i] = { role: chat[j].is_user ? 'user' : 'assistant', content: chat[j].mes };
      j++;
    }
    return out;
  };
  const oaiMessages = setOpenAIMessages(plan.prepared);
  // Must have ZERO sparse holes — calling findLastIndex(x => x.role === 'user') as ST openai.js:945 does must NOT throw!
  assert.equal(oaiMessages.some(x => x === undefined), false, 'oaiMessages MUST be 100% dense with zero undefined sparse holes');
  assert.doesNotThrow(() => oaiMessages.findLastIndex(x => x.role === 'user'));
  assert.equal(oaiMessages.length, 7, 'Floor 0 narrator + Rounds 4-6 (6 messages) = 7 dense messages');
});

test('createApi custom Unauthorized adds missing-key guidance when local key is empty and masks key when saved', async () => {
  const prevStorage = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: k => mem.delete(k),
  };
  try {
    const api = createApi({
      context: () => ({}),
      async request() {
        return { error: { message: 'Unauthorized' } };
      },
    });
    const ctrl1 = new AbortController();
    await assert.rejects(
      () => api.request({ chat_completion_source: 'custom', model: 'qwen3.7-plus', messages: [] }, ctrl1.signal, 30),
      /检测到当前未保存自定义 API 密钥/,
    );

    writeLocalKey('sk-secret-test-999');
    const api2 = createApi({
      context: () => ({}),
      async request() {
        return { error: { message: 'Unauthorized with sk-secret-test-999' } };
      },
    });
    const ctrl2 = new AbortController();
    await assert.rejects(
      () => api2.request({ chat_completion_source: 'custom', model: 'qwen3.7-plus', messages: [] }, ctrl2.signal, 30),
      err => err.message.includes('[密钥已隐藏]') && !err.message.includes('sk-secret-test-999') && !err.message.includes('检测到当前未保存'),
    );
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('v0.5.0 api.testConnection tests unsaved draft key, reports latency, and provides friendly 404/401 hints', async () => {
  const okApi = createApi({
    context: () => ({}),
    async request(path, options) {
      assert.equal(path, '/api/backends/chat-completions/generate');
      assert.match(options.body.custom_include_headers, /Bearer sk-draft-unsaved/);
      return { choices: [{ message: { content: 'OK' } }] };
    },
  });
  const okRes = await okApi.testConnection({
    apiMode: 'custom',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    temperature: 0.25,
    maxTokens: 2048,
    extraBody: '{}',
  }, 'sk-draft-unsaved');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.model, 'qwen-plus');
  assert.equal(okRes.replyPreview, 'OK');
  assert.ok(okRes.latencyMs >= 0);

  const err404Api = createApi({
    context: () => ({}),
    async request() {
      return { error: { message: '404 Not Found with sk-draft-secret' } };
    },
  });
  const errRes = await err404Api.testConnection({
    apiMode: 'custom',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode',
    model: 'qwen-plus',
    temperature: 0.25,
    maxTokens: 2048,
    extraBody: '{}',
  }, 'sk-draft-secret');
  assert.equal(errRes.ok, false);
  assert.doesNotMatch(errRes.errorMessage, /sk-draft-secret/);
  assert.match(errRes.hint, /\/v1/);
});

test('v0.5.0 engine supports Round-0 pinnedFacts persistence, rerunLatestBatch, applyRevisionProposal, and onAutoError hook', async () => {
  const metadata = { yantai_memory_auto_enable_opt_in: true };
  const chat = {
    key: 'v050-e2e',
    id: '2026-12-14',
    name: '顾清晏',
    avatar: 'gu.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'gu.png', name: '顾清晏', data: { extensions: {} } }],
      updateWorldInfoList: async () => {},
    },
    messages: [{ mes: '开场白', is_user: false, name: '顾清晏', is_system: false }],
  };
  const books = new Map();
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(path, options) {
      if (path === '/api/worldinfo/get') return structuredClone(books.get(options.body.name) || { entries: {} });
      if (path === '/api/worldinfo/edit') { books.set(options.body.name, structuredClone(options.body.data)); return { ok: true }; }
      if (path === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      throw new Error(`unexpected: ${path}`);
    },
  };
  const cfg = () => ({
    autoEnableNewChats: true,
    frequency: 2,
    batchSize: 10,
    chapterSpan: 24,
    historyRounds: 5,
    depth: 12,
    maxInputChars: 200000,
    timeoutSeconds: 60,
    preset: '测试预设',
  });
  const storage = createStorage(host, cfg, { context: () => chat, alive: () => true, cacheBridge: { worldInfoCache: new Map() } });
  let failNext = false;
  let summarizeCount = 0;
  const autoErrors = [];
  const adapter = {
    ...storage,
    context: () => chat,
    key: () => chat.key,
    isGenerating: () => false,
    async payload(_c, messages) { return { messages }; },
    async request() {
      if (failNext) {
        failNext = false;
        throw new Error('Unauthorized');
      }
      summarizeCount++;
      return JSON.stringify({
        scene: { time: '夜雨', location: '廊下', present: ['顾清晏', '主角'], secrets: [] },
        events: [
          { round: 1, description: `第1轮整理版#${summarizeCount}` },
          { round: 2, description: `第2轮整理版#${summarizeCount}` },
        ],
        chapterTitle: `雨夜v${summarizeCount}`,
        chapterSummary: `第${summarizeCount}版摘要。`,
        threads: { upsert: [], resolve: [] },
      });
    },
  };
  const engine = new Engine(adapter, cfg, () => {}, {
    onAutoError: info => autoErrors.push(info),
  });

  // 1. Round 0 pinnedFacts immediately create worldbook with 0 API calls
  const pinRes = await engine.setPinnedFacts([{ id: 'pin-a', text: '主角右耳戴着银色耳扣' }]);
  assert.equal(pinRes.changed, true);
  assert.equal(summarizeCount, 0);
  const savedBook = books.get(metadata.world_info);
  const bodyEntry = Object.values(savedBook.entries).find(e => e.comment.includes('剧情正文'));
  assert.match(bodyEntry.content, /主角右耳戴着银色耳扣/);

  // 2. Add 2 rounds -> trigger auto error first -> fires onAutoError once!
  chat.messages.push(
    { mes: 'u1', is_user: true, name: '主角' }, { mes: 'a1', is_user: false, name: '顾清晏' },
    { mes: 'u2', is_user: true, name: '主角' }, { mes: 'a2', is_user: false, name: '顾清晏' },
  );
  failNext = true;
  assert.equal(await engine.run(false), false);
  assert.equal(autoErrors.length, 1);
  assert.match(autoErrors[0].message, /Unauthorized/);

  // 3. Succeed on retry, then rerunLatestBatch rolls back & produces v2 summary!
  assert.equal(await engine.run(true), true);
  let snap = await engine.sync();
  assert.equal(snap.memory.openChapter.title, '雨夜v1');

  assert.equal(await engine.rerunLatestBatch(), true);
  snap = await engine.sync();
  assert.equal(snap.memory.openChapter.title, '雨夜v2');
  assert.equal(snap.memory.pinnedFacts.length, 1, 'Pinned facts survive batch rerun intact');

  // 4. Apply AI revision proposal end-to-end
  const proposal = C.parseRevisionProposal({
    reply: '已更新第2轮表述。',
    eventUpdates: [{ op: 'update', round: 2, description: '第2轮经AI助手润色版' }],
  }, snap.memory);
  const revRes = await engine.applyRevisionProposal(proposal);
  assert.equal(revRes.changed, true);
  assert.equal(revRes.memory.events.find(e => e.round === 2)?.description, '第2轮经AI助手润色版');
});

test('v0.5.2 streaming keepalive: custom & main API default stream:true, parses OpenAI/Gemini/Claude SSE, falls back to JSON, and handles thinking probe', async () => {
  // 1) custom apiPayload 默认 stream: true，仅老 o1 回退 stream: false
  const customPayload = C.apiPayload({
    apiUrl: 'https://relay.example.com/v1',
    model: 'gemini-4-hydrogen-单u1M支持工具',
    temperature: 0.25,
    maxTokens: 4096,
    extraBody: '{}',
  }, [{ role: 'user', content: 'hi' }], 'sk-live');
  assert.equal(customPayload.stream, true);

  const o1Payload = C.apiPayload({
    apiUrl: 'https://api.openai.com/v1',
    model: 'o1-2024-12-17',
    temperature: 0.25,
    maxTokens: 4096,
    extraBody: '{}',
  }, [{ role: 'user', content: 'hi' }], 'sk-live');
  assert.equal(o1Payload.stream, false);

  // 2) MainAPI.build 默认 stream: true
  const mainPayload = await MainAPI.build({
    mainApi: 'openai',
    chatCompletionSettings: { chat_completion_source: 'custom' },
    getChatCompletionModel: () => 'gemini-4-hydrogen',
    ChatCompletionService: {
      presetToGeneratePayload: async (_p, _o, extra) => ({ ...extra }),
    },
  }, { temperature: 0.25, maxTokens: 4096, mainModelOverride: '' }, [{ role: 'user', content: 'hi' }]);
  assert.equal(mainPayload.stream, true);

  // Helper to build a Web ReadableStream-like response
  const makeStreamResp = (chunks, { contentType = 'text/event-stream', ok = true, status = 200 } = {}) => {
    const enc = new TextEncoder();
    let idx = 0;
    let cancelled = false;
    return {
      ok,
      status,
      headers: { get: k => (String(k).toLowerCase() === 'content-type' ? contentType : null) },
      body: {
        getReader() {
          return {
            async read() {
              if (cancelled || idx >= chunks.length) return { done: true, value: undefined };
              return { done: false, value: enc.encode(chunks[idx++]) };
            },
            async cancel() { cancelled = true; },
            releaseLock() {},
          };
        },
      },
      async text() { return chunks.join(''); },
    };
  };

  // 3) OpenAI SSE stream with reasoning_content + text deltas + [DONE]
  const sseText = await readCompletionResponse(makeStreamResp([
    'data: {"choices":[{"delta":{"reasoning_content":"先思考一下"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"OK"}}]}\n',
    'data: {"choices":[{"delta":{"content":"!"}}]}\n',
    'data: [DONE]\n\n',
  ]), {});
  assert.equal(sseText, 'OK!');

  // 4) Gemini SSE stream with thought:true part skipped + real text kept
  const geminiSse = await readCompletionResponse(makeStreamResp([
    'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"internal thoughts"}]}}]}\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"{\\"summary\\":\\"ok\\"}"}]}}]}\n',
    'data: [DONE]\n',
  ]), {});
  assert.equal(geminiSse, '{"summary":"ok"}');

  // 5) Claude SSE stream with thinking_delta + text_delta + message_stop
  const claudeSse = await readCompletionResponse(makeStreamResp([
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"plan"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"收到"}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ]), {});
  assert.equal(claudeSse, '收到');

  // 6) Proxy ignores stream:true and returns plain JSON -> seamlessly parsed!
  const jsonFallback = await readCompletionResponse(makeStreamResp([
    JSON.stringify({ choices: [{ message: { content: 'PLAIN_JSON_OK' } }] }),
  ], { contentType: 'application/json' }), {});
  assert.equal(jsonFallback, 'PLAIN_JSON_OK');

  // 7) testConnection through requestRaw with thinking <think> tag strips think in preview & redacts key on HTTP error
  const streamApi = createApi({
    context: () => ({}),
    async requestRaw(path, options) {
      assert.equal(path, '/api/backends/chat-completions/generate');
      assert.equal(options.body.stream, true);
      assert.ok(options.body.max_tokens >= 1024);
      return makeStreamResp([
        'data: {"choices":[{"delta":{"content":"<think>check</think>OK"}}]}\n',
        'data: [DONE]\n',
      ]);
    },
  });
  const testRes = await streamApi.testConnection({
    apiMode: 'custom',
    apiUrl: 'https://relay.example.com/v1',
    model: 'gemini-4-hydrogen-单u1M支持工具',
    temperature: 0.25,
    maxTokens: 4096,
    extraBody: '{}',
  }, 'sk-stream-key');
  assert.equal(testRes.ok, true);
  assert.equal(testRes.replyPreview, 'OK');

  const errApi = createApi({
    context: () => ({}),
    async requestRaw() {
      return makeStreamResp([JSON.stringify({ error: { message: 'Invalid key sk-leak-123' } })], {
        contentType: 'application/json',
        ok: false,
        status: 401,
      });
    },
  });
  const errTest = await errApi.testConnection({
    apiMode: 'custom',
    apiUrl: 'https://relay.example.com/v1',
    model: 'gemini-4-hydrogen',
    temperature: 0.25,
    maxTokens: 4096,
    extraBody: '{}',
  }, 'sk-leak-123');
  assert.equal(errTest.ok, false);
  assert.doesNotMatch(errTest.errorMessage, /sk-leak-123/);
  assert.match(errTest.hint, /鉴权未通过/);
});

test('v0.5.9 skipLatestRound keeps the newest round buffered for free rerolling until next user turn arrives', async () => {
  const books = new Map();
  const metadata = {};
  const chat = {
    key: 'chat-skip-latest',
    id: '2027-01-02',
    name: '林深',
    avatar: 'linshen.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'linshen.png', name: '林深', data: { extensions: { world: '' } } }],
      updateWorldInfoList: async () => {},
    },
    messages: [
      { mes: '开场白', is_user: false, name: '林深', is_system: false },
      { mes: 'u1', is_user: true, name: '玩家' }, { mes: 'a1', is_user: false, name: '林深' },
      { mes: 'u2', is_user: true, name: '玩家' }, { mes: 'a2', is_user: false, name: '林深' },
      { mes: 'u3', is_user: true, name: '玩家' }, { mes: 'a3-随机事件旧版', is_user: false, name: '林深' },
    ],
  };
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(url, { body }) {
      if (url === '/api/worldinfo/get') return structuredClone(books.get(body.name) || { entries: {} });
      if (url === '/api/worldinfo/edit') { books.set(body.name, structuredClone(body.data)); return { ok: true }; }
      if (url === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      return { ok: true };
    },
  };
  const cfg = () => ({
    apiMode: 'custom',
    frequency: 3,
    batchSize: 10,
    chapterSpan: 24,
    historyRounds: 5,
    depth: 12,
    maxInputChars: 200000,
    timeoutSeconds: 60,
    autoEnableNewChats: true,
    skipLatestRound: true,
    preset: '测试预设',
  });
  const storage = createStorage(host, cfg, { context: () => chat, alive: () => true, cacheBridge: { worldInfoCache: new Map() } });
  const sentPrompts = [];
  const adapter = {
    ...storage,
    context: () => chat,
    key: () => chat.key,
    isGenerating: () => false,
    async payload(_c, messages) { return { messages }; },
    async request(payload) {
      const text = payload.messages.map(m => m.content).join('\n');
      sentPrompts.push(text);
      const isFirst = sentPrompts.length === 1;
      const roundsOut = isFirst ? [1, 2, 3] : [4];
      return JSON.stringify({
        events: roundsOut.map(r => ({ round: r, description: `总结第${r}轮` })),
        chapterTitle: '测试卷',
        chapterSummary: '主线摘要',
        threads: { upsert: [], resolve: [] },
      });
    },
  };
  const engine = new Engine(adapter, cfg, () => {});

  // 第 3 轮刚结束：因开启 skipLatestRound，可用满轮数仅 2 (< frequency 3)，绝不提前总结第 3 轮！
  assert.equal(await engine.run(false), false, '第 3 轮刚出字时必须留作重 Roll 缓冲不触发自动整理');
  assert.equal(sentPrompts.length, 0);

  // 玩家重 Roll 改掉了第 3 轮，接着满意并发送第 4 轮
  chat.messages[6] = { mes: 'a3-重Roll满意版', is_user: false, name: '林深' };
  chat.messages.push(
    { mes: 'u4', is_user: true, name: '玩家' },
    { mes: 'a4-最新楼', is_user: false, name: '林深' },
  );

  // 第 4 轮结束后触发自动整理：仅整理已确认的 1~3 轮（带重 Roll 后新版内容），第 4 轮绝不送入提示词！
  assert.equal(await engine.run(false), true, '第 4 轮结束后应自动整理已定稿的前 3 轮');
  assert.equal(sentPrompts.length, 1);
  assert.match(sentPrompts[0], /a3-重Roll满意版/);
  assert.doesNotMatch(sentPrompts[0], /a3-随机事件旧版/);
  assert.doesNotMatch(sentPrompts[0], /a4-最新楼/);
  const snap = await engine.sync();
  assert.equal(snap.memory.through, 3, '仅应总结至第 3 轮，最新第 4 轮保持未总结供自由重 Roll');

  // 玩家主动点「立即整理」（manual=true）时允许手动把最新第 4 轮也整理进去
  assert.equal(await engine.run(true), true);
  assert.equal(sentPrompts.length, 2);
  assert.match(sentPrompts[1], /a4-最新楼/);
  const snapManual = await engine.sync();
  assert.equal(snapManual.memory.through, 4, '手动点立即整理应允许归档最新一轮');
});

test('v0.5.10 engine.sync({ fromDelete: true }) auto-aligns large floor deletions with vault backup and onAutoTrim hook, respecting autoAlignOnDelete toggle', async () => {
  const books = new Map();
  const metadata = { yantai_memory_auto_enable_opt_in: true };
  const messages = [{ mes: '开场白', is_user: false, name: '林深', is_system: false }];
  for (let r = 1; r <= 12; r++) {
    messages.push(
      { mes: `玩家第${r}轮`, is_user: true, name: '玩家', is_system: false },
      { mes: `林深第${r}轮`, is_user: false, name: '林深', is_system: false },
    );
  }
  const chat = {
    key: 'chat-auto-align-del',
    id: '2027-01-02-del',
    name: '林深',
    avatar: 'linshen.png',
    characterId: 0,
    metadata,
    context: {
      chatMetadata: metadata,
      characters: [{ avatar: 'linshen.png', name: '林深', data: { extensions: { world: '' } } }],
      updateWorldInfoList: async () => {},
    },
    messages,
  };
  const host = {
    context: () => chat.context,
    currentChat: () => chat,
    saveMetadata: async () => {},
    async request(url, { body }) {
      if (url === '/api/worldinfo/get') return structuredClone(books.get(body.name) || { entries: {} });
      if (url === '/api/worldinfo/edit') { books.set(body.name, structuredClone(body.data)); return { ok: true }; }
      if (url === '/api/chats/get') return [{ chat_metadata: structuredClone(metadata) }];
      return { ok: true };
    },
  };
  let autoAlignEnabled = true;
  const cfg = () => ({
    apiMode: 'custom',
    frequency: 3,
    batchSize: 12,
    chapterSpan: 24,
    historyRounds: 5,
    depth: 12,
    maxInputChars: 200000,
    timeoutSeconds: 60,
    autoEnableNewChats: true,
    autoAlignOnDelete: autoAlignEnabled,
    preset: '测试预设',
  });
  const storage = createStorage(host, cfg, { context: () => chat, alive: () => true, cacheBridge: { worldInfoCache: new Map() } });
  const trimHooks = [];
  const adapter = {
    ...storage,
    context: () => chat,
    key: () => chat.key,
    isGenerating: () => false,
    async payload(_c, msgs) { return { messages: msgs }; },
    async request(payload) {
      const req = JSON.parse(payload.messages.at(-1).content);
      const roundsOut = req.本次必须输出的events轮次;
      return JSON.stringify({
        events: roundsOut.map(r => ({ round: r, description: `第${r}轮事件` })),
        chapterTitle: '序章',
        chapterSummary: '前十二轮摘要',
        threads: { upsert: [], resolve: [] },
      });
    },
  };
  const engine = new Engine(adapter, cfg, () => {}, {
    onAutoTrim: info => trimHooks.push(info),
  });

  // 1) 先整理满 12 轮
  assert.equal(await engine.run(true), true);
  let snap = await engine.sync();
  assert.equal(snap.memory.through, 12);

  // 2) 若玩家关闭 autoAlignOnDelete，即便 fromDelete=true 批量删掉 8 轮也维持防丢锁
  autoAlignEnabled = false;
  chat.messages.splice(9); // 仅保留开场白 + 4 轮
  snap = await engine.sync(undefined, { fromDelete: true });
  assert.equal(snap.state.holdMismatch, true, '关闭 autoAlignOnDelete 时大跨度删楼应维持保护锁');
  assert.equal(snap.memory.through, 12);
  assert.equal(trimHooks.length, 0);

  // 3) 开启 autoAlignOnDelete 后，主动删楼同步（fromDelete=true）立即自动对齐至第 4 轮并触发 onAutoTrim
  autoAlignEnabled = true;
  snap = await engine.sync(undefined, { fromDelete: true });
  assert.equal(snap.state.holdMismatch, false);
  assert.equal(snap.memory.through, 4, '开启自动对齐后应自动裁剪到第 4 轮');
  assert.equal(snap.state.vault?.through, 12, '原有 12 轮应妥善存入保险箱');
  assert.equal(trimHooks.length, 1);
  assert.equal(trimHooks[0].oldThrough, 12);
  assert.equal(trimHooks[0].newThrough, 4);
  assert.equal(trimHooks[0].fromDelete, true);

  // 4) 世界书正文同步已立即更新且不包含被删的第 12 轮
  const savedBook = books.get(metadata.world_info);
  const bodyEntry = Object.values(savedBook.entries).find(e => e.comment.includes('剧情正文'));
  assert.doesNotMatch(bodyEntry.content, /第12轮事件/);
  assert.match(bodyEntry.content, /第4轮事件/);
});
