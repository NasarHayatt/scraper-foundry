import { pathToFileURL } from 'node:url';

const [, , scraperPath, maxItemsArg] = process.argv;
const MARK = '__FOUNDRY_RESULT__';
const log = (m) => process.stderr.write(`[scraper] ${m}\n`);

try {
    const mod = await import(pathToFileURL(scraperPath).href);
    if (typeof mod.default !== 'function') throw new Error('Module has no default export function');
    const maxItems = Number(maxItemsArg) || undefined;
    const rows = await mod.default({ maxItems, log });
    if (!Array.isArray(rows)) throw new Error(`scrape() returned ${typeof rows}, expected an array`);
    process.stdout.write(`${MARK}${JSON.stringify({ ok: true, rows })}\n`);
    process.exit(0);
} catch (err) {
    process.stdout.write(`${MARK}${JSON.stringify({ ok: false, error: String(err?.stack || err) })}\n`);
    process.exit(1);
}
