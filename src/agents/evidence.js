/**
 * Source evidence for the Builder: a cleaned excerpt of what the target URL
 * really returns right now. Models write selectors from memory otherwise, and
 * sites change markup (for example Hacker News rows are now
 * class="athing submission", not class="athing").
 */
const cache = new Map();
const MAX_CHARS = Number(process.env.EVIDENCE_CHARS ?? 7000);

/**
 * JSON bodies are summarised by shape: every key is kept, long strings are cut
 * and arrays keep their first items. A raw slice loses the later keys of each
 * record (models then guess names like job.url instead of applicationLink).
 */
export function summariseJson(value, depth = 0) {
    if (typeof value === 'string') return value.length > 100 ? `${value.slice(0, 100)}...(${value.length} chars)` : value;
    if (Array.isArray(value)) {
        const head = value.slice(0, depth === 0 ? 2 : 2).map((v) => summariseJson(v, depth + 1));
        if (value.length > head.length) head.push(`...(${value.length} items in total)`);
        return head;
    }
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = depth > 6 ? '...' : summariseJson(v, depth + 1);
        return out;
    }
    return value;
}

export function cleanForEvidence(body, contentType = '') {
    if (/json/i.test(contentType) || /^\s*[[{]/.test(body)) {
        try {
            return `JSON shape (all keys kept, long strings and arrays shortened):\n${JSON.stringify(summariseJson(JSON.parse(body)), null, 1)}`.slice(0, MAX_CHARS);
        } catch {
            return body.slice(0, MAX_CHARS);
        }
    }
    let html = body;
    const bodyAt = html.search(/<body[\s>]/i);
    if (bodyAt !== -1) html = html.slice(bodyAt);
    html = html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<svg[\s\S]*?<\/svg>/gi, '<svg/>')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\s+/g, ' ')
        .replace(/> </g, '>\n<');
    return html.slice(0, MAX_CHARS);
}

export async function sourceEvidence(spec) {
    const url = spec?.targetUrls?.[0];
    if (!url) return '(no target URL in the spec)';
    if (cache.has(url)) return cache.get(url);
    let text;
    try {
        const res = await fetch(url, {
            headers: { 'user-agent': 'Mozilla/5.0 (compatible; scraper-foundry-builder/0.1)' },
            signal: AbortSignal.timeout(20000),
        });
        const body = await res.text();
        const type = res.headers.get('content-type') || '';
        text = `GET ${url} -> HTTP ${res.status} (${type || 'unknown type'}), ${body.length} chars. Cleaned excerpt:\n${cleanForEvidence(body, type)}`;
    } catch (err) {
        text = `GET ${url} failed: ${err.message}`;
    }
    cache.set(url, text);
    return text;
}

export function zeroRowHint(rowCount) {
    if (rowCount > 0) return '';
    return 'IMPORTANT: your code returned 0 rows, so its parsing matches nothing in the real response. Do not tweak pagination; rewrite the extraction against the exact markup or JSON shown in the source evidence (check class names, attribute order and quoting).';
}
