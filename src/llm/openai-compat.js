/**
 * Minimal OpenAI compatible chat client (Featherless, OpenRouter, Together, Groq,
 * vLLM, Ollama /v1 and similar). No SDK needed: plain fetch.
 */
export function createOpenAICompatLLM({ baseUrl, apiKey, model, temperature, maxTokens, timeoutMs }) {
    if (!apiKey && !/localhost|127\.0\.0\.1/.test(baseUrl)) {
        throw new Error('LLM_API_KEY is not set. Set it, point LLM_BASE_URL at a local server, or run with MOCK_LLM=1.');
    }
    const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    return {
        name: `${model} via ${new URL(baseUrl).host}`,
        async complete({ system, user }) {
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
                        model,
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
                if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${body.slice(0, 400)}`);
                const json = JSON.parse(body);
                const text = json.choices?.[0]?.message?.content;
                if (!text) throw new Error(`LLM returned no content: ${body.slice(0, 400)}`);
                return text;
            } finally {
                clearTimeout(timer);
            }
        },
    };
}
