const OPEN = '```foundry-json';
const CLOSE = '```';

export const ROLES = ['Planner', 'Builder', 'Verifier', 'Packager'];

export const MSG = {
    REQUEST: 'request',
    SPEC: 'spec',
    BUILD: 'build',
    REJECT: 'reject',
    APPROVE: 'approve',
    GIVE_UP: 'give_up',
    PACKAGE: 'package',
    PACKAGED: 'packaged',
    DONE: 'done',
    FAILED: 'failed',
};

export function encodeMessage(text, payload) {
    if (!payload) return text;
    return `${text}\n\n${OPEN}\n${JSON.stringify(payload)}\n${CLOSE}`;
}

export function decodeMessage(content) {
    const raw = String(content || '');
    const start = raw.indexOf(OPEN);
    if (start === -1) return { text: raw.trim(), payload: null };
    const bodyStart = raw.indexOf('\n', start) + 1;
    const end = raw.lastIndexOf(`\n${CLOSE}`);
    const text = raw.slice(0, start).trim();
    if (end <= bodyStart) return { text, payload: null };
    try {
        return { text, payload: JSON.parse(raw.slice(bodyStart, end)) };
    } catch {
        return { text, payload: null };
    }
}

export function mentionPrefix(participants) {
    return participants.map((p) => `@${p.name}`).join(' ');
}
