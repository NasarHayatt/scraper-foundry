#!/usr/bin/env node
/**
 * Tools for BAND Desktop coding-agent seats (OpenCode, Codex, ...).
 * The same sandbox, checks and actor template as the SDK pipeline, as commands
 * a coding agent can run in its own terminal:
 *
 *   node src/cli/foundry.js probe <url>                 cleaned live evidence of a source
 *   node src/cli/foundry.js check <jobDir>              run <jobDir>/scraper.mjs in the sandbox and
 *                                                       verify it against <jobDir>/spec.json
 *   node src/cli/foundry.js package <jobDir>            write the Apify actor (only after a passing check)
 *
 * check exits 0 on pass and 1 on fail, and writes <jobDir>/report.json.
 * A job folder is jobs/<name>/ with spec.json (Architect), scraper.mjs (Engineer)
 * and report.json (QA).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanForEvidence } from '../agents/evidence.js';
import { normaliseSpec } from '../agents/planner.js';
import { runScraper } from '../sandbox/run-scraper.js';
import { verifyOutput, formatFailures } from '../verify/checks.js';
import { writeActorPackage } from '../packager/template.js';
import { config, ROOT } from '../config.js';

const [cmd, arg] = process.argv.slice(2);

function usage(code = 2) {
    console.log('usage: foundry.js probe <url> | check <jobDir> | package <jobDir>');
    process.exit(code);
}

function readJob(dir) {
    const abs = path.resolve(dir);
    const specPath = path.join(abs, 'spec.json');
    const codePath = path.join(abs, 'scraper.mjs');
    if (!fs.existsSync(specPath)) throw new Error(`missing ${specPath} (the Architect writes it)`);
    const spec = normaliseSpec(JSON.parse(fs.readFileSync(specPath, 'utf8')));
    const code = fs.existsSync(codePath) ? fs.readFileSync(codePath, 'utf8') : null;
    return { abs, spec, code };
}

async function probe(url) {
    if (!url) usage();
    const res = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; scraper-foundry/0.1)' },
        signal: AbortSignal.timeout(20000),
    });
    const body = await res.text();
    const type = res.headers.get('content-type') || '';
    console.log(`GET ${url} -> HTTP ${res.status} (${type}), ${body.length} chars`);
    console.log(cleanForEvidence(body, type));
}

async function check(dir) {
    if (!dir) usage();
    const { abs, spec, code } = readJob(dir);
    if (!code) throw new Error(`missing ${path.join(abs, 'scraper.mjs')} (the Engineer writes it)`);
    const maxItems = spec.input?.maxItems?.default ?? 100;
    const run = await runScraper({ code, workDir: path.join(abs, '.sandbox'), maxItems, timeoutMs: config.sandboxTimeoutMs });
    const report = await verifyOutput({ spec, run, maxItems });
    report.checkedAt = new Date().toISOString();
    report.sample = run.rows.slice(0, 5);
    report.log = String(run.stderr || '').slice(-1500);
    fs.writeFileSync(path.join(abs, 'report.json'), JSON.stringify(report, null, 2));
    if (report.passed) {
        fs.writeFileSync(path.join(abs, 'output.json'), JSON.stringify(run.rows, null, 2));
        const spot = report.stats.spotCheck ? `, spot check ${report.stats.spotCheck.matched}/${report.stats.spotCheck.checked}` : '';
        console.log(`PASS: ${run.rows.length} rows, schema, row count, required fields and uniqueness ok${spot}.`);
        process.exitCode = 0;
        return;
    }
    console.log(`FAIL (${report.failures.length}):\n${formatFailures(report.failures)}`);
    if (run.rows.length === 0) console.log('0 rows: the parsing matches nothing. Compare it with `foundry.js probe <url>` output.');
    if (report.log) console.log(`\nscraper log (tail):\n${report.log}`);
    process.exitCode = 1;
}

function pack(dir) {
    if (!dir) usage();
    const { abs, spec, code } = readJob(dir);
    const reportPath = path.join(abs, 'report.json');
    const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : null;
    if (!report?.passed) throw new Error('refusing to package: report.json is missing or not passing. Run check first.');
    const { dir: out, files } = writeActorPackage({ spec, code, outRoot: config.actorsDir, verdict: { rows: report.stats?.rows } });
    for (const f of ['src/main.js', 'src/scraper.js']) {
        const r = spawnSync(process.execPath, ['--check', path.join(out, f)], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`syntax check failed for ${f}: ${r.stderr}`);
    }
    console.log(`PACKAGED: ${path.relative(ROOT, out).split(path.sep).join('/')} (${files.length} files, syntax checked)`);
}

try {
    if (cmd === 'probe') await probe(arg);
    else if (cmd === 'check') await check(arg);
    else if (cmd === 'package') pack(arg);
    else usage();
} catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 2;
}
