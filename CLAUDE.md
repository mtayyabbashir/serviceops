# CLAUDE.md

All engineering rules are shared with Codex and live in AGENTS.md (single source of truth):

@AGENTS.md

## Claude Code specifics

- Project skills: `.claude/skills/` (thin wrappers that point to the canonical skills in `.agents/skills/`).
- Use an independent reviewer subagent for Stage 8 reviews when available, and say so in the review record.
