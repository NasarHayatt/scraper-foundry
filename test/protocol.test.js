import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeMessage, decodeMessage } from '../src/protocol.js';
import { LocalTransport } from '../src/transport/local.js';
import { verifyOutput } from '../src/verify/checks.js';

test('payload survives the wire format', () => {
    const payload = { type: 'build', code: 'const a = `x`;\n```\nnot a fence end', n: 1 };
    const { text, payload: back } = decodeMessage(encodeMessage('@Verifier hello', payload));
    assert.equal(text, '@Verifier hello');
    assert.deepEqual(back, payload);
});

test('local room delivers only to mentioned agents and rejects mentionless messages', async () => {
    const t = new LocalTransport();
    const got = [];
    t.addAgent({ name: 'Planner', handle: async (m) => got.push(['Planner', m.text]) });
    t.addAgent({ name: 'Builder', handle: async (m) => got.push(['Builder', m.text]) });
    await t.postAsHuman('hi', 'Builder');
    await t.idle();
    assert.deepEqual(got, [['Builder', '@Builder hi']]);
    assert.throws(() => t.send(t.human, 'nobody', []), /422/);
});

test('verifier flags wrong types and short output', async () => {
    const spec = {
        fields: [{ name: 'id', type: 'string', required: true }, { name: 'n', type: 'integer', required: true }],
        acceptance: { minRows: 3, requiredNonEmpty: ['id'], uniqueKey: 'id' },
        pagination: { type: 'none' },
    };
    const run = { ok: true, rows: [{ id: 'a', n: '1' }, { id: 'a', n: 2 }], durationMs: 1 };
    const r = await verifyOutput({ spec, run, maxItems: 10 });
    assert.equal(r.passed, false);
    assert.deepEqual(r.failures.map((f) => f.check).sort(), ['row_count', 'schema', 'unique']);
});
