import assert from 'node:assert/strict';
import test from 'node:test';
import C from '../src/modules/memory/core.js';
import { createApi } from '../src/modules/memory/api.js';

const msg = (mes, is_user, name = is_user ? 'User' : 'Char') => ({ mes, is_user, name, is_system: false });

test('only explicit dollar production directives become standalone rounds', () => {
  assert.equal(C.isStandaloneDirective('$暂停当前剧情，生成一个if线番外。不计入记忆。'), true);
  assert.equal(C.isStandaloneDirective('$生成一个温馨小剧场。'), true);
  assert.equal(C.isStandaloneDirective('$100'), false);
  assert.equal(C.isStandaloneDirective('普通对白里提到番外'), false);
  const rounds = C.roundsFrom([
    msg('普通对白', true), msg('正常回复', false),
    msg('$暂停当前剧情，生成一个if线番外。不计入记忆。', true), msg('番外回复', false),
  ]);
  assert.equal(rounds.length, 2);
  assert.equal(rounds[0].standalone, false);
  assert.equal(rounds[1].standalone, true);
});

test('skip batches advance through without changing mainline memory and survive restore', () => {
  const rounds = C.roundsFrom([
    msg('$暂停当前剧情，生成一个if线番外。不计入记忆。', true), msg('番外回复', false),
  ]);
  const state = C.emptyState('chat');
  const skip = C.makeSkipBatch(rounds, 0, 1);
  state.history.push(skip);
  const memory = C.materialize(state);
  assert.equal(memory.through, 1);
  assert.equal(memory.events.length, 0);
  assert.equal(memory.summary, '');
  assert.equal(C.reconcile(state, rounds).changed, false);

  const restored = C.validateState(state);
  assert.equal(restored.history[0].skip, true);
  assert.equal(C.materialize(restored).through, 1);
});

test('clean removes option menus, commentary, reasoning, and legacy memory while preserving <time> tags', () => {
  const raw = [
    '<think>这是思考过程</think>',
    '<time>建元二十五年·十月十五亥时｜东宫承恩殿</time>',
    '正文第一段。',
    '<airp_top>顶栏装饰</airp_top>',
    '<选项区>\nA：跟上去\nB：转身离开\n</选项区>',
    '<锐评>这段叙事张力不错。</锐评>',
    '正文第二段。',
    '<memory>旧记忆块</memory>',
    '<details><summary>【记忆区】</summary>旧折叠记忆</details>',
  ].join('\n');
  const cleaned = C.clean(raw);
  assert.match(cleaned, /\[时间地点\] 建元二十五年·十月十五亥时｜东宫承恩殿/);
  assert.match(cleaned, /正文第一段。/);
  assert.match(cleaned, /正文第二段。/);
  assert.doesNotMatch(cleaned, /思考过程|选项区|转身离开|锐评|旧记忆块|顶栏装饰/);
});

test('lightweight model parser self-heals chatter, markdown fences, trailing commas, and loose thread/item formats', () => {
  const messyOutput = `好的，为您整理如下：
\`\`\`json
{
  "scene": {
    "time": "周五深夜",
    "location": "河东官邸书房",
    "present": ["宋仲庭", "清砚"],
    "secrets": ["书房压着印有家属事项的机要袋，清砚尚不知情",],
  },
  "events": [
    {
      "round": 1,
      "importance": "core",
      "description": "宋仲庭取出老宅外祖母传下的满绿翡翠圆条镯套上清砚右腕，严令不准摘下。",
      "item": "满绿翡翠圆条镯",
      "tension": ["暧昧", "试探"],
    },
  ],
  "chapterTitle": "玉镯立契",
  "chapterSummary": "周五深夜回到河东官邸，宋仲庭在书房将沈家老宅外祖母传下的满绿翡翠圆条镯套上清砚右腕，承诺将两间铺面换作学校旁公寓。",
  "threads": {
    "upsert": [
      {
        "id": "vow_bracelet",
        "kind": "约定",
        "title": "翡翠镯不得摘除",
        "content": "宋仲庭要求清砚一直戴着翡翠圆条镯，下周办理公寓过户",
      },
    ],
    "resolve": [],
  },
}
\`\`\`
整理完毕！`;

  const old = C.emptyMemory();
  const delta = C.validateDelta(messyOutput, old, [1], 'b1');
  assert.equal(delta.chapterMode, true);
  assert.equal(delta.events.length, 1);
  assert.equal(delta.events[0].time, '未明');
  assert.equal(delta.events[0].importance, 'core');
  assert.deepEqual(delta.events[0].item, { name: '满绿翡翠圆条镯', reason: '本轮关键物品／状态记录' });
  assert.deepEqual(delta.events[0].tension, ['轻松', '紧张']);
  assert.equal(delta.threads.upsert.length, 1);
  assert.equal(delta.threads.upsert[0].kind, '约定');
  assert.equal(delta.scene.location, '河东官邸书房');
  assert.equal(delta.scene.secrets.length, 1);

  // Next batch: lightweight model puts the '约定' into resolve -> auto-converted to resolved background upsert instead of throwing!
  const state = C.emptyState('chat');
  const rounds = C.roundsFrom([msg('u1', true), msg('a1', false), msg('u2', true), msg('a2', false)]);
  state.history.push(C.makeBatch(delta, rounds, 0));
  const memAfter1 = C.materialize(state);
  const vowId = memAfter1.threads[0].id;

  const delta2 = C.validateDelta({
    events: [{ round: 2, description: '次周小沈办妥学校旁公寓过户手续。' }],
    chapterSummary: '周五立契戴镯，次周办妥公寓过户。',
    threads: { upsert: [], resolve: [{ id: vowId, reason: '公寓已过户完成' }] },
  }, memAfter1, [2], 'b2');

  assert.equal(delta2.threads.resolve.length, 0);
  assert.equal(delta2.threads.upsert.length, 1);
  assert.equal(delta2.threads.upsert[0].state, 'resolved');
  assert.equal(delta2.threads.upsert[0].importance, 'background');
});

