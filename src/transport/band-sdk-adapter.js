/**
 * The ONLY file that touches @band-ai/sdk. Everything BAND specific lives here so
 * that any SDK change is a one-file fix.
 *
 * Verified against the official quickstart (github.com/band-ai/band-sdk-typescript README)
 * and the type definitions shipped in @band-ai/sdk 4.0.1:
 *   - Agent.create({ adapter: new GenericAdapter(async ({ message, tools }) => ...), config })
 *   - loadAgentConfigFromEnv({ prefix: "PLANNER" }) reads PLANNER_AGENT_ID and PLANNER_API_KEY
 *     (plus optional PLANNER_WS_URL and PLANNER_REST_URL)
 *   - message has { id, roomId, content, senderId, senderName, senderType }
 *   - tools.sendMessage(content, [{ id }]) and a message needs at least one mention (else 422)
 *   - agent.run() blocks until SIGINT; agent.start() and agent.stop() for hosting several agents
 *
 * TODO(UNVERIFIED): maximum message length accepted by BAND. Specs and generated code travel
 *   inline in the message body. BAND_MAX_MESSAGE_CHARS caps what we send; tune it once a real
 *   room confirms the limit.
 * TODO(UNVERIFIED): whether BAND imposes a turn timeout. The Builder and Verifier run scrapers
 *   for up to SANDBOX_TIMEOUT_MS inside a turn.
 */

export const MAX_MESSAGE_CHARS = Number(process.env.BAND_MAX_MESSAGE_CHARS || 60000);

let sdkPromise = null;

export function loadBandSdk() {
    if (!sdkPromise) {
        sdkPromise = import('@band-ai/sdk').catch((err) => {
            sdkPromise = null;
            throw new Error(`@band-ai/sdk could not be loaded (needs Node >= 22.12): ${err.message}`);
        });
    }
    return sdkPromise;
}

export function createBandAgent(sdk, { prefix, onMessage }) {
    const { Agent, GenericAdapter, loadAgentConfigFromEnv } = sdk;
    return Agent.create({
        adapter: new GenericAdapter(async ({ message, tools, roomId }) => {
            await onMessage({ message: toInbound(message, roomId), tools });
        }),
        config: loadAgentConfigFromEnv({ prefix }),
    });
}

export function toInbound(message, roomId) {
    return {
        id: message.id,
        roomId: message.roomId || roomId,
        content: message.content,
        senderId: message.senderId,
        senderName: message.senderName || null,
        senderType: message.senderType || null,
    };
}

export async function sendToRoom(tools, content, mentions) {
    return tools.sendMessage(
        content,
        mentions.map((p) => ({ id: p.id, name: p.name })),
    );
}
