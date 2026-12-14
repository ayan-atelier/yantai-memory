import C from './core.js';
import MainAPI from './main-api.js';

export const SECRET_SLOT = 'yantai:memory:custom-api-key:v1';
const CONTROL_KEY = Symbol.for('yantai.control.registry.v1');

export function readLocalKey(storage) {
  try { storage ??= globalThis.localStorage; return storage?.getItem(SECRET_SLOT) || ''; } catch { return ''; }
}

export function writeLocalKey(key, storage) {
  try {
    storage ??= globalThis.localStorage;
    if (key) storage.setItem(SECRET_SLOT, key); else storage.removeItem(SECRET_SLOT);
  } catch { throw new Error('当前浏览器不能保存密钥，请允许本站本地存储后再保存。'); }
}

export function getStMateHandle(root = globalThis) {
  const reg = root?.[CONTROL_KEY];
  const handle = reg?.modules instanceof Map ? reg.modules.get('st-mate') : null;
  return handle && typeof handle.requestAuxCompletion === 'function' ? handle : null;
}

export function extractText(data, context) {
  if (data?.error) {
    const detail = typeof data.error === 'string' ? data.error : (data.error?.message || '');
    throw new Error(`记忆 API 返回错误${detail ? `（${String(detail).slice(0, 120)}）` : ''}，旧记录保留。请检查连接、模型与额度。`);
  }
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === 'length' || data?.stop_reason === 'max_tokens' || data?.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
    throw new Error('记忆输出达到最大输出长度上限，未保存。请在配置中调大“最大输出 Token”或换用非推理轻量模型。');
  }
  if (choice?.message?.refusal) throw new Error('记忆模型拒绝执行整理，旧记忆保留。');
  const content = choice?.message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  if (Array.isArray(content)) {
    const text = content.filter(x => x?.type === 'text').map(x => x.text || '').join('');
    if (text.trim()) return text;
  }
  const native = context?.extractMessageFromData?.(data, 'openai');
  if (typeof native === 'string' && native.trim()) return native;
  throw new Error('记忆 API 没有返回可读取的正文，旧记录保留。');
}

export function diagnoseApiError(rawMessage, config = {}, hasKey = true) {
  const msg = String(rawMessage || '');
  if (config.apiMode === 'custom' && !hasKey && /unauthorized|401|未保存|密钥/i.test(msg)) {
    return '尚未填写 API 密钥：请先在上方填入服务商密钥后再测试或保存。';
  }
  if (/401|unauthorized|invalid[_\s-]?api[_\s-]?key|authentication|鉴权|invalid key/i.test(msg)) {
    return '鉴权未通过：请检查 API 密钥是否正确、有无多余空格，或确认密钥未过期。';
  }
  if (/403|forbidden|permission/i.test(msg)) {
    return '权限被拒绝（403）：请检查该密钥是否开通了对应模型权限或是否存在地区限制。';
  }
  if (/404|not found|model.*not.*exist|does not exist|无此模型/i.test(msg)) {
    return '地址或模型未找到（404）：请确认 API 地址末尾包含 /v1（如阿里云百炼需以 /compatible-mode/v1 结尾），并核对模型名称拼写。';
  }
  if (/429|rate[_\s-]?limit|quota|insufficient|balance|余额|额度/i.test(msg)) {
    return '额度不足或频率受限（429）：请检查服务商余额，或换用更轻量的模型。';
  }
  if (/超时|timeout|failed to fetch|network|econnrefused|enotfound|socket/i.test(msg)) {
    return '网络无法连通或响应超时：请检查本地代理、反代地址是否正在运行。';
  }
  if (/最大输出长度|max_tokens|length/i.test(msg)) {
    return '模型思考或输出超过上限：建议换用非推理轻量模型，或在高级参数中调大最大输出 Token。';
  }
  return '请检查 API 地址、密钥、模型名称与服务商余额；确认无误后点击「保存配置」。';
}

