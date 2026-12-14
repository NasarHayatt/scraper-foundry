/**
 * Minimal OpenAI compatible chat client (Featherless, OpenRouter, Together, Groq,
 * vLLM, Ollama /v1 and similar). No SDK needed: plain fetch.
 *
 * Free hosted tiers rate limit often, so a call walks a model chain:
 * LLM_MODEL first, then each model in LLM_FALLBACK_MODELS (comma separated).
 * 429 and 5xx answers are retried with backoff before moving to the next model.
 */
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createOpenAICompatLLM({ baseUrl, apiKey, model, temperature, maxTokens, timeoutMs }) {
    if (!apiKey && !/localhost|127\.0\.0\.1/.test(baseUrl)) {
        throw new Error('LLM_API_KEY is not set. Set it, point LLM_BASE_URL at a local server, or run with MOCK_LLM=1.');
    }
    const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const fallbacks = (process.env.LLM_FALLBACK_MODELS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const chain = [model, ...fallbacks.filter((m) => m !== model)];
    const retries = Number(process.env.LLM_RETRIES ?? 2);

    async function callOnce(m, system, user) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await fetch(url, {
                method: 'POST',
                signal: ctrl.signal,
                headers: {
                    'content-type': 'application/json',
                    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
                    'x-title': 'Scraper Foundry',
                },
                body: JSON.stringify({
                    model: m,
                    temperature,
                    max_tokens: maxTokens,
                    frequency_penalty: Number(process.env.LLM_FREQUENCY_PENALTY ?? 0.3),
                    messages: [
                        { role: 'system', content: system },
                        { role: 'user', content: user },
                    ],
                }),
            });
            const body = await res.text();
            if (!res.ok) {
                const err = new Error(`LLM HTTP ${res.status} (${m}): ${body.slice(0, 300)}`);
                err.retryable = RETRYABLE.has(res.status);
                throw err;
            }
            const json = JSON.parse(body);
            const text = json.choices?.[0]?.message?.content;
            if (!text) {
                const err = new Error(`LLM returned no content (${m}): ${body.slice(0, 300)}`);
                err.retryable = true;
                throw err;
            }
            return text;
        } catch (e) {
            if (e.name === 'AbortError') {
                const err = new Error(`LLM timeout after ${timeoutMs} ms (${m})`);
                err.retryable = true;
                throw err;
            }
            throw e;
        } finally {
            clearTimeout(timer);
        }
    }

    const llm = {
        name: `${model} via ${new URL(baseUrl).host}`,
        lastModel: model,
        async complete({ system, user }) {
            let lastErr;
            for (const m of chain) {
                for (let attempt = 0; attempt <= retries; attempt++) {
                    try {
                        const text = await callOnce(m, system, user);
                        llm.lastModel = m;
                        return text;
                    } catch (e) {
                        lastErr = e;
                        if (!e.retryable) break;
                        if (attempt < retries) await sleep(2000 * 2 ** attempt);
                    }
                }
            }
            throw lastErr;
        },
    };
    return llm;
}
