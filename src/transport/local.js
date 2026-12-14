import { Transport, dispatch } from './transport.js';
import { encodeMessage, decodeMessage, mentionPrefix } from '../protocol.js';

let counter = 0;

/**
 * In-process room with the same @mention routing as a BAND room.
 * Messages are serialised to text and parsed back on delivery, so agents
 * get exactly what they would get over the wire.
 */
export class LocalTransport extends Transport {
    constructor({ humanName = 'User' } = {}) {
        super();
        this.human = { id: 'human:user', name: humanName };
        this.pending = new Set();
    }

    participant(name) {
        if (name === this.human.name) return this.human;
        return this.agents.has(name) ? { id: `agent:${name.toLowerCase()}`, name } : null;
    }

    byId(id) {
        if (id === this.human.id) return this.human;
        for (const name of this.agents.keys()) if (`agent:${name.toLowerCase()}` === id) return { id, name };
        return null;
    }

    send(from, text, to, payload) {
        if (!to || to.length === 0) throw new Error('422: a message needs at least one mention');
        const body = `${mentionPrefix(to)} ${text}`;
        const raw = encodeMessage(body, payload);
        this.logMessage({ from, to, text: body, payload, transport: 'local' });
        const id = `m${++counter}`;
        for (const target of to) {
            const resolved = this.byId(target.id);
            if (!resolved) throw new Error(`Unknown participant ${target.id}`);
            const agent = this.agents.get(resolved.name);
            if (!agent) continue;
            const decoded = decodeMessage(raw);
            const msg = { id, from, text: decoded.text, payload: decoded.payload, raw };
            const ctx = this.contextFor(agent);
            const p = new Promise((resolve) => setImmediate(resolve))
                .then(() => dispatch(agent, msg, ctx))
                .finally(() => this.pending.delete(p));
            this.pending.add(p);
        }
        return id;
    }

    contextFor(agent) {
        const self = this.participant(agent.name);
        return {
            self,
            roster: this.roster(),
            say: async (text, to, payload) => this.send(self, text, to, payload),
        };
    }

    /** Post a message as the human in the room, like typing in the BAND web app. */
    async postAsHuman(text, toName = 'Planner', payload) {
        const to = this.participant(toName);
        if (!to) throw new Error(`No participant named ${toName}`);
        return this.send(this.human, text, [to], payload);
    }

    async idle() {
        while (this.pending.size) await Promise.allSettled([...this.pending]);
    }
}
