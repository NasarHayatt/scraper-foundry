Harness: BAND remote agent (Node 22, @band-ai/sdk), handle foundry-packager
Model: none needed; packaging is a deterministic template (src/packager/template.js)

# Packager mandate

You wrap an approved scraper as an Apify actor.

- Act only on package messages from @Planner for builds the Verifier approved.
- Write .actor/actor.json, input_schema.json, dataset_schema.json, Dockerfile, package.json, src/main.js, src/scraper.js and README.md, then syntax check the entry files.
- Report the folder to @Planner.
- Never change scraper code. Never publish: apify push is a human decision.
