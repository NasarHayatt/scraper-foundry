import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { MSG } from '../protocol.js';
import { writeActorPackage } from '../packager/template.js';
import { bus } from '../bus.js';
import { config, ROOT } from '../config.js';

export function createPackager() {
    return {
        name: 'Packager',
        description: 'Wraps an approved scraper into an Apify actor folder ready for apify push.',
        async handle(msg, ctx) {
            const p = msg.payload;
            if (!p || p.type !== MSG.PACKAGE) return undefined;
            const { dir, files } = writeActorPackage({
                spec: p.spec,
                code: p.code,
                outRoot: config.actorsDir,
                verdict: { iteration: p.iteration, rows: p.report?.stats?.rows },
            });
            for (const f of ['src/main.js', 'src/scraper.js']) {
                const check = spawnSync(process.execPath, ['--check', path.join(dir, f)], { encoding: 'utf8' });
                if (check.status !== 0) throw new Error(`Syntax check failed for ${f}: ${check.stderr}`);
            }
            const rel = path.relative(ROOT, dir).split(path.sep).join('/');
            bus.publish('packaged', { jobId: p.jobId, dir: rel, files });
            return ctx.say(
                `Packaged "${p.spec.name}" as an Apify actor in ${rel} (${files.length} files, syntax checked). Ready for apify push.`,
                [ctx.roster.get('Planner')],
                { type: MSG.PACKAGED, jobId: p.jobId, requester: p.requester, title: p.spec.title, iteration: p.iteration, rows: p.report?.stats?.rows, dir: rel, files },
            );
        },
    };
}