test('300-round long-horizon simulation: immutable chapters + key items + vows survive 100 batches with zero loss', () => {
  const totalRounds = 300;
  const rawMessages = [];
  for (let r = 1; r <= totalRounds; r++) {
    rawMessages.push(msg(`玩家第${r}轮输入`, true), msg(`角色第${r}轮回复`, false));
  }
  const allRounds = C.roundsFrom(rawMessages);
  assert.equal(allRounds.length, 300);

  const state = C.emptyState('long-chat');
  state.enabled = true;

  // Simulate 100 batches of 3 rounds each (frequency = 3, chapterSpan = 24 -> 12 sealed volumes + 1 open volume!)
  for (let start = 0; start < totalRounds; start += 3) {
    const mem = C.materialize(state);
    const batchRounds = [start + 1, start + 2, start + 3];
    const volumeNo = Math.floor(start / 24) + 1;

    // Verify lightweight model request NEVER asks it to rewrite already-sealed volumes
    const req = C.requestMessages('预设规则', mem, allRounds.slice(start, start + 3), '');
    const reqPayload = JSON.parse(req[1].content);
    if (start >= 24) {
      assert.ok(reqPayload.已封存前情分卷_只读勿重写.length >= 1);
      assert.equal(reqPayload.当前在途分卷.当前分卷起始轮, (volumeNo - 1) * 24 + 1);
    }

    const events = batchRounds.map(r => ({
      round: r,
      time: `第${r}日`,
      place: `场景${volumeNo}`,
      importance: r === 4 || r === 150 ? 'core' : 'active',
      description: r === 4
        ? '在第4轮定下生死契约并送出祖传祖母绿怀表，约定绝不转手他人。'
        : `第${r}轮具体因果事件经过，记录关键行动与结果。`,
      consequences: r === 299 ? ['幕后密信刚送达书房暗格，女主尚不知情'] : [],
      item: r === 4
        ? { name: '祖传祖母绿怀表', reason: '第4轮赠予清砚贴身保管' }
        : r === 180
          ? { name: '祖传祖母绿怀表', reason: '第180轮内侧刻上两人缩写后重新戴回' }
          : (r % 45 === 0 ? { name: `阶段信物_${r}`, reason: `第${r}轮获得` } : null),
    }));

    const threadsUpsert = start === 0
      ? [{ id: 'new-vow', kind: '誓言', title: '生死同盟誓言', content: '无论局势如何变化绝不背弃彼此', state: 'open', importance: 'core' }]
      : [];

    const delta = C.validateDelta({
      scene: {
        time: `第${start + 3}日夜晚`,
        location: `场景${volumeNo}`,
        present: ['男主', '女主'],
        secrets: ['暗格密信未拆封，女主尚不知情'],
      },
      events,
      chapterTitle: `卷题_${volumeNo}`,
      chapterSummary: `这是第${volumeNo}阶段独有核心剧情坐标【ANCHOR_VOL_${volumeNo}】，完整记录本阶段24轮关键转折。`,
      threads: { upsert: threadsUpsert, resolve: [] },
    }, mem, batchRounds, `b-${start}`, { chapterSpan: 24 });

    state.history.push(C.makeBatch(delta, allRounds, start));
  }

  // Validate full state durability through serialize/restore
  const restoredState = C.validateState(JSON.parse(JSON.stringify(state)));
  const finalMem = C.materialize(restoredState);

  assert.equal(finalMem.through, 300);
  assert.equal(finalMem.chapters.length, 12, '288 rounds = 12 sealed 24-round chapters');
  assert.equal(finalMem.openChapter.fromRound, 289);
  assert.equal(finalMem.openChapter.toRound, 300);

  const promptBody = C.renderMemory(finalMem, false, 'off', { prompt: true, omitRecentRounds: 5 });

  // 1. ALL 12 sealed chapters + Chapter 13 open stage remain 100% intact without any early volume washed away!
  for (let v = 1; v <= 13; v++) {
    assert.match(promptBody, new RegExp(`ANCHOR_VOL_${v}`), `Volume ${v} must not be lost at Round 300`);
  }
  // 2. Round 4 key item updated at Round 180 is STILL present in the permanent item ledger at Round 300!
  assert.match(promptBody, /祖传祖母绿怀表/);
  assert.match(promptBody, /第180轮内侧刻上两人缩写/);
  // 3. Early Round 4 core milestone & Round 1 standing vow are STILL present at Round 300!
  assert.match(promptBody, /生死同盟誓言/);
  assert.match(promptBody, /暗格密信未拆封/);
  // 4. Token budget at 300 rounds stays lean and reasonable (< 8,000 tokens)!
  const estTokens = C.estimateTokens(promptBody);
  assert.ok(estTokens < 8000, `Expected < 8000 tokens at 300 rounds, got ${estTokens}`);

  // 5. Reconcile rollback safety: editing Round 298 cleanly rewinds only the last batch, keeping all 12 sealed chapters intact!
  const editedRounds = allRounds.slice(0, 297);
  const rewound = C.reconcile(restoredState, editedRounds);
  assert.equal(rewound.changed, true);
  const rewoundMem = C.materialize(rewound.state);
  assert.equal(rewoundMem.through, 297);
  assert.equal(rewoundMem.chapters.length, 12);
});

