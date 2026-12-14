import express from 'express';
import path from 'node:path';
import { createTwoFilesPatch } from 'diff';
import { config, setMock, ROOT } from './config.js';
import { bus } from './bus.js';
import { createFactory } from './factory.js';
import { MOCK_REQUEST } from './llm/mock.js';

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(ROOT, 'public')));

const allowCustom = process.env.ALLOW_CUSTOM_REQUESTS !== '0';
let running = false;
let bandFactory = null;
const diffs = new Map();

function enrich(e) {
    if (e.type !== 'code' || !e.previous) return e;
    if (!diffs.has(e.seq)) {
        diffs.set(e.seq, createTwoFilesPatch(`scraper.v${e.iteration - 1}.mjs`, `scraper.v${e.iteration}.mjs`, e.previous, e.code, '', '', { context: 3 }));
    }
    return { ...e, diff: diffs.get(e.seq) };
}

app.get('/events', (req, res) => {
    res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.flushHeaders();
    const send = (e) => res.write(`data: ${JSON.stringify(enrich(e))}\n\n`);
    bus.history.forEach(send);
    bus.on('event', send);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
        clearInterval(ping);
        bus.off('event', send);
    });
});

app.get('/api/state', (_req, res) => {
    res.json({
        running,
        transport: config.transport,
        mock: config.mockLlm,
        model: config.mockLlm ? 'mock-llm' : config.llm.model,
        allowCustom,
        defaultRequest: MOCK_REQUEST,
        maxLoops: config.maxLoops,
    });
});

app.post('/api/run', async (req, res) => {
    if (config.transport === 'band') return res.status(400).json({ error: 'In BAND mode, start a job by typing "@Planner <request>" in the BAND room.' });
    if (running) return res.status(409).json({ error: 'A job is already running.' });
    const request = String(req.body?.request || '').trim().slice(0, 500) || MOCK_REQUEST;
    if (!allowCustom && request !== MOCK_REQUEST) return res.status(403).json({ error: 'Custom requests are disabled on this deployment.' });
    running = true;
    diffs.clear();
    bus.reset();
    res.status(202).json({ ok: true, request });
    try {
        const { transport } = createFactory({ transport: 'local' });
        await transport.start();
        await transport.postAsHuman(request, 'Planner');
        await transport.idle();
    } catch (err) {
        bus.publish('failed', { reason: String(err?.message || err) });
    } finally {
        running = false;
        bus.publish('idle');
    }
});

if (process.argv.includes('--mock')) setMock(true);

if (config.transport === 'band') {
    bandFactory = createFactory({ transport: 'band' });
    await bandFactory.transport.start();
    console.log('BAND agents connected. Start a job in the BAND room with "@Planner <request>".');
}

app.listen(config.port, () => {
    console.log(`Scraper Foundry dashboard on http://localhost:${config.port} (transport=${config.transport}, ${config.mockLlm ? 'MOCK_LLM' : config.llm.model})`);
});
