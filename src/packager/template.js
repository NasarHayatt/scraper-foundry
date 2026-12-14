import fs from 'node:fs';
import path from 'node:path';

const title = (s) => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

function fieldFormat(type) {
    const t = Array.isArray(type) ? type.find((x) => x !== 'null') : type;
    if (t === 'integer' || t === 'number') return 'number';
    if (t === 'boolean') return 'boolean';
    return undefined;
}

function inputSchema(spec) {
    const properties = {};
    for (const [key, def] of Object.entries(spec.input || { maxItems: { type: 'integer', default: 100 } })) {
        const t = def.type || 'integer';
        properties[key] = {
            title: def.title || title(key),
            type: t,
            description: def.description || title(key),
            editor: t === 'integer' || t === 'number' ? 'number' : t === 'boolean' ? 'checkbox' : 'textfield',
            ...(t === 'integer' ? { minimum: 1 } : {}),
            ...(def.default !== undefined ? { default: def.default } : {}),
        };
    }
    return { title: `${spec.title} input`, type: 'object', schemaVersion: 1, properties };
}

function datasetSchema(spec) {
    const names = spec.fields.map((f) => f.name);
    const props = {};
    for (const f of spec.fields) {
        const fmt = fieldFormat(f.type);
        props[f.name] = { label: title(f.name), ...(fmt ? { format: fmt } : {}) };
    }
    return {
        actorSpecification: 1,
        fields: {},
        views: { overview: { title: spec.title, transformation: { fields: names }, display: { component: 'table', properties: props } } },
    };
}

function mainJs(spec) {
    const def = spec.input?.maxItems?.default ?? 100;
    return `import { Actor, log } from 'apify';
import scrape from './scraper.js';

await Actor.init();

const input = (await Actor.getInput()) || {};
const maxItems = input.maxItems ?? ${def};

const rows = await scrape({ maxItems, log: (m) => log.info(m) });
log.info(\`Scraped \${rows.length} rows\`);
await Actor.pushData(rows);

await Actor.exit();
`;
}

function readme(spec, verdict) {
    const fields = spec.fields.map((f) => `| ${f.name} | ${Array.isArray(f.type) ? f.type.join(' or ') : f.type} | ${f.description || ''} |`).join('\n');
    return `# ${spec.title}

${spec.description}

Built and verified by Scraper Foundry. The Verifier approved this scraper after ${verdict?.iteration ?? '?'} build iteration(s) with ${verdict?.rows ?? '?'} rows and every acceptance check passing.

## Input

| Field | Default |
|---|---|
| maxItems | ${spec.input?.maxItems?.default ?? 100} |

## Output fields

| Field | Type | Notes |
|---|---|---|
${fields}

## Source

${(spec.targetUrls || []).map((u) => `- ${u}`).join('\n')}

## Publish

\`\`\`
apify login
apify push
\`\`\`
`;
}

/** Writes an Apify actor folder ready for `apify push`, following the remote-jobs-aggregator layout. */
export function writeActorPackage({ spec, code, outRoot, verdict }) {
    const dir = path.join(outRoot, spec.name);
    const w = (rel, content) => {
        const p = path.join(dir, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
        return rel;
    };
    const files = [
        w('.actor/actor.json', {
            actorSpecification: 1,
            name: spec.name,
            title: spec.title,
            description: spec.description,
            version: '0.1',
            buildTag: 'latest',
            input: './input_schema.json',
            storages: { dataset: './dataset_schema.json' },
            dockerfile: '../Dockerfile',
            minMemoryMbytes: 256,
            maxMemoryMbytes: 1024,
            defaultMemoryMbytes: 256,
        }),
        w('.actor/input_schema.json', inputSchema(spec)),
        w('.actor/dataset_schema.json', datasetSchema(spec)),
        w('Dockerfile', `FROM apify/actor-node:22
COPY package*.json ./
RUN npm --quiet set progress=false && npm install --omit=dev --omit=optional && rm -rf ~/.npm
COPY . ./
CMD npm start --silent
`),
        w('.dockerignore', 'node_modules\nstorage\n'),
        w('.gitignore', 'node_modules\nstorage\n'),
        w('package.json', {
            name: spec.name,
            version: '0.1.0',
            type: 'module',
            description: spec.description,
            main: 'src/main.js',
            scripts: { start: 'node src/main.js' },
            dependencies: { apify: '^3.4.0' },
            license: 'MIT',
        }),
        w('src/scraper.js', code),
        w('src/main.js', mainJs(spec)),
        w('README.md', readme(spec, verdict)),
    ];
    return { dir, files };
}