test('legacy 0.3.x saves with director.scene load cleanly and transition smoothly into 0.4.0 chapters', () => {
  const rounds = C.roundsFrom([
    msg('u1', true), msg('a1', false),
    msg('u2', true), msg('a2', false),
  ]);
  const state = C.emptyState('legacy-chat');
  const legacyBatch = {
    id: 'legacy-b1',
    at: '2026-10-10T00:00:00.000Z',
    sources: [rounds[0].signature],
    prefix: C.hash(JSON.stringify([rounds[0].signature])),
    note: '',
    delta: {
      events: [{ round: 1, time: '秋夜', place: '船屋', description: '旧版第1轮事件。', item: { name: '旧信物', reason: '第1轮留存' }, tension: ['平稳'] }],
      corrections: [],
      summary: '【第一阶段（第1轮）】这是旧版存档的累计摘要。',
      threads: { upsert: [], resolve: [] },
      suggestions: [],
      director: {
        schema: 2,
        channel: '危机',
        pace: '转折',
        scene: {
          time: { value: '秋夜子时', basis: '正文' },
          location: { value: '哈德逊河船屋', basis: '正文' },
          present: [{ actor: 'John', basis: '正文' }, { actor: 'Rong', basis: '正文' }],
          knowledge: [{ actor: 'John', knows: '已暗中安排替身登机，Rong尚不知情', basis: '正文' }],
        },
      },
    },
  };
  state.history.push(legacyBatch);

  const validatedLegacy = C.validateState(state);
  const mem1 = C.materialize(validatedLegacy);
  assert.equal(mem1.through, 1);
  assert.equal(mem1.scene.location, '哈德逊河船屋');
  assert.match(mem1.scene.secrets[0], /替身登机/);

  // Now play Round 2 with v0.4.0 chaptered format: Round 1 legacy summary is locked as Volume 1, Round 2 starts openChapter!
  const delta2 = C.validateDelta({
    events: [{ round: 2, time: '次日清晨', place: '甲板', description: '新版第2轮事件。', item: null }],
    chapterTitle: '甲板新篇',
    chapterSummary: '次日清晨两人在甲板核对航线。',
    threads: { upsert: [], resolve: [] },
  }, mem1, [2], 'new-b2');
  validatedLegacy.history.push(C.makeBatch(delta2, rounds, 1));

  const mem2 = C.materialize(validatedLegacy);
  assert.equal(mem2.through, 2);
  assert.equal(mem2.chapters.length, 1);
  assert.match(mem2.chapters[0].summary, /旧版存档的累计摘要/);
  assert.equal(mem2.openChapter.fromRound, 2);
  const rendered = C.renderMemory(mem2, false, 'off', { prompt: true });
  assert.match(rendered, /旧版存档的累计摘要/);
  assert.match(rendered, /次日清晨两人在甲板核对航线/);
  assert.match(rendered, /旧信物/);
  assert.doesNotMatch(rendered, /导演运行台|大事推进器/);
});

test('roundsFrom preserves /hide hidden user & character messages while skipping genuine non-story system cards', () => {
  const messages = [
    { mes: '欢迎来到酒馆', is_user: false, is_system: true, name: 'System', force_avatar: 'img/five.png', extra: { uses_system_ui: true } },
    { mes: '第0楼开场白（未隐藏）', is_user: false, is_system: false, name: '许今闻' },
    { mes: '第1轮玩家输入（已被 /hide 隐藏）', is_user: true, is_system: true, name: '清砚' },
    { mes: '场外备注卡片', is_user: false, is_system: true, name: 'Note', extra: { type: 'comment' } },
    { mes: '第1轮角色回复（已被 /hide 隐藏）', is_user: false, is_system: true, name: '许今闻' },
    { mes: '工具调用回显', is_user: false, is_system: true, name: 'System', extra: { isSmallSys: true, tool_invocations: [{}] } },
    { mes: '第2轮玩家输入（可见）', is_user: true, is_system: false, name: '清砚' },
    { mes: '第2轮角色回复（可见）', is_user: false, is_system: false, name: '许今闻' },
  ];

  const rounds = C.roundsFrom(messages);
  assert.equal(rounds.length, 2, 'Hidden dialogue floors must still form 2 complete story rounds');
  assert.equal(rounds[0].messages.length, 3, 'Round 1 includes greeting + hidden user + hidden assistant');
  assert.match(rounds[0].messages[1].text, /第1轮玩家输入/);
  assert.match(rounds[0].messages[2].text, /第1轮角色回复/);

  // Toggling /hide <-> /unhide MUST NOT alter round signatures at all!
  const unhidden = messages.map((m, idx) => (idx === 2 || idx === 4 ? { ...m, is_system: false } : m));
  const roundsAfterUnhide = C.roundsFrom(unhidden);
  assert.deepEqual(
    rounds.map(r => r.signature),
    roundsAfterUnhide.map(r => r.signature),
    '/hide and /unhide must never change round signatures',
  );
});

