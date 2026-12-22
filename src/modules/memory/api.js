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

function isLengthFinish(reason = '') {
  const r = String(reason || '').trim().toLowerCase();
  return r === 'length' || r === 'max_tokens' || r === 'max_output_tokens';
}

export function extractText(data, context) {
  if (data?.error) {
    const detail = typeof data.error === 'string' ? data.error : (data.error?.message || '');
    throw new Error(`记忆 API 返回错误${detail ? `（${String(detail).slice(0, 120)}）` : ''}，旧记录保留。请检查连接、模型与额度。`);
  }
  const choice = data?.choices?.[0];
  if (isLengthFinish(choice?.finish_reason) || isLengthFinish(data?.stop_reason) || isLengthFinish(data?.candidates?.[0]?.finishReason)) {
    throw new Error('记忆输出达到最大输出长度上限，未保存。请在配置中调大“最大输出 Token”或换用非推理轻量模型。');
  }
  if (choice?.message?.refusal) throw new Error('记忆模型拒绝执行整理，旧记忆保留。');
  const content = choice?.message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  if (Array.isArray(content)) {
    const text = content.filter(x => x?.type === 'text').map(x => x.text || '').join('');
    if (text.trim()) return text;
  }
  if (Array.isArray(data?.content)) {
    const claudeText = data.content.filter(x => x?.type === 'text').map(x => x.text || '').join('');
    if (claudeText.trim()) return claudeText;
  }
  const geminiParts = data?.candidates?.[0]?.content?.parts;
  if (Array.isArray(geminiParts)) {
    const geminiText = geminiParts.filter(p => p && !p.thought && typeof p.text === 'string').map(p => p.text).join('');
    if (geminiText.trim()) return geminiText;
  }
  const native = context?.extractMessageFromData?.(data, 'openai');
  if (typeof native === 'string' && native.trim()) return native;
  throw new Error('记忆 API 没有返回可读取的正文，旧记录保留。');
}

export function extractStreamDelta(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    return { text: '', hasReasoning: false, errorMessage: '', finishReason: '', done: false };
  }
  if (parsed.error) {
    const detail = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message || '');
    return { text: '', hasReasoning: false, errorMessage: detail || '上游返回错误', finishReason: '', done: false };
  }
  let text = '';
  let hasReasoning = false;
  let finishReason = '';
  const done = parsed.type === 'message_stop' || parsed.type === 'response.completed';

  const choice = parsed.choices?.[0];
  if (choice) {
    if (choice.finish_reason) finishReason = String(choice.finish_reason);
    const delta = choice.delta || choice.message;
    if (delta) {
      if (typeof delta.content === 'string') {
        text += delta.content;
      } else if (Array.isArray(delta.content)) {
        for (const part of delta.content) {
          if (part?.type === 'text' && typeof part.text === 'string') text += part.text;
          else if ((part?.type === 'thinking' || part?.type === 'reasoning') && (part.thinking || part.text)) hasReasoning = true;
        }
      }
      if (delta.reasoning_content || delta.reasoning || delta.thinking) hasReasoning = true;
    }
  }

  if (parsed.delta && typeof parsed.delta === 'object') {
    if (parsed.delta.type === 'text_delta' && typeof parsed.delta.text === 'string') {
      text += parsed.delta.text;
    } else if (parsed.delta.type === 'thinking_delta' && (parsed.delta.thinking || parsed.delta.text)) {
      hasReasoning = true;
    }
    if (parsed.delta.stop_reason) finishReason = String(parsed.delta.stop_reason);
  }
  if (parsed.content_block?.type === 'text' && typeof parsed.content_block.text === 'string') {
    text += parsed.content_block.text;
  } else if (parsed.content_block?.type === 'thinking') {
    hasReasoning = true;
  }
  if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
    text += parsed.delta;
  }
  if (parsed.stop_reason) finishReason = String(parsed.stop_reason);

  const candidate = parsed.candidates?.[0];
  if (candidate) {
    if (candidate.finishReason) finishReason = String(candidate.finishReason);
    const parts = candidate.content?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (!part || typeof part.text !== 'string') continue;
        if (part.thought) hasReasoning = true;
        else text += part.text;
      }
    }
  }

  return { text, hasReasoning, errorMessage: '', finishReason, done };
}

