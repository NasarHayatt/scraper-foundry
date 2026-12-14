import { config } from '../config.js';
import { createOpenAICompatLLM } from './openai-compat.js';
import { createMockLLM } from './mock.js';

export function createLLM() {
    return config.mockLlm ? createMockLLM() : createOpenAICompatLLM(config.llm);
}

export function extractJson(text) {
    const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/i.exec(text);
    const candidates = [];
    if (fenced) candidates.push(fenced[1]);
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));
    for (const c of candidates) {
        try {
            return JSON.parse(c);
        } catch {
            /* try next */
        }
    }
    throw new Error('Model reply did not contain valid JSON');
}

export function extractCode(text) {
    const blocks = [...text.matchAll(/```(?:javascript|js|mjs)?\s*\n([\s\S]*?)\n```/gi)].map((m) => m[1]);
    const withExport = blocks.find((b) => /export\s+default/.test(b));
    if (withExport) return withExport.trim() + '\n';
    if (blocks.length) return blocks.sort((a, b) => b.length - a.length)[0].trim() + '\n';
    const unclosed = /```(?:javascript|js|mjs)?[^\n]*\n([\s\S]*)$/i.exec(text);
    if (unclosed && /export\s+default/.test(unclosed[1])) return unclosed[1].replace(/\n?```\s*$/, '').trim() + '\n';
    if (/export\s+default/.test(text)) return text.trim() + '\n';
    throw new Error('Model reply did not contain a code block');
}
