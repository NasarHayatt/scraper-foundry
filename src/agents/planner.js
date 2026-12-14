import fs from 'node:fs';
import path from 'node:path';
import { MSG } from '../protocol.js';
import { renderPrompt } from '../prompts.js';
import { extractJson } from '../llm/index.js';
import { bus } from '../bus.js';
import { config } from '../config.js';
import { cleanForEvidence } from './evidence.js';

async function probe(url) {
    if (!url) return { status: 'n/a', type: 'n/a', body: '(no URL in the request; infer the best public source)' };
    try {
        const res = await fetch(url, { headers: { 'user-agent': 'scraper-foundry-planner/0.1' }, signal: AbortSignal.timeout(15000) });
        const body = await res.text();
        const type = res.headers.get('content-type') || '';
        return { status: res.status, type, body: cleanForEvidence(body, type).slice(0, 6000) };
    } catch (err) {
        return { status: 'error', type: '', body: `probe failed: ${err.message}` };
    }
}

export function normaliseSpec(spec) {
    if (!spec || !Array.isArray(spec.fields) || spec.fields.length === 0) throw new Error('Spec has no fields');
    if (!Array.isArray(spec.targetUrls) || spec.targetUrls.length === 0) throw new Error('Spec has no targetUrls');
    spec.name = String(spec.name || 'generated-scraper').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'generated-scraper';
    spec.title = spec.title || spec.name;
    spec.description = spec.description || spec.title;
    spec.pagination = spec.pagination || { type: 'none' };
    spec.acceptance = { minRows: 1, requiredNonEmpty: spec.fields.filter((f) => f.required).map((f) => f.name), ...(spec.acceptance || {}) };
    // A single page source cannot be asked for more rows than one page holds.
    // Planners guess high (GitHub Trending has 12 rows, not 20), so cap it.
    if ((spec.pagination.type || 'none') === 'none' && spec.acceptance.minRows > 10) spec.acceptance.minRows = 10;
    spec.input = spec.input || { maxItems: { type: 'integer', default: 100, description: 'Maximum rows' } };
    return spec;
}

export function createPlanner({ llm }) {
    return {
        name: 'Planner',
        description: 'Turns a data request into a testable scraping spec and owns the job until it is shipped.',
        async handle(msg, ctx) {
            const p = msg.payload;
            const { roster } = ctx;

            if (!p) {
                const requester = msg.from;
                const request = msg.text.replace(/^(@\S+\s*)+/, '').trim();
                if (!request) return ctx.say('Tell me what data you need, for example: latest Hacker News stories with title and points.', [requester]);
                const jobId = `job-${Date.now().toString(36)}`;
                bus.publish('job', { jobId, request, llm: llm.name });
                await ctx.say(`Got it. Planning job ${jobId}: "${request}".`, [requester]);

                const url = (request.match(/https?:\/\/[^\s"')]+/) || [])[0];
                const pr = await probe(url);
                const prompt = renderPrompt('planner', { request, probeUrl: url || 'none', probeType: pr.type, probeStatus: pr.status, probeBody: pr.body });
                const spec = normaliseSpec(extractJson(await llm.complete({ ...prompt, meta: { role: 'planner' } })));

                const dir = path.join(config.runsDir, jobId);
                fs.mkdirSync(dir, { recursive: true });
                fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec, null, 2));
                bus.publish('spec', { jobId, spec });

                const builder = roster.get('Builder');
                return ctx.say(
                    `Spec v1 for "${spec.title}": ${spec.fields.length} fields (${spec.fields.map((f) => f.name).join(', ')}), source ${spec.targetUrls[0]}, pagination ${spec.pagination.type}, at least ${spec.acceptance.minRows} rows, spot check on "${spec.acceptance.spotCheck?.field || 'none'}". Please build it.`,
                    [builder],
                    { type: MSG.SPEC, jobId, requester, request, spec, iteration: 1 },
                );
            }

            const requester = p.requester;
            if (p.type === MSG.APPROVE) {
                if (roster.has('Packager')) {
                    return ctx.say(
                        `Verifier approved build v${p.iteration}. Please package "${p.spec.name}" as an Apify actor.`,
                        [roster.get('Packager')],
                        { type: MSG.PACKAGE, jobId: p.jobId, requester, spec: p.spec, code: p.code, iteration: p.iteration, report: p.report },
                    );
                }
                bus.publish('done', { jobId: p.jobId, iteration: p.iteration, rows: p.report?.stats?.rows });
                return ctx.say(`Done. "${p.spec.title}" passed verification on build v${p.iteration} with ${p.report?.stats?.rows} rows.`, [requester], { type: MSG.DONE, jobId: p.jobId });
            }
            if (p.type === MSG.PACKAGED) {
                bus.publish('done', { jobId: p.jobId, iteration: p.iteration, rows: p.rows, actorDir: p.dir });
                return ctx.say(
                    `Done. "${p.title}" was verified on build v${p.iteration} (${p.rows} rows) and packaged as an Apify actor at ${p.dir}. Run "apify push" there to publish.`,
                    [requester],
                    { type: MSG.DONE, jobId: p.jobId, dir: p.dir },
                );
            }
            if (p.type === MSG.GIVE_UP || p.type === 'error') {
                bus.publish('failed', { jobId: p.jobId, reason: p.failuresText || p.error });
                return ctx.say(`Job ${p.jobId || ''} stopped without an approved scraper. Last report:\n${p.failuresText || p.error}`, [requester || msg.from], { type: MSG.FAILED, jobId: p.jobId });
            }
            return undefined;
        },
    };
}
