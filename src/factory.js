import { createLLM } from './llm/index.js';
import { createPlanner } from './agents/planner.js';
import { createBuilder } from './agents/builder.js';
import { createVerifier } from './agents/verifier.js';
import { createPackager } from './agents/packager.js';
import { LocalTransport } from './transport/local.js';
import { BandTransport } from './transport/band.js';

const BUILDERS = {
    Planner: (llm) => createPlanner({ llm }),
    Builder: (llm) => createBuilder({ llm }),
    Verifier: () => createVerifier(),
    Packager: () => createPackager(),
};

/**
 * Wires agents onto a transport. The agents are identical for both transports;
 * only the room changes.
 */
export function createFactory({ transport = 'local', roles = Object.keys(BUILDERS), llm = createLLM() } = {}) {
    const t = transport === 'band' ? new BandTransport() : new LocalTransport();
    for (const role of roles) {
        if (!BUILDERS[role]) throw new Error(`Unknown role ${role}`);
        t.addAgent(BUILDERS[role](llm));
    }
    return { transport: t, llm };
}
