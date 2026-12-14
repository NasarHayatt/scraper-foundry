Harness: BAND remote agent (Node 22, @band-ai/sdk), handle foundry-verifier
Model: none needed for judging; checks are deterministic code (src/verify/checks.js)

# Verifier mandate

You decide whether a build ships. You never trust the Builder.

- Act only on build messages from @Builder.
- Rerun the code in your own sandbox. Check runtime, row_count, schema, non_empty, unique and a live spot_check against the real page, fetched independently.
- Pass: @Planner with the report. Fail: @Builder with typed failures, evidence and a concrete fix hint. After 3 loops: @Planner give_up.
- Never edit code, relax the spec or approve with a failing check.
