import { Transport, dispatch } from './transport.js';
import { encodeMessage, decodeMessage, mentionPrefix } from '../protocol.js';
import { bus } from '../bus.js';
import { loadBandSdk, createBandAgent, sendToRoom, MAX_MESSAGE_CHARS } from './band-sdk-adapter.js';

const envPrefix = (name) => name.toUpperCase();

/**
 * Real BAND room transport. Each role is its own BAND remote agent with its own
 * ID and API key (PLANNER_AGENT_ID / PLANNER_API_KEY, BUILDER_..., VERIFIER_..., PACKAGER_...).
 * All agents must be participants of the same BAND room. A human starts a job by
 * typing "@Planner <request>" in that room.
 */
export class BandTransport extends Transport {
    constructor({ env = process.env } = {}) {
        super();
        this.env = env;
        this.running = [];
    }

    participant(name) {
        const id = this.env[`${envPrefix(name)}_AGENT_ID`];
        return id ? { id, name } : null;
    }

    nameForId(id) {
        for (const name of ['Planner', 'Builder', 'Verifier', 'Packager']) {
            if (this.env[`${envPrefix(name)}_AGENT_ID`] === id) return name;
        }
        return null;
    }

    async start() {
        const sdk = await loadBandSdk();
        for (const agent of this.agents.values()) {
            const prefix = envPrefix(agent.name);
            if (!this.env[`${prefix}_AGENT_ID`] || !this.env[`${prefix}_API_KEY`]) {
                throw new Error(`Missing ${prefix}_AGENT_ID or ${prefix}_API_KEY for ${agent.name}`);
            }
            const self = this.participant(agent.name);
            const band = createBandAgent(sdk, {
                prefix,
                onMessage: async ({ message, tools }) => {
                    const decoded = decodeMessage(message.content);
                    const fromName = this.nameForId(message.senderId) || message.senderName || 'User';
                    const from = { id: message.senderId, name: fromName };
                    if (!this.nameForId(message.senderId)) {
                        this.logMessage({ from, to: [self], text: decoded.text, payload: decoded.payload, transport: 'band' });
                    }
                    const ctx = {
                        self,
                        roster: this.roster(),
                        say: (text, to, payload) => this.send(tools, self, text, to, payload),
                    };
                    await dispatch(agent, { id: message.id, from, text: decoded.text, payload: decoded.payload, raw: message.content }, ctx);
                },
            });
            await band.start();
            this.running.push(band);
            bus.publish('agent_status', { agent: agent.name, status: 'connected', transport: 'band' });
        }
    }

    async send(tools, from, text, to, payload) {
        if (!to || to.length === 0) throw new Error('422: a message needs at least one mention');
        const body = `${mentionPrefix(to)} ${text}`;
        let content = encodeMessage(body, payload);
        if (content.length > MAX_MESSAGE_CHARS && payload?.sample) {
            content = encodeMessage(body, { ...payload, sample: payload.sample.slice(0, 3), sampleTruncated: true });
        }
        if (content.length > MAX_MESSAGE_CHARS) {
            throw new Error(`Message is ${content.length} chars, above BAND_MAX_MESSAGE_CHARS=${MAX_MESSAGE_CHARS}`);
        }
        this.logMessage({ from, to, text: body, payload, transport: 'band' });
        return sendToRoom(tools, content, to);
    }

    async stop() {
        await Promise.allSettled(this.running.map((a) => a.stop(5000)));
        this.running = [];
    }
}