test('smartReconcile protects worldbook memory across typo edits, partial batch trims, and large deletions + vault restore', () => {
  const raw = [{ mes: '开场白A', is_user: false, name: '许今闻', is_system: false }];
  for (let r = 1; r <= 10; r++) {
    raw.push(msg(`玩家第${r}轮`, true, '清砚'), msg(`角色第${r}轮`, false, '许今闻'));
  }
  const rounds10 = C.roundsFrom(raw);
  const state = C.emptyState('chat-guard');
  state.enabled = true;

  // Single 10-round batch (simulating user summarizing Rounds 1-10 in one shot)
  const delta10 = C.validateDelta({
    events: rounds10.map(r => ({ round: r.round, description: `第${r.round}轮事件归档记录。` })),
    chapterTitle: '初遇十轮',
    chapterSummary: '第1至10轮完整主线纪要。',
    threads: { upsert: [{ id: 'v1', kind: '约定', title: '周末看展', content: '约定周六看画展' }], resolve: [] },
  }, C.emptyMemory(), rounds10.map(r => r.round), 'batch-10');
  state.history.push(C.makeBatch(delta10, rounds10, 0));

  // Case 1: Editing a typo in Round 2 or greeting MUST NOT lose any of the 10 rounds!
  const typoRaw = structuredClone(raw);
  typoRaw[0].mes = '开场白A（修正错别字）';
  typoRaw[3].mes = '玩家第2轮（修了一个标点！）';
  const typoRounds = C.roundsFrom(typoRaw);
  const afterTypo = C.smartReconcile(state, typoRounds);
  assert.equal(afterTypo.action, 'reanchored');
  assert.equal(afterTypo.removed, 0);
  assert.equal(C.materialize(afterTypo.state).through, 10);
  assert.equal(C.reconcile(afterTypo.state, typoRounds).changed, false);

  // Case 2: Deleting ONLY the last round (Round 10 -> 9 rounds left) trims cleanly to 9 instead of wiping the whole 10-round batch to 0, AND backs up 10 rounds in vault!
  const rounds9 = typoRounds.slice(0, 9);
  const afterTrim1 = C.smartReconcile(afterTypo.state, rounds9);
  assert.equal(afterTrim1.action, 'trimmed');
  assert.equal(C.materialize(afterTrim1.state).through, 9, 'Must keep Rounds 1-9 intact inside a 10-round batch!');
  assert.equal(afterTrim1.state.vault?.through, 10, 'Original 10-round archive is safely stored in vault');
  // Verify trimmed state passes full disk persistence validation
  const persistedTrimmed = C.validateState(JSON.parse(JSON.stringify(afterTrim1.state)));
  assert.equal(C.materialize(persistedTrimmed).through, 9);
  assert.equal(persistedTrimmed.vault?.through, 10);

  // Case 3: Large deletion (e.g. sudden drop from 9 rounds to 2 rounds or 0 rounds) triggers holdMismatch lock — ZERO worldbook data erased!
  const suddenZero = C.smartReconcile(persistedTrimmed, []);
  assert.equal(suddenZero.action, 'held');
  assert.equal(suddenZero.state.holdMismatch, true);
  assert.equal(C.materialize(suddenZero.state).through, 9, 'Worldbook memory MUST NOT be wiped to 0!');
  assert.equal(suddenZero.state.vault?.through, 10, 'Highest 10-round vault backup is preserved, not overwritten by 9-round state');

  // Case 4: One-click restoreFromVault recovers all 10 rounds with 0 API calls!
  const restored10 = C.restoreFromVault(suddenZero.state, typoRounds);
  assert.equal(restored10.holdMismatch, false);
  assert.equal(C.materialize(restored10).through, 10);
  assert.match(C.materialize(restored10).summary, /第1至10轮完整主线纪要/);
});

