import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

const cache = new Map();

function load(name) {
    if (!cache.has(name)) cache.set(name, fs.readFileSync(path.join(ROOT, 'prompts', `${name}.md`), 'utf8'));
    return cache.get(name);
}

/**
 * Prompt files use "## system" and "## user" sections with {{placeholders}}.
 */
export function renderPrompt(name, vars) {
    const tpl = load(name);
    const fill = (s) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] === undefined ? '' : String(vars[k])));
    const sys = /## system\s*\n([\s\S]*?)(?=\n## user\s*\n)/.exec(tpl);
    const usr = /## user\s*\n([\s\S]*)$/.exec(tpl);
    if (!sys || !usr) throw new Error(`Prompt ${name} needs "## system" and "## user" sections`);
    return { system: fill(sys[1]).trim(), user: fill(usr[1]).trim() };
}
