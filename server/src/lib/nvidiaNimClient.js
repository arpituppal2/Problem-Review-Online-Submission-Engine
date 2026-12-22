import { aiConfig } from '../config/aiConfig.js';
import { scanOutboundEgress } from '../middleware/aiSecurityGuard.js';
import { acquireAiSlot, noteProviderRateLimit } from './aiBudget.js';

const abortError = () => {
  const err = new Error('Scout request aborted.');
  err.name = 'AbortError';
  return err;
};

/**
 * Hold back a short raw tail so a secret split across provider chunks is not
 * streamed before it is complete. Env-secret lengths are included so a long
 * configured value cannot outrun the window.
 */
const streamEgressHoldBack = () => {
  let hold = 1024;
  const sensitive = /(?:SECRET|KEY|TOKEN|PEPPER|PASSWORD|DATABASE_URL|DIRECT_URL|DSN)/i;
  for (const [key, value] of Object.entries(process.env)) {
    if (sensitive.test(key) && typeof value === 'string' && value.trim().length >= 8) {
      hold = Math.max(hold, value.trim().length + 64);
    }
  }
  return Math.min(hold, 8192);
};

/**
 * Streaming egress filter. It scans the cumulative text and emits only a
 * prefix that is already stable (a pattern cannot still extend into the held
 * tail), then flushes the rest at end-of-stream. The concatenated output
 * equals scanOutboundEgress(fullText) for ordinary and secret-split streams.
 */
function createStreamEgressFilter(sink, allowedIds) {
  const hold = streamEgressHoldBack();
  let raw = '';
  let emitted = '';
  let rawCut = 0;
  const scan = (text) => scanOutboundEgress(text, { allowedIds });
  const flush = (final = false) => {
    if (!raw) return;
    const fullSafe = scan(raw);
    if (final) {
      if (fullSafe.length > emitted.length && fullSafe.startsWith(emitted)) {
        sink(fullSafe.slice(emitted.length));
      } else if (fullSafe.length > emitted.length) {
        // Defensive fallback: never re-emit an already-sent prefix.
        const tail = fullSafe.slice(emitted.length);
        if (tail) sink(tail);
      }
      emitted = fullSafe;
      rawCut = raw.length;
      return;
    }
    const targetCut = Math.max(rawCut, raw.length - hold);
    if (targetCut <= rawCut) return;
    for (let cut = targetCut; cut > rawCut; cut = Math.max(rawCut, cut - 64)) {
      const prefixSafe = scan(raw.slice(0, cut));
      if (fullSafe.startsWith(prefixSafe) && prefixSafe.startsWith(emitted)) {
        if (prefixSafe.length > emitted.length) sink(prefixSafe.slice(emitted.length));
        emitted = prefixSafe;
        rawCut = cut;
        return;
      }
    }
  };
  return {
    push(chunk) {
      if (!chunk) return;
      raw += String(chunk);
      flush(false);
    },
    end() {
      flush(true);
    },
  };
}

/**
 * Low-latency completion client for NVIDIA NIM.
 * Enforces zero-thinking low latency options and automatic fallback.
 */