test('applyManualMemoryEdit supports multi-section direct edit, delete, token trimming, persistence and vault restore (0 API calls)', () => {
  const raw = [{ mes: '开场白', is_user: false, name: '许今闻', is_system: false }];
  for (let r = 1; r <= 6; r++) {
    raw.push(msg(`玩家第${r}轮`, true, '清砚'), msg(`角色第${r}轮`, false, '许今闻'));
  }
  const rounds6 = C.roundsFrom(raw);
  const state = C.emptyState('chat-manual-edit');
  state.enabled = true;

  const delta3 = C.validateDelta({
    events: [
      { round: 1, time: '清晨', place: '客栈', description: '第1轮冗余闲聊。', item: null },
      { round: 2, time: '午后', place: '茶楼', description: '第2轮误记细节。', item: { name: '误记玉佩', reason: 'AI 记错了' }, consequences: ['旧暗线'] },
      { round: 3, time: '黄昏', place: '渡口', description: '第3轮关键渡江。', item: { name: '青铜钥匙', reason: '主角收在袖中' } },
    ],
    chapterTitle: '旧标题',
    chapterSummary: '一段很长很啰嗦的旧阶段纪要，里面有不少可以手动精简掉的多余字句和一处细节误差。',
    scene: { time: '黄昏', location: '渡口', present: ['许今闻', '清砚', '路人甲'], secrets: ['旧秘密A', '误记秘密B'] },
    threads: {
      upsert: [
        { id: 't-vow', kind: '约定', title: '误记的誓言', content: 'AI 脑补的约定', status: '进行中' },
        { id: 't-clue', kind: '线索', title: '渡口密信', content: '尚未拆封', unknown: '寄件人不明', status: '待查' },
      ],
      resolve: [],
    },
  }, C.emptyMemory(), [1, 2, 3], 'b-1');
  state.history.push(C.makeBatch(delta3, rounds6, 0));

  const memBefore = C.materialize(state);
  const vowThread = memBefore.threads.find(t => t.title === '误记的誓言');
  const clueThread = memBefore.threads.find(t => t.title === '渡口密信');
  assert.ok(vowThread && clueThread);
  const beforeTokens = C.estimateTokens(C.renderMemory(memBefore, false, 'off', { prompt: true }));

  // Multi-section direct manual edit in a single atomic batch
  const edited = C.applyManualMemoryEdit(state, rounds6, {
    scene: { time: '入夜', location: '渡口客船', present: ['许今闻', '清砚'], secrets: ['旧秘密A'] },
    chapters: [],
    openChapter: { fromRound: 1, toRound: 3, title: '渡江', summary: '两人黄昏渡江，主角收起青铜钥匙。' },
    threads: [
      { id: clueThread.id, kind: '案件', title: '渡口密信', known: '已确认来自东玄暗桩', unknown: '', status: '已结案', state: 'resolved' },
      { id: 't-manual-new', kind: '约定', title: '三日后城门汇合', known: '三日后戌时西门见', unknown: '需带青铜钥匙', status: '进行中', state: 'open' },
    ],
    removedThreadIds: [vowThread.id],
    events: [
      { round: 2, time: '午后', place: '茶楼二楼', description: '第2轮修正后的真实经过。', item: null, consequences: ['新暗线'] },
    ],
    removedEventRounds: [1],
  });

  assert.equal(edited.changed, true);
  // Persist & reload via validateState to verify 100% disk round-trip fidelity
  const reloaded = C.validateState(JSON.parse(JSON.stringify(edited.state)));
  const mem = C.materialize(reloaded);

  assert.equal(mem.through, 3, 'Deleting event row 1 MUST NOT rewind archived round count');
  assert.deepEqual(mem.scene, { time: '入夜', location: '渡口客船', present: ['许今闻', '清砚'], secrets: ['旧秘密A'] });
  assert.equal(mem.openChapter.title, '渡江');
  assert.equal(mem.openChapter.summary, '两人黄昏渡江，主角收起青铜钥匙。');
  assert.equal(mem.threads.some(t => t.id === vowThread.id), false, 'User-deleted vow thread must be completely removed');
  assert.equal(mem.threads.find(t => t.id === clueThread.id)?.state, 'resolved');
  assert.equal(mem.threads.find(t => t.id === clueThread.id)?.kind, '案件', 'User-edited thread kind survives disk restore');
  assert.equal(mem.threads.find(t => t.id === clueThread.id)?.importance, 'background', 'Resolved thread drops out of prompt injection');
  assert.equal(mem.threads.some(t => t.title === '三日后城门汇合'), true, 'Manually added thread is preserved');
  assert.deepEqual(mem.events.map(e => e.round), [2, 3], 'Round 1 redundant event removed while Rounds 2-3 preserved');
  assert.equal(mem.events.find(e => e.round === 2)?.item, null, 'Clearing misrecorded item removes it from ledger');
  assert.equal(mem.events.find(e => e.round === 2)?.description, '第2轮修正后的真实经过。');

  const promptAfter = C.renderMemory(mem, false, 'off', { prompt: true });
  const afterTokens = C.estimateTokens(promptAfter);
  assert.ok(afterTokens < beforeTokens, `Manual trimming should reduce prompt tokens (${beforeTokens} -> ${afterTokens})`);
  assert.doesNotMatch(promptAfter, /误记玉佩|误记的誓言|路人甲|误记秘密B|尚未拆封/);
  assert.match(promptAfter, /三日后城门汇合/);
  assert.match(promptAfter, /两人黄昏渡江/);

  // Reconcile stays clean on Rounds 1-6 (next auto-summary continues cleanly from Round 4!)
  assert.equal(C.reconcile(reloaded, rounds6).changed, false);

  // Vault automatically captured pre-edit snapshot and restores cleanly
  assert.equal(reloaded.vault?.through, 3);
  const restored = C.restoreFromVault(reloaded, rounds6);
  const restoredMem = C.materialize(restored);
  assert.equal(restoredMem.events.length, 3);
  assert.equal(restoredMem.threads.some(t => t.id === vowThread.id), true);
});

test('v0.5.0 pinnedFacts work from Round 0, render at top of prompt, feed requestMessages, and stay backward-compatible', () => {
  // Old 0.4.x save without pinnedFacts field loads cleanly with []
  const legacyState = C.emptyState('old-chat');
  delete legacyState.pinnedFacts;
  const validatedLegacy = C.validateState(legacyState);
  assert.deepEqual(validatedLegacy.pinnedFacts, []);
  assert.deepEqual(C.materialize(validatedLegacy).pinnedFacts, []);

  // Round 0 pinnedFacts render immediately with 0 archived rounds
  const updated = C.updatePinnedFacts(validatedLegacy, [
    { id: 'pin-1', text: '清砚对花生严重过敏，误食会呼吸困难' },
    { id: 'pin-2', text: '两人已在老宅祠堂私下立约，外人尚不知情' },
  ]);
  assert.equal(updated.changed, true);
  const persisted = C.validateState(JSON.parse(JSON.stringify(updated.state)));
  const mem0 = C.materialize(persisted);
  assert.equal(mem0.pinnedFacts.length, 2);

  const renderedAtZero = C.renderMemory(mem0, false, 'off', { prompt: true });
  assert.match(renderedAtZero, /^【置顶铁律（玩家手写 · 绝对不可遗忘或改写）】/);
  assert.match(renderedAtZero, /清砚对花生严重过敏/);
  assert.match(renderedAtZero, /老宅祠堂私下立约/);

  // Summarization request passes pinnedFacts as read-only highest-priority constraints
  const rounds = C.roundsFrom([msg('u1', true), msg('a1', false)]);
  const req = C.requestMessages('规则', mem0, rounds, '');
  const payload = JSON.parse(req[1].content);
  assert.deepEqual(payload.玩家置顶铁律_只读最高优先级, [
    '清砚对花生严重过敏，误食会呼吸困难',
    '两人已在老宅祠堂私下立约，外人尚不知情',
  ]);

  // After archiving Round 1, pinnedFacts STILL appear at the very top of rendered prompt
  const d1 = C.validateDelta({
    events: [{ round: 1, description: '第1轮初遇。' }],
    chapterTitle: '初遇',
    chapterSummary: '两人在雨巷初遇。',
    threads: { upsert: [], resolve: [] },
  }, mem0, [1], 'b1');
  persisted.history.push(C.makeBatch(d1, rounds, 0));
  const renderedAfter = C.renderMemory(C.materialize(persisted), false, 'off', { prompt: true });
  const pinIdx = renderedAfter.indexOf('【置顶铁律');
  const sumIdx = renderedAfter.indexOf('【分卷主线纪要】');
  assert.ok(pinIdx > 0 && pinIdx < sumIdx, 'Pinned facts must precede chapter chronicle in prompt');
});

