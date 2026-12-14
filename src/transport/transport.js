import { bus } from '../bus.js';

/**
 * Transport contract shared by LocalTransport and BandTransport.
 *
 * An agent definition is { name, description, handle(msg, ctx) } where
 *   msg = { id, from: { id, name }, text, payload, raw }
 *   ctx = { self, roster, say(text, to, payload) }
 *
 * Rules (mirroring BAND room semantics):
 *   1. Agents only receive messages that @mention them.
 *   2. Every message must mention at least one participant.
 *   3. A handoff is a message that @mentions the next agent.
 *   4. Agents share no memory: everything the next agent needs travels in the message.
 */
export class Transport {
    constructor() {
        this.agents = new Map();
    }

    addAgent(def) {
        if (this.agents.has(def.name)) throw new Error(`Agent ${def.name} already registered`);
        this.agents.set(def.name, def);
        return this;
    }

    /** Resolve a role name ("Builder") to a room participant { id, name } or null. */
    participant(_name) {
        throw new Error('not implemented');
    }

    roster() {
        return {
            get: (name) => this.participant(name),
            has: (name) => Boolean(this.participant(name)),
        };
    }

    async start() {}
    async stop() {}

    logMessage({ from, to, text, payload, transport }) {
        bus.publish('message', {
            transport,
            from: from.name,
            to: to.map((p) => p.name),
            text,
            payloadType: payload?.type || null,
            payloadBytes: payload ? JSON.stringify(payload).length : 0,
        });
    }
}

export async function dispatch(agent, msg, ctx) {
    bus.publish('agent_status', { agent: agent.name, status: 'working', on: msg.payload?.type || 'text' });
    try {
        await agent.handle(msg, ctx);
    } catch (err) {
        bus.publish('agent_error', { agent: agent.name, error: String(err?.stack || err) });
        const back = msg.from;
        if (back && msg.payload?.type !== 'error') {
            await ctx.say(`I hit an internal error and could not finish: ${String(err?.message || err)}`, [back], {
                type: 'error',
                agent: agent.name,
                error: String(err?.message || err),
                requester: msg.payload?.requester,
            });
        }
    } finally {
        bus.publish('agent_status', { agent: agent.name, status: 'idle' });
    }
}
