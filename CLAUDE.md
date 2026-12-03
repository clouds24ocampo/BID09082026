# Rules for this project

- Never read `src/components/vault/templates/POW.tsx` whole (about 6,600 lines). Search it with Grep, or read only the line ranges you need.
- When giving work to a subagent, tell it the same rule, and give it a small, specific job (one area, a short list of files).
- Use a cheaper model (`haiku`) for read-only searching, running tests and mechanical edits. Keep `sonnet` for real code changes in large files and PDF generators.
- Do not run the whole test suite from several agents at once. Run targeted tests; run the full suite once at the end.
