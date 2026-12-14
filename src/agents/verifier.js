import fs from 'node:fs';
import path from 'node:path';
import { MSG } from '../protocol.js';
import { runScraper } from '../sandbox/run-scraper.js';
import { verifyOutput, formatFailures } from '../verify/checks.js';
import { bus } from '../bus.js';
import { config } from '../config.js';

/**
 * The Verifier never edits code and never trusts the Builder's numbers: it re-runs
 * the module in its own sandbox and checks the result against the Planner's spec.
 */
export function createVerifier() {
    return {
        name: 'Verifier',
        description: 'Independently re-runs each build and checks it against the spec. Approves or rejects with concrete failures.',
        async handle(msg, ctx) {
            const p = msg.payload;
            if (!p || p.type !== MSG.BUILD) {
                if (!p) return ctx.say('I verify builds sent by @Builder. Ask @Planner to start a job.', [msg.from]);
                return undefined;
            }
            const { spec, iteration, code, jobId } = p;
            const maxItems = spec.input?.maxItems?.default ?? 100;
            const dir = path.join(config.runsDir, jobId, `iter-${iteration}`, 'verifier');
            const run = await runScraper({ code, workDir: dir, maxItems, timeoutMs: config.sandboxTimeoutMs });
            const report = await verifyOutput({ spec, run, maxItems, builderRowCount: p.builderRun?.rowCount });
            report.iteration = iteration;
            fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
            bus.publish('verdict', { jobId, iteration, ...report });

            if (report.passed) {
                fs.writeFileSync(path.join(config.runsDir, jobId, 'output.json'), JSON.stringify(run.rows, null, 2));
                bus.publish('output', { jobId, iteration, total: run.rows.length, fields: spec.fields.map((f) => f.name), rows: run.rows.slice(0, 200) });
                const spot = report.stats.spotCheck ? `, spot check ${report.stats.spotCheck.matched}/${report.stats.spotCheck.checked} matched the live page` : '';
                return ctx.say(
                    `Approved build v${iteration}: my own run returned ${run.rows.length} rows, schema, row count, required fields and uniqueness all pass${spot}.${report.warnings.length ? ` Notes: ${report.warnings.join('; ')}` : ''}`,
                    [ctx.roster.get('Planner')],
                    { type: MSG.APPROVE, jobId, requester: p.requester, request: p.request, spec, code, iteration, report, sample: run.rows.slice(0, 5) },
                );
            }

            const failuresText = formatFailures(report.failures);
            if (iteration >= config.maxLoops) {
                return ctx.say(
                    `Build v${iteration} still fails after ${config.maxLoops} loops. Stopping.\n${failuresText}`,
                    [ctx.roster.get('Planner')],
                    { type: MSG.GIVE_UP, jobId, requester: p.requester, iteration, failures: report.failures, failuresText },
                );
            }
            return ctx.say(
                `Rejected build v${iteration} (${report.failures.length} failure${report.failures.length === 1 ? '' : 's'}, loop ${iteration}/${config.maxLoops}):\n${failuresText}`,
                [ctx.roster.get('Builder')],
                {
                    type: MSG.REJECT,
                    jobId,
                    requester: p.requester,
                    request: p.request,
                    spec,
                    iteration: iteration + 1,
                    prevIteration: iteration,
                    code,
                    failures: report.failures,
                    failuresText,
                    sample: run.rows.slice(0, 3),
                },
            );
        },
    };
}
