import fs from 'node:fs';
import path from 'node:path';
import { MSG } from '../protocol.js';
import { renderPrompt } from '../prompts.js';
import { extractCode } from '../llm/index.js';
import { runScraper } from '../sandbox/run-scraper.js';
import { bus } from '../bus.js';
import { config } from '../config.js';
import { sourceEvidence, zeroRowHint } from './evidence.js';

export function createBuilder({ llm }) {
    const lastRun = new Map();
    return {
        name: 'Builder',
        description: 'Writes the scraper module from the spec and test-runs it in a sandbox.',
        async handle(msg, ctx) {
            const p = msg.payload;
            if (!p) return ctx.say('I only act on a spec or a Verifier report. Ask @Planner to start a job.', [msg.from]);
            if (p.type === 'error') return ctx.say(`Forwarding an error from ${msg.from.name}: ${p.error}`, [ctx.roster.get('Planner')], { ...p });
            if (p.type !== MSG.SPEC && p.type !== MSG.REJECT) return undefined;

            const { spec, iteration } = p;
            const evidence = await sourceEvidence(spec);
            const prev = lastRun.get(p.jobId) || { rows: (p.sample || []).length, log: '(no log captured)' };
            const prompt = p.type === MSG.SPEC
                ? renderPrompt('builder', { spec: JSON.stringify(spec, null, 2), iteration, evidence })
                : renderPrompt('builder-fix', {
                    spec: JSON.stringify(spec, null, 2),
                    prevIteration: p.prevIteration,
                    code: p.code,
                    failures: p.failuresText,
                    sample: JSON.stringify(p.sample || [], null, 2).slice(0, 3000),
                    evidence,
                    hint: zeroRowHint(prev.rows),
                    runLog: prev.log,
                });
            const code = extractCode(await llm.complete({ ...prompt, meta: { role: 'builder', iteration } }));
            bus.publish('code', { jobId: p.jobId, iteration, code, previous: p.type === MSG.REJECT ? p.code : null });

            const maxItems = spec.input?.maxItems?.default ?? 100;
            const run = await runScraper({
                code,
                workDir: path.join(config.runsDir, p.jobId, `iter-${iteration}`, 'builder'),
                maxItems,
                timeoutMs: config.sandboxTimeoutMs,
            });
            lastRun.set(p.jobId, { rows: run.rows.length, log: (run.stderr || String(run.error || '')).slice(-1500) || '(empty)' });
            bus.publish('build_run', { jobId: p.jobId, iteration, ok: run.ok, rows: run.rows.length, error: run.error, durationMs: run.durationMs, stderr: run.stderr.slice(-2000) });
            fs.writeFileSync(path.join(config.runsDir, p.jobId, `iter-${iteration}`, 'builder', 'sample.json'), JSON.stringify(run.rows.slice(0, 20), null, 2));

            const status = run.ok
                ? `my sandbox run returned ${run.rows.length} rows in ${(run.durationMs / 1000).toFixed(1)}s`
                : `my sandbox run failed (${String(run.error).split('\n')[0].slice(0, 160)})`;
            return ctx.say(
                `Build v${iteration} of "${spec.name}" is ready (${code.split('\n').length} lines): ${status}. Please verify.`,
                [ctx.roster.get('Verifier')],
                {
                    type: MSG.BUILD,
                    jobId: p.jobId,
                    requester: p.requester,
                    request: p.request,
                    spec,
                    iteration,
                    code,
                    builderRun: { ok: run.ok, rowCount: run.rows.length, error: run.error, durationMs: run.durationMs },
                    sample: run.rows.slice(0, 5),
                },
            );
        },
    };
}
