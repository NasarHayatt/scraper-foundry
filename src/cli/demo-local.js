import fs from 'node:fs';
import path from 'node:path';
import { config, setMock } from '../config.js';
import { bus } from '../bus.js';
import { createFactory } from '../factory.js';
import { MOCK_REQUEST } from '../llm/mock.js';

const args = process.argv.slice(2);
if (args.includes('--mock')) setMock(true);
const request = args.filter((a) => !a.startsWith('--')).join(' ') || (config.mockLlm ? MOCK_REQUEST : '');
if (!request) {
    console.error('Usage: npm run demo:local -- "get the latest Hacker News stories with title and points"\n(or set MOCK_LLM=1 to use the built-in demo request)');
    process.exit(2);
}

const c = { dim: '\x1b[2m', bold: '\x1b[1m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', reset: '\x1b[0m' };
const colour = { User: c.yellow, Planner: c.cyan, Builder: '\x1b[35m', Verifier: c.green, Packager: '\x1b[34m' };

let jobId = null;
bus.on('event', (e) => {
    if (e.type === 'job') jobId = e.jobId;
    if (e.type === 'message') {
        const who = `${colour[e.from] || ''}${c.bold}${e.from}${c.reset}`;
        const payload = e.payloadType ? ` ${c.dim}[payload: ${e.payloadType}, ${(e.payloadBytes / 1024).toFixed(1)} KB]${c.reset}` : '';
        console.log(`\n${who} -> ${e.to.join(', ')}${payload}\n  ${e.text.split('\n').join('\n  ')}`);
    }
    if (e.type === 'build_run') console.log(`${c.dim}  (builder sandbox: ok=${e.ok} rows=${e.rows} ${e.durationMs} ms)${c.reset}`);
    if (e.type === 'verdict') console.log(`${c.dim}  (verifier: passed=${e.passed} failures=${e.failures.length} rows=${e.stats.rows})${c.reset}`);
    if (e.type === 'agent_error') console.log(`${c.red}  agent error in ${e.agent}: ${e.error}${c.reset}`);
});

const { transport, llm } = createFactory({ transport: 'local' });
console.log(`${c.bold}Scraper Foundry${c.reset} local room | model: ${llm.name} | max loops: ${config.maxLoops}`);
await transport.start();
await transport.postAsHuman(request, 'Planner');
await transport.idle();

const final = [...bus.history].reverse().find((e) => e.type === 'done' || e.type === 'failed');
const output = [...bus.history].reverse().find((e) => e.type === 'output');
const loops = bus.history.filter((e) => e.type === 'verdict');

if (jobId) {
    const dir = path.join(config.runsDir, jobId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'transcript.json'), JSON.stringify(bus.history.filter((e) => e.type === 'message'), null, 2));
}

console.log(`\n${c.bold}Summary${c.reset}`);
console.log(`  job:        ${jobId}`);
console.log(`  loops:      ${loops.map((v) => `v${v.iteration}=${v.passed ? 'approved' : `rejected(${v.failures.map((f) => f.check).join(',')})`}`).join(' -> ')}`);
if (output) {
    console.log(`  rows:       ${output.total}`);
    console.log(`  first rows:`);
    console.table(output.rows.slice(0, 5).map((r) => Object.fromEntries(output.fields.slice(0, 5).map((f) => [f, typeof r[f] === 'string' ? r[f].slice(0, 50) : r[f]]))));
}
const actor = bus.history.find((e) => e.type === 'packaged');
if (actor) console.log(`  actor:      ${actor.dir}`);
console.log(`  artifacts:  ${path.relative(process.cwd(), path.join(config.runsDir, jobId || ''))}`);
console.log(`  result:     ${final?.type === 'done' ? `${c.green}DONE${c.reset}` : `${c.red}FAILED${c.reset}`}`);
process.exit(final?.type === 'done' ? 0 : 1);
