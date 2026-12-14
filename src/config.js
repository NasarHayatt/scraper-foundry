import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export const config = {
    mockLlm: process.env.MOCK_LLM === '1' || process.env.MOCK_LLM === 'true',
    llm: {
        baseUrl: process.env.LLM_BASE_URL || 'https://api.featherless.ai/v1',
        apiKey: process.env.LLM_API_KEY || '',
        model: process.env.LLM_MODEL || 'Qwen/Qwen2.5-Coder-32B-Instruct',
        temperature: num(process.env.LLM_TEMPERATURE, 0.2),
        maxTokens: num(process.env.LLM_MAX_TOKENS, 4096),
        timeoutMs: num(process.env.LLM_TIMEOUT_MS, 120000),
    },
    maxLoops: num(process.env.MAX_LOOPS, 3),
    sandboxTimeoutMs: num(process.env.SANDBOX_TIMEOUT_MS, 60000),
    runsDir: path.resolve(ROOT, process.env.RUNS_DIR || 'runs'),
    actorsDir: path.resolve(ROOT, process.env.ACTORS_DIR || 'output/actors'),
    port: num(process.env.PORT, 3000),
    transport: (process.env.TRANSPORT || 'local').toLowerCase(),
};

export function setMock(on) {
    config.mockLlm = Boolean(on);
}