export async function callNvidiaNim({
  messages = [],
  model = aiConfig.primaryModel,
  allowedIds = [],
  reservation = null,
  temperature = aiConfig.temperature,
  maxTokens = aiConfig.maxTokens,
  tools = null,
  toolChoice = null,
  stream = false,
  onDelta = null,
  onReasoning = null,
  thinking = true,
  reasoningEffort = null,
  signal = null,
} = {}) {
  const apiKey = aiConfig.apiKey || process.env.NVIDIA_NIM_API_KEY;

  if (!apiKey) {
    const err = new Error('The Committee Critic is currently offline.');
    err.code = 'AI_OFFLINE';
    throw err;
  }

  const endpoint = `${aiConfig.baseUrl}/chat/completions`;

  const makeRequest = async (targetModel) => {
    if (signal?.aborted) throw abortError();
    // One global 34 RPM bucket with a burst of 4. A burst is queued, not
    // rejected, and the worst one-minute window stays under the provider's 40.
    // A Scout turn reserves its first slot before entering RLS, so it consumes
    // that reservation here rather than waiting inside the transaction. A
    // fallback request (only after an ordinary primary failure) takes a new
    // slot normally.
    if (!reservation?.use()) {
      // A fallback must not wait inside the Scout RLS transaction. It may take
      // an already-available slot, or answer with the same recoverable 503 as
      // any other budget exhaustion.
      await acquireAiSlot(reservation ? { timeoutMs: 0 } : undefined);
    }
    if (signal?.aborted) throw abortError();

    const payload = {
      model: targetModel,
      temperature,
      max_tokens: maxTokens,
      top_p: aiConfig.topP,
      stream: Boolean(stream),
      messages,
      // Nemotron reasons before it answers; the reasoning stream is forwarded
      // as reasoning_delta frames so the client shows thinking while it runs.
      chat_template_kwargs: { thinking: Boolean(thinking) },
      ...(reasoningEffort === 'low' || reasoningEffort === 'high' || reasoningEffort === 'medium' ? { reasoning_effort: reasoningEffort } : {}),
      ...(Array.isArray(tools) && tools.length ? { tools, tool_choice: toolChoice || 'auto' } : {}),
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    });

    if (signal?.aborted) throw abortError();

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      if (res.status === 429) {
        // Neither the primary nor the fallback may fire while the account is
        // cooling down: a fast retry is what turns a short 429 into a hours-long
        // soft ban. The cooldown is bounded in aiBudget.
        const retryAfterSec = Number(res.headers.get('retry-after'));
        const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? retryAfterSec * 1000
          : 60_000;
        const remaining = noteProviderRateLimit(retryAfterMs);
        const err = new Error('The model asked us to slow down. Try again shortly.');
        err.code = 'AI_RATE_LIMITED';
        err.status = 503;
        err.retryAfterMs = remaining || retryAfterMs;
        throw err;
      }
      throw new Error(`NVIDIA NIM returned HTTP ${res.status}: ${errorText}`);
    }

    if (!stream || !res.body) return res.json();

    // Parse the provider's SSE stream into one assistant message. Content
    // deltas reach `onDelta` as they arrive; tool-call deltas are accumulated
    // by index so the agent loop still receives the same toolCalls shape.
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let reasoningContent = '';
    const toolMap = new Map();
    let usage = null;
    const reasoningFilter = typeof onReasoning === 'function'
      ? createStreamEgressFilter((text) => {
          try { onReasoning(text); } catch { /* a closed client never fails the model */ }
        }, allowedIds)
      : null;
    const deltaFilter = typeof onDelta === 'function'
      ? createStreamEgressFilter((text) => {
          try { onDelta(text); } catch { /* a closed client never fails the model */ }
        }, allowedIds)
      : null;
    const consume = (payload) => {
      const choice = payload?.choices?.[0];
      const delta = choice?.delta || {};
      const reasoningPart = typeof delta.reasoning_content === 'string'
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string' ? delta.reasoning : '';
      if (reasoningPart) {
        reasoningContent += reasoningPart;
        reasoningFilter?.push(reasoningPart);
      }
      if (typeof delta.content === 'string' && delta.content) {
        content += delta.content;
        deltaFilter?.push(delta.content);
      }
      if (Array.isArray(delta.tool_calls)) {
        delta.tool_calls.forEach((part, position) => {
          const index = Number.isInteger(part?.index) ? part.index : position;
          const entry = toolMap.get(index) || {
            id: '', type: 'function', function: { name: '', arguments: '' },
          };
          if (part.id) entry.id = part.id;
          if (part.type) entry.type = part.type;
          if (part.function?.name) entry.function.name += part.function.name;
          if (part.function?.arguments) entry.function.arguments += part.function.arguments;
          toolMap.set(index, entry);
        });
      }
      if (payload?.usage) usage = payload.usage;
    };
    const parseBlock = (block) => {
      const dataLines = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
      }
      const raw = dataLines.join('\n').trim();
      if (!raw || raw === '[DONE]') return;
      try { consume(JSON.parse(raw)); } catch { /* ignore a keepalive or broken chunk */ }
    };
    for (;;) {
      if (signal?.aborted) throw abortError();
      const { value, done } = await reader.read();
      if (signal?.aborted) throw abortError();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let cut = buffer.indexOf('\n\n');
      while (cut !== -1) {
        parseBlock(buffer.slice(0, cut));
        buffer = buffer.slice(cut + 2);
        cut = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) parseBlock(buffer);
    reasoningFilter?.end();
    deltaFilter?.end();
    const toolCalls = [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([, entry]) => entry);
    return {
      choices: [{
        message: { role: 'assistant', content, reasoning_content: reasoningContent, tool_calls: toolCalls },
      }],
      usage,
    };
  };

  let responseData;
  let activeModel = model;

  try {
    responseData = await makeRequest(model);
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) throw abortError();
    // A provider rate limit is account-wide. Switching models would spend the
    // same quota and deepen the ban, so surface the cooldown immediately.
    if (err.code === 'AI_RATE_LIMITED' || err.code === 'AI_BUSY' || err.code === 'AI_COOLING_DOWN') {
      throw err;
    }
    // Attempt fallback model if different from primary
    if (aiConfig.fallbackModel && aiConfig.fallbackModel !== model) {
      try {
        activeModel = aiConfig.fallbackModel;
        responseData = await makeRequest(aiConfig.fallbackModel);
      } catch (fallbackErr) {
        if (fallbackErr?.name === 'AbortError' || signal?.aborted) throw abortError();
        // Keep the budget/cooldown contract when the fallback cannot start.
        if (fallbackErr.code === 'AI_BUSY' || fallbackErr.code === 'AI_COOLING_DOWN' || fallbackErr.code === 'AI_RATE_LIMITED') {
          throw fallbackErr;
        }
        throw new Error(
          `NVIDIA NIM request failed: ${err.message}. Fallback error: ${fallbackErr.message}`,
          { cause: fallbackErr }
        );
      }
    } else {
      throw err;
    }
  }

  const assistantMessage = responseData?.choices?.[0]?.message || null;
  const rawText = assistantMessage?.content || '';
  const reasoningContent = assistantMessage?.reasoning_content || '';
  const toolCalls = Array.isArray(assistantMessage?.tool_calls) ? assistantMessage.tool_calls : [];

  // Egress scan response for secrets or leaked IDs
  const sanitizedContent = scanOutboundEgress(rawText, { allowedIds });
  const sanitizedReasoning = scanOutboundEgress(reasoningContent, { allowedIds });

  return {
    content: sanitizedContent,
    reasoning: sanitizedReasoning,
    toolCalls,
    message: assistantMessage
      ? { ...assistantMessage, content: sanitizedContent, reasoning_content: sanitizedReasoning }
      : null,
    model: activeModel,
    usage: responseData?.usage || null,
  };
}

export default {
  callNvidiaNim,
};
