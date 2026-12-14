import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

export const MOCK_REQUEST = 'Get the latest Hacker News stories with title, link, points, author, comment count and posting time.';

/**
 * Canned model for offline demos. It answers in the same format a real model
 * would (fenced json or javascript), so the agents parse it through the same path.
 * Builder iteration 1 deliberately ships two bugs (no pagination, points as string)
 * so the Verifier rejection and the fix loop are visible in every demo run.
 */
export function createMockLLM() {
    return {
        name: 'mock-llm (canned Hacker News scraper)',
        async complete({ meta = {} }) {
            await new Promise((r) => setTimeout(r, 400));
            if (meta.role === 'planner') return '```json\n' + read('hn-spec.json') + '\n```';
            if (meta.role === 'builder') {
                const file = (meta.iteration || 1) <= 1 ? 'hn-scraper-v1.mjs' : 'hn-scraper-v2.mjs';
                return '```javascript\n' + read(file) + '\n```';
            }
            throw new Error(`mock LLM has no answer for role ${meta.role}`);
        },
    };
}
