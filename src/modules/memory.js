import C from './memory/core.js';
import Engine from './memory/engine.js';
import DEFAULT_PRESET from './memory/preset.js';
import {
  createStorage,
  parseState,
  marker,
  effectiveWorldbookDepth,
  renderWorldbookBody,
  isConstrainedMobileRuntime,
} from './memory/storage.js';
import { createApi, MainAPI, getStMateHandle, readLocalKey, writeLocalKey } from './memory/api.js';
import { prepareHistoryWindow, applyHistoryWindow, historyWindowStatus } from './memory/history-window.js';
import { createSyncGate } from './memory/sync-gate.js';

export const MEMORY_DEFAULTS = Object.freeze({
  apiMode: 'main',
  mainModelOverride: '',
  apiUrl: '',
  model: '',
  temperature: 0.25,
  maxTokens: 8192,
  frequency: 3,
  batchSize: 10,
  chapterSpan: 24,
  timeoutSeconds: 180,
  maxInputChars: 240000,
  depth: 12,
  historyRounds: 5,
  suggestions: false,
  stripCardMemory: true,
  extraBody: '{}',
  preset: DEFAULT_PRESET,
  autoEnableNewChats: true,
  skipLatestRound: false,
  autoAlignOnDelete: true,
  assistantAutoCompress: false,
  assistantWarnTokens: 8000,
  assistantAutoTokens: 12000,
  assistantTargetTokens: 3500,
  // Retained silently as 'off' for backward compatibility with yantai-sync settings validator
  directorMode: 'off',
  directorStrength: 'standard',
  directorRules: '',
});

export const CADENCE_PRESETS = Object.freeze([
  {
    id: 'light',
    label: '省流轻量',
    tagline: '每 5 轮整理 · 留 3 轮原文',
    desc: '更省上下文与调用次数，适合轻松长聊',
    values: { frequency: 5, batchSize: 10, chapterSpan: 24, historyRounds: 3, depth: 8 },
  },
  {
    id: 'balanced',
    label: '标准均衡',
    tagline: '每 3 轮整理 · 留 5 轮原文',
    desc: '文风连贯与上下文成本平衡（默认推荐）',
    values: { frequency: 3, batchSize: 10, chapterSpan: 24, historyRounds: 5, depth: 12 },
  },
  {
    id: 'rich',
    label: '细腻长线',
    tagline: '每 2 轮整理 · 留 8 轮原文',
    desc: '保留更长近文与更细脉络，适合长篇精玩',
    values: { frequency: 2, batchSize: 10, chapterSpan: 24, historyRounds: 8, depth: 18 },
  },
]);

export function detectCadencePreset(cfg = {}) {
  const freq = Number(cfg.frequency);
  const hist = Number(cfg.historyRounds);
  const span = Number(cfg.chapterSpan);
  for (const preset of CADENCE_PRESETS) {
    if (freq === preset.values.frequency && hist === preset.values.historyRounds && span === preset.values.chapterSpan) {
      return preset.id;
    }
  }
  return 'custom';
}

const NUMERIC_FIELDS = {
  frequency: ['每几轮整理一次', 1, 100],
  batchSize: ['单次最多补记几轮', 1, 100],
  chapterSpan: ['每多少轮封存一卷', 9, 120],
  historyRounds: ['保留最近几轮原文（0＝不裁剪）', 0, 100],
  depth: ['世界书插入深度', 0, 100],
  temperature: ['采样温度', 0, 2],
  maxTokens: ['最大输出 Token', 512, 32768],
  timeoutSeconds: ['超时秒数', 30, 900],
  maxInputChars: ['单次输入字符上限', 10000, 2000000],
  assistantWarnTokens: ['过长提醒阈值（估算 Token）', 1000, 100000],
  assistantAutoTokens: ['自动压缩阈值（估算 Token）', 2000, 200000],
  assistantTargetTokens: ['压缩目标（估算 Token）', 1000, 100000],
};

const SVG_ICONS = Object.freeze({
  compass: '<circle cx="12" cy="12" r="9"/><polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  sparkle: '<path d="M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>',
  sliders: '<line x1="4" y1="6" x2="20" y2="6"/><circle cx="9" cy="6" r="2"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15" cy="12" r="2"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="10" cy="18" r="2"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  rotateCcw: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
  mapPin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a3 3 0 0 1 0 5.75"/>',
  eyeOff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  arrowRight: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
});

const FALLBACK_PROMPT_ID = 'yantai_memory_body';

export function diagnoseMissingMemory(gen = null, hasLoreHook = true) {
  if (!hasLoreHook && !gen?.fallbackInjected) {
    return '最近校验未检测到记忆块：当前酒馆缺少世界书动态加载钩子且兜底直注未就绪，建议升级酒馆至 1.13.2+。';
  }
  if (hasLoreHook && !gen?.loreHookSeen) {
    return '最近校验未检测到记忆块：本次发送未触发酒馆世界书加载事件（可能被第三方脚本接管发送链路或酒馆版本较旧）。';
  }
  if (gen?.loreHookSeen && !gen?.loreInjected) {
    switch (gen.loreRejectReason) {
      case 'book_not_in_lores':
        return '最近校验未检测到记忆块：本聊天记忆世界书未进入酒馆扫描列表，请检查聊天世界书绑定。';
      case 'binding_mismatch':
        return '最近校验未检测到记忆块：当前聊天绑定的世界书已变更，请刷新记忆面板重新对齐。';
      case 'owner_mismatch':
      case 'revision_mismatch':
        return '最近校验未检测到记忆块：世界书缓存与当前记忆版本不一致，刷新酒馆后重试即可恢复。';
      default:
        return '最近校验未检测到记忆块：记忆正文未能动态启用，请检查本聊天记忆开关与世界书绑定。';
    }
  }
  if (gen?.loreInjected && !gen?.wiHadMemory) {
    return '最近校验未检测到记忆块：记忆正文已启用但未通过酒馆世界书扫描（请检查世界书预算、触发过滤或第三方世界书脚本）。';
  }
  if (gen?.wiHadMemory || gen?.fallbackInjected) {
    return '最近校验未检测到记忆块：记忆已激活但在最终提示词中丢失（可能被正则、预设/角色脚本或总上下文上限裁掉）。';
  }
  return '最近校验未检测到记忆块，请检查世界书预算或总上下文上限。';
}

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function svgIcon(name, size = 14) {
  const wrap = document.createElement('span');
  wrap.className = 'yt-ico';
  wrap.setAttribute('aria-hidden', 'true');
  const paths = SVG_ICONS[name] || '';
  wrap.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return wrap;
}

function button(text, action, primary = false, iconName = '') {
  const el = node('button', undefined, `yt-button${primary ? ' yt-button-primary' : ''}`);
  el.type = 'button';
  if (iconName) el.append(svgIcon(iconName, 14));
  if (text) el.append(node('span', text));
  el.addEventListener('click', action);
  return el;
}

function miniButton(text, iconName, action, { title = '', danger = false, primary = false } = {}) {
  const cls = `yt-button yt-btn-mini${primary ? ' yt-button-primary' : ''}${danger ? ' yt-btn-danger' : ''}`;
  const el = node('button', undefined, cls);
  el.type = 'button';
  if (title) el.title = title;
  if (iconName) el.append(svgIcon(iconName, 13));
  if (text) el.append(node('span', text));
  el.addEventListener('click', action);
  return el;
}

function section(title, detail, iconName = '') {
  const box = node('section', undefined, 'yt-section');
  const head = node('div', undefined, 'yt-section-head');
  const titleEl = node('h3', undefined, 'yt-section-title');
  if (iconName) titleEl.append(svgIcon(iconName, 14));
  titleEl.append(node('span', title));
  head.append(titleEl);
  if (detail) head.append(node('span', detail, 'yt-section-hint'));
  box.append(head);
  return box;
}

function inputField(label, value, type = 'text') {
  const wrap = node('label', undefined, 'yt-field');
  wrap.append(node('span', label, 'yt-field-label'));
  const el = node(type === 'textarea' ? 'textarea' : 'input', undefined, type === 'textarea' ? 'yt-textarea' : 'yt-input');
  if (type !== 'textarea') el.type = type;
  el.value = value ?? '';
  wrap.append(el);
  return { wrap, input: el };
}

function toggle(label, checked, handler) {
  const wrap = node('label', undefined, 'yt-toggle-row');
  const input = node('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', handler);
  wrap.append(input, node('span', label));
  return { wrap, input };
}

export function validateConfig(candidate) {
  const next = {
    ...MEMORY_DEFAULTS,
    ...candidate,
    directorMode: 'off',
    directorStrength: 'standard',
    directorRules: '',
    suggestions: false,
    stripCardMemory: true,
  };
  if (!['main', 'st_mate_aux', 'custom'].includes(next.apiMode)) throw new Error('请选择有效的记忆连接方式。');
  next.mainModelOverride = String(next.mainModelOverride || '').trim().slice(0, 200);
  next.autoEnableNewChats = next.autoEnableNewChats !== false;
  next.skipLatestRound = Boolean(next.skipLatestRound);
  next.autoAlignOnDelete = next.autoAlignOnDelete !== false;
  next.assistantAutoCompress = Boolean(next.assistantAutoCompress);
  for (const [key, [label, min, max]] of Object.entries(NUMERIC_FIELDS)) {
    next[key] = Number(next[key]);
    if (!Number.isFinite(next[key]) || next[key] < min || next[key] > max || (key !== 'temperature' && !Number.isInteger(next[key]))) {
      throw new Error(`${label}应在 ${min}—${max} 之间。`);
    }
  }
  if (next.batchSize < next.frequency) throw new Error('单次最多补记轮数不能小于整理间隔。');
  if (next.assistantAutoTokens < next.assistantWarnTokens) throw new Error('自动压缩阈值不能低于提醒阈值。');
  if (next.assistantTargetTokens >= next.assistantAutoTokens) throw new Error('压缩目标应低于自动压缩阈值。');
  if (typeof next.preset !== 'string' || !next.preset.trim() || next.preset.length > 200000) {
    throw new Error('整理规则预设不能为空，且最多 20 万字符。');
  }
  if (next.apiMode === 'custom') C.apiPayload(next, [], '');
  return next;
}

export const completionFingerprint = messages => C.hash(JSON.stringify((messages || []).map(m => ({ name: m.name, mes: m.mes, is_user: m.is_user, is_system: m.is_system }))));

export function parseBackup(text, rounds) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('备份文件不是有效 JSON。'); }
  if (data?.type === 'script') throw new Error('这是脚本安装文件，不含聊天记忆。请导入“记忆备份”文件。');
  if (data.format && !['yantai-memory-backup', 'jingdu-memory-backup'].includes(data.format)) {
    throw new Error('请选择砚台或静读导出的记忆备份文件。');
  }
  const state = C.validateState(data.state || data);
  const through = C.materialize(state).through;
  if (Array.isArray(rounds) && rounds.length >= through) {
    return C.reanchorState(state, rounds);
  }
  return { ...state, holdMismatch: through > 0 };
}