test('v0.5.0 rollbackLatestBatch pops latest round-bearing batch and preserves full snapshot in vault', () => {
  const rounds = C.roundsFrom([
    msg('u1', true), msg('a1', false),
    msg('u2', true), msg('a2', false),
    msg('u3', true), msg('a3', false),
    msg('u4', true), msg('a4', false),
  ]);
  let state = C.emptyState('rb-chat');
  state.enabled = true;

  const d1 = C.validateDelta({
    events: [{ round: 1, description: 'R1' }, { round: 2, description: 'R2' }],
    chapterTitle: '卷一',
    chapterSummary: '前两轮摘要。',
    threads: { upsert: [], resolve: [] },
  }, C.materialize(state), [1, 2], 'b1');
  state.history.push(C.makeBatch(d1, rounds, 0));

  const d2 = C.validateDelta({
    events: [{ round: 3, description: 'R3' }, { round: 4, description: 'R4' }],
    chapterTitle: '卷一',
    chapterSummary: '前四轮摘要。',
    threads: { upsert: [], resolve: [] },
  }, C.materialize(state), [3, 4], 'b2');
  state.history.push(C.makeBatch(d2, rounds, 2));

  // Add a trailing 0-round manual edit on top of batch 2
  state = C.applyManualMemoryEdit(state, rounds, {
    events: [{ round: 4, time: '深夜', place: '庭院', description: 'R4手改版' }],
  }).state;
  assert.equal(C.materialize(state).through, 4);

  const rolled = C.rollbackLatestBatch(state);
  assert.equal(rolled.oldThrough, 4);
  assert.equal(rolled.newThrough, 2);
  assert.equal(rolled.removedRounds, 2);
  assert.equal(rolled.memory.through, 2);
  assert.equal(rolled.state.vault?.through, 4);

  // Restoring from vault brings back all 4 rounds including the manual edit
  const restored = C.restoreFromVault(rolled.state, rounds);
  const restoredMem = C.materialize(restored);
  assert.equal(restoredMem.through, 4);
  assert.equal(restoredMem.events.find(e => e.round === 4)?.description, 'R4手改版');
});

test('v0.5.0 AI revision proposal parses self-healed diff, supports selective apply, and restores full vault cleanly', () => {
  const rounds = C.roundsFrom([
    msg('u1', true), msg('a1', false),
    msg('u2', true), msg('a2', false),
    msg('u3', true), msg('a3', false),
  ]);
  let state = C.emptyState('rev-chat');
  state.enabled = true;
  state = C.updatePinnedFacts(state, [{ id: 'pin-old', text: '旧铁律：左臂有伤' }]).state;
  const d1 = C.validateDelta({
    scene: { time: '黄昏', location: '书房', present: ['清砚', '宋仲庭'], secrets: ['机密A'] },
    events: [
      { round: 1, description: '两人在书房激烈决裂。', item: { name: '翡翠镯', reason: '尚未归还' } },
      { round: 2, description: '次日茶楼偶遇。' },
      { round: 3, description: '送回密信。' },
    ],
    chapterTitle: '风波',
    chapterSummary: '两人激烈决裂后在茶楼偶遇。',
    threads: {
      upsert: [{ id: 't-jade', kind: '线索', title: '翡翠镯去向', content: '尚未归还', status: '进行中' }],
      resolve: [],
    },
  }, C.materialize(state), [1, 2, 3], 'b1');
  state.history.push(C.makeBatch(d1, rounds, 0));

  const mem = C.materialize(state);
  const reqMsgs = C.revisionProposalMessages(mem, '把第1轮决裂改轻成拌嘴，把翡翠镯结案，再加一条置顶铁律');
  const reqObj = JSON.parse(reqMsgs[1].content);
  assert.ok(reqObj.当前记忆档案.events.some(e => e.round === 1));

  const messyAiJson = `\`\`\`json
  {
    "reply": "已将第 1 轮改为轻微拌嘴、结案翡翠镯线索，并补充新置顶铁律。",
    "pinnedFactUpdates": [
      { "op": "add", "text": "清砚不喝苦茶" },
    ],
    "threadUpdates": [
      { "op": "resolve", "id": "${mem.threads[0].id}", "status": "已当面归还" },
    ],
    "eventUpdates": [
      { "op": "update", "round": 1, "description": "两人在书房略微拌嘴，并未决裂。" },
    ],
  }
  \`\`\``;

  const proposal = C.parseRevisionProposal(messyAiJson, mem);
  assert.equal(proposal.changes.length, 3);
  assert.deepEqual(proposal.changes.map(c => c.category), ['pinned', 'thread', 'event']);

  // Selectively apply only pinned + event (uncheck thread resolve)
  const selected = proposal.changes.filter(c => c.category !== 'thread').map(c => c.changeId);
  const applied = C.applyRevisionProposal(state, rounds, proposal, selected);
  assert.equal(applied.changed, true);
  assert.equal(applied.appliedCount, 2);

  const reloaded = C.validateState(JSON.parse(JSON.stringify(applied.state)));
  const memAfter = C.materialize(reloaded);
  assert.equal(memAfter.pinnedFacts.length, 2);
  assert.equal(memAfter.events.find(e => e.round === 1)?.description, '两人在书房略微拌嘴，并未决裂。');
  // Thread was unchecked, so it stays open!
  assert.equal(memAfter.threads[0].state, 'open');

  // One-click vault undo restores BOTH the original Round 1 description AND original 1 pinnedFact!
  const undone = C.restoreFromVault(reloaded, rounds);
  const memUndone = C.materialize(undone);
  assert.equal(memUndone.pinnedFacts.length, 1);
  assert.equal(memUndone.events.find(e => e.round === 1)?.description, '两人在书房激烈决裂。');
});