export function parseSseText(rawText) {
  let sawSseData = false;
  let sawDone = false;
  let text = '';
  let hasReasoning = false;
  let errorMessage = '';
  let finishReason = '';
  for (const rawLine of String(rawText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(':') || line.startsWith('event:')) continue;
    if (!line.startsWith('data:')) continue;
    sawSseData = true;
    const dataStr = line.slice(5).trim();
    if (!dataStr) continue;
    if (dataStr === '[DONE]') {
      sawDone = true;
      continue;
    }
    try {
      const parsed = JSON.parse(dataStr);
      const delta = extractStreamDelta(parsed);
      if (delta.done) sawDone = true;
      if (delta.errorMessage) errorMessage = delta.errorMessage;
      if (delta.text) text += delta.text;
      if (delta.hasReasoning) hasReasoning = true;
      if (delta.finishReason) finishReason = delta.finishReason;
    } catch {
      // Ignore heartbeat / non-JSON comment frames
    }
  }
  return { sawSseData, sawDone, text, hasReasoning, errorMessage, finishReason };
}

function finalizeSseResult(res) {
  if (res.errorMessage) {
    throw new Error(`记忆 API 返回错误（${String(res.errorMessage).slice(0, 120)}），旧记录保留。请检查连接、模型与额度。`);
  }
  if (isLengthFinish(res.finishReason)) {
    throw new Error('记忆输出达到最大输出长度上限，未保存。请在配置中调大“最大输出 Token”或换用非推理轻量模型。');
  }
  if (res.text.trim()) return res.text;
  if (res.hasReasoning) {
    throw new Error('记忆输出达到最大输出长度上限，未保存。请在配置中调大“最大输出 Token”或换用非推理轻量模型。');
  }
  throw new Error('记忆 API 没有返回可读取的正文，旧记录保留。');
}

