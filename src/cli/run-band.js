import { config, setMock } from '../config.js';
import { bus } from '../bus.js';
import { createFactory } from '../factory.js';

/**
 * Connects the agents to a real BAND room.
 *   npm run agents:band                       all four agents in one process
 *   npm run agents:band -- --agent Builder    one agent per process (or per machine)
 * Each agent needs <ROLE>_AGENT_ID and <ROLE>_API_KEY in the environment.
 */
const args = process.argv.slice(2);
if (args.includes('--mock')) setMock(true);
const i = args.indexOf('--agent');
const only = i !== -1 ? args[i + 1] : null;
const roles = only
    ? [only.charAt(0).toUpperCase() + only.slice(1).toLowerCase()]
    : ['Planner', 'Builder', 'Verifier', 'Packager'].filter((r) => process.env[`${r.toUpperCase()}_AGENT_ID`]);

if (roles.length === 0) {
    console.error('No agent credentials found. Set PLANNER_AGENT_ID / PLANNER_API_KEY and the same for BUILDER, VERIFIER (and optionally PACKAGER).');
    process.exit(2);
}

bus.on('event', (e) => {
    if (e.type === 'message') console.log(`[${e.from} -> ${e.to.join(', ')}] ${e.text.split('\n')[0].slice(0, 200)}${e.payloadType ? ` (payload ${e.payloadType})` : ''}`);
    if (e.type === 'agent_error') console.error(`[${e.agent}] ERROR ${e.error}`);
    if (e.type === 'agent_status' && e.status === 'connected') console.log(`[${e.agent}] connected to BAND`);
});

const { transport, llm } = createFactory({ transport: 'band', roles });
console.log(`Starting ${roles.join(', ')} on BAND | model: ${llm.name} | max loops: ${config.maxLoops}`);
await transport.start();
console.log('Waiting for "@Planner <request>" in the BAND room. Ctrl+C to stop.');

const shutdown = async () => {
    await transport.stop();
    process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
setInterval(() => {}, 1 << 30);