test('v0.5.4 OpenCode Go native support: auto x-opencode-session injection & proxy 1-shot retry preserving auth', async () => {
  assert.match(C.VERSION, /^0\.5\./);
  assert.equal(C.isOpenCodeEndpoint('https://opencode.ai/zen/go/v1'), true);
  assert.equal(C.isOpenCodeEndpoint('https://api.openai.com/v1'), false);
  assert.equal(C.isMissingOpenCodeSessionError('[API 错误] Request is missing x-opencode-session and cannot be'), true);

  // 1) Official OpenCode Go endpoint auto-includes x-opencode-session alongside Authorization
  const ocPayload = C.apiPayload(
    { apiUrl: 'https://opencode.ai/zen/go/v1', model: 'glm-5', maxTokens: 2048, temperature: 0.2, extraBody: '{}' },
    [{ role: 'user', content: 'hi' }],
    'sk-oc-secret',
    { sessionKey: 'mem:chat-1' },
  );
  const ocHeaders = JSON.parse(ocPayload.custom_include_headers);
  assert.equal(ocHeaders.Authorization, 'Bearer sk-oc-secret');
  assert.match(ocHeaders['x-opencode-session'], /^ses_/);

  // 2) Normal custom endpoint stays completely untouched
  const normalPayload = C.apiPayload(
    { apiUrl: 'https://normal-relay.example.com/v1', model: 'gpt-4o-mini', maxTokens: 2048, temperature: 0.2, extraBody: '{}' },
    [{ role: 'user', content: 'hi' }],
    'sk-normal',
  );
  const normalHeaders = JSON.parse(normalPayload.custom_include_headers);
  assert.deepEqual(normalHeaders, { Authorization: 'Bearer sk-normal' });

  // 3) mergeOpenCodeSessionHeader preserves existing JSON Authorization & YAML headers
  const mergedJson = JSON.parse(
    C.mergeOpenCodeSessionHeader('{"Authorization":"Bearer sk-keep"}', 'https://proxy-a.example.com/v1', {
      forceOpenCodeSession: true,
      sessionKey: 'mem:merge-json',
    }),
  );
  assert.equal(mergedJson.Authorization, 'Bearer sk-keep');
  assert.match(mergedJson['x-opencode-session'], /^ses_/);

  const mergedYaml = C.mergeOpenCodeSessionHeader('X-Trace: 1', 'https://proxy-a.example.com/v1', {
    forceOpenCodeSession: true,
    sessionKey: 'mem:merge-yaml',
  });
  assert.match(mergedYaml, /^X-Trace: 1\nx-opencode-session: ses_/);

  // 4) createApi.testConnection against a custom OpenCode proxy returning ZaKa's exact inline "[API 错误]" text:
  //    auto-learns URL, retries once with x-opencode-session AND preserves Bearer Authorization!
  const calls = [];
  const api = createApi({
    context: () => ({ getCurrentChatId: () => 'zaka-chat-1' }),
    request: async (_endpoint, { body }) => {
      calls.push(body);
      const h = JSON.parse(body.custom_include_headers || '{}');
      if (!h['x-opencode-session']) {
        return { choices: [{ message: { content: '[API 错误] Request is missing x-opencode-session and cannot be' } }] };
      }
      assert.equal(h.Authorization, 'Bearer sk-zaka-key');
      return { choices: [{ message: { content: 'OK' } }] };
    },
  });
  const res = await api.testConnection(
    {
      apiMode: 'custom',
      apiUrl: 'https://zaka-opencode-proxy.example.com/v1',
      model: 'kimi-k2.5',
      maxTokens: 2048,
      temperature: 0.2,
      timeoutSeconds: 60,
      extraBody: '{}',
    },
    'sk-zaka-key',
  );
  assert.equal(res.ok, true);
  assert.equal(res.replyPreview, 'OK');
  assert.equal(calls.length, 2);
  assert.match(JSON.parse(calls[1].custom_include_headers)['x-opencode-session'], /^ses_/);
});

test('v0.5.5 matchesRoundPrefix verifies round prefix identically to roundsFrom without regex cleaning or trailing scan', async () => {
  const fs = await import('node:fs');
  const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(C.VERSION, manifest.version);
  assert.equal(C.VERSION, '0.5.10');
  const raw = [
    { mes: '开场白', is_user: false, name: '宋仲庭', is_system: false },
    { mes: '欢迎提示', is_user: false, name: 'System', is_system: true, extra: { type: 'welcome' } },
    msg('玩家第1轮', true, '清砚'),
    msg('<think>长思考</think>角色第1轮<airp_options>选项</airp_options>', false, '宋仲庭'),
    { mes: '隐藏的旧第2轮玩家消息', is_user: true, name: '清砚', is_system: true },
    { mes: '隐藏的旧第2轮角色消息', is_user: false, name: '宋仲庭', is_system: true },
    msg('玩家第3轮', true, '清砚'),
    msg('角色第3轮', false, '宋仲庭'),
  ];
  const rounds = C.roundsFrom(raw, true);
  const sigs2 = rounds.slice(0, 2).map(r => r.signature);
  const sigs3 = rounds.map(r => r.signature);

  assert.equal(C.matchesRoundPrefix(raw, sigs2), true);
  assert.equal(C.matchesRoundPrefix(raw, sigs3), true);

  // Appending a new round after prefix still matches prefix 2
  const extended = [...raw, msg('新第4轮', true, '清砚'), msg('新第4轮回复', false, '宋仲庭')];
  assert.equal(C.matchesRoundPrefix(extended, sigs2), true);
  assert.equal(C.matchesRoundPrefix(extended, sigs3), true);

  // Editing an earlier message inside prefix immediately fails
  const edited = raw.map((m, i) => (i === 2 ? { ...m, mes: '被改过的第1轮' } : m));
  assert.equal(C.matchesRoundPrefix(edited, sigs2), false);

  // Truncating below required prefix fails
  assert.equal(C.matchesRoundPrefix(raw.slice(0, 4), sigs2), false);
});