export async function readCompletionResponse(response, context, signal) {
  if (!response?.ok) {
    const errText = typeof response?.text === 'function' ? await response.text().catch(() => '') : '';
    let detail = '';
    if (errText) {
      try {
        const errJson = JSON.parse(errText);
        detail = errJson?.error?.message || errJson?.message || (typeof errJson?.error === 'string' ? errJson.error : '');
      } catch {
        detail = errText.trim().slice(0, 160);
      }
    }
    throw new Error(`酒馆接口返回 HTTP ${response?.status || 500}${detail ? `（${String(detail).slice(0, 160)}）` : ''}，请检查连接、模型与额度。`);
  }

  const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
  const isExplicitJson = contentType.includes('application/json') && !contentType.includes('event-stream');

  if (!isExplicitJson && response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
    let buffer = '';
    let rawAccumulated = '';
    let sawSseData = false;
    let sawDone = false;
    let text = '';
    let hasReasoning = false;
    let errorMessage = '';
    let finishReason = '';

    const processLine = rawLine => {
      const line = rawLine.trim();
      if (!line || line.startsWith(':') || line.startsWith('event:')) return;
      if (!line.startsWith('data:')) return;
      sawSseData = true;
      const dataStr = line.slice(5).trim();
      if (!dataStr) return;
      if (dataStr === '[DONE]') {
        sawDone = true;
        return;
      }
      try {
        const parsed = JSON.parse(dataStr);
        const delta = extractStreamDelta(parsed);
        if (delta.done) sawDone = true;
        if (delta.errorMessage) errorMessage = delta.errorMessage;
        if (delta.text) text += delta.text;
        if (delta.hasReasoning) hasReasoning = true;
        if (delta.finishReason) finishReason = delta.finishReason;
      } catch {
        // Ignore heartbeat or partial non-JSON frames
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = typeof value === 'string'
          ? value
          : decoder
            ? decoder.decode(value, { stream: true })
            : String(value || '');
        if (!sawSseData && rawAccumulated.length < 512 * 1024) {
          rawAccumulated += chunk;
        }
        buffer += chunk;
        let nlIdx = buffer.indexOf('\n');
        while (nlIdx >= 0) {
          processLine(buffer.slice(0, nlIdx));
          buffer = buffer.slice(nlIdx + 1);
          nlIdx = buffer.indexOf('\n');
        }
        if (sawDone) {
          try { await reader.cancel?.(); } catch { /* ignore */ }
          break;
        }
      }
      if (decoder) {
        const tail = decoder.decode();
        if (tail) {
          if (!sawSseData && rawAccumulated.length < 512 * 1024) rawAccumulated += tail;
          buffer += tail;
        }
      }
      if (buffer.trim()) {
        for (const tailLine of buffer.split(/\r?\n/)) processLine(tailLine);
      }
    } catch (readErr) {
      if (signal?.aborted) throw readErr;
      if (!(sawDone || text.trim().length > 24)) throw readErr;
    } finally {
      try { reader.releaseLock?.(); } catch { /* ignore */ }
    }

    if (sawSseData) {
      return finalizeSseResult({ sawSseData, sawDone, text, hasReasoning, errorMessage, finishReason });
    }
    const fallbackText = rawAccumulated.trim();
    if (!fallbackText) throw new Error('记忆 API 没有返回可读取的正文，旧记录保留。');
    let parsedJson;
    try { parsedJson = JSON.parse(fallbackText); } catch { throw new Error('酒馆接口没有返回有效的 JSON。'); }
    return extractText(parsedJson, context);
  }

  const rawText = typeof response.text === 'function' ? await response.text() : '';
  const trimmed = rawText.trim();
  if (!trimmed) throw new Error('记忆 API 没有返回可读取的正文，旧记录保留。');
  if (trimmed.startsWith('data:') || trimmed.startsWith('event:') || contentType.includes('event-stream')) {
    const sse = parseSseText(rawText);
    if (sse.sawSseData) return finalizeSseResult(sse);
  }
  let data;
  try { data = JSON.parse(trimmed); } catch { throw new Error('酒馆接口没有返回有效的 JSON。'); }
  return extractText(data, context);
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
      const buildMainPayload = async () => {
        const built = await MainAPI.build(host.context(), config, messages, globalThis.SillyTavern?.libs?.yaml?.parse);
        if (built?.chat_completion_source === 'custom') {
          const chatKey = typeof host.context?.()?.getCurrentChatId === 'function' ? String(host.context().getCurrentChatId() || '') : '';
          built.custom_include_headers = C.mergeOpenCodeSessionHeader(built.custom_include_headers, built.custom_url, {
            sessionKey: `mem:${chatKey || built.custom_url || 'default'}`,
          });
        }
        return built;
      };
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
        return buildMainPayload();
      }
      if (config.apiMode === 'main') {
        return buildMainPayload();
      }
      const key = options.apiKeyOverride !== undefined ? String(options.apiKeyOverride || '').trim() : readLocalKey();
      const chatKey = typeof host.context?.()?.getCurrentChatId === 'function' ? String(host.context().getCurrentChatId() || '') : '';
      return C.apiPayload(config, messages, key, { sessionKey: `mem:${chatKey || config.apiUrl || 'default'}` });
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
      const executeOnce = async reqPayload => {
        if (typeof host.requestRaw === 'function') {
          const response = await host.requestRaw('/api/backends/chat-completions/generate', { body: reqPayload, signal: controller.signal });
          return await readCompletionResponse(response, host.context(), controller.signal);
        }
        const data = await host.request('/api/backends/chat-completions/generate', { body: reqPayload, signal: controller.signal });
        if (typeof data === 'string') {
          const sse = parseSseText(data);
          if (sse.sawSseData) return finalizeSseResult(sse);
        }
        return extractText(data, host.context());
      };

      const buildRetryPayloadWithOpenCode = () => {
        C.markOpenCodeSessionRequired(payload.custom_url);
        const chatKey = typeof host.context?.()?.getCurrentChatId === 'function' ? String(host.context().getCurrentChatId() || '') : '';
        return {
          ...payload,
          custom_include_headers: C.mergeOpenCodeSessionHeader(payload.custom_include_headers, payload.custom_url, {
            forceOpenCodeSession: true,
            sessionKey: `mem:${chatKey || payload.custom_url || 'default'}`,
          }),
        };
      };

      try {
        if (signal.aborted) throw new Error('请求已停止。');
        let resultText;
        try {
          resultText = await executeOnce(payload);
        } catch (firstErr) {
          if (payload?.chat_completion_source === 'custom' && !controller.signal.aborted && C.isMissingOpenCodeSessionError(firstErr?.message || firstErr)) {
            resultText = await executeOnce(buildRetryPayloadWithOpenCode());
          } else {
            throw firstErr;
          }
        }
        if (payload?.chat_completion_source === 'custom' && !controller.signal.aborted && C.isMissingOpenCodeSessionError(resultText)) {
          resultText = await executeOnce(buildRetryPayloadWithOpenCode());
        }
        if (C.isMissingOpenCodeSessionError(resultText)) {
          throw new Error(String(resultText || '').trim());
        }
        return resultText;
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

        const testCfg = { ...config, maxTokens: Math.min(Math.max(1024, Number(config.maxTokens) || 2048), 4096) };
        const testMessages = [{ role: 'user', content: '请只回复 OK' }];
        const payload = await api.payload(testCfg, testMessages, { apiKeyOverride });
        const timeoutSec = Math.min(90, Math.max(30, Number(config.timeoutSeconds) || 60));
        const reply = await api.request(payload, new AbortController().signal, timeoutSec, { apiKeyOverride });
        const latencyMs = Date.now() - startedAt;
        const cleanPreview = String(reply || '')
          .replace(/<(think|thinking|analysis|reasoning|thought)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60);
        return {
          ok: true,
          latencyMs,
          channelLabel,
          model,
          replyPreview: cleanPreview || String(reply || '').replace(/\s+/g, ' ').trim().slice(0, 60),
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
          custom_include_headers: C.buildCustomHeadersJson(normalizedUrl, apiKey),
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