export function createApi(host) {
  const api = {
    async payload(config, messages, options = {}) {
      if (config.apiMode === 'st_mate_aux') {
        const stMate = getStMateHandle();
        if (stMate) {
          return {
            __stMateAux: true,
            messages: JSON.parse(JSON.stringify(messages)),
            temperature: config.temperature,
            maxTokens: Math.max(512, Math.min(32768, Number(config.maxTokens) || 8192)),
          };
        }
        // Graceful fallback if SillyTavern 伴侣 is not installed or disabled
        return MainAPI.build(host.context(), config, messages, globalThis.SillyTavern?.libs?.yaml?.parse);
      }
      if (config.apiMode === 'main') {
        return MainAPI.build(host.context(), config, messages, globalThis.SillyTavern?.libs?.yaml?.parse);
      }
      const key = options.apiKeyOverride !== undefined ? String(options.apiKeyOverride || '').trim() : readLocalKey();
      return C.apiPayload(config, messages, key);
    },

    async request(payload, signal, timeoutSeconds, options = {}) {
      if (payload?.__stMateAux) {
        const stMate = getStMateHandle();
        if (!stMate) throw new Error('未检测到运行中的 SillyTavern 伴侣副通道，请切换连接模式或启用 SillyTavern 伴侣。');
        const res = await stMate.requestAuxCompletion({
          messages: payload.messages,
          temperature: payload.temperature,
          maxTokens: payload.maxTokens,
          signal,
          timeoutMs: Math.max(15, Number(timeoutSeconds) || 180) * 1000,
        });
        if (!res?.ok) {
          if (res?.aborted && signal?.aborted) {
            throw new Error('已停止整理；已经发出的请求仍可能由服务商计费。');
          }
          throw new Error(res?.message || '副通道记忆请求失败，旧记录保留。');
        }
        return res.cleanText || res.rawText || '';
      }

      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, timeoutSeconds * 1000);
      try {
        if (signal.aborted) throw new Error('请求已停止。');
        const data = await host.request('/api/backends/chat-completions/generate', { body: payload, signal: controller.signal });
        return extractText(data, host.context());
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error(signal.aborted ? '已停止整理；已经发出的请求仍可能由服务商计费。' : '记忆请求超时，旧记录保留。');
        }
        const key = options.apiKeyOverride !== undefined ? String(options.apiKeyOverride || '').trim() : readLocalKey();
        let message = key ? String(error.message || error).split(key).join('[密钥已隐藏]') : String(error.message || error);
        if (payload?.chat_completion_source === 'custom' && !key && /unauthorized|401/i.test(message)) {
          message += '（检测到当前未保存自定义 API 密钥，请在「整理配置」填入密钥后点击“保存配置”）';
        }
        throw new Error(message);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      }
    },

    async testConnection(config, apiKeyOverride = undefined) {
      const startedAt = Date.now();
      const effectiveKey = config.apiMode === 'custom'
        ? (apiKeyOverride !== undefined ? String(apiKeyOverride || '').trim() : readLocalKey())
        : '';
      let channelLabel = '独立自定义 API';
      let model = String(config.model || '').trim();
      try {
        if (config.apiMode === 'st_mate_aux') {
          const stMate = getStMateHandle();
          if (stMate) {
            const aux = stMate.inspectAuxChannel?.() || null;
            channelLabel = 'SillyTavern 伴侣副通道';
            model = aux?.detailLabel || aux?.badgeLabel || '伴侣副通道模型';
          } else {
            const conn = MainAPI.connection(host.context(), config.mainModelOverride);
            channelLabel = '跟随主 API（未检测到 SillyTavern 伴侣）';
            model = conn.model || conn.hostModel || conn.source;
          }
        } else if (config.apiMode === 'main') {
          const conn = MainAPI.connection(host.context(), config.mainModelOverride);
          channelLabel = `跟随主 API（${conn.source}）`;
          model = conn.model || conn.hostModel || '当前主模型';
        }

        const testCfg = { ...config, maxTokens: Math.min(Math.max(512, Number(config.maxTokens) || 512), 1024) };
        const testMessages = [{ role: 'user', content: '请只回复 OK' }];
        const payload = await api.payload(testCfg, testMessages, { apiKeyOverride });
        const timeoutSec = Math.min(45, Math.max(15, Number(config.timeoutSeconds) || 45));
        const reply = await api.request(payload, new AbortController().signal, timeoutSec, { apiKeyOverride });
        const latencyMs = Date.now() - startedAt;
        return {
          ok: true,
          latencyMs,
          channelLabel,
          model,
          replyPreview: String(reply || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        };
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        let errorMessage = error instanceof Error ? error.message : String(error);
        if (effectiveKey) errorMessage = errorMessage.split(effectiveKey).join('[密钥已隐藏]');
        return {
          ok: false,
          latencyMs,
          channelLabel,
          model,
          errorMessage,
          hint: diagnoseApiError(errorMessage, config, Boolean(effectiveKey)),
        };
      }
    },

    async fetchCustomModels(apiUrl, apiKey) {
      const normalizedUrl = C.normalizeApiUrl(apiUrl);
      const data = await host.request('/api/backends/chat-completions/status', {
        body: {
          chat_completion_source: 'custom',
          custom_url: normalizedUrl,
          custom_include_headers: JSON.stringify({ Authorization: apiKey ? `Bearer ${apiKey}` : '' }),
        },
      });
      const rawList = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.data?.data)
          ? data.data.data
          : [];
      const seen = new Set();
      const models = [];
      for (const item of rawList) {
        const id = typeof item === 'string' ? item.trim() : typeof item?.id === 'string' ? item.id.trim() : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        models.push(id);
      }
      return models;
    },
  };
  return api;
}

export { MainAPI };