test('v0.5.9 validateState self-heals externally trimmed batch events (sources=3 vs events=2) without locking archive', () => {
  const rounds = C.roundsFrom([
    msg('u1', true), msg('a1', false),
    msg('u2', true), msg('a2', false),
    msg('u3', true), msg('a3', false),
  ]);
  const state = { ...C.emptyState('chat-heal'), enabled: true };
  const old = C.materialize(state);
  const delta = C.validateDelta({
    events: [
      { round: 1, description: '第1轮事件' },
      { round: 2, description: '第2轮事件' },
      { round: 3, description: '第3轮事件（将被外力删掉）' },
    ],
    chapterTitle: '初遇',
    chapterSummary: '三人初遇。',
    threads: { upsert: [{ id: 't1', kind: '暗线', importance: 'core', content: '神秘钥匙下落不明', status: '待查' }], resolve: [] },
  }, old, [1, 2, 3], 'b1');
  const batch = C.makeBatch(delta, rounds, 0, '');
  state.history.push(batch);

  // 模拟第三方插件直接删除世界书备份里最新一轮事件：sources 仍有 3 条，但 delta.events 只剩 2 条
  const corrupted = JSON.parse(JSON.stringify(state));
  corrupted.history[0].delta.events.pop();
  corrupted.lastError = '记忆备份无法读取：新增记录数量（2）与待整理轮数（3）不一致，未保存。';

  const healed = C.validateState(corrupted);
  assert.equal(healed.history.length, 1);
  assert.equal(healed.history[0].sources.length, 2, '自愈后 sources 应自动裁齐至 2 轮');
  assert.equal(healed.lastError, '', '自愈后应清除旧的轮数不一致报错');
  const mem = C.materialize(healed);
  assert.equal(mem.through, 2, '已记轮数安全回到第 2 轮，第 3 轮重新变为待整理');
  assert.equal(mem.events.length, 2);
  assert.equal(mem.threads.length, 1, '已有线索/线程完整保留');

  // smartReconcile 应能自动重锚定并触发持久化，绝不丢记忆也不卡死
  const rec = C.smartReconcile(healed, rounds);
  assert.equal(rec.changed, true);
  assert.equal(rec.action, 'reanchored');
  assert.equal(rec.newThrough, 2);
});

test('v0.5.10 smartReconcile allowLargeTrim auto-aligns multi-round & zero-round deletes into vault while non-delete load stays protected', () => {
  const raw10 = [];
  for (let r = 1; r <= 10; r++) {
    raw10.push(msg(`u${r}`, true), msg(`a${r}`, false));
  }
  const rounds10 = C.roundsFrom(raw10);
  const state = { ...C.emptyState('chat-del-align'), enabled: true };
  const delta = C.validateDelta({
    events: Array.from({ length: 10 }, (_, i) => ({ round: i + 1, description: `第${i + 1}轮剧情。` })),
    chapterTitle: '长线',
    chapterSummary: '前十轮摘要。',
    threads: { upsert: [], resolve: [] },
  }, C.emptyMemory(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'b1');
  state.history.push(C.makeBatch(delta, rounds10, 0));

  // 1) 非删楼场景（默认 allowLargeTrim=false）：骤降 7 轮或骤降到 0 轮仍触发防清零保护锁
  const held3 = C.smartReconcile(state, rounds10.slice(0, 3));
  assert.equal(held3.action, 'held');
  assert.equal(held3.state.holdMismatch, true);
  assert.equal(C.materialize(held3.state).through, 10);

  const held0 = C.smartReconcile(state, []);
  assert.equal(held0.action, 'held');
  assert.equal(held0.state.holdMismatch, true);

  // 2) 主动删楼场景（allowLargeTrim=true）：批量删 7 轮（10 -> 3）自动对齐，并将完整 10 轮存入 0 Token 保险箱
  const trimmed3 = C.smartReconcile(state, rounds10.slice(0, 3), { allowLargeTrim: true });
  assert.equal(trimmed3.action, 'trimmed');
  assert.equal(trimmed3.changed, true);
  assert.equal(trimmed3.oldThrough, 10);
  assert.equal(trimmed3.newThrough, 3);
  assert.equal(trimmed3.state.holdMismatch, false);
  assert.equal(C.materialize(trimmed3.state).through, 3);
  assert.equal(trimmed3.state.vault?.through, 10, '完整 10 轮原版记忆必须保存在保险箱中');

  // 3) 继续删到 0 轮（删回开场白）：自动重置为 0 轮，保险箱仍完整保留最高的 10 轮备份不被冲掉
  const trimmed0 = C.smartReconcile(trimmed3.state, [], { allowLargeTrim: true });
  assert.equal(trimmed0.action, 'trimmed');
  assert.equal(trimmed0.newThrough, 0);
  assert.equal(trimmed0.state.holdMismatch, false);
  assert.equal(trimmed0.state.vault?.through, 10, '连续删楼后保险箱仍必须保留最初完整的 10 轮备份');

  // 4) 误删后仍可 0 请求从保险箱无损恢复全部 10 轮
  const restored = C.restoreFromVault(trimmed0.state, rounds10);
  assert.equal(C.materialize(restored).through, 10);
});