export async function createMemory({ host, store, ui }) {
  const savedMem = store.get().memory || {};
  const missing = Object.fromEntries(Object.entries(MEMORY_DEFAULTS).filter(([k]) => savedMem[k] === undefined));
  if (!savedMem.v4ChapteredMigrated) {
    if (!savedMem.frequency || savedMem.frequency === 1) missing.frequency = 3;
    if (!savedMem.historyRounds || savedMem.historyRounds === 3) missing.historyRounds = 5;
    if (!savedMem.depth || savedMem.depth === 4) missing.depth = 12;
    if (!savedMem.chapterSpan) missing.chapterSpan = 24;
    if (Number(savedMem.maxTokens) > 32768) missing.maxTokens = 8192;
    if (!savedMem.assistantWarnTokens || savedMem.assistantWarnTokens <= 3500) missing.assistantWarnTokens = 8000;
    if (!savedMem.assistantAutoTokens || savedMem.assistantAutoTokens <= 5000) missing.assistantAutoTokens = 12000;
    if (!savedMem.assistantTargetTokens || savedMem.assistantTargetTokens <= 1800) missing.assistantTargetTokens = 3500;
    missing.directorMode = 'off';
    missing.preset = DEFAULT_PRESET;
    missing.v4ChapteredMigrated = true;
  }
  if (Object.keys(missing).length) await store.updateModule('memory', missing);

  const config = () => ({
    ...MEMORY_DEFAULTS,
    ...store.get().memory,
    directorMode: 'off',
    suggestions: false,
    stripCardMemory: true,
  });

  let alive = true, generation = null, target = null, pane = 'chat', renderVersion = 0, memoryDirty = false;
  let assistantRunning = false, assistantAnswer = '';
  let revisionRunning = false, revisionInstructionDraft = '', revisionProposal = null;
  let migrationRunning = false;
  let pullingModels = false, pulledCustomModels = [];
  let testingConnection = false, connectionTestResult = null;
  let needsSyncAfterPause = false;
  let statusText = '新聊天自动启用记忆，默认每 3 轮归档一次。', statusKind = 'info', injectionText = '等待下一次生成校验注入状态';
  let allRows = false, draftSettings = null, draftPreset = null, draftApiKey = null;
  let recordEditDraft = null;
  let inlineEditTarget = null;
  let pinnedInputDraft = '', editingPinId = '', editingPinDraft = '';
  let historyPlan = null;
  let renameOpenKey = '', renameDraft = '';
  const noteDrafts = new Map(), autoErrorNotified = new Map(), cleanups = [];

  const copyCapturedMessage = m => {
    const item = { name: m.name, mes: m.mes, is_user: m.is_user, is_system: m.is_system };
    if (m.force_avatar) item.force_avatar = m.force_avatar;
    if (m.extra && typeof m.extra === 'object') {
      item.extra = {
        type: m.extra.type,
        uses_system_ui: m.extra.uses_system_ui,
        isSmallSys: m.extra.isSmallSys,
        tool_invocations: Array.isArray(m.extra.tool_invocations) && m.extra.tool_invocations.length ? [true] : undefined,
        tool_calls: Array.isArray(m.extra.tool_calls) && m.extra.tool_calls.length ? [true] : undefined,
      };
    }
    return item;
  };

  const lightChat = () => {
    const chat = host.currentChat();
    return (!chat || chat.isGroup) ? null : chat;
  };

  const rawMessages = () => {
    const chat = lightChat();
    if (!chat) return [];
    const msgs = chat.messages || [];
    if (generation?.key === chat.key && ['regenerate', 'swipe'].includes(generation.type) && !msgs.at(-1)?.is_user) {
      return msgs.slice(0, -1);
    }
    return msgs;
  };

  const capture = () => {
    const chat = lightChat();
    if (!chat) return null;
    const messages = (chat.messages || []).map(copyCapturedMessage);
    if (generation?.key === chat.key && ['regenerate', 'swipe'].includes(generation.type) && !messages.at(-1)?.is_user) {
      messages.pop();
    }
    return { ...chat, messages };
  };

  function report(message, kind = 'info') {
    statusText = String(message);
    statusKind = kind;
    if (target?.isConnected) {
      const el = target.querySelector('.yt-memory-status-text');
      const dot = target.querySelector('.yt-status-dot');
      if (el) el.textContent = statusText;
      if (dot) dot.dataset.kind = engine?.running ? 'busy' : kind;
      const run = target.querySelector('.yt-memory-run');
      const stop = target.querySelector('.yt-memory-stop');
      if (run) run.disabled = !!engine?.running || !storage.confirmed.get(lightChat()?.key)?.state.enabled;
      if (stop) stop.disabled = !engine?.running;
    }
  }

  const storage = createStorage(host, config, { context: capture, lightContext: lightChat, alive: () => alive, isDirty: () => memoryDirty });
  const api = createApi(host);
  const adapter = { ...storage, ...api, context: capture, rawMessages, key: () => lightChat()?.key, isGenerating: () => !!generation };
  const engine = new Engine(adapter, config, report, {
    onAutoError({ chatKey, message }) {
      const dialogOpen = Boolean(globalThis.document?.getElementById('yt-memory-dialog')?.open);
      if (dialogOpen) return;
      const brief = String(message || '整理未完成').replace(/\s+/g, ' ').trim();
      if (autoErrorNotified.get(chatKey) === brief) return;
      autoErrorNotified.set(chatKey, brief);
      host.toast(`记忆插件自动整理未完成：${brief.slice(0, 72)}（点开记忆面板可一键测活排查）`, 'warning');
    },
    onRunSuccess({ chatKey }) {
      if (chatKey) autoErrorNotified.delete(chatKey);
    },
    onAutoTrim({ fromDelete, oldThrough, newThrough }) {
      if (!fromDelete || oldThrough <= newThrough) return;
      host.toast(
        newThrough > 0
          ? `记忆已随删楼自动对齐至第 ${newThrough} 轮（原 ${oldThrough} 轮已留保险箱，随时可恢复）`
          : `记忆已随删楼重置为 0 轮（原 ${oldThrough} 轮已留保险箱，随时可恢复）`,
        'info',
      );
    },
  });
  const gate = createSyncGate({
    engine,
    isGenerating: () => !!generation,
    onPause: () => { historyPlan = null; },
    onResume: () => {
      if (needsSyncAfterPause && alive) {
        needsSyncAfterPause = false;
        void syncRefresh();
      }
    },
  });

  function requireGenerationReady() {
    if (!gate.paused()) return;
    host.context()?.stopGeneration?.();
    throw new Error('正在交接存档，请等同步完成后再生成回复。');
  }

  const action = fn => async event => {
    const source = event?.currentTarget;
    if (source?.tagName === 'BUTTON') source.disabled = true;
    try { await gate.run(() => fn(event)); }
    catch (error) { report(error.message || String(error), 'error'); host.toast(error.message || String(error), 'error'); }
    finally { if (source?.isConnected) source.disabled = false; }
  };

  // IME & input focus guard: never nuke active inputs or active drafts during background events
  function hasFocusedInputInPanel() {
    const activeEl = globalThis.document?.activeElement;
    if (!activeEl || !target?.isConnected || !target.contains(activeEl)) return false;
    return ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);
  }

  const refresh = async ({ force = false } = {}) => {
    if (!alive || !target?.isConnected) return;
    if (!force && (hasFocusedInputInPanel() || recordEditDraft || inlineEditTarget || revisionProposal || editingPinId)) return;
    await render(target);
  };

  let pendingDeleteAlign = false;
  let deleteAlignSeq = 0;

  const syncRefresh = async () => {
    if (gate.paused()) { needsSyncAfterPause = true; return; }
    const fromDelete = pendingDeleteAlign;
    const seq = deleteAlignSeq;
    try {
      await gate.run(async () => {
        await engine.sync(undefined, { fromDelete });
        if (deleteAlignSeq === seq) pendingDeleteAlign = false;
        memoryDirty = false;
        await refresh();
      });
    } catch (error) { report(error.message, 'error'); }
  };

  async function consentFor(captured, loaded, legacy = false) {
    if (loaded.owned) return true;
    if (loaded.legacy && !legacy) {
      throw new Error('该聊天含旧版静读记忆，请先在整理配置底部点击“读取旧版记忆”完成迁移。');
    }
    if (loaded.book) {
      const message = legacy
        ? '将旧版静读记忆迁入新的砚台聊天世界书（保留原有条目与原文件不变）？'
        : loaded.fork
          ? '这是分支存档副本。为此分支建立独立的记忆世界书并保留匹配记录（原存档不变）？'
          : '当前聊天已绑定聊天世界书。将该书原有条目完整复制到新的砚台记忆世界书并绑定本聊天（原世界书文件不改动）？';
      if (!await ui.confirm(message, { title: '建立独立聊天记忆书', confirmLabel: '建立并绑定' })) return false;
    }
    if (capture()?.key !== captured.key) throw new Error('聊天已切换，请重新操作。');
    storage.allowCreate(captured.key);
    return true;
  }

  async function getView() {
    const chat = capture();
    if (!chat) return null;
    const loaded = await storage.load(chat);
    if (capture()?.key !== chat.key) return null;
    const rounds = C.roundsFrom(chat.messages, true);
    const state = C.smartReconcile(loaded.state, rounds).state;
    return { chat, loaded, rounds, state, memory: C.materialize(state) };
  }

  function memoryEstimate(view) {
    const cfg = config();
    return C.estimateTokens(C.renderMemory(view.memory, false, 'off', {
      prompt: true,
      recentEvents: 8,
      maxThreads: 12,
      omitRecentRounds: Math.max(0, Number(cfg.historyRounds) || 5),
    }));
  }

  function hasRestorableVault(state, memory) {
    if (!state?.vault || !Array.isArray(state.vault.history) || !state.vault.history.length) return false;
    if (Number(state.vault.through) > memory.through) return true;
    return state.vault.history.length !== (state.history?.length || 0);
  }

  async function savePinnedList(view, nextFacts, toastMsg) {
    if (engine.running || generation) throw new Error('主回复或记忆整理进行中，请稍候再保存铁律。');
    const current = await storage.load(view.chat);
    if (!await consentFor(view.chat, current)) return false;
    const res = await engine.setPinnedFacts(nextFacts);
    if (res.changed && toastMsg) {
      report(toastMsg, 'success');
      host.toast(toastMsg, 'success');
    }
    return res.changed;
  }

  async function refreshWorldbookFormatOnly() {
    const fresh = await getView();
    if (!fresh?.state.enabled) throw new Error('请先开启当前聊天的记忆。');
    if (!fresh.memory.through && !fresh.memory.pinnedFacts?.length) throw new Error('当前还没有已整理的记忆。');
    await engine.serial(async () => {
      const current = await storage.load(fresh.chat);
      await storage.save(fresh.chat, current.state, current, () => capture()?.key === fresh.chat.key);
    });
    const afterView = await getView();
    const tokens = afterView ? memoryEstimate(afterView) : 0;
    report(`已刷新世界书注入排版（0 次请求），当前注入约 ${tokens.toLocaleString()} Token。`, 'success');
  }

  async function runOneClickArchiveSlimming() {
    if (migrationRunning || assistantRunning || revisionRunning) throw new Error('记忆助手正在处理另一项请求，请稍候。');
    if (engine.running || generation) throw new Error('主回复或记忆整理进行中，请等完成后再执行精修。');
    const fresh = await getView();
    if (!fresh?.state.enabled) throw new Error('请先开启当前聊天的记忆。');
    if (!fresh.memory.through) throw new Error('当前还没有可精修的记忆。');
    migrationRunning = true;
    try {
      const cfg = config();
      report(`正在按分卷结构梳理前 ${fresh.memory.through} 轮纪要并结案已完成旧线程（1 次请求）…`);
      const payload = await api.payload(cfg, C.migrationMessages(fresh.memory, Math.min(cfg.maxInputChars, 180000)));
      const answer = await api.request(payload, new AbortController().signal, cfg.timeoutSeconds);
      const result = C.validateMigrationOutput(answer, fresh.memory);
      await engine.serial(async () => {
        const current = await storage.load(fresh.chat);
        if (current.state.revision !== fresh.state.revision) throw new Error('记忆在精修期间发生变化，未覆盖。');
        const delta = {
          chapterMode: true,
          replaceChapters: result.replaceChapters,
          openChapter: null,
          events: [],
          corrections: [],
          summary: result.summary,
          threads: result.threads,
          scene: fresh.memory.scene || null,
          suggestions: [],
        };
        const batch = C.makeBatch(delta, fresh.rounds, fresh.memory.through, '记忆助手分卷精修与旧账结案');
        const vault = C.captureVault(current.state.vault, current.state, `分卷精修前备份（共 ${fresh.memory.through} 轮）`);
        await storage.save(fresh.chat, { ...current.state, history: [...current.state.history, batch], compact: null, vault }, current, () => capture()?.key === fresh.chat.key);
      });
      report(`前 ${fresh.memory.through} 轮记忆已重构为锁定分卷（共 ${result.replaceChapters.length} 卷），原始逐轮记录完整保留。`, 'success');
    } finally {
      migrationRunning = false;
    }
  }

  async function runAssistantCompression(level = 2, automatic = false) {
    if (assistantRunning || migrationRunning || revisionRunning) throw new Error('记忆助手正在处理另一项请求，请稍候。');
    if (engine.running || generation) throw new Error('主回复或记忆整理进行中，请稍候。');
    const fresh = await getView();
    if (!fresh?.state.enabled) throw new Error('请先开启当前聊天的记忆。');
    if (!fresh.memory.through) throw new Error('当前还没有可压缩的记忆。');
    assistantRunning = true;
    try {
      const estimate = memoryEstimate(fresh);
      const cfg = config();
      if (automatic && estimate < cfg.assistantAutoTokens) return false;
      report(`${automatic ? '注入长度已超自动压缩阈值，' : ''}正在生成合卷浓缩视图（1 次请求）…`);
      const messages = C.assistantMessages({ ...fresh.memory, compact: null }, level, cfg.assistantTargetTokens);
      const payload = await api.payload(cfg, messages);
      const result = await api.request(payload, new AbortController().signal, cfg.timeoutSeconds);
      const compact = C.validateAssistantOutput(result, fresh.memory, level);
      await engine.serial(async () => {
        const current = await storage.load(fresh.chat);
        if (current.state.revision !== fresh.state.revision) throw new Error('记忆在压缩期间发生变化，未覆盖。');
        await storage.save(fresh.chat, { ...current.state, compact }, current, () => capture()?.key === fresh.chat.key);
      });
      report('已完成合卷浓缩视图并同步世界书，原始分卷与逐轮记录完整保留，可随时撤销。', 'success');
      return true;
    } finally {
      assistantRunning = false;
    }
  }

  async function clearAssistantCompression() {
    const fresh = await getView();
    if (!fresh?.state.compact) { report('当前未使用压缩视图。'); return; }
    await engine.serial(async () => {
      const current = await storage.load(fresh.chat);
      if (current.state.revision !== fresh.state.revision) throw new Error('记忆已变化，未撤销。');
      await storage.save(fresh.chat, { ...current.state, compact: null }, current, () => capture()?.key === fresh.chat.key);
    });
    report('已撤销压缩，恢复完整分卷视图。', 'success');
  }

  async function askAssistant(question, context = '') {
    const text = String(question || '').trim();
    if (!text) throw new Error('请先输入想询问的问题。');
    if (assistantRunning || revisionRunning) throw new Error('记忆助手正在处理中，请稍候。');
    assistantRunning = true;
    try {
      const cfg = config();
      report('记忆助手正在查看当前档案…');
      const payload = await api.payload(cfg, C.assistantQuestionMessages(text, context));
      const answer = await api.request(payload, new AbortController().signal, cfg.timeoutSeconds);
      assistantAnswer = answer;
      report('记忆助手已回复。', 'success');
      return answer;
    } finally {
      assistantRunning = false;
    }
  }

  async function requestRevisionProposal(view, instruction) {
    const text = String(instruction || '').trim();
    if (!text) throw new Error('请先描述希望修改、精简或结案的内容。');
    if (revisionRunning || assistantRunning || migrationRunning) throw new Error('记忆助手正在处理另一项请求，请稍候。');
    if (engine.running || generation) throw new Error('主回复或记忆整理进行中，请稍候再使用编辑助手。');
    revisionRunning = true;
    try {
      const cfg = config();
      report('AI 记忆编辑助手正在拟定修改方案（1 次请求，尚未改动档案）…');
      const messages = C.revisionProposalMessages(view.memory, text);
      const payload = await api.payload(cfg, messages);
      const raw = await api.request(payload, new AbortController().signal, cfg.timeoutSeconds);
      const parsed = C.parseRevisionProposal(raw, view.memory);
      revisionProposal = {
        chatKey: view.chat.key,
        revision: view.state.revision || '',
        reply: parsed.reply,
        changes: parsed.changes,
        selectedIds: new Set(parsed.changes.map(c => c.changeId)),
      };
      report(
        parsed.changes.length
          ? `已生成 ${parsed.changes.length} 项改动预览，请核对后点击「确认应用」。`
          : '助手已完成核对，本次无需改动档案。',
        'success',
      );
    } finally {
      revisionRunning = false;
    }
  }

  async function restoreState(imported, captured, loaded, legacy = false) {
    if (!await consentFor(captured, loaded, legacy)) return;
    engine.cancel('正在导入记忆备份。', false);
    await engine.serial(async () => {
      const fresh = await storage.load(captured);
      await storage.save(
        captured,
        { ...imported, owner: captured.key, enabled: loaded.owned ? loaded.state.enabled : true, pausedByUser: false, lastError: '' },
        { ...fresh, removeLegacy: legacy },
        () => capture()?.key === captured.key,
      );
    });
    report('记忆备份已导入并启用，未发起额外模型请求。', 'success');
    await refresh({ force: true });
  }

  function upload(text, accept, callback) {
    const wrap = node('span', undefined, 'yt-memory-upload');
    const file = node('input');
    file.type = 'file';
    file.accept = accept;
    file.hidden = true;
    file.addEventListener('change', action(async () => {
      const selected = file.files?.[0];
      if (!selected) return;
      try { await callback(selected); } finally { file.value = ''; }
    }));
    wrap.append(button(text, () => file.click()), file);
    return wrap;
  }

  // ==================== TAB 1: 当前总览 ====================
  function renderChat(box, view) {
    if (!view) {
      const empty = section('当前总览', '支持单角色聊天', 'compass');
      empty.append(node('p', host.currentChat()?.isGroup ? '暂不支持群聊模式，请打开单角色存档。' : '尚未打开角色聊天。打开任意单角色对话后会自动开启记忆护航，满 3 轮自动建档。', 'yt-empty'));
      box.append(empty);
      return;
    }

    const { chat, loaded, state, memory, rounds } = view;
    const cfg = config();
    const overview = node('section', undefined, 'yt-section');

    // Chat bar
    const topBar = node('div', undefined, 'yt-chat-bar');
    const titleGroup = node('div', undefined, 'yt-chat-meta');
    const branchLabel = loaded.branchLabel || '';
    const displaySub = branchLabel || chat.id;
    const titleNode = node('strong', `${chat.name || '当前角色'} · ${displaySub}`, 'yt-memory-chat-name');
    if (branchLabel && branchLabel !== chat.id) {
      titleNode.title = `原存档文件：${chat.id}`;
    }
    const renameToggleBtn = miniButton(
      renameOpenKey === chat.key ? '收起' : (branchLabel || loaded.owned ? '改名' : '命名支线'),
      'edit',
      () => {
        if (renameOpenKey === chat.key) {
          renameOpenKey = '';
          renameDraft = '';
        } else {
          renameOpenKey = chat.key;
          renameDraft = branchLabel || (loaded.owned && loaded.book
            ? loaded.book.replace(new RegExp(`^砚台记忆-${String(chat.name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-`), '')
            : '');
        }
        void refresh({ force: true });
      },
    );
    renameToggleBtn.classList.add('yt-rename-trigger');
    titleGroup.append(titleNode, renameToggleBtn);
    if (loaded.charBooks?.length) {
      const coPill = node('span', `角色书并存：${loaded.charBooks.join('、')}`, 'yt-pill');
      coPill.title = '与角色卡自带世界书完全叠加生效，互不覆盖';
      titleGroup.append(coPill);
    }
    const enabledToggle = toggle('启用本聊天记忆', state.enabled, action(async event => {
      const checkbox = event.currentTarget;
      const next = checkbox.checked;
      try {
        const current = await storage.load(chat);
        if (next && !await consentFor(chat, current)) { checkbox.checked = false; return; }
        await engine.setEnabled(next);
        await refresh({ force: true });
      } catch (error) {
        checkbox.checked = state.enabled;
        throw error;
      }
    }));
    topBar.append(titleGroup, enabledToggle.wrap);
    overview.append(topBar);

    // Inline branch rename box
    if (renameOpenKey === chat.key) {
      const renameBox = node('div', undefined, 'yt-subpanel yt-rename-box');
      const charPart = String(chat.name || '聊天').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 20) || '聊天';
      const renameField = inputField('当前存档支线名（联动角色书架与记忆世界书名）', renameDraft);
      renameField.input.placeholder = '例如：开场白3·雪夜 / 黑狼犬AU线（留空恢复原名）';
      renameField.input.maxLength = 48;
      const hintLine = node('p', '', 'yt-muted yt-rename-hint');
      const updateRenameHint = val => {
        const v = String(val || '').replace(/[\\/:*?"<>|]/g, '').trim();
        if (!v) {
          hintLine.textContent = loaded.owned && loaded.book
            ? `留空保存将恢复原存档显示名，已有世界书「${loaded.book}」不变。`
            : '命名后，首次满轮整理时会自动按该名称建立记忆世界书。';
          return;
        }
        const preview = v.startsWith('砚台记忆-') ? v : `砚台记忆-${charPart}-${v}`;
        hintLine.textContent = loaded.owned && loaded.book
          ? `保存后将同步重命名世界书为「${preview}」（自动迁移并清理旧名）。`
          : `首次满轮整理时将建立世界书「${preview}」。`;
      };
      updateRenameHint(renameDraft);
      renameField.input.addEventListener('input', () => {
        renameDraft = renameField.input.value;
        updateRenameHint(renameDraft);
      });
      const submitRename = action(async () => {
        if (engine.running || generation) throw new Error('主回复或记忆整理进行中，请稍候再改名。');
        const result = await engine.serial(() => storage.renameBranchAndBook(chat, renameField.input.value, () => capture()?.key === chat.key));
        renameOpenKey = '';
        renameDraft = '';
        if (result.renamedBook) {
          report(`已重命名支线与记忆世界书为「${result.book}」。`, 'success');
        } else if (result.branchLabel) {
          report(`已保存支线名「${result.branchLabel}」。`, 'success');
        } else {
          report('已恢复默认存档显示名。', 'info');
        }
        await refresh({ force: true });
      });
      renameField.input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          void submitRename(e);
        }
      });
      const renameActions = node('div', undefined, 'yt-inline');
      renameActions.append(
        button('保存名称', submitRename, true, 'check'),
        button('取消', () => { renameOpenKey = ''; renameDraft = ''; void refresh({ force: true }); }),
      );
      renameBox.append(renameField.wrap, hintLine, renameActions);
      overview.append(renameBox);
    }

    if (loaded.fork) overview.append(node('p', '检测到分支存档副本，已默认暂停记忆；勾选上方开关可为此分支建立独立记忆书。', 'yt-notice'));
    if (loaded.legacy) overview.append(node('p', '检测到旧版静读记忆，可在「整理配置 → 备份与导入导出」中一键迁移接管。', 'yt-notice'));

    // Human-language Memory Health Card
    const estimate = memoryEstimate(view);
    const pending = Math.max(0, rounds.length - memory.through);
    const sealedCount = memory.chapters?.length || (memory.through > 0 && !memory.openChapter ? 1 : 0);
    const omittedRounds = (cfg.historyRounds > 0 && memory.through > cfg.historyRounds) ? (memory.through - cfg.historyRounds) : 0;
    const pinnedCount = memory.pinnedFacts?.length || 0;

    let healthTone = 'ok';
    let healthTitle = '';
    let healthSub = '';
    if (engine.running) {
      healthTone = 'busy';
      healthTitle = '正在整理新剧情…';
      healthSub = '完成后自动写入本聊天世界书，可继续阅读无需等待';
    } else if (!state.enabled) {
      healthTone = 'paused';
      healthTitle = '本聊天记忆已暂停';
      healthSub = memory.through > 0
        ? `前 ${memory.through} 轮记录已安全留存，重新开启即可无缝续接`
        : '打开上方开关后，满轮自动整理并注入前情';
    } else if (state.holdMismatch && memory.through > rounds.length) {
      healthTone = 'warn';
      healthTitle = `防丢保护已锁定 · 原 ${memory.through} 轮记忆安全保留`;
      healthSub = `当前聊天仅可见 ${rounds.length} 轮，未自动清除世界书（回复时原记忆仍继续生效）`;
    } else if (state.lastError) {
      healthTone = 'error';
      healthTitle = '上次自动整理未完成，旧记忆完好保留';
      healthSub = state.lastError;
    } else if (state.pausedByUser) {
      healthTone = 'warn';
      healthTitle = '自动整理已手动暂停';
      healthSub = '点下方「立即整理」成功后即恢复自动护航';
    } else if (memory.through > 0) {
      healthTone = 'ok';
      healthTitle = `已记住前 ${memory.through} 轮 · 自动护航中`;
      const parts = [];
      const autoEligiblePending = cfg.skipLatestRound ? Math.max(0, pending - 1) : pending;
      if (omittedRounds > 0) parts.push(`发给 AI 已自动省掉前 ${omittedRounds} 轮旧文`);
      if (autoEligiblePending >= cfg.frequency) parts.push(`当前有 ${pending} 轮待归档`);
      else if (pending > 0) {
        parts.push(
          cfg.skipLatestRound
            ? `再聊 ${cfg.frequency - autoEligiblePending} 轮自动整理（最新 1 轮留重 Roll 缓冲）`
            : `再聊 ${cfg.frequency - pending} 轮自动整理`,
        );
      } else parts.push(`保留最近 ${cfg.historyRounds} 轮完整原文`);
      if (pinnedCount > 0) parts.push(`${pinnedCount} 条置顶铁律常驻`);
      healthSub = parts.join(' · ');
    } else {
      healthTone = 'ok';
      healthTitle = `记忆护航已就绪 · 满 ${cfg.frequency} 轮自动建档`;
      const autoReadyRounds = cfg.skipLatestRound ? Math.max(0, rounds.length - 1) : rounds.length;
      const left = Math.max(0, cfg.frequency - autoReadyRounds);
      healthSub = left > 0
        ? `已聊 ${rounds.length} 轮，再聊 ${left} 轮首次整理${cfg.skipLatestRound ? '（留最新 1 轮重 Roll 缓冲）' : ''}${pinnedCount > 0 ? ` · ${pinnedCount} 条置顶铁律已生效` : ''}（0 轮看卡不空建世界书）`
        : `已有 ${rounds.length} 轮可整理，下轮结束自动归档或点下方立即整理`;
    }

    const healthCard = node('div', undefined, 'yt-health-card');
    healthCard.dataset.tone = healthTone;
    const healthTop = node('div', undefined, 'yt-health-head');
    const healthDot = node('span', undefined, 'yt-health-dot');
    const healthCopy = node('div', undefined, 'yt-health-copy');
    healthCopy.append(
      node('strong', healthTitle, 'yt-health-title'),
      node('p', healthSub, 'yt-health-sub'),
    );
    healthTop.append(healthDot, healthCopy);

    const metrics = node('div', undefined, 'yt-health-metrics');
    [
      [`${memory.through}`, '已记轮数'],
      [`${pending}`, '待记轮数'],
      [`${sealedCount}`, '锁定分卷'],
      [estimate.toLocaleString(), '注入估算 Token'],
    ].forEach(([val, lbl]) => {
      const m = node('div', undefined, 'yt-metric');
      m.append(node('strong', val), node('span', lbl));
      metrics.append(m);
    });

    const commands = node('div', undefined, 'yt-inline yt-health-actions');
    const run = button('立即整理', action(async () => {
      await engine.run(true);
      noteDrafts.delete(chat.key);
      await refresh({ force: true });
    }), true, 'play');
    run.classList.add('yt-memory-run');
    run.disabled = !state.enabled || !!engine.running;
    commands.append(run);

    if (engine.running) {
      const stop = button('停止', action(async () => {
        engine.cancel();
        report('已请求停止整理，旧记录完整保留。');
      }), false, 'stop');
      stop.classList.add('yt-memory-stop');
      commands.append(stop);
    } else if (memory.through > 0 && state.enabled && !state.holdMismatch) {
      const rerunBtn = button('重整最近一批', action(async () => {
        if (!await ui.confirm('将回退最近一批整理结果并重新整理（原版会先存入保险箱随时可一键恢复），继续？', { title: '重整最近一批记忆', confirmLabel: '开始重整' })) return;
        await engine.rerunLatestBatch();
        await refresh({ force: true });
      }), false, 'rotateCcw');
      rerunBtn.title = '对最近一次自动整理不满意时，一键退回该批并重新总结';
      commands.append(rerunBtn);
    }

    if (state.lastError) {
      commands.append(button('去测活排查', action(async () => {
        pane = 'settings';
        await refresh({ force: true });
      }), false, 'plug'));
    }
    if (memory.through > 0 && estimate >= cfg.assistantWarnTokens) {
      commands.append(button('去助手精简', action(async () => {
        pane = 'assistant';
        await refresh({ force: true });
      }), false, 'sparkle'));
    }

    const footMeta = node('div', undefined, 'yt-health-foot');
    const bookText = loaded.book
      ? `世界书：${loaded.book}`
      : `世界书：${branchLabel ? `满轮建「${storage.previewBookName(chat)}」` : '首次满轮自动建书'}`;
    footMeta.append(
      node('span', bookText, 'yt-muted'),
      node('span', injectionText, 'yt-muted yt-memory-injection'),
    );

    healthCard.append(healthTop, metrics, commands, footMeta);
    overview.append(healthCard);

    // Hold Mismatch Guard
    if (state.holdMismatch && memory.through > rounds.length) {
      const guardBox = node('div', undefined, 'yt-subpanel yt-guard-box');
      guardBox.append(
        node(
          'p',
          `防丢保护生效中：世界书内已保存完整的 ${memory.through} 轮记忆，多于当前聊天的 ${rounds.length} 轮。插件已锁定保护原记忆，不会自动清除。`,
          'yt-guard-text',
        ),
      );
      const guardActions = node('div', undefined, 'yt-inline');
      const alignLabel = rounds.length > 0
        ? `确认删楼重聊 · 对齐至第 ${rounds.length} 轮（原 ${memory.through} 轮留保险箱）`
        : `确认清空重开 · 重置为 0 轮（原 ${memory.through} 轮留保险箱）`;
      guardActions.append(
        button(alignLabel, action(async () => {
          const msg = rounds.length > 0
            ? `确认将记忆进度对齐到当前第 ${rounds.length} 轮？原有的全部 ${memory.through} 轮记忆仍会妥善保存在保险箱中，随时可一键恢复。`
            : `确认将当前记忆重置为 0 轮？原有的全部 ${memory.through} 轮记忆仍会妥善保存在保险箱中，随时可一键恢复。`;
          if (!await ui.confirm(msg, { title: '确认对齐记忆进度', confirmLabel: '确认对齐' })) return;
          await engine.confirmAlign();
          await refresh({ force: true });
        }), false, 'shield'),
      );
      guardBox.append(guardActions);
      overview.append(guardBox);
    }

    // Vault Undo / Restore Box (supports both floor-deletion rollback AND post-edit / AI-revision undo!)
    if (hasRestorableVault(state, memory)) {
      const vaultBox = node('div', undefined, 'yt-subpanel yt-vault-box');
      const isHigher = Number(state.vault.through) > memory.through;
      const vaultText = isHigher
        ? `保险箱存有「${state.vault.reason || '历史备份'}」（完整第 1—${state.vault.through} 轮，不占提示词 Token），误操作随时可一键恢复：`
        : `保险箱存有「${state.vault.reason || '修改前备份'}」（0 Token），如对刚才的改动不满意可随时一键悔棋：`;
      vaultBox.append(node('p', vaultText, 'yt-guard-text'));
      const vaultActions = node('div', undefined, 'yt-inline');
      vaultActions.append(
        button(isHigher ? `一键无损恢复全部 ${state.vault.through} 轮 · 0 请求` : '一键恢复改动前版本 · 0 请求', action(async () => {
          await engine.restoreVault();
          await refresh({ force: true });
        }), true, 'rotateCcw'),
      );
      vaultBox.append(vaultActions);
      overview.append(vaultBox);
    }

    box.append(overview);

    // Pinned Facts Section (置顶铁律 · 0 API 请求 · 永不被 AI 改写)
    const pinSec = section('置顶铁律', '0 请求硬注入 · 永不被 AI 改写', 'pin');
    const pinList = memory.pinnedFacts || [];
    if (pinList.length) {
      const listEl = node('div', undefined, 'yt-pin-list');
      for (const item of pinList) {
        const row = node('div', undefined, 'yt-pin-item');
        if (editingPinId === item.id) {
          const editInput = node('input', undefined, 'yt-input yt-pin-edit-input');
          editInput.type = 'text';
          editInput.maxLength = 400;
          editInput.value = editingPinDraft;
          editInput.addEventListener('input', () => { editingPinDraft = editInput.value; });
          const commitEdit = action(async () => {
            const cleaned = editInput.value.trim();
            if (!cleaned) throw new Error('铁律内容不能为空；若需删除请点删除按钮。');
            const next = pinList.map(p => (p.id === item.id ? { ...p, text: cleaned } : p));
            editingPinId = '';
            editingPinDraft = '';
            await savePinnedList(view, next, '置顶铁律已更新并同步世界书（0 请求）。');
            await refresh({ force: true });
          });
          editInput.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void commitEdit(e); }
            if (e.key === 'Escape') { editingPinId = ''; editingPinDraft = ''; void refresh({ force: true }); }
          });
          const rowBtns = node('div', undefined, 'yt-pin-item-actions');
          rowBtns.append(
            miniButton('保存', 'check', commitEdit, { primary: true }),
            miniButton('取消', 'x', () => { editingPinId = ''; editingPinDraft = ''; void refresh({ force: true }); }),
          );
          row.append(editInput, rowBtns);
        } else {
          row.append(node('span', '', 'yt-pin-dot'));
          row.append(node('span', item.text, 'yt-pin-text'));
          const rowBtns = node('div', undefined, 'yt-pin-item-actions');
          rowBtns.append(
            miniButton('', 'edit', () => {
              editingPinId = item.id;
              editingPinDraft = item.text;
              void refresh({ force: true });
            }, { title: '编辑此条铁律' }),
            miniButton('', 'x', action(async () => {
              const next = pinList.filter(p => p.id !== item.id);
              await savePinnedList(view, next, '已移除该条置顶铁律。');
              await refresh({ force: true });
            }), { title: '移除此条铁律', danger: true }),
          );
          row.append(rowBtns);
        }
        listEl.append(row);
      }
      pinSec.append(listEl);
    } else {
      pinSec.append(node('p', '写下绝不能忘的硬设定、外貌特征或秘密（如「主角对花生严重过敏」「两人已私下订婚」），会直接置顶注入提示词，不会被 AI 总结冲掉。', 'yt-muted yt-pin-empty'));
    }

    const addRow = node('div', undefined, 'yt-pin-add-row');
    const addInput = node('input', undefined, 'yt-input');
    addInput.type = 'text';
    addInput.maxLength = 400;
    addInput.value = pinnedInputDraft;
    addInput.placeholder = '输入一条绝对不能忘的铁律，回车或点右侧添加…';
    addInput.addEventListener('input', () => { pinnedInputDraft = addInput.value; });
    const submitPin = action(async () => {
      const val = addInput.value.trim();
      if (!val) throw new Error('请先输入铁律内容。');
      const next = [...pinList, { id: `pin-${C.uid()}`, text: val, createdAt: new Date().toISOString() }];
      pinnedInputDraft = '';
      await savePinnedList(view, next, '已添加置顶铁律并立即同步世界书（0 请求）。');
      await refresh({ force: true });
    });
    addInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void submitPin(e); }
    });
    const addBtn = button('添加', submitPin, true, 'plus');
    addRow.append(addInput, addBtn);
    pinSec.append(addRow);
    box.append(pinSec);

    // Collapsible Note / Shortcut to AI Editor
    const noteDetails = node('details', undefined, 'yt-memory-advanced');
    if (state.note || noteDrafts.get(chat.key)) noteDetails.open = true;
    noteDetails.append(node('summary', state.note ? '下轮整理补充备注（已有待生效备注）' : '补充下轮整理备注（或直接让助手改记忆）'));
    const field = inputField('事实修订备注（下次自动整理或点「立即整理」时一并生效）', noteDrafts.get(chat.key) ?? state.note, 'textarea');
    field.input.rows = 2;
    field.input.placeholder = '例如：第 12 轮她只是在心里起意，并未当面说出；或：翡翠手镯仍在右腕未摘下。';
    field.input.addEventListener('input', () => noteDrafts.set(chat.key, field.input.value));
    const saveNoteBtn = button('保存备注', action(async () => {
      if (!state.enabled) throw new Error('请先开启当前聊天的记忆。');
      const current = await storage.load(chat);
      if (!await consentFor(chat, current)) return;
      await engine.saveNote(field.input.value);
      noteDrafts.delete(chat.key);
      report('修订备注已保存，将在下次整理时应用。', 'success');
    }), false, 'check');
    const noteActionRow = node('div', undefined, 'yt-inline');
    noteActionRow.append(saveNoteBtn);
    if (memory.through > 0) {
      noteActionRow.append(
        button('让记忆助手直接帮改', action(async () => {
          pane = 'assistant';
          await refresh({ force: true });
        }), false, 'sparkle'),
        button('去记忆档案手动编辑', action(async () => {
          pane = 'records';
          await refresh({ force: true });
        }), false, 'edit'),
      );
    }
    noteDetails.append(field.wrap, noteActionRow);
    box.append(noteDetails);
  }

  // ==================== TAB 2: 记忆档案 (故事手账卡 + 轻量就地编辑 + 全局编辑) ====================
  function createRecordEditDraft(view) {
    const mem = view.memory;
    const usesCompact = Boolean(mem.compact && mem.compact.through === mem.through && mem.compact.summary);
    const usesChapters = Boolean((mem.chapters && mem.chapters.length > 0) || mem.openChapter);
    return {
      chatKey: view.chat.key,
      revision: view.state.revision || '',
      usesCompact,
      compactSummary: mem.compact?.summary || '',
      usesChapters,
      chapters: C.clone(mem.chapters || []),
      openChapter: mem.openChapter ? C.clone(mem.openChapter) : null,
      summary: mem.summary || '',
      scene: {
        time: mem.scene?.time || '',
        location: mem.scene?.location || '',
        presentText: Array.isArray(mem.scene?.present) ? mem.scene.present.join('、') : '',
        secretsText: Array.isArray(mem.scene?.secrets) ? mem.scene.secrets.join('\n') : '',
      },
      threads: C.clone(mem.threads || []),
      removedThreadIds: new Set(),
      events: C.clone(mem.events || []),
      removedEventRounds: new Set(),
      expandedEditRounds: new Set(),
    };
  }

  function buildManualEditPayloadFromDraft(draft) {
    const present = String(draft.scene?.presentText || '')
      .split(/[、,，；;]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const secrets = String(draft.scene?.secretsText || '')
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
    const time = String(draft.scene?.time || '').trim();
    const location = String(draft.scene?.location || '').trim();
    const scene = (time || location || present.length || secrets.length)
      ? { time, location, present, secrets }
      : null;

    const payload = {
      scene,
      threads: draft.threads.filter(t => !draft.removedThreadIds.has(t.id)),
      removedThreadIds: [...draft.removedThreadIds],
      events: draft.events.filter(ev => !draft.removedEventRounds.has(ev.round)),
      removedEventRounds: [...draft.removedEventRounds],
    };
    if (draft.usesCompact) payload.compactSummary = draft.compactSummary;
    if (draft.usesChapters) {
      payload.chapters = draft.chapters;
      payload.openChapter = draft.openChapter;
    } else {
      payload.summary = draft.summary;
    }
    return payload;
  }

  async function applyQuickEdit(view, payload, successLabel = '已保存修改并同步世界书（0 请求）') {
    if (engine.running || generation) throw new Error('主回复或记忆整理进行中，请稍候再编辑。');
    const beforeTokens = memoryEstimate(view);
    const res = await engine.applyManualEdit(payload);
    inlineEditTarget = null;
    if (!res.changed) {
      report('未检测到内容变动。', 'info');
      await refresh({ force: true });
      return;
    }
    const afterView = await getView();
    const afterTokens = afterView ? memoryEstimate(afterView) : 0;
    const savedDiff = beforeTokens - afterTokens;
    const diffNote = savedDiff > 0
      ? `，已省 ${savedDiff.toLocaleString()} Token`
      : savedDiff < 0
        ? `（+${Math.abs(savedDiff).toLocaleString()} Token）`
        : '';
    const msg = `${successLabel}${diffNote}；修改前版本已存保险箱。`;
    report(msg, 'success');
    host.toast(msg, 'success');
    await refresh({ force: true });
  }

  async function saveRecordEditDraft(view) {
    if (!recordEditDraft) return;
    const payload = buildManualEditPayloadFromDraft(recordEditDraft);
    recordEditDraft = null;
    await applyQuickEdit(view, payload, '已保存全部手动修改并同步世界书（0 请求）');
  }

  function renderRecordsEditMode(box, view) {
    const draft = recordEditDraft;
    const mem = view.memory;
    const makeActionBar = (top = true) => {
      const bar = node('div', undefined, `yt-edit-bar${top ? '' : ' is-bottom'}`);
      if (top) {
        bar.append(node('p', '全局手动编辑模式（0 次模型请求）：可一次修改多处细节、结案或删去冗余条目压低 Token；保存后立即同步世界书，修改前版本自动留存保险箱。', 'yt-edit-intro'));
      }
      const btns = node('div', undefined, 'yt-inline');
      btns.append(
        button('保存全部修改并同步世界书', action(async () => { await saveRecordEditDraft(view); }), true, 'check'),
        button('放弃修改', action(async () => {
          recordEditDraft = null;
          report('已放弃未保存的手动编辑。', 'info');
          await refresh({ force: true });
        }), false, 'x'),
      );
      bar.append(btns);
      return bar;
    };

    box.append(makeActionBar(true));

    const sceneSec = section('当前场景与知情边界', '清空任意项即移除对应锚点', 'mapPin');
    const sceneGrid = node('div', undefined, 'yt-edit-grid');
    const fTime = inputField('当前时间', draft.scene.time);
    fTime.input.addEventListener('input', () => { draft.scene.time = fTime.input.value; });
    const fLoc = inputField('当前地点', draft.scene.location);
    fLoc.input.addEventListener('input', () => { draft.scene.location = fLoc.input.value; });
    sceneGrid.append(fTime.wrap, fLoc.wrap);
    const fPresent = inputField('在场人物（顿号或逗号分隔）', draft.scene.presentText);
    fPresent.input.placeholder = '例如：角色A、主角';
    fPresent.input.addEventListener('input', () => { draft.scene.presentText = fPresent.input.value; });
    const fSecrets = inputField('双方知情差（每行一条，删行即清除）', draft.scene.secretsText, 'textarea');
    fSecrets.input.rows = 3;
    fSecrets.input.addEventListener('input', () => { draft.scene.secretsText = fSecrets.input.value; });
    sceneSec.append(sceneGrid, fPresent.wrap, fSecrets.wrap);
    box.append(sceneSec);

    if (draft.usesCompact) {
      const compactSec = section('合卷浓缩视图（生效中）', '留空即自动撤销浓缩恢复分卷', 'book');
      const fCompact = inputField('合卷浓缩摘要正文', draft.compactSummary, 'textarea');
      fCompact.input.rows = 7;
      fCompact.input.addEventListener('input', () => { draft.compactSummary = fCompact.input.value; });
      compactSec.append(fCompact.wrap);
      box.append(compactSec);
    }

    if (draft.usesChapters) {
      const chapSec = section('分卷主线纪要', `共 ${draft.chapters.length} 卷已封存${draft.openChapter ? ' + 当前阶段' : ''}`, 'book');
      if (!draft.chapters.length && !draft.openChapter) {
        chapSec.append(node('p', '当前分卷已全部清空，可点击下方按钮补充一段阶段纪要。', 'yt-muted'));
      }
      draft.chapters.forEach((ch, idx) => {
        const card = node('div', undefined, 'yt-edit-card');
        const head = node('div', undefined, 'yt-edit-card-head');
        head.append(node('strong', `第 ${idx + 1} 卷（第 ${ch.fromRound}—${ch.toRound} 轮）`));
        head.append(miniButton('删去本卷', 'trash', action(async () => {
          draft.chapters.splice(idx, 1);
          await refresh({ force: true });
        }), { danger: true }));
        const titleField = inputField('卷标题', ch.title || '');
        titleField.input.addEventListener('input', () => { ch.title = titleField.input.value; });
        const bodyField = inputField('卷纪要正文', ch.summary || '', 'textarea');
        bodyField.input.rows = 5;
        bodyField.input.addEventListener('input', () => { ch.summary = bodyField.input.value; });
        card.append(head, titleField.wrap, bodyField.wrap);
        chapSec.append(card);
      });
      if (draft.openChapter) {
        const oc = draft.openChapter;
        const card = node('div', undefined, 'yt-edit-card');
        const head = node('div', undefined, 'yt-edit-card-head');
        head.append(node('strong', `当前阶段（第 ${oc.fromRound}—${oc.toRound} 轮）`));
        head.append(miniButton('清空', 'trash', action(async () => {
          draft.openChapter = null;
          await refresh({ force: true });
        }), { danger: true }));
        const titleField = inputField('阶段标题', oc.title || '');
        titleField.input.addEventListener('input', () => { oc.title = titleField.input.value; });
        const bodyField = inputField('当前阶段纪要正文', oc.summary || '', 'textarea');
        bodyField.input.rows = 5;
        bodyField.input.addEventListener('input', () => { oc.summary = bodyField.input.value; });
        card.append(head, titleField.wrap, bodyField.wrap);
        chapSec.append(card);
      } else {
        chapSec.append(button('新增当前阶段纪要', action(async () => {
          const lastEnd = draft.chapters.at(-1)?.toRound || 0;
          draft.openChapter = { fromRound: Math.min(mem.through, lastEnd + 1), toRound: mem.through, title: '', summary: '' };
          await refresh({ force: true });
        }), false, 'plus'));
      }
      box.append(chapSec);
    } else {
      const sumSec = section('主线纪要（累计摘要）', '直接改写或精简正文', 'book');
      const fSum = inputField('累计主线纪要', draft.summary, 'textarea');
      fSum.input.rows = 7;
      fSum.input.addEventListener('input', () => { draft.summary = fSum.input.value; });
      sumSec.append(fSum.wrap);
      box.append(sumSec);
    }

    const visibleThreads = draft.threads.filter(t => !draft.removedThreadIds.has(t.id));
    const threadSec = section('线索与约定管理', `共 ${visibleThreads.length} 条`, 'flag');
    const STATE_OPTIONS = [
      ['open', '进行中（注入）'],
      ['blocked', '受阻等待（注入）'],
      ['dormant', '休眠暂存（注入）'],
      ['resolved', '已结案（不占 Token）'],
      ['dropped', '已作废（不占 Token）'],
    ];

    const renderThreadEditorCard = t => {
      const card = node('div', undefined, 'yt-edit-card');
      const head = node('div', undefined, 'yt-edit-card-head yt-edit-thread-head');
      const kindSelect = node('select', undefined, 'yt-select yt-edit-compact-select');
      for (const k of C.KINDS) {
        const opt = node('option', k);
        opt.value = k;
        if (k === t.kind) opt.selected = true;
        kindSelect.append(opt);
      }
      kindSelect.addEventListener('change', () => { t.kind = kindSelect.value; });

      const stateSelect = node('select', undefined, 'yt-select yt-edit-compact-select');
      const curState = t.state || 'open';
      for (const [val, label] of STATE_OPTIONS) {
        const opt = node('option', label);
        opt.value = val;
        if (val === curState) opt.selected = true;
        stateSelect.append(opt);
      }
      const delBtn = miniButton('删除', 'trash', action(async () => {
        if (t.id && mem.threads.some(orig => orig.id === t.id)) draft.removedThreadIds.add(t.id);
        else {
          const i = draft.threads.indexOf(t);
          if (i >= 0) draft.threads.splice(i, 1);
        }
        await refresh({ force: true });
      }), { danger: true });
      head.append(kindSelect, stateSelect, delBtn);

      const fTitle = inputField('标题', t.title || '');
      fTitle.input.addEventListener('input', () => { t.title = fTitle.input.value; });
      const fContent = inputField('已确认内容', t.known || t.content || '', 'textarea');
      fContent.input.rows = 2;
      fContent.input.addEventListener('input', () => { t.known = fContent.input.value; t.content = fContent.input.value; });
      const subGrid = node('div', undefined, 'yt-edit-grid');
      const initialUnknown = t.unknown || (t.due && !['未说明', '未明'].includes(t.due) ? t.due : '');
      const fUnknown = inputField('条件／待解（可留空）', initialUnknown);
      fUnknown.input.addEventListener('input', () => { t.unknown = fUnknown.input.value; t.due = '未说明'; });
      const fStatus = inputField('进展简述', t.status || '');
      fStatus.input.addEventListener('input', () => { t.status = fStatus.input.value; });
      stateSelect.addEventListener('change', () => {
        t.state = stateSelect.value;
        if (['resolved', 'dropped'].includes(t.state) && (!t.status || t.status === '进行中')) {
          t.status = t.state === 'resolved' ? '已结案' : '已作废';
          fStatus.input.value = t.status;
        } else if (t.state === 'open' && ['已结案', '已作废', '已手动结案', '已完成／结案'].includes(t.status)) {
          t.status = '进行中';
          fStatus.input.value = t.status;
        }
      });
      subGrid.append(fUnknown.wrap, fStatus.wrap);
      card.append(head, fTitle.wrap, fContent.wrap, subGrid);
      return card;
    };

    const activeDraftThreads = visibleThreads.filter(t => !['resolved', 'dropped', 'superseded'].includes(t.state || 'open'));
    const closedDraftThreads = visibleThreads.filter(t => ['resolved', 'dropped', 'superseded'].includes(t.state || 'open'));
    if (!activeDraftThreads.length) threadSec.append(node('p', '当前没有进行中的线索或约定。', 'yt-muted'));
    else activeDraftThreads.forEach(t => threadSec.append(renderThreadEditorCard(t)));
    threadSec.append(button('新增一条线索 / 约定', action(async () => {
      draft.threads.push({
        id: `t-manual-${C.uid()}`,
        kind: '约定',
        at: `第 ${mem.through} 轮`,
        people: '未指明',
        title: '',
        content: '',
        due: '未说明',
        status: '进行中',
        state: 'open',
        importance: 'active',
        known: '',
        unknown: '',
        nextEvidence: '',
        lastTouchedRound: mem.through,
        relatedEventIds: [],
      });
      await refresh({ force: true });
    }), false, 'plus'));
    if (closedDraftThreads.length) {
      const closedWrap = node('details', undefined, 'yt-memory-advanced');
      closedWrap.append(node('summary', `已结案／归档事项（${closedDraftThreads.length} 条）`));
      closedDraftThreads.forEach(t => closedWrap.append(renderThreadEditorCard(t)));
      threadSec.append(closedWrap);
    }
    box.append(threadSec);

    const activeEvents = draft.events.filter(ev => !draft.removedEventRounds.has(ev.round));
    const evSec = section('逐轮事件编辑', `保留 ${activeEvents.length} 轮记录 · 删去不改总轮数`, 'clock');
    if (activeEvents.length > 12) {
      evSec.append(button(
        allRows ? '收起为最近 12 轮' : `展开全部 ${activeEvents.length} 轮`,
        action(async () => { allRows = !allRows; await refresh({ force: true }); }),
      ));
    }
    const origEventMap = new Map((mem.events || []).map(e => [e.round, e]));
    const rows = allRows ? activeEvents : activeEvents.slice(-12);
    for (const ev of rows) {
      const orig = origEventMap.get(ev.round);
      const isModified = Boolean(orig && JSON.stringify(ev) !== JSON.stringify(orig));
      const det = node('details', undefined, 'yt-edit-event-card');
      if (draft.expandedEditRounds.has(ev.round)) det.open = true;
      det.addEventListener('toggle', () => {
        if (det.open) draft.expandedEditRounds.add(ev.round);
        else draft.expandedEditRounds.delete(ev.round);
      });
      const sum = node('summary', undefined, 'yt-edit-event-summary');
      const preview = String(ev.description || ev.action || '—').replace(/\s+/g, ' ').slice(0, 42);
      sum.append(
        node('span', `第 ${ev.round} 轮 · ${ev.time || '未明'} · ${ev.place || '未明'}`, 'yt-edit-event-meta'),
        node('span', preview, 'yt-edit-event-preview'),
      );
      if (isModified) sum.append(node('span', '已修改', 'yt-pill yt-edit-badge'));

      const body = node('div', undefined, 'yt-edit-event-body');
      const rowGrid = node('div', undefined, 'yt-edit-grid');
      const fEvTime = inputField('时间', ev.time || '');
      fEvTime.input.addEventListener('input', () => { ev.time = fEvTime.input.value; });
      const fEvPlace = inputField('地点', ev.place || '');
      fEvPlace.input.addEventListener('input', () => { ev.place = fEvPlace.input.value; });
      rowGrid.append(fEvTime.wrap, fEvPlace.wrap);

      const fEvDesc = inputField('因果经过', ev.description || '', 'textarea');
      fEvDesc.input.rows = 3;
      fEvDesc.input.addEventListener('input', () => { ev.description = fEvDesc.input.value; });

      const itemGrid = node('div', undefined, 'yt-edit-grid');
      const fItemName = inputField('关键信物名称（留空移除）', ev.item?.name || '');
      const fItemReason = inputField('信物来历／归属状态', ev.item?.reason || '');
      const syncItem = () => {
        const name = fItemName.input.value.trim();
        const reason = fItemReason.input.value.trim();
        ev.item = name ? { name, reason: reason || '关键物品／归属状态' } : null;
      };
      fItemName.input.addEventListener('input', syncItem);
      fItemReason.input.addEventListener('input', syncItem);
      itemGrid.append(fItemName.wrap, fItemReason.wrap);

      const fCons = inputField('暗线后果（每行一条）', (ev.consequences || []).join('\n'), 'textarea');
      fCons.input.rows = 2;
      fCons.input.addEventListener('input', () => {
        ev.consequences = fCons.input.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      });

      const evActions = node('div', undefined, 'yt-inline');
      evActions.append(miniButton(`删去第 ${ev.round} 轮记录`, 'trash', action(async () => {
        draft.removedEventRounds.add(ev.round);
        draft.expandedEditRounds.delete(ev.round);
        await refresh({ force: true });
      }), { danger: true }));

      body.append(rowGrid, fEvDesc.wrap, itemGrid, fCons.wrap, evActions);
      det.append(sum, body);
      evSec.append(det);
    }
    box.append(evSec);
    box.append(makeActionBar(false));
  }

  function renderRecords(box, view) {
    if (!view) {
      box.append(node('p', '请先打开一个单角色聊天后再查阅记忆档案。', 'yt-empty'));
      return;
    }
    const mem = view.memory;
    if (!mem.through) {
      recordEditDraft = null;
      inlineEditTarget = null;
      if (mem.pinnedFacts?.length) {
        const pinOnly = section('已生效置顶铁律', `${mem.pinnedFacts.length} 条 · 前往总览可增删`, 'pin');
        const list = node('div', undefined, 'yt-pin-list');
        mem.pinnedFacts.forEach(f => {
          const item = node('div', undefined, 'yt-pin-item');
          item.append(node('span', '', 'yt-pin-dot'), node('span', f.text, 'yt-pin-text'));
          list.append(item);
        });
        pinOnly.append(list);
        box.append(pinOnly);
      }
      box.append(node('p', '当前聊天尚无已归档剧情记录。对话满 3 轮或点击「立即整理」后即可在此按手账卡片查阅。', 'yt-empty'));
      return;
    }
    if (recordEditDraft && recordEditDraft.chatKey !== view.chat.key) recordEditDraft = null;
    if (inlineEditTarget && inlineEditTarget.chatKey !== view.chat.key) inlineEditTarget = null;
    if (recordEditDraft) {
      renderRecordsEditMode(box, view);
      return;
    }

    const estTokens = memoryEstimate(view);
    const toolbar = node('div', undefined, 'yt-record-toolbar');
    toolbar.append(node('span', `已归档 ${mem.through} 轮 · 当前注入约 ${estTokens.toLocaleString()} Token`, 'yt-muted'));
    const toolBtns = node('div', undefined, 'yt-inline');
    toolBtns.append(
      miniButton('让助手帮改', 'sparkle', action(async () => {
        pane = 'assistant';
        await refresh({ force: true });
      })),
      miniButton('全局手改（0 请求）', 'edit', action(async () => {
        if (engine.running || generation) throw new Error('主回复或记忆整理进行中，请稍候再进入编辑。');
        inlineEditTarget = null;
        recordEditDraft = createRecordEditDraft(view);
        await refresh({ force: true });
      }), { primary: true }),
    );
    toolbar.append(toolBtns);
    box.append(toolbar);

    // 0. Pinned facts strip (if any)
    if (mem.pinnedFacts?.length) {
      const pinStrip = node('div', undefined, 'yt-journal-card yt-pin-strip');
      const pHead = node('div', undefined, 'yt-card-head');
      const pTitle = node('div', undefined, 'yt-card-title');
      pTitle.append(svgIcon('pin', 13), node('strong', `置顶铁律（${mem.pinnedFacts.length} 条）`));
      pHead.append(pTitle, miniButton('去管理', 'arrowRight', () => { pane = 'chat'; void refresh({ force: true }); }));
      pinStrip.append(pHead);
      const ul = node('div', undefined, 'yt-pin-strip-list');
      mem.pinnedFacts.forEach(f => ul.append(node('div', f.text, 'yt-pin-strip-line')));
      pinStrip.append(ul);
      box.append(pinStrip);
    }

    // 1. 此刻场景卡 (Story-Journal Scene Card + Inline Edit)
    const sceneSec = section('此刻场景与知情边界', '防跨角色读心锚点', 'mapPin');
    if (inlineEditTarget?.kind === 'scene') {
      const ed = inlineEditTarget;
      const card = node('div', undefined, 'yt-journal-card yt-inline-editor');
      const g = node('div', undefined, 'yt-edit-grid');
      const fT = inputField('当前时间', ed.time);
      fT.input.addEventListener('input', () => { ed.time = fT.input.value; });
      const fL = inputField('当前地点', ed.location);
      fL.input.addEventListener('input', () => { ed.location = fL.input.value; });
      g.append(fT.wrap, fL.wrap);
      const fP = inputField('在场人物（顿号或逗号分隔）', ed.presentText);
      fP.input.addEventListener('input', () => { ed.presentText = fP.input.value; });
      const fS = inputField('双方知情差（每行一条）', ed.secretsText, 'textarea');
      fS.input.rows = 3;
      fS.input.addEventListener('input', () => { ed.secretsText = fS.input.value; });
      const row = node('div', undefined, 'yt-inline');
      row.append(
        button('保存场景', action(async () => {
          const present = ed.presentText.split(/[、,，；;]+/).map(s => s.trim()).filter(Boolean);
          const secrets = ed.secretsText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
          const time = ed.time.trim(), location = ed.location.trim();
          const scene = (time || location || present.length || secrets.length) ? { time, location, present, secrets } : null;
          await applyQuickEdit(view, { scene }, '场景锚点已更新（0 请求）');
        }), true, 'check'),
        button('取消', () => { inlineEditTarget = null; void refresh({ force: true }); }),
      );
      card.append(g, fP.wrap, fS.wrap, row);
      sceneSec.append(card);
    } else if (mem.scene) {
      const card = node('div', undefined, 'yt-journal-card yt-scene-card');
      const chipsRow = node('div', undefined, 'yt-scene-chips');
      const makeChip = (ico, label, val) => {
        const chip = node('div', undefined, 'yt-scene-chip');
        chip.append(svgIcon(ico, 13), node('span', label, 'yt-scene-chip-lbl'), node('strong', val || '未明'));
        return chip;
      };
      chipsRow.append(
        makeChip('clock', '时间', mem.scene.time),
        makeChip('mapPin', '地点', mem.scene.location),
        makeChip('users', '在场', mem.scene.present?.join('、')),
      );
      const editSceneBtn = miniButton('编辑', 'edit', () => {
        inlineEditTarget = {
          chatKey: view.chat.key,
          kind: 'scene',
          time: mem.scene?.time || '',
          location: mem.scene?.location || '',
          presentText: Array.isArray(mem.scene?.present) ? mem.scene.present.join('、') : '',
          secretsText: Array.isArray(mem.scene?.secrets) ? mem.scene.secrets.join('\n') : '',
        };
        void refresh({ force: true });
      });
      const topRow = node('div', undefined, 'yt-scene-top');
      topRow.append(chipsRow, editSceneBtn);
      card.append(topRow);
      if (mem.scene.secrets?.length) {
        const secretBox = node('div', undefined, 'yt-secret-box');
        const sh = node('div', undefined, 'yt-secret-head');
        sh.append(svgIcon('eyeOff', 13), node('span', '知情差 · 防读心边界'));
        secretBox.append(sh);
        mem.scene.secrets.forEach(s => secretBox.append(node('p', s, 'yt-secret-line')));
        card.append(secretBox);
      }
      sceneSec.append(card);
    } else {
      const emptyRow = node('div', undefined, 'yt-inline');
      emptyRow.append(
        node('span', '尚未记录场景锚点。', 'yt-muted'),
        miniButton('补充场景', 'plus', () => {
          inlineEditTarget = { chatKey: view.chat.key, kind: 'scene', time: '', location: '', presentText: '', secretsText: '' };
          void refresh({ force: true });
        }),
      );
      sceneSec.append(emptyRow);
    }
    box.append(sceneSec);

    // 2. 分卷主线纪要卡 (Story-Journal Chapter Cards + Per-Chapter Inline Edit)
    const hasActiveCompact = Boolean(mem.compact && mem.compact.through === mem.through && mem.compact.summary);
    const volHint = hasActiveCompact
      ? '合卷浓缩视图生效中'
      : `已锁定 ${mem.chapters?.length || 0} 卷 · 封存旧卷永不重洗`;
    const chronicleSec = section('分卷主线纪要', volHint, 'book');

    if (hasActiveCompact) {
      const card = node('div', undefined, 'yt-journal-card yt-chapter-card is-open');
      if (inlineEditTarget?.kind === 'compact') {
        const ed = inlineEditTarget;
        const fC = inputField('合卷浓缩摘要正文（留空撤销浓缩）', ed.summary, 'textarea');
        fC.input.rows = 6;
        fC.input.addEventListener('input', () => { ed.summary = fC.input.value; });
        const row = node('div', undefined, 'yt-inline');
        row.append(
          button('保存浓缩摘要', action(async () => {
            await applyQuickEdit(view, { compactSummary: ed.summary }, '浓缩视图已更新（0 请求）');
          }), true, 'check'),
          button('取消', () => { inlineEditTarget = null; void refresh({ force: true }); }),
        );
        card.append(fC.wrap, row);
      } else {
        const head = node('div', undefined, 'yt-card-head');
        head.append(node('span', '合卷浓缩视图', 'yt-pill yt-edit-badge'));
        const btns = node('div', undefined, 'yt-inline');
        btns.append(
          miniButton('编辑', 'edit', () => {
            inlineEditTarget = { chatKey: view.chat.key, kind: 'compact', summary: mem.compact.summary };
            void refresh({ force: true });
          }),
          miniButton('撤销浓缩', 'rotateCcw', action(async () => {
            await clearAssistantCompression();
            await refresh({ force: true });
          })),
        );
        head.append(btns);
        card.append(head, node('p', mem.compact.summary, 'yt-journal-prose'));
      }
      chronicleSec.append(card);
    } else if ((mem.chapters && mem.chapters.length) || mem.openChapter) {
      const list = node('div', undefined, 'yt-chapter-list');
      (mem.chapters || []).forEach(ch => {
        const card = node('div', undefined, 'yt-journal-card yt-chapter-card');
        if (inlineEditTarget?.kind === 'chapter' && inlineEditTarget.target === 'chapter' && inlineEditTarget.index === ch.index) {
          const ed = inlineEditTarget;
          const fT = inputField(`第 ${ch.index} 卷标题`, ed.title);
          fT.input.addEventListener('input', () => { ed.title = fT.input.value; });
          const fB = inputField(`第 ${ch.index} 卷纪要（第 ${ch.fromRound}—${ch.toRound} 轮）`, ed.summary, 'textarea');
          fB.input.rows = 5;
          fB.input.addEventListener('input', () => { ed.summary = fB.input.value; });
          const row = node('div', undefined, 'yt-inline');
          row.append(
            button('保存本卷', action(async () => {
              const nextChapters = C.clone(mem.chapters).map(c => (c.index === ch.index ? { ...c, title: ed.title, summary: ed.summary } : c));
              await applyQuickEdit(view, { chapters: nextChapters, openChapter: mem.openChapter }, `第 ${ch.index} 卷已保存（0 请求）`);
            }), true, 'check'),
            button('取消', () => { inlineEditTarget = null; void refresh({ force: true }); }),
          );
          card.append(fT.wrap, fB.wrap, row);
        } else {
          const head = node('div', undefined, 'yt-card-head');
          const titleBox = node('div', undefined, 'yt-card-title');
          titleBox.append(
            node('span', `第 ${ch.index} 卷`, 'yt-vol-badge'),
            node('strong', ch.title || '阶段纪要'),
            node('span', `第 ${ch.fromRound}—${ch.toRound} 轮`, 'yt-muted'),
          );
          head.append(titleBox, miniButton('编辑', 'edit', () => {
            inlineEditTarget = { chatKey: view.chat.key, kind: 'chapter', target: 'chapter', index: ch.index, title: ch.title || '', summary: ch.summary || '' };
            void refresh({ force: true });
          }));
          card.append(head, node('p', ch.summary, 'yt-journal-prose'));
        }
        list.append(card);
      });

      if (mem.openChapter) {
        const oc = mem.openChapter;
        const card = node('div', undefined, 'yt-journal-card yt-chapter-card is-open');
        if (inlineEditTarget?.kind === 'chapter' && inlineEditTarget.target === 'openChapter') {
          const ed = inlineEditTarget;
          const fT = inputField('当前阶段标题', ed.title);
          fT.input.addEventListener('input', () => { ed.title = fT.input.value; });
          const fB = inputField(`当前阶段纪要（第 ${oc.fromRound}—${oc.toRound} 轮）`, ed.summary, 'textarea');
          fB.input.rows = 5;
          fB.input.addEventListener('input', () => { ed.summary = fB.input.value; });
          const row = node('div', undefined, 'yt-inline');
          row.append(
            button('保存当前阶段', action(async () => {
              const nextOpen = ed.summary.trim() ? { ...oc, title: ed.title, summary: ed.summary } : null;
              await applyQuickEdit(view, { chapters: mem.chapters, openChapter: nextOpen }, '当前阶段纪要已保存（0 请求）');
            }), true, 'check'),
            button('取消', () => { inlineEditTarget = null; void refresh({ force: true }); }),
          );
          card.append(fT.wrap, fB.wrap, row);
        } else {
          const head = node('div', undefined, 'yt-card-head');
          const titleBox = node('div', undefined, 'yt-card-title');
          titleBox.append(
            node('span', '进行中', 'yt-vol-badge is-open'),
            node('strong', oc.title || '当前阶段'),
            node('span', `第 ${oc.fromRound}—${oc.toRound} 轮`, 'yt-muted'),
          );
          head.append(titleBox, miniButton('编辑', 'edit', () => {
            inlineEditTarget = { chatKey: view.chat.key, kind: 'chapter', target: 'openChapter', title: oc.title || '', summary: oc.summary || '' };
            void refresh({ force: true });
          }));
          card.append(head, node('p', oc.summary, 'yt-journal-prose'));
        }
        list.append(card);
      }
      chronicleSec.append(list);
    } else {
      const card = node('div', undefined, 'yt-journal-card yt-chapter-card');
      if (inlineEditTarget?.kind === 'summary') {
        const ed = inlineEditTarget;
        const fS = inputField('主线纪要', ed.summary, 'textarea');
        fS.input.rows = 6;
        fS.input.addEventListener('input', () => { ed.summary = fS.input.value; });
        const row = node('div', undefined, 'yt-inline');
        row.append(
          button('保存纪要', action(async () => {
            await applyQuickEdit(view, { summary: ed.summary }, '主线纪要已保存（0 请求）');
          }), true, 'check'),
          button('取消', () => { inlineEditTarget = null; void refresh({ force: true }); }),
        );
        card.append(fS.wrap, row);
      } else {
        const head = node('div', undefined, 'yt-card-head');
        head.append(node('strong', '累计主线纪要'), miniButton('编辑', 'edit', () => {
          inlineEditTarget = { chatKey: view.chat.key, kind: 'summary', summary: mem.summary || '' };
          void refresh({ force: true });
        }));
        card.append(head, node('p', mem.summary || '暂无摘要。', 'yt-journal-prose'));
      }
      chronicleSec.append(card);
    }
    box.append(chronicleSec);

    // 3. 关键信物与状态卡片栅格 (Replacing HTML Table!)
    const anchors = C.extractLongTermAnchors(mem);
    if (anchors.items.length) {
      const itemSec = section('关键信物与状态', `常驻保留 ${anchors.items.length} 项`, 'bookmark');
      const grid = node('div', undefined, 'yt-anchor-grid');
      anchors.items.forEach(it => {
        const card = node('div', undefined, 'yt-journal-card yt-anchor-card');
        const head = node('div', undefined, 'yt-card-head');
        head.append(
          node('strong', it.name, 'yt-anchor-name'),
          node('span', it.firstRound === it.round ? `第 ${it.round} 轮` : `第 ${it.firstRound}→${it.round} 轮`, 'yt-pill'),
        );
        card.append(head, node('p', it.reason, 'yt-anchor-reason'));
        grid.append(card);
      });
      itemSec.append(grid);
      box.append(itemSec);
    }

    // 4. 线索与有效约定卡片 (Story-Journal Cards + 1-Click Resolve / Inline Edit / Add)
    const projection = C.projectForPrompt(mem, { recentEvents: 12, maxThreads: 24 });
    const activeIds = new Set(projection.threads.map(t => t.id));
    const activeThreadsSec = section('线索与有效约定', `${projection.threads.length} 条生效中`, 'flag');
    const secHead = activeThreadsSec.querySelector('.yt-section-head');
    secHead.append(miniButton('记一条', 'plus', () => {
      inlineEditTarget = {
        chatKey: view.chat.key,
        kind: 'thread',
        id: '',
        isNew: true,
        kindVal: '约定',
        title: '',
        content: '',
        unknown: '',
        status: '进行中',
        state: 'open',
      };
      void refresh({ force: true });
    }));

    const renderInlineThreadForm = ed => {
      const card = node('div', undefined, 'yt-journal-card yt-inline-editor');
      const head = node('div', undefined, 'yt-edit-card-head yt-edit-thread-head');
      const kSel = node('select', undefined, 'yt-select yt-edit-compact-select');
      for (const k of C.KINDS) {
        const opt = node('option', k);
        opt.value = k;
        if (k === ed.kindVal) opt.selected = true;
        kSel.append(opt);
      }
      kSel.addEventListener('change', () => { ed.kindVal = kSel.value; });

      const sSel = node('select', undefined, 'yt-select yt-edit-compact-select');
      for (const [v, l] of [['open', '进行中'], ['blocked', '受阻'], ['dormant', '休眠'], ['resolved', '已结案'], ['dropped', '已作废']]) {
        const opt = node('option', l);
        opt.value = v;
        if (v === ed.state) opt.selected = true;
        sSel.append(opt);
      }
      sSel.addEventListener('change', () => { ed.state = sSel.value; });
      head.append(kSel, sSel);

      const fT = inputField('标题', ed.title);
      fT.input.placeholder = '例如：雪夜赴约 / 书房密信下落';
      fT.input.addEventListener('input', () => { ed.title = fT.input.value; });
      const fC = inputField('已确认内容', ed.content, 'textarea');
      fC.input.rows = 2;
      fC.input.addEventListener('input', () => { ed.content = fC.input.value; });
      const g = node('div', undefined, 'yt-edit-grid');
      const fU = inputField('待解／条件（可选）', ed.unknown);
      fU.input.addEventListener('input', () => { ed.unknown = fU.input.value; });
      const fSt = inputField('进展简述', ed.status);
      fSt.input.addEventListener('input', () => { ed.status = fSt.input.value; });
      g.append(fU.wrap, fSt.wrap);

      const row = node('div', undefined, 'yt-inline');
      row.append(
        button(ed.isNew ? '添加这条线索' : '保存修改', action(async () => {
          if (!ed.title.trim() && !ed.content.trim()) throw new Error('请填写标题或内容。');
          const nextThreads = C.clone(mem.threads || []);
          if (ed.isNew) {
            nextThreads.push({
              id: `t-manual-${C.uid()}`,
              kind: ed.kindVal,
              at: `第 ${mem.through} 轮`,
              people: '未指明',
              title: ed.title.trim() || ed.content.trim().slice(0, 30),
              content: ed.content.trim() || ed.title.trim(),
              known: ed.content.trim() || ed.title.trim(),
              unknown: ed.unknown.trim(),
              due: '未说明',
              status: ed.status.trim() || '进行中',
              state: ed.state,
              importance: ['resolved', 'dropped'].includes(ed.state) ? 'background' : 'active',
              lastTouchedRound: mem.through,
            });
          } else {
            const idx = nextThreads.findIndex(x => x.id === ed.id);
            if (idx >= 0) {
              nextThreads[idx] = {
                ...nextThreads[idx],
                kind: ed.kindVal,
                title: ed.title.trim() || nextThreads[idx].title,
                content: ed.content.trim() || nextThreads[idx].content,
                known: ed.content.trim() || nextThreads[idx].known,
                unknown: ed.unknown.trim(),
                status: ed.status.trim() || nextThreads[idx].status,
                state: ed.state,
              };
            }
          }
          await applyQuickEdit(view, { threads: nextThreads }, ed.isNew ? '已新增线索并同步世界书（0 请求）' : '线索已更新（0 请求）');
        }), true, 'check'),
        button('取消', () => { inlineEditTarget = null; void refresh({ force: true }); }),
      );
      card.append(head, fT.wrap, fC.wrap, g, row);
      return card;
    };

    if (inlineEditTarget?.kind === 'thread' && inlineEditTarget.isNew) {
      activeThreadsSec.append(renderInlineThreadForm(inlineEditTarget));
    }

    if (projection.threads.length) {
      const tList = node('div', undefined, 'yt-thread-list');
      projection.threads.forEach(t => {
        if (inlineEditTarget?.kind === 'thread' && !inlineEditTarget.isNew && inlineEditTarget.id === t.id) {
          tList.append(renderInlineThreadForm(inlineEditTarget));
          return;
        }
        const card = node('div', undefined, 'yt-journal-card yt-thread-card');
        const head = node('div', undefined, 'yt-card-head');
        const left = node('div', undefined, 'yt-card-title');
        left.append(
          node('span', t.kind, 'yt-kind-pill'),
          node('strong', t.title || t.content.slice(0, 32)),
          node('span', t.status || '进行中', 'yt-muted yt-thread-status'),
        );
        const right = node('div', undefined, 'yt-card-actions');
        right.append(
          miniButton('结案', 'check', action(async () => {
            const nextThreads = C.clone(mem.threads || []).map(x =>
              x.id === t.id ? { ...x, state: 'resolved', importance: 'background', status: '已手动结案' } : x,
            );
            await applyQuickEdit(view, { threads: nextThreads }, `已结案「${t.title || t.kind}」（释放 Token）`);
          }), { title: '标为已结案，不再占用提示词 Token' }),
          miniButton('', 'edit', () => {
            inlineEditTarget = {
              chatKey: view.chat.key,
              kind: 'thread',
              id: t.id,
              isNew: false,
              kindVal: t.kind,
              title: t.title || '',
              content: t.known || t.content || '',
              unknown: t.unknown || (t.due && !['未说明', '未明'].includes(t.due) ? t.due : ''),
              status: t.status || '',
              state: t.state || 'open',
            };
            void refresh({ force: true });
          }, { title: '编辑此条' }),
          miniButton('', 'trash', action(async () => {
            const nextThreads = C.clone(mem.threads || []).filter(x => x.id !== t.id);
            await applyQuickEdit(view, { threads: nextThreads, removedThreadIds: [t.id] }, `已删除「${t.title || t.kind}」`);
          }), { title: '彻底删除此条', danger: true }),
        );
        head.append(left, right);
        card.append(head, node('p', t.known || t.content, 'yt-thread-body'));
        const extraLine = t.unknown || (t.due && !['未说明', '未明'].includes(t.due) ? t.due : '');
        if (extraLine) {
          card.append(node('p', `待解／条件：${extraLine}`, 'yt-thread-sub'));
        }
        tList.append(card);
      });
      activeThreadsSec.append(tList);
    } else if (!(inlineEditTarget?.kind === 'thread' && inlineEditTarget.isNew)) {
      activeThreadsSec.append(node('p', '当前没有未结案的线索或约定。', 'yt-muted'));
    }

    const archivedThreads = mem.threads.filter(t => !activeIds.has(t.id));
    if (archivedThreads.length) {
      const details = node('details', undefined, 'yt-memory-advanced');
      details.append(node('summary', `已结案／归档事项（${archivedThreads.length} 条 · 不占 Token）`));
      const aList = node('div', undefined, 'yt-thread-list yt-thread-archived');
      archivedThreads.forEach(t => {
        const card = node('div', undefined, 'yt-journal-card yt-thread-card is-closed');
        const head = node('div', undefined, 'yt-card-head');
        const left = node('div', undefined, 'yt-card-title');
        left.append(node('span', t.kind, 'yt-kind-pill'), node('strong', t.title || t.content.slice(0, 32)), node('span', t.status || '已结案', 'yt-muted'));
        const right = node('div', undefined, 'yt-card-actions');
        right.append(
          miniButton('重开', 'rotateCcw', action(async () => {
            const nextThreads = C.clone(mem.threads || []).map(x =>
              x.id === t.id ? { ...x, state: 'open', importance: 'active', status: '进行中' } : x,
            );
            await applyQuickEdit(view, { threads: nextThreads }, `已重新激活「${t.title || t.kind}」`);
          })),
          miniButton('', 'trash', action(async () => {
            const nextThreads = C.clone(mem.threads || []).filter(x => x.id !== t.id);
            await applyQuickEdit(view, { threads: nextThreads, removedThreadIds: [t.id] }, `已清理归档项「${t.title || t.kind}」`);
          }), { title: '删除', danger: true }),
        );
        head.append(left, right);
        card.append(head);
        aList.append(card);
      });
      details.append(aList);
      activeThreadsSec.append(details);
    }
    box.append(activeThreadsSec);

    // 5. 逐轮事件脉络 (Story Timeline Stream + Single-Round Inline Edit)
    const ledger = section('逐轮事件脉络', `共 ${mem.events.length} 轮完整底档`, 'clock');
    if (mem.events.length > 10) {
      ledger.querySelector('.yt-section-head').append(miniButton(
        allRows ? '仅看最近 10 轮' : `展开全部 ${mem.events.length} 轮`,
        '',
        action(async () => { allRows = !allRows; await refresh({ force: true }); }),
      ));
    }
    const rows = allRows ? mem.events : mem.events.slice(-10);
    const timeline = node('div', undefined, 'yt-timeline');
    for (const r of rows) {
      const item = node('div', undefined, 'yt-journal-card yt-timeline-item');
      if (inlineEditTarget?.kind === 'event' && inlineEditTarget.round === r.round) {
        const ed = inlineEditTarget;
        const g = node('div', undefined, 'yt-edit-grid');
        const fT = inputField('时间', ed.time);
        fT.input.addEventListener('input', () => { ed.time = fT.input.value; });
        const fP = inputField('地点', ed.place);
        fP.input.addEventListener('input', () => { ed.place = fP.input.value; });
        g.append(fT.wrap, fP.wrap);
        const fD = inputField(`第 ${r.round} 轮因果经过`, ed.description, 'textarea');
        fD.input.rows = 3;
        fD.input.addEventListener('input', () => { ed.description = fD.input.value; });
        const ig = node('div', undefined, 'yt-edit-grid');
        const fIN = inputField('信物名称（留空清除）', ed.itemName);
        fIN.input.addEventListener('input', () => { ed.itemName = fIN.input.value; });
        const fIR = inputField('信物状态', ed.itemReason);
        fIR.input.addEventListener('input', () => { ed.itemReason = fIR.input.value; });
        ig.append(fIN.wrap, fIR.wrap);
        const fC = inputField('暗线后果（每行一条）', ed.consequencesText, 'textarea');
        fC.input.rows = 2;
        fC.input.addEventListener('input', () => { ed.consequencesText = fC.input.value; });
        const row = node('div', undefined, 'yt-inline');
        row.append(
          button('保存本轮', action(async () => {
            const itemObj = ed.itemName.trim() ? { name: ed.itemName.trim(), reason: ed.itemReason.trim() || '关键物品／归属状态' } : null;
            const consequences = ed.consequencesText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            await applyQuickEdit(view, {
              events: [{ round: r.round, time: ed.time, place: ed.place, description: ed.description, item: itemObj, consequences }],
            }, `第 ${r.round} 轮记录已更新（0 请求）`);
          }), true, 'check'),
          miniButton('删去本轮', 'trash', action(async () => {
            await applyQuickEdit(view, { removedEventRounds: [r.round] }, `已移除第 ${r.round} 轮冗余记录`);
          }), { danger: true }),
          button('取消', () => { inlineEditTarget = null; void refresh({ force: true }); }),
        );
        item.append(g, fD.wrap, ig, fC.wrap, row);
      } else {
        const head = node('div', undefined, 'yt-card-head');
        const meta = node('div', undefined, 'yt-card-title');
        meta.append(
          node('span', `#${r.round}`, 'yt-round-badge'),
          node('span', [r.time && r.time !== '未明' ? r.time : '', r.place && r.place !== '未明' ? r.place : ''].filter(Boolean).join(' · ') || '剧情记录', 'yt-muted'),
        );
        head.append(meta, miniButton('', 'edit', () => {
          inlineEditTarget = {
            chatKey: view.chat.key,
            kind: 'event',
            round: r.round,
            time: r.time || '',
            place: r.place || '',
            description: r.description || '',
            itemName: r.item?.name || '',
            itemReason: r.item?.reason || '',
            consequencesText: (r.consequences || []).join('\n'),
          };
          void refresh({ force: true });
        }, { title: `编辑第 ${r.round} 轮` }));
        item.append(head, node('p', r.description || r.action || '—', 'yt-timeline-desc'));
        if (r.item?.name || r.consequences?.length) {
          const tags = node('div', undefined, 'yt-timeline-tags');
          if (r.item?.name) tags.append(node('span', `信物：${r.item.name}（${r.item.reason}）`, 'yt-pill'));
          (r.consequences || []).forEach(c => tags.append(node('span', `暗线：${c}`, 'yt-pill')));
          item.append(tags);
        }
      }
      timeline.append(item);
    }
    ledger.append(timeline);
    box.append(ledger);
  }

  // ==================== TAB 3: 记忆助手 (AI 对话式记忆编辑 + 预览确认 + 问答 + 超长篇工具) ====================
  function renderAssistant(box, view) {
    if (!view) {
      const empty = section('AI 记忆编辑助手', '请先打开单角色聊天', 'sparkle');
      empty.append(node('p', '请先打开一个单角色聊天后再使用记忆助手。', 'yt-empty'));
      box.append(empty);
      return;
    }

    if (revisionProposal && revisionProposal.chatKey !== view.chat.key) {
      revisionProposal = null;
    }

    const estimate = memoryEstimate(view), cfg = config();
    const busy = revisionRunning || assistantRunning || migrationRunning;

    // 1. Primary: Conversational AI Memory Editor (with Diff Preview + 1-Click Apply + Vault Undo)
    const editSec = section('AI 记忆编辑助手', '一句话说要求 · 先预览再确认 · 随时可恢复保险箱', 'sparkle');
    const chips = node('div', undefined, 'yt-quick-chips');
    const EXAMPLES = [
      ['压低 Token 精简前文', '帮我精简前文分卷里的日常过渡，压低 Token 占用，但完整保留关键信物、转折和知情差'],
      ['批量结案旧线索', '检查当前所有开放线索和任务，把已经完成或翻篇的标为已结案'],
      ['修正某轮误记', '把第 轮的记录修改一下：'],
      ['添加置顶铁律', '新增一条置顶铁律：'],
    ];
    const instrField = inputField('你想怎么调整当前记忆？', revisionInstructionDraft, 'textarea');
    instrField.input.rows = 3;
    instrField.input.placeholder = '例如：把第 12 轮吵架改轻一点，只是拌嘴没决裂；把翡翠镯子的线索标为已归还；再加一条置顶铁律「主角对花生过敏」。';
    instrField.input.addEventListener('input', () => { revisionInstructionDraft = instrField.input.value; });

    EXAMPLES.forEach(([label, tpl]) => {
      const chip = node('button', label, 'yt-chip-btn');
      chip.type = 'button';
      chip.addEventListener('click', () => {
        revisionInstructionDraft = tpl;
        instrField.input.value = tpl;
        instrField.input.focus();
      });
      chips.append(chip);
    });

    const genActions = node('div', undefined, 'yt-inline');
    const genBtn = button(revisionRunning ? '正在拟定方案…' : '生成修改方案 · 1 次请求', action(async () => {
      await requestRevisionProposal(view, instrField.input.value);
      await refresh({ force: true });
    }), true, 'sparkle');
    genBtn.disabled = busy || !view.state.enabled;
    genActions.append(genBtn);
    if (!view.state.enabled) {
      genActions.append(node('span', '请先在「当前总览」开启本聊天记忆', 'yt-muted'));
    }

    editSec.append(chips, instrField.wrap, genActions);

    // Visual Diff Preview Card
    if (revisionProposal) {
      const prop = revisionProposal;
      const diffCard = node('div', undefined, 'yt-diff-card');
      const replyBox = node('div', undefined, 'yt-diff-reply');
      replyBox.append(svgIcon('sparkle', 14), node('span', prop.reply));
      diffCard.append(replyBox);

      if (!prop.changes.length) {
        const emptyRow = node('div', undefined, 'yt-inline');
        emptyRow.append(
          node('span', '本次未产生需要写入的档案改动。', 'yt-muted'),
          miniButton('收起', 'x', () => { revisionProposal = null; void refresh({ force: true }); }),
        );
        diffCard.append(emptyRow);
      } else {
        const OP_LABELS = { add: '新增', update: '修改', resolve: '结案', delete: '删除' };
        const diffList = node('div', undefined, 'yt-diff-list');

        const applyBtn = button('确认应用', action(async () => {
          if (!prop.selectedIds.size) return;
          const beforeTokens = memoryEstimate(view);
          const current = await storage.load(view.chat);
          if (!await consentFor(view.chat, current)) return;
          const res = await engine.applyRevisionProposal(prop, [...prop.selectedIds]);
          revisionProposal = null;
          revisionInstructionDraft = '';
          if (!res.changed) {
            report('所选改动与现有档案一致，未产生变更。', 'info');
            await refresh({ force: true });
            return;
          }
          const afterView = await getView();
          const afterTokens = afterView ? memoryEstimate(afterView) : 0;
          const savedDiff = beforeTokens - afterTokens;
          const diffNote = savedDiff > 0 ? `，节省 ${savedDiff.toLocaleString()} Token` : '';
          const msg = `已应用 ${res.appliedCount} 项修订并同步世界书（0 额外请求${diffNote}；修改前版本已存保险箱）。`;
          report(msg, 'success');
          host.toast(msg, 'success');
          await refresh({ force: true });
        }), true, 'check');
        const applyLabelSpan = applyBtn.querySelector('span:not(.yt-ico)');

        const syncApplyLabel = () => {
          const count = prop.selectedIds.size;
          applyBtn.disabled = count === 0;
          if (applyLabelSpan) applyLabelSpan.textContent = `确认应用已选改动（${count} / ${prop.changes.length} 项 · 0 额外请求）`;
        };
        syncApplyLabel();

        for (const ch of prop.changes) {
          const row = node('div', undefined, 'yt-diff-item');
          const head = node('label', undefined, 'yt-diff-item-head');
          const cb = node('input');
          cb.type = 'checkbox';
          cb.checked = prop.selectedIds.has(ch.changeId);
          cb.addEventListener('change', () => {
            if (cb.checked) prop.selectedIds.add(ch.changeId);
            else prop.selectedIds.delete(ch.changeId);
            row.classList.toggle('is-muted', !cb.checked);
            syncApplyLabel();
          });
          const opBadge = node('span', OP_LABELS[ch.op] || '修改', 'yt-diff-op');
          opBadge.dataset.op = ch.op;
          head.append(cb, opBadge, node('strong', ch.label));
          row.append(head);

          const body = node('div', undefined, 'yt-diff-body');
          if (ch.before) {
            const delLine = node('div', undefined, 'yt-diff-line is-del');
            delLine.append(node('span', '−', 'yt-diff-sign'), node('span', ch.before));
            body.append(delLine);
          }
          if (ch.after) {
            const addLine = node('div', undefined, 'yt-diff-line is-add');
            addLine.append(node('span', '+', 'yt-diff-sign'), node('span', ch.after));
            body.append(addLine);
          }
          row.append(body);
          diffList.append(row);
        }

        const footer = node('div', undefined, 'yt-inline yt-diff-actions');
        footer.append(
          applyBtn,
          button('放弃方案', () => {
            revisionProposal = null;
            report('已放弃修改方案，档案未改动。', 'info');
            void refresh({ force: true });
          }, false, 'x'),
        );
        diffCard.append(diffList, footer);
      }
      editSec.append(diffCard);
    }
    box.append(editSec);

    // 2. Archive Q&A (Read-only)
    const help = section('档案问答', '仅作答，不改动聊天与世界书', 'book');
    const question = inputField('向助手提问关于当前故事的问题', '', 'textarea');
    question.input.rows = 2;
    question.input.placeholder = '例如：前文还有哪些伏笔没回收？或者：某某现在知不知道那封密信？';
    const askBtn = button(assistantRunning ? '正在查阅…' : '发送提问 · 1 次请求', action(async () => {
      const context = view ? C.renderMemory({ ...view.memory, compact: null }, false, 'off').slice(0, 30000) : '';
      await askAssistant(question.input.value, context);
      await refresh({ force: true });
    }), false, 'arrowRight');
    askBtn.disabled = busy;
    help.append(question.wrap, askBtn);
    if (assistantAnswer) help.append(node('div', assistantAnswer, 'yt-memory-prose yt-assistant-answer'));
    box.append(help);

    // 3. Foldable Long-Story Maintenance Tools (90/9/1 progressive disclosure)
    const longTools = node('details', undefined, 'yt-memory-advanced');
    if (view.memory.compact || estimate >= cfg.assistantWarnTokens) longTools.open = true;
    longTools.append(node('summary', `超长篇合卷浓缩与旧档维护（当前约 ${estimate.toLocaleString()} Token）`));
    longTools.append(node('p', '日常 300 轮以内由自动分卷锁定直接防丢记忆，无需手动压缩；仅在旧版迁移或超长篇体量偏大时按需使用。', 'yt-muted'));
    if (view.memory.compact) {
      longTools.append(node('p', '当前正在使用合卷浓缩视图，随时可撤销恢复原始分卷。', 'yt-notice'));
    }
    const actions = node('div', undefined, 'yt-inline');
    const toolBusy = busy || !view.state.enabled || !view.memory.through;
    const slimBtn = button('分卷精修旧存档＋结案旧线程 · 1 请求', action(async () => {
      await runOneClickArchiveSlimming();
      await refresh({ force: true });
    }));
    slimBtn.disabled = toolBusy;
    const mergeBtn = button('超长篇早期分卷合编 · 1 请求', action(async () => {
      if (!await ui.confirm('将当前全卷浓缩为高密度合卷视图？原始分卷与逐轮事件不会删除，随时可撤销。', { title: '确认合卷浓缩', confirmLabel: '开始合编' })) return;
      await runAssistantCompression(2);
      await refresh({ force: true });
    }));
    mergeBtn.disabled = toolBusy;
    const refreshFmtBtn = button('刷新世界书排版 · 0 请求', action(async () => {
      await refreshWorldbookFormatOnly();
      await refresh({ force: true });
    }));
    refreshFmtBtn.disabled = !view.state.enabled || !!engine.running || (!view.memory.through && !view.memory.pinnedFacts?.length);
    actions.append(slimBtn, mergeBtn, refreshFmtBtn);
    if (view.memory.compact) {
      actions.append(button('撤销浓缩', action(async () => {
        await clearAssistantCompression();
        await refresh({ force: true });
      }), false, 'rotateCcw'));
    }
    longTools.append(actions);
    box.append(longTools);
  }

  // ==================== TAB 4: 整理配置 (连接测活 + 三档节奏预设 + 渐进折叠) ====================
  function renderSettings(box) {
    const current = { ...config(), ...(draftSettings || {}) };
    const stMate = getStMateHandle();
    const auxInfo = stMate?.inspectAuxChannel?.() || null;

    // 1. Model Connection & One-Click Connection Test
    const connSec = section('记忆模型连接', '推荐轻量快速模型（Flash / DeepSeek / Haiku）', 'plug');
    const modeWrap = node('label', undefined, 'yt-field');
    modeWrap.append(node('span', '连接通道', 'yt-field-label'));
    const modeSelect = node('select', undefined, 'yt-select');
    const modeOptions = [
      ['st_mate_aux', stMate ? '跟随 SillyTavern 伴侣「副 API 通道」（推荐轻量模型）' : '跟随 SillyTavern 伴侣「副 API 通道」（未安装时自动回退主 API）'],
      ['main', '跟随酒馆主 API（支持同站指定轻量模型）'],
      ['custom', '独立自定义 API（OpenAI 兼容接口）'],
    ];
    modeOptions.forEach(([val, text]) => {
      const opt = node('option', text);
      opt.value = val;
      modeSelect.append(opt);
    });
    modeSelect.value = ['st_mate_aux', 'main', 'custom'].includes(current.apiMode) ? current.apiMode : 'main';
    modeWrap.append(modeSelect);
    connSec.append(modeWrap);

    // 1a) SillyTavern 伴侣 Aux panel
    const auxBox = node('div', undefined, 'yt-subpanel');
    auxBox.hidden = modeSelect.value !== 'st_mate_aux';
    if (stMate && auxInfo) {
      const auxRow = node('div', undefined, 'yt-inline');
      auxRow.append(node('span', `当前通道：${auxInfo.detailLabel || auxInfo.badgeLabel}`, 'yt-muted'));
      if (typeof stMate.open === 'function') {
        auxRow.append(miniButton('打开伴侣 API 工作台选模', 'arrowRight', () => {
          document.getElementById('yt-memory-dialog')?.close?.();
          stMate.open('api-dock');
        }));
      }
      auxBox.append(auxRow);
    } else {
      auxBox.append(node('p', '当前未检测到运行中的 SillyTavern 伴侣（单独安装时将自动回退跟随酒馆主 API）。', 'yt-muted'));
    }
    connSec.append(auxBox);

    // 1b) Main API panel
    const mainBox = node('div', undefined, 'yt-subpanel');
    mainBox.hidden = modeSelect.value !== 'main';
    try {
      const conn = MainAPI.connection(host.context(), current.mainModelOverride);
      mainBox.append(node('p', `当前主连接：${conn.source} · 主对话模型 ${conn.hostModel || '默认'}${conn.isOverridden ? ` → 记忆使用 ${conn.model}` : ''}`, 'yt-muted'));
    } catch (error) {
      mainBox.append(node('p', error.message, 'yt-notice'));
    }

    // 严禁使用 <label> 包裹 + 原生 <datalist>：在 Android/iOS TauriTavern WebView 的 <dialog> 内，
    // 原生 <datalist> 点选会被 <label>/输入框重新抢回焦点并反复弹出软键盘导致根本选不上。
    // 改用独立 <div> 容器 + 自定义内联筛选下拉列表：点「选模型」免弹键盘直接点选，输入关键词即时筛选、轻点即选中并收起键盘。
    const hostModels = MainAPI.availableHostModels(host.context());
    const overrideWrap = node('div', undefined, 'yt-field yt-model-picker');
    overrideWrap.append(node('span', '同站指定记忆轻量模型（可选，留空沿用主模型）', 'yt-field-label'));
    const overrideRow = node('div', undefined, 'yt-model-row');
    const overrideInput = node('input', undefined, 'yt-input yt-model-picker-input');
    overrideInput.type = 'text';
    overrideInput.value = current.mainModelOverride || '';
    overrideInput.autocomplete = 'off';
    overrideInput.spellcheck = false;
    overrideInput.setAttribute('autocorrect', 'off');
    overrideInput.setAttribute('autocapitalize', 'off');
    overrideInput.placeholder = hostModels.length
      ? '输入关键词筛选或手填模型，也可点右侧展开点选'
      : '手填同站轻量模型名，无需另填密钥';

    const overrideClearBtn = node('button', '清空', 'yt-button yt-btn-mini yt-model-picker-clear');
    overrideClearBtn.type = 'button';
    overrideClearBtn.title = '清空指定模型，恢复沿用主对话模型';
    overrideClearBtn.hidden = !overrideInput.value.trim();

    let pickerOpen = false;
    let pickerToggleBtn = null;
    let pickerListEl = null;

    const syncClearBtn = () => {
      overrideClearBtn.hidden = !overrideInput.value.trim();
    };

    const syncPickerToggleText = () => {
      if (!pickerToggleBtn) return;
      pickerToggleBtn.textContent = pickerOpen ? '收起 ▴' : `选模型 (${hostModels.length}) ▾`;
      pickerToggleBtn.setAttribute('aria-expanded', String(pickerOpen));
    };

    const renderPickerList = (filterRaw = '') => {
      if (!pickerListEl) return;
      pickerListEl.hidden = !pickerOpen;
      if (!pickerOpen) {
        pickerListEl.replaceChildren();
        return;
      }
      pickerListEl.replaceChildren();
      const tokens = String(filterRaw || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
      const curVal = overrideInput.value.trim();
      const matched = tokens.length
        ? hostModels.filter(m => {
            const lower = m.toLowerCase();
            return tokens.every(t => lower.includes(t));
          })
        : hostModels;

      const meta = node(
        'div',
        tokens.length
          ? `匹配 ${matched.length} / ${hostModels.length} 个模型（轻点即选中）`
          : `共 ${hostModels.length} 个可选模型（轻点直接选中，无需键盘）`,
        'yt-model-picker-meta',
      );
      pickerListEl.append(meta);

      if (!matched.length) {
        pickerListEl.append(node('div', '列表无匹配项，可直接按上方手填模型名保存。', 'yt-model-picker-empty'));
        return;
      }

      const MAX_SHOW = 120;
      const slice = matched.slice(0, MAX_SHOW);
      for (const m of slice) {
        const optBtn = node('button', m, `yt-model-option${m === curVal ? ' is-selected' : ''}`);
        optBtn.type = 'button';
        optBtn.dataset.modelId = m;
        // 阻止 mousedown/pointerdown 抢焦点抖动，但保留移动端滚动流畅，在 click 时精准写入并 blur 退键盘
        optBtn.addEventListener('mousedown', evt => {
          evt.preventDefault?.();
        });
        optBtn.addEventListener('click', evt => {
          evt.preventDefault?.();
          evt.stopPropagation?.();
          overrideInput.value = m;
          draftSettings = { ...(draftSettings || {}), mainModelOverride: m };
          pickerOpen = false;
          syncClearBtn();
          syncPickerToggleText();
          renderPickerList('');
          try {
            overrideInput.blur?.();
          } catch {
            // ignore
          }
        });
        pickerListEl.append(optBtn);
      }

      if (matched.length > MAX_SHOW) {
        pickerListEl.append(
          node('div', `还有 ${matched.length - MAX_SHOW} 个模型未展开，可在上方输入关键词缩小范围。`, 'yt-model-picker-empty'),
        );
      }
    };

    overrideInput.addEventListener('input', () => {
      draftSettings = { ...(draftSettings || {}), mainModelOverride: overrideInput.value };
      syncClearBtn();
      if (hostModels.length) {
        pickerOpen = true;
        syncPickerToggleText();
        renderPickerList(overrideInput.value);
      }
    });

    overrideClearBtn.addEventListener('mousedown', evt => evt.preventDefault?.());
    overrideClearBtn.addEventListener('click', evt => {
      evt.preventDefault?.();
      evt.stopPropagation?.();
      overrideInput.value = '';
      draftSettings = { ...(draftSettings || {}), mainModelOverride: '' };
      syncClearBtn();
      if (pickerOpen) renderPickerList('');
      try {
        overrideInput.blur?.();
      } catch {
        // ignore
      }
    });

    overrideRow.append(overrideInput, overrideClearBtn);

    if (hostModels.length) {
      pickerToggleBtn = node('button', `选模型 (${hostModels.length}) ▾`, 'yt-button yt-btn-mini yt-model-picker-toggle');
      pickerToggleBtn.type = 'button';
      pickerToggleBtn.setAttribute('aria-expanded', 'false');
      pickerToggleBtn.addEventListener('mousedown', evt => evt.preventDefault?.());
      pickerToggleBtn.addEventListener('click', evt => {
        evt.preventDefault?.();
        evt.stopPropagation?.();
        pickerOpen = !pickerOpen;
        syncPickerToggleText();
        if (pickerOpen) {
          try {
            overrideInput.blur?.();
          } catch {
            // ignore
          }
          // 点右侧展开按钮时展示全量列表（若输入框里已是完整已选模型，不再把自己当过滤词筛成 1 条）
          const raw = overrideInput.value.trim();
          const filterForOpen = raw && !hostModels.includes(raw) ? raw : '';
          renderPickerList(filterForOpen);
        } else {
          renderPickerList('');
        }
      });
      overrideRow.append(pickerToggleBtn);

      pickerListEl = node('div', undefined, 'yt-model-picker-list');
      pickerListEl.hidden = true;
      overrideWrap.append(overrideRow, pickerListEl);
    } else {
      overrideWrap.append(overrideRow);
    }

    const overrideField = { wrap: overrideWrap, input: overrideInput };
    mainBox.append(overrideField.wrap);
    connSec.append(mainBox);

    // 1c) Custom API panel
    const customBox = node('div', undefined, 'yt-subpanel');
    customBox.hidden = modeSelect.value !== 'custom';
    const controls = { mainModelOverride: overrideField.input };
    const urlField = inputField('API 地址（OpenAI 兼容 /v1）', current.apiUrl, 'url');
    urlField.input.placeholder = 'https://你的服务地址/v1';
    urlField.input.autocomplete = 'off';
    urlField.input.addEventListener('input', () => { draftSettings = { ...(draftSettings || {}), apiUrl: urlField.input.value }; });
    controls.apiUrl = urlField.input;

    const keyField = inputField('API 密钥（仅存本地浏览器）', draftApiKey !== null ? draftApiKey : readLocalKey(), 'password');
    keyField.input.placeholder = 'sk-...';
    keyField.input.autocomplete = 'off';
    const syncDraftApiKey = () => { draftApiKey = keyField.input.value; };
    keyField.input.addEventListener('input', syncDraftApiKey);
    keyField.input.addEventListener('change', syncDraftApiKey);
    controls.apiKey = keyField.input;

    const modelWrap = node('div', undefined, 'yt-field');
    modelWrap.append(node('span', '记忆模型名称', 'yt-field-label'));
    const modelRow = node('div', undefined, 'yt-model-row');
    const modelInput = node('input', undefined, 'yt-input');
    modelInput.type = 'text';
    modelInput.value = current.model ?? '';
    modelInput.placeholder = '点右侧「拉取模型」或手填模型 ID';
    modelInput.addEventListener('input', () => { draftSettings = { ...(draftSettings || {}), model: modelInput.value }; });
    controls.model = modelInput;

    const pullBtn = button(pullingModels ? '拉取中…' : '拉取模型', action(async () => {
      if (pullingModels) return;
      pullingModels = true;
      draftSettings = { ...(draftSettings || {}), apiUrl: urlField.input.value, model: modelInput.value };
      draftApiKey = keyField.input.value;
      try {
        const models = await api.fetchCustomModels(urlField.input.value, keyField.input.value.trim());
        pulledCustomModels = models;
        if (!models.length) {
          report('连接成功，但服务商未返回公开模型列表，请直接手填模型 ID 后点下方「保存配置」。');
        } else {
          if (!modelInput.value.trim()) {
            modelInput.value = models[0];
            draftSettings = { ...(draftSettings || {}), model: models[0] };
          }
          report(`已获取 ${models.length} 个可用模型，选好后可点「测试连接」或「保存配置」。`, 'success');
        }
      } finally {
        pullingModels = false;
      }
      await refresh({ force: true });
    }));
    modelRow.append(modelInput, pullBtn);
    modelWrap.append(modelRow);

    if (pulledCustomModels.length) {
      const quickSelect = node('select', undefined, 'yt-select');
      const placeholderOpt = node('option', `从已拉取的 ${pulledCustomModels.length} 个模型中点选…`);
      placeholderOpt.value = '';
      quickSelect.append(placeholderOpt);
      pulledCustomModels.forEach(m => {
        const opt = node('option', m);
        opt.value = m;
        if (m === modelInput.value.trim()) opt.selected = true;
        quickSelect.append(opt);
      });
      quickSelect.addEventListener('change', () => {
        if (!quickSelect.value) return;
        modelInput.value = quickSelect.value;
        draftSettings = { ...(draftSettings || {}), model: quickSelect.value };
      });
      modelWrap.append(quickSelect);
    }
    customBox.append(urlField.wrap, keyField.wrap, modelWrap);
    connSec.append(customBox);

    modeSelect.addEventListener('change', () => {
      draftSettings = { ...(draftSettings || {}), apiMode: modeSelect.value };
      connectionTestResult = null;
      auxBox.hidden = modeSelect.value !== 'st_mate_aux';
      mainBox.hidden = modeSelect.value !== 'main';
      customBox.hidden = modeSelect.value !== 'custom';
      const oldResult = connSec.querySelector('.yt-test-result');
      if (oldResult) oldResult.remove();
    });

    // One-Click Connection Test Row
    const testRow = node('div', undefined, 'yt-inline yt-test-bar');
    const testBtn = button(testingConnection ? '测试连接中…' : '一键测试连接', action(async () => {
      if (testingConnection) return;
      testingConnection = true;
      draftSettings = {
        ...(draftSettings || {}),
        apiMode: modeSelect.value,
        mainModelOverride: overrideField.input.value.trim(),
        apiUrl: urlField.input.value.trim(),
        model: modelInput.value.trim(),
      };
      draftApiKey = keyField.input.value;
      const previewCfg = {
        ...config(),
        ...draftSettings,
        extraBody: controls.extraBody?.value?.trim() || config().extraBody,
      };
      try {
        connectionTestResult = await api.testConnection(
          previewCfg,
          previewCfg.apiMode === 'custom' ? keyField.input.value.trim() : undefined,
        );
        report(
          connectionTestResult.ok
            ? `连接测试通过（${connectionTestResult.latencyMs} ms · ${connectionTestResult.model}）。记得点「保存配置」使新填项持久化。`
            : `连接测试未通过：${connectionTestResult.errorMessage}`,
          connectionTestResult.ok ? 'success' : 'error',
        );
      } finally {
        testingConnection = false;
      }
      await refresh({ force: true });
    }), false, 'plug');
    testBtn.disabled = testingConnection;
    testRow.append(testBtn, node('span', '直接验证上方填写的接口、密钥与模型（无需先保存）', 'yt-muted'));
    connSec.append(testRow);

    if (connectionTestResult) {
      const r = connectionTestResult;
      const resBox = node('div', undefined, `yt-test-result ${r.ok ? 'is-ok' : 'is-err'}`);
      const resHead = node('div', undefined, 'yt-test-result-head');
      resHead.append(
        svgIcon(r.ok ? 'check' : 'x', 14),
        node('strong', r.ok
          ? `连接正常 · ${r.latencyMs} ms · ${r.channelLabel}（${r.model}）`
          : `连接未通过 · ${r.channelLabel}${r.model ? `（${r.model}）` : ''}`),
      );
      resBox.append(resHead);
      if (r.ok) {
        resBox.append(node('p', `模型已响应${r.replyPreview ? `（“${r.replyPreview}”）` : ''}。如刚修改过地址/密钥，请点击下方「保存配置」。`, 'yt-muted'));
      } else {
        resBox.append(
          node('p', `原始报错：${r.errorMessage}`, 'yt-test-err-msg'),
          node('p', `排查建议：${r.hint}`, 'yt-test-err-hint'),
        );
      }
      connSec.append(resBox);
    }

    // 2. Cadence Presets + Foldable Numeric Fine-Tuning
    const cadenceSec = section('整理节奏与上下文窗口', '点选一档即可，无需记参数', 'sliders');
    const autoEnable = toggle('新聊天默认启用记忆（与角色世界书自动共存）', current.autoEnableNewChats !== false, () => {
      draftSettings = { ...(draftSettings || {}), autoEnableNewChats: autoEnable.input.checked };
    });
    controls.autoEnableNewChats = autoEnable.input;
    const skipLatestToggle = toggle('暂不总结最新一轮（留 1 轮重 Roll 缓冲，发送下一句后再归档）', Boolean(current.skipLatestRound), () => {
      draftSettings = { ...(draftSettings || {}), skipLatestRound: skipLatestToggle.input.checked };
      syncCadenceVisuals();
    });
    controls.skipLatestRound = skipLatestToggle.input;
    const autoAlignDeleteToggle = toggle('删楼时自动对齐记忆（大跨度批量删楼也自动回退，原记忆存入 0 Token 保险箱随时可恢复）', current.autoAlignOnDelete !== false, () => {
      draftSettings = { ...(draftSettings || {}), autoAlignOnDelete: autoAlignDeleteToggle.input.checked };
      syncCadenceVisuals();
    });
    controls.autoAlignOnDelete = autoAlignDeleteToggle.input;
    cadenceSec.append(autoEnable.wrap, skipLatestToggle.wrap, autoAlignDeleteToggle.wrap);

    const activePresetId = detectCadencePreset(current);
    const presetGrid = node('div', undefined, 'yt-preset-grid');
    const presetButtons = new Map();

    const summaryLine = node('p', '', 'yt-muted yt-cadence-summary');
    const syncCadenceVisuals = () => {
      const snap = {
        frequency: Number(controls.frequency?.value ?? current.frequency),
        historyRounds: Number(controls.historyRounds?.value ?? current.historyRounds),
        chapterSpan: Number(controls.chapterSpan?.value ?? current.chapterSpan),
        depth: Number(controls.depth?.value ?? current.depth),
      };
      const matched = detectCadencePreset(snap);
      for (const [id, btn] of presetButtons.entries()) {
        btn.classList.toggle('is-active', id === matched);
        btn.setAttribute('aria-pressed', String(id === matched));
      }
      const skipNote = controls.skipLatestRound?.checked ? ' · 留最新 1 轮重 Roll 缓冲' : '';
      summaryLine.textContent = `当前方案：每 ${snap.frequency} 轮自动整理 · 保留最近 ${snap.historyRounds} 轮原文 · 每满 ${snap.chapterSpan} 轮封存一卷${skipNote}${matched === 'custom' ? '（自定义数字）' : ''}`;
    };

    for (const preset of CADENCE_PRESETS) {
      const cardBtn = node('button', undefined, `yt-preset-card${preset.id === activePresetId ? ' is-active' : ''}`);
      cardBtn.type = 'button';
      cardBtn.setAttribute('aria-pressed', String(preset.id === activePresetId));
      cardBtn.append(
        node('strong', preset.label, 'yt-preset-title'),
        node('span', preset.tagline, 'yt-preset-tag'),
        node('span', preset.desc, 'yt-preset-desc'),
      );
      cardBtn.addEventListener('click', () => {
        draftSettings = { ...(draftSettings || {}), ...preset.values };
        for (const [k, v] of Object.entries(preset.values)) {
          if (controls[k]) controls[k].value = String(v);
        }
        syncCadenceVisuals();
      });
      presetButtons.set(preset.id, cardBtn);
      presetGrid.append(cardBtn);
    }
    cadenceSec.append(presetGrid, summaryLine);

    const primaryKeys = ['frequency', 'historyRounds', 'batchSize', 'chapterSpan', 'depth'];
    const primaryGrid = node('div', undefined, 'yt-grid');
    const advancedGrid = node('div', undefined, 'yt-grid');

    for (const [key, [label, min, max]] of Object.entries(NUMERIC_FIELDS)) {
      const field = inputField(label, current[key], 'number');
      controls[key] = field.input;
      field.input.min = min;
      field.input.max = max;
      field.input.step = key === 'temperature' ? '0.05' : '1';
      field.input.addEventListener('input', () => {
        draftSettings = { ...(draftSettings || {}), [key]: field.input.value };
        if (primaryKeys.includes(key)) syncCadenceVisuals();
      });
      (primaryKeys.includes(key) ? primaryGrid : advancedGrid).append(field.wrap);
    }
    syncCadenceVisuals();

    const customNumDetails = node('details', undefined, 'yt-memory-advanced yt-sub-details');
    if (activePresetId === 'custom') customNumDetails.open = true;
    customNumDetails.append(node('summary', '自定义数字微调（整理间隔 / 保留原文 / 分卷跨度 / 深度）'), primaryGrid);
    cadenceSec.append(customNumDetails);

    const saveBtn = button('保存配置', action(async () => {
      const next = {
        ...config(),
        apiMode: modeSelect.value,
        mainModelOverride: controls.mainModelOverride.value.trim(),
        apiUrl: controls.apiUrl.value.trim(),
        model: controls.model.value.trim(),
        extraBody: controls.extraBody.value.trim(),
        preset: controls.preset.value.trim(),
        autoEnableNewChats: controls.autoEnableNewChats.checked,
        skipLatestRound: controls.skipLatestRound.checked,
        autoAlignOnDelete: controls.autoAlignOnDelete.checked,
        assistantAutoCompress: controls.assistantAutoCompress.checked,
      };
      for (const key of Object.keys(NUMERIC_FIELDS)) next[key] = controls[key].value;
      const validated = validateConfig(next);
      const rawKey = controls.apiKey.value.trim();
      if (next.apiMode === 'custom' || rawKey !== readLocalKey()) {
        writeLocalKey(rawKey);
      }
      engine.cancel('配置已更新，停止进行中的旧整理。', false);
      await store.updateModule('memory', validated);
      draftSettings = null;
      draftPreset = null;
      draftApiKey = null;
      autoErrorNotified.clear();
      const chat = capture();
      if (chat) {
        await engine.serial(async () => {
          const loaded = await storage.load(chat);
          if (loaded.owned) await storage.save(chat, loaded.state, loaded, () => capture()?.key === chat.key);
        });
      }
      if (next.apiMode === 'custom' && !rawKey) {
        report('配置已保存，但当前未填写 API 密钥；如使用阿里云/DeepSeek 等需鉴权的接口，请补填密钥后再点保存。', 'error');
      } else {
        report('配置已保存并立即生效。', 'success');
      }
      await refresh({ force: true });
    }), true, 'check');

    box.append(connSec, cadenceSec, saveBtn);

    // 3. Folded Advanced Options + Prompt Preset
    const advanced = node('details', undefined, 'yt-memory-advanced');
    advanced.append(node('summary', '高级参数与整理规则模板'));
    const autoCompress = toggle('超过阈值后空闲时自动合卷压缩（默认关闭）', !!current.assistantAutoCompress, () => {
      draftSettings = { ...(draftSettings || {}), assistantAutoCompress: autoCompress.input.checked };
    });
    controls.assistantAutoCompress = autoCompress.input;
    const extraField = inputField('自定义接口额外请求体（JSON）', current.extraBody, 'textarea');
    extraField.input.rows = 2;
    controls.extraBody = extraField.input;
    extraField.input.addEventListener('input', () => { draftSettings = { ...(draftSettings || {}), extraBody: extraField.input.value }; });

    const presetField = inputField('记忆整理系统规则模板', draftPreset ?? current.preset, 'textarea');
    presetField.input.rows = 12;
    presetField.input.classList.add('yt-memory-preset');
    controls.preset = presetField.input;
    presetField.input.addEventListener('input', () => { draftPreset = presetField.input.value; });

    const presetActions = node('div', undefined, 'yt-inline');
    presetActions.append(
      button('恢复默认规则', action(async () => {
        if (!await ui.confirm('恢复为砚台默认分卷整理规则？点击上方「保存配置」后生效。', { title: '恢复默认规则', confirmLabel: '恢复' })) return;
        draftPreset = DEFAULT_PRESET;
        presetField.input.value = DEFAULT_PRESET;
        report('已载入默认规则，请点击「保存配置」生效。');
      })),
      button('导出规则', () => host.download('yantai-memory-preset.txt', presetField.input.value)),
      upload('导入规则', '.txt,.md,text/plain', async file => {
        if (file.size > 200000) throw new Error('规则文件超过 200 KB。');
        const text = await file.text();
        if (!text.trim()) throw new Error('规则文件为空。');
        draftPreset = text;
        presetField.input.value = text;
        report('规则已载入，请点击「保存配置」生效。');
      }),
    );

    advanced.append(advancedGrid, autoCompress.wrap, extraField.wrap, presetField.wrap, presetActions);
    box.append(advanced);

    // 4. Folded Data Backup & Migration
    const dataDetails = node('details', undefined, 'yt-memory-advanced');
    const currentChat = capture();
    const hasLegacy = Boolean(currentChat && storage.confirmed.get(currentChat.key)?.legacy);
    if (hasLegacy) dataDetails.open = true;
    dataDetails.append(node('summary', '备份与导入导出'));
    const backups = node('div', undefined, 'yt-inline');
    backups.append(
      button('导出 JSON 备份', action(async () => {
        const fresh = await getView();
        if (!fresh) throw new Error('请先打开聊天。');
        host.download(
          `yantai-memory-${C.hash(fresh.chat.key)}.json`,
          JSON.stringify({ format: 'yantai-memory-backup', version: C.VERSION, state: fresh.state }, null, 2),
          'application/json',
        );
        report('JSON 记忆备份已导出。', 'success');
      })),
      button('导出可读 TXT', action(async () => {
        const fresh = await getView();
        if (!fresh) return;
        host.download('yantai-memory.txt', C.renderMemory(fresh.memory, false, 'off', { includeArchived: true }) || '尚无记忆记录。');
      })),
      upload('导入 JSON 备份', '.json,application/json', async file => {
        if (file.size > 20000000) throw new Error('备份超过 20 MB。');
        const fresh = await getView();
        if (!fresh) throw new Error('请先打开对应的聊天。');
        const imported = parseBackup(await file.text(), fresh.rounds);
        if (!await ui.confirm('用该备份替换本聊天记忆？聊天正文不会改动。', { title: '导入记忆备份', confirmLabel: '确认导入' })) return;
        await restoreState(imported, fresh.chat, fresh.loaded, fresh.loaded.legacy);
      }),
    );
    if (hasLegacy) {
      backups.append(button('读取旧版静读记忆', action(async () => {
        const fresh = await getView();
        if (!fresh) return;
        const legacy = parseState(fresh.loaded.data, true);
        if (!legacy) throw new Error('未找到旧版内部备份条目。');
        const legacyThrough = C.materialize(legacy).through;
        const normalizedLegacy = fresh.rounds.length >= legacyThrough
          ? C.reanchorState(legacy, fresh.rounds)
          : { ...legacy, holdMismatch: legacyThrough > 0 };
        await restoreState(normalizedLegacy, fresh.chat, fresh.loaded, true);
      }), true));
    }
    dataDetails.append(backups);
    box.append(dataDetails);
  }

  // ==================== SHELL & LIFECYCLE ====================
  async function render(container) {
    target = container;
    const version = ++renderVersion;
    const shell = node('div', undefined, 'yt-memory');
    const nav = node('div', undefined, 'yt-memory-tabs');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', '记忆插件');
    for (const [key, label, ico] of [
      ['chat', '当前总览', 'compass'],
      ['records', '记忆档案', 'book'],
      ['assistant', '记忆助手', 'sparkle'],
      ['settings', '整理配置', 'sliders'],
    ]) {
      const tab = button(label, action(async () => { pane = key; await refresh({ force: true }); }), false, ico);
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(pane === key));
      nav.append(tab);
    }

    const statusBar = node('div', undefined, 'yt-memory-status');
    statusBar.setAttribute('role', 'status');
    const dot = node('span', undefined, 'yt-status-dot');
    dot.dataset.kind = engine.running ? 'busy' : statusKind;
    const textSpan = node('span', statusText, 'yt-memory-status-text');
    statusBar.append(dot, textSpan);

    shell.append(nav, statusBar);
    const content = node('div', undefined, 'yt-memory-content');
    content.setAttribute('role', 'tabpanel');
    shell.append(content);
    container.replaceChildren(shell);

    if (pane === 'settings') {
      renderSettings(content);
      return;
    }
    content.append(node('p', '正在读取当前聊天记忆…', 'yt-muted'));
    try {
      const view = await getView();
      if (!alive || version !== renderVersion || target !== container) return;
      content.replaceChildren();
      if (pane === 'chat') renderChat(content, view);
      else if (pane === 'records') renderRecords(content, view);
      else renderAssistant(content, view);
    } catch (error) {
      if (version === renderVersion) {
        content.replaceChildren(node('p', error.message, 'yt-notice'));
        report(error.message, 'error');
      }
    }
  }

  function hasLoreEntriesHook() {
    const c = host.context();
    const types = c?.eventTypes || c?.event_types;
    return Boolean(types?.WORLDINFO_ENTRIES_LOADED || types?.WORLDINFO_SORTING);
  }

  function clearFallbackPrompt() {
    const c = host.context();
    if (typeof c?.setExtensionPrompt !== 'function') return;
    const inChat = c.extensionPromptTypes?.IN_CHAT ?? 1;
    try { c.setExtensionPrompt(FALLBACK_PROMPT_ID, '', inChat, 0, false, 0); } catch { /* ignore */ }
  }

  function syncFallbackPrompt(current, loaded) {
    if (hasLoreEntriesHook()) {
      clearFallbackPrompt();
      return false;
    }
    const c = host.context();
    if (typeof c?.setExtensionPrompt !== 'function' || !current || !loaded?.state?.enabled || storage.binding(current) !== loaded.book) {
      clearFallbackPrompt();
      return false;
    }
    const cfg = config();
    const freshBody = renderWorldbookBody(loaded.state, cfg);
    if (!freshBody) {
      clearFallbackPrompt();
      return false;
    }
    const inChat = c.extensionPromptTypes?.IN_CHAT ?? 1;
    const targetDepth = effectiveWorldbookDepth(cfg);
    try {
      c.setExtensionPrompt(FALLBACK_PROMPT_ID, freshBody, inChat, targetDepth, false, 0);
      return true;
    } catch {
      return false;
    }
  }

  cleanups.push(host.on('GENERATION_STARTED', (type, _options, dryRun) => {
    if (!dryRun) requireGenerationReady();
    if (dryRun) return;
    if (['quiet', 'impersonate'].includes(type)) {
      if (!generation) clearFallbackPrompt();
      return;
    }
    clearFallbackPrompt();
    historyPlan = null;
    const start = host.currentChat();
    generation = {
      key: start?.key,
      type,
      stopped: false,
      before: completionFingerprint(start?.messages),
      intercepted: false,
      loreHookSeen: false,
      loreInjected: false,
      loreRejectReason: '',
      fallbackInjected: false,
      wiActivated: false,
      wiHadMemory: false,
      promptVerified: false,
    };
    gate.cancelScheduled();
    if (['regenerate', 'swipe'].includes(type)) engine.cancel('正在重新生成，停止上一版回复的整理。', false);
  }));

  cleanups.push(host.on('GENERATION_AFTER_COMMANDS', async (type, _options, dryRun) => {
    if (!dryRun) requireGenerationReady();
    if (dryRun || ['quiet', 'impersonate'].includes(type)) return;
    try {
      await gate.run(async () => {
        if (engine.running) await engine.running;
        await engine.sync();
        memoryDirty = false;
      });
    } catch (error) { report(error.message, 'error'); }
    const current = lightChat();
    const loaded = current && storage.confirmed.get(current.key);
    if (generation && !generation.stopped && current && generation.key === current.key) {
      generation.fallbackInjected = syncFallbackPrompt(current, loaded);
    }
  }));

  cleanups.push(host.on('GENERATION_STOPPED', () => {
    historyPlan = null;
    clearFallbackPrompt();
    if (generation) generation.stopped = true;
    gate.cancelScheduled();
  }));

  cleanups.push(host.on('GENERATION_ENDED', () => {
    const finished = generation;
    generation = null;
    historyPlan = null;
    clearFallbackPrompt();
    if (!finished || finished.stopped || finished.key !== lightChat()?.key) return;
    gate.cancelScheduled();
    const settleMs = isConstrainedMobileRuntime() ? 2400 : 900;
    gate.schedule(async () => {
      const latest = lightChat();
      if (!alive || generation || finished.key !== latest?.key) return;
      const last = latest.messages?.at(-1);
      if (!last || last.is_user || last.is_system || !last.mes?.trim() || completionFingerprint(latest.messages) === finished.before) return;
      const memoryUpdated = await engine.run(false);
      if (memoryUpdated && config().assistantAutoCompress && !assistantRunning) {
        try { await gate.run(() => runAssistantCompression(2, true)); }
        catch (error) { report(`自动压缩未完成，原分卷记忆保留：${error.message}`, 'error'); }
      }
      if (pane === 'chat' || pane === 'records') await refresh();
    }, () => alive && !generation && finished.key === lightChat()?.key, settleMs);
  }));

  const changed = (fromDelete = false) => {
    memoryDirty = true;
    historyPlan = null;
    if (fromDelete) {
      pendingDeleteAlign = true;
      deleteAlignSeq += 1;
    }
    gate.cancelScheduled();
    if (gate.paused()) { needsSyncAfterPause = true; return; }
    engine.cancel('剧情已修改，停止旧整理。', false);
    void syncRefresh();
  };
  for (const event of ['MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_SWIPE_DELETED']) {
    cleanups.push(host.on(event, () => changed(event === 'MESSAGE_DELETED')));
  }

  cleanups.push(host.on('CHAT_CHANGED', () => {
    memoryDirty = true;
    pendingDeleteAlign = false;
    deleteAlignSeq += 1;
    assistantAnswer = '';
    revisionProposal = null;
    revisionInstructionDraft = '';
    historyPlan = null;
    clearFallbackPrompt();
    renameOpenKey = '';
    renameDraft = '';
    recordEditDraft = null;
    inlineEditTarget = null;
    pinnedInputDraft = '';
    editingPinId = '';
    editingPinDraft = '';
    gate.cancelScheduled();
    generation = null;
    if (gate.paused()) { needsSyncAfterPause = true; return; }
    engine.cancel('聊天已切换，停止上一聊天整理。', false);
    injectionText = '等待下一次生成校验注入状态';
    report('正在读取当前聊天记忆…');
    void syncRefresh().then(() => {
      const view = storage.confirmed.get(lightChat()?.key);
      if (view) {
        report(view.state.enabled ? '当前聊天记忆已就绪（按间隔自动归档）。' : '当前聊天记忆已暂停。');
      }
    });
  }));

  const handleLoreEntriesLoaded = lores => {
    const trace = storage.filterLore(lores);
    if (generation && !generation.stopped && generation.key === lightChat()?.key) {
      generation.loreHookSeen = true;
      generation.loreInjected = Boolean(trace?.injected);
      generation.loreRejectReason = trace?.rejectReason || '';
    }
  };
  cleanups.push(host.on('WORLDINFO_ENTRIES_LOADED', handleLoreEntriesLoaded));
  const hostEventTypes = host.context()?.eventTypes || host.context()?.event_types;
  if (hostEventTypes?.WORLDINFO_SORTING && hostEventTypes.WORLDINFO_SORTING !== hostEventTypes.WORLDINFO_ENTRIES_LOADED) {
    cleanups.push(host.on('WORLDINFO_SORTING', handleLoreEntriesLoaded));
  }

  cleanups.push(host.on('WORLD_INFO_ACTIVATED', entries => {
    if (gate.paused()) return;
    const current = lightChat(), loaded = current && storage.confirmed.get(current.key);
    if (!alive || generation?.stopped || !loaded?.state.enabled || storage.binding(current) !== loaded.book) return;
    const beginMark = marker(current.key, loaded.state.revision);
    const endMark = marker(current.key, loaded.state.revision, true);
    const hasMemoryEntry = Array.isArray(entries) && entries.some(
      e => !e?.disable && typeof e?.content === 'string' && e.content.includes(beginMark) && e.content.includes(endMark),
    );
    if (generation && generation.key === current.key) {
      generation.wiActivated = true;
      if (hasMemoryEntry) generation.wiHadMemory = true;
    }
    applyHistoryWindow(historyPlan, entries, current.key, loaded.state.revision, {
      allowFallback: Boolean(generation && generation.key === current.key && generation.fallbackInjected),
    });
  }));

  cleanups.push(host.on('CHAT_COMPLETION_PROMPT_READY', ({ chat, dryRun } = {}) => {
    if (!dryRun) requireGenerationReady();
    const current = lightChat(), loaded = current && storage.confirmed.get(current.key);
    if (dryRun || !Array.isArray(chat)) return;
    // 仅校验主聊天生成，严格忽略 MVU / 时序校对 / 小手机等脚本发起的后台 generateRaw / quiet 副请求，
    // 防止不带世界书的副请求把主聊天正常的注入校验结果误覆写成「未检测到记忆块」。
    if (!generation || generation.stopped || !current || generation.key !== current.key) return;
    if (generation.promptVerified) return;
    if (!generation.intercepted && !generation.loreHookSeen && !generation.wiActivated && !generation.fallbackInjected) return;
    const text = chat.map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n');
    if (historyPlan?.applied && (!loaded?.state.enabled || current?.key !== historyPlan.owner ||
        loaded.state.revision !== historyPlan.revision || storage.binding(current) !== loaded.book ||
        !text.includes(historyPlan.begin) || !text.includes(historyPlan.end))) {
      host.context().stopGeneration();
      report('记忆未完整进入本次提示词，已中止生成以防丢失前情。请检查世界书空间，或将保留原文轮数设为 0。', 'error');
      host.toast(statusText, 'error');
      return;
    }
    const curMem = loaded ? C.materialize(loaded.state) : null;
    const hasPinned = Boolean(curMem?.pinnedFacts?.length);
    if (!loaded?.state.enabled || (!curMem?.through && !hasPinned)) return;
    const found = text.includes(marker(current.key, loaded.state.revision)) && text.includes(marker(current.key, loaded.state.revision, true));
    if (found) {
      generation.promptVerified = true;
      const parts = [];
      if (curMem.through > 0) parts.push(`前 ${curMem.through} 轮记忆`);
      if (hasPinned) parts.push(`${curMem.pinnedFacts.length} 条置顶铁律`);
      const via = generation.fallbackInjected ? '（旧版酒馆兼容直注）' : '';
      injectionText = `最近校验：已携带${parts.join('与')}${via}。${historyWindowStatus(historyPlan)}`;
    } else {
      injectionText = diagnoseMissingMemory(generation, hasLoreEntriesHook());
    }
    const display = target?.querySelector('.yt-memory-injection');
    if (display) display.textContent = injectionText;
  }));

  if (capture()) {
    try { await engine.sync(); memoryDirty = false; }
    catch (error) { report(error.message, 'error'); }
  }

  return {
    render,
    refresh,
    pauseForSync: () => gate.pause(),
    syncStatus: () => gate.status(),
    interceptHistory(prepared, _contextSize, _abort, type) {
      requireGenerationReady();
      historyPlan = null;
      const current = capture(), loaded = current && storage.confirmed.get(current.key);
      if (generation && !generation.stopped && current && generation.key === current.key) {
        generation.intercepted = true;
        if (!hasLoreEntriesHook() && !generation.fallbackInjected) {
          generation.fallbackInjected = syncFallbackPrompt(current, loaded);
        }
      }
      if (!alive || host.context()?.mainApi !== 'openai' || !generation || generation.stopped ||
          generation.key !== current?.key || !loaded?.owned || !loaded.state.enabled ||
          storage.binding(current) !== loaded.book || typeof host.context()?.stopGeneration !== 'function') return;
      if (host.currentChat()?.messages.some(m => m?.extra?.tool_invocations?.length || m?.extra?.tool_calls?.length)) return;
      historyPlan = prepareHistoryWindow({
        prepared,
        messages: current.messages,
        state: loaded.state,
        owner: current.key,
        keepRounds: config().historyRounds,
        type,
        stripCardMemory: true,
      });
    },
    destroy() {
      alive = false;
      historyPlan = null;
      clearFallbackPrompt();
      renderVersion++;
      gate.destroy();
      engine.dispose();
      cleanups.forEach(fn => fn?.());
      target = null;
    },
    status() {
      const view = storage.confirmed.get(lightChat()?.key);
      return {
        running: !!engine.running,
        enabled: !!view?.state.enabled,
        through: view ? C.materialize(view.state).through : 0,
        lastError: view?.state.lastError || '',
        message: statusText,
        injection: injectionText,
      };
    },
  };
}
