---
name: changelog
description: Add an entry to CHANGELOG.md at the repo root after ANY change to code, docs, config, the Figma file or external state in this project. Covers the user, Claude and every subagent. Use it whenever you edit files here.
---

# Logging a change

Every change gets its own entry at the **top** of `CHANGELOG.md` in the repo root, directly under the header paragraph. Several agents write to this file at once, so read it right before editing and insert the entry by anchoring on the first existing `## ` heading. Never rewrite the whole file.

Format, written like a commit message:
```
## YYYY-MM-DD HH:MM — <author: main | backend-agent | frontend-agent | design-agent | user> — <type(scope): short summary>
- `path/to/file`: what changed and why (one bullet per file or group of files)
- Why: the motivation, if it isn't obvious
- Tests: what ran and the result (for example "npm test 142/142 passing")
```
- Use conventional-commit types: feat, fix, chore, docs, test, refactor, style.
- Temporary changes are marked `(IN PROGRESS, revert when done)`, and the revert gets its own entry.
- Changes outside the repo count too: Figma edits (give the node IDs), MCP or config changes.
- Commit each verified unit of work (tests and typecheck passing) together with its changelog entry, on the current feature branch (`feat/trading-wallet`). Use conventional-commit messages. Never commit `.env`, `.secrets/`, `data/` or key JSONs. Ask before pushing or merging to main.
