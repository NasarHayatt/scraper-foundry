import Ajv from 'ajv';
import addFormats from 'ajv-formats';

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

const isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/** The Verifier derives its own JSON Schema from the spec fields; it never trusts the Builder's view. */
export function schemaFromSpec(spec) {
    const properties = {};
    const required = [];
    for (const f of spec.fields || []) {
        properties[f.name] = { type: f.type || 'string' };
        if (f.required) required.push(f.name);
    }
    return { type: 'object', properties, required, additionalProperties: true };
}

function normalise(s) {
    return String(s)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '');
}

function collectStrings(node, out) {
    if (node === null || node === undefined) return;
    if (typeof node === 'string' || typeof node === 'number') out.push(String(node));
    else if (Array.isArray(node)) node.forEach((n) => collectStrings(n, out));
    else if (typeof node === 'object') Object.values(node).forEach((n) => collectStrings(n, out));
}

function decodeEntities(s) {
    return s
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&#x27;|&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

export async function liveHaystack(url) {
    const res = await fetch(url, { headers: { 'user-agent': 'scraper-foundry-verifier/0.1' } });
    const body = await res.text();
    let text;
    try {
        const parts = [];
        collectStrings(JSON.parse(body), parts);
        text = parts.join(' \n ');
    } catch {
        text = decodeEntities(body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' '));
    }
    return { status: res.status, haystack: normalise(text) };
}

/**
 * Runs every acceptance check and returns { passed, failures, warnings, stats }.
 * Each failure is typed so the Builder gets concrete, actionable feedback.
 */
export async function verifyOutput({ spec, run, maxItems, builderRowCount }) {
    const failures = [];
    const warnings = [];
    const acc = spec.acceptance || {};
    const rows = run.rows || [];
    const stats = { rows: rows.length, durationMs: run.durationMs };

    if (!run.ok) {
        failures.push({ check: 'runtime', message: `Scraper crashed in the Verifier sandbox: ${String(run.error).split('\n')[0]}`, hint: 'Make the module run cleanly with only fetch and node: built-ins.' });
        return { passed: false, failures, warnings, stats };
    }

    const wantMin = Math.min(acc.minRows ?? 1, maxItems || Infinity);
    if (rows.length < wantMin) {
        failures.push({
            check: 'row_count',
            message: `Returned ${rows.length} rows, spec needs at least ${wantMin} (maxItems=${maxItems}).`,
            hint: spec.pagination && spec.pagination.type !== 'none'
                ? `Follow pagination (${spec.pagination.type}, param "${spec.pagination.param || ''}", start ${spec.pagination.start ?? 0}) until maxItems rows are collected.`
                : 'Collect more rows from the target.',
        });
    }
    if (acc.maxRows && rows.length > acc.maxRows) {
        failures.push({ check: 'row_count', message: `Returned ${rows.length} rows, above maxRows ${acc.maxRows}.`, hint: 'Respect maxItems.' });
    }

    const validate = ajv.compile(schemaFromSpec(spec));
    const grouped = new Map();
    rows.forEach((row, i) => {
        if (!validate(row)) {
            for (const e of validate.errors) {
                const field = e.instancePath.replace(/^\//, '') || e.params?.missingProperty || '(row)';
                const key = `${field}|${e.message}`;
                const g = grouped.get(key) || { field, message: e.message, count: 0, example: { row: i, value: row?.[field] } };
                g.count++;
                grouped.set(key, g);
            }
        }
    });
    for (const g of grouped.values()) {
        const declared = spec.fields.find((f) => f.name === g.field)?.type;
        failures.push({
            check: 'schema',
            message: `Field "${g.field}" ${g.message} in ${g.count}/${rows.length} rows (row ${g.example.row} has ${JSON.stringify(g.example.value)} of type ${g.example.value === null ? 'null' : typeof g.example.value}).`,
            hint: declared ? `Emit "${g.field}" as JSON type ${JSON.stringify(declared)}.` : 'Match the spec field list.',
        });
    }

    for (const field of acc.requiredNonEmpty || []) {
        const empty = rows.filter((r) => isEmpty(r?.[field])).length;
        if (empty > 0) failures.push({ check: 'non_empty', message: `Field "${field}" is empty in ${empty}/${rows.length} rows.`, hint: `Find a reliable source for "${field}" or fix the extraction.` });
    }

    if (acc.uniqueKey) {
        const seen = new Set();
        let dupes = 0;
        for (const r of rows) {
            const k = r?.[acc.uniqueKey];
            if (seen.has(k)) dupes++;
            seen.add(k);
        }
        if (dupes) failures.push({ check: 'unique', message: `${dupes} duplicate values of "${acc.uniqueKey}".`, hint: 'Dedupe across pages.' });
    }

    const extra = new Set();
    for (const r of rows.slice(0, 50)) for (const k of Object.keys(r || {})) if (!spec.fields.some((f) => f.name === k)) extra.add(k);
    if (extra.size) warnings.push(`Fields not in spec: ${[...extra].join(', ')}`);

    if (builderRowCount !== undefined && rows.length && Math.abs(builderRowCount - rows.length) > rows.length * 0.2) {
        warnings.push(`Builder reported ${builderRowCount} rows but the Verifier's own run returned ${rows.length}.`);
    }

    const sc = acc.spotCheck;
    if (sc?.field && rows.length) {
        const url = sc.url || spec.targetUrls?.[0];
        const n = Math.max(1, Math.min(sc.samples || 3, rows.length));
        // Sample from the middle of the first page: on fast moving feeds the newest rows
        // can appear between the scraper run and the live fetch, the oldest can drop off.
        const firstPage = rows.slice(0, Math.min(rows.length, 30));
        const step = Math.max(1, Math.floor(firstPage.length / (n + 1)));
        const picks = Array.from({ length: n }, (_, i) => firstPage[Math.min(firstPage.length - 1, step * (i + 1))])
            .map((r) => r?.[sc.field]).filter((v) => !isEmpty(v));
        try {
            let live = await liveHaystack(url);
            let hits = picks.filter((v) => live.haystack.includes(normalise(v)));
            if (hits.length < picks.length) {
                await new Promise((r) => setTimeout(r, 1500));
                live = await liveHaystack(url);
                const retry = picks.filter((v) => live.haystack.includes(normalise(v)));
                if (retry.length > hits.length) hits = retry;
            }
            const need = n >= 3 ? n - 1 : n;
            stats.spotCheck = { url, field: sc.field, checked: picks.length, matched: hits.length, status: live.status };
            if (hits.length < need) {
                const missing = picks.filter((v) => !hits.includes(v)).slice(0, 3);
                failures.push({ check: 'spot_check', message: `Only ${hits.length}/${picks.length} sampled "${sc.field}" values appear on the live page ${url}. Missing: ${missing.map((m) => JSON.stringify(String(m).slice(0, 80))).join(', ')}`, hint: 'Values must be copied from the source, not invented or transformed.' });
            }
        } catch (err) {
            warnings.push(`Spot check skipped: could not fetch ${url} (${err.message})`);
        }
    }

    return { passed: failures.length === 0, failures, warnings, stats };
}

export function formatFailures(failures) {
    return failures.map((f, i) => `${i + 1}. [${f.check}] ${f.message}\n   fix: ${f.hint}`).join('\n');
}
