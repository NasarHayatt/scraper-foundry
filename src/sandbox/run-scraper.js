import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'runner.mjs');
const MARK = '__FOUNDRY_RESULT__';
const MAX_OUTPUT = 20 * 1024 * 1024;

let permissionSupported = null;

function supportsPermissionModel() {
    if (permissionSupported === null) {
        const [maj, min] = process.versions.node.split('.').map(Number);
        permissionSupported = maj > 22 || (maj === 22 && min >= 13);
    }
    return permissionSupported;
}

function minimalEnv() {
    const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'];
    const env = { NODE_ENV: 'production' };
    for (const k of keep) if (process.env[k]) env[k] = process.env[k];
    return env;
}

/**
 * Runs generated scraper code in a separate Node process:
 *   - its own temp folder holding only the scraper and the runner
 *   - Node permission model: file reads limited to that folder, no writes,
 *     no child processes, no worker threads, no native addons
 *   - code generation from strings disabled (no eval / new Function)
 *   - environment stripped of every secret (no LLM or BAND keys)
 *   - wall clock timeout and output cap; the process is killed on breach
 * Network access is allowed because scraping needs it.
 */
export async function runScraper({ code, workDir, maxItems, timeoutMs = 60000 }) {
    fs.mkdirSync(workDir, { recursive: true });
    const scraperPath = path.join(workDir, 'scraper.mjs');
    const runnerPath = path.join(workDir, 'runner.mjs');
    fs.writeFileSync(scraperPath, code);
    fs.copyFileSync(RUNNER, runnerPath);

    const args = ['--disallow-code-generation-from-strings'];
    if (supportsPermissionModel()) args.push('--permission', `--allow-fs-read=${workDir}`);
    args.push(runnerPath, scraperPath, String(maxItems || ''));

    const started = Date.now();
    return new Promise((resolve) => {
        const child = spawn(process.execPath, args, { cwd: workDir, env: minimalEnv(), windowsHide: true });
        let stdout = '';
        let stderr = '';
        let killedFor = null;
        const timer = setTimeout(() => {
            killedFor = `timeout after ${timeoutMs} ms`;
            child.kill('SIGKILL');
        }, timeoutMs);
        child.stdout.on('data', (d) => {
            stdout += d;
            if (stdout.length > MAX_OUTPUT) {
                killedFor = 'output above 20 MB';
                child.kill('SIGKILL');
            }
        });
        child.stderr.on('data', (d) => {
            if (stderr.length < 200000) stderr += d;
        });
        child.on('close', (exitCode) => {
            clearTimeout(timer);
            const durationMs = Date.now() - started;
            const line = stdout.split('\n').find((l) => l.startsWith(MARK));
            if (killedFor) return resolve({ ok: false, rows: [], error: `Sandbox killed the scraper: ${killedFor}`, stderr, durationMs, exitCode });
            if (!line) return resolve({ ok: false, rows: [], error: `Scraper produced no result (exit ${exitCode})`, stderr, durationMs, exitCode });
            try {
                const parsed = JSON.parse(line.slice(MARK.length));
                resolve({ ok: parsed.ok, rows: parsed.rows || [], error: parsed.error || null, stderr, durationMs, exitCode });
            } catch (err) {
                resolve({ ok: false, rows: [], error: `Could not parse scraper output: ${err.message}`, stderr, durationMs, exitCode });
            }
        });
    });
}
