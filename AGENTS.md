# Agents working in this repository

This repo is Scraper Foundry. Coding agents running here (BAND Desktop seats) follow the seat mandate named in their instructions: `mandates/desktop/architect.md`, `mandates/desktop/engineer.md` or `mandates/desktop/qa.md`.

Shared rules:
- Coordinate only through the BAND room. A handoff is a message that @mentions the next seat and names the job folder `jobs/<name>/`.
- Tools: `node src/cli/foundry.js probe <url>`, `node src/cli/foundry.js check jobs/<name>`, `node src/cli/foundry.js package jobs/<name>`.
- Never edit files under `src/`, `prompts/`, `mandates/` or `test/`. Work only inside `jobs/<name>/`.
- Never read or print `.env`. Never commit or push.
- No seat approves its own work. At most 3 check loops per job.
