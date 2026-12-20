---
name: agent-compare
description: Compare 2-6 candidate answers, files or directories for one idea, blind or open, then adopt a winner.
---

# Agent Compare

Use this skill when the user wants several candidate solutions to the same idea judged side by side, with or without knowing who produced each one.

## Workflow

1. **Collect candidates.** Produce or gather 2-6 candidates for the same `idea`. Each candidate is either inline `text` or a `path` to a file or directory. Do not mix unrelated tasks in one run.
2. **Start the run.** Call `agent_compare_start` with `idea`, an optional `mode` (`blind` hides identities, `open` shows them), and `candidates`. The tool assigns labels A-F and stores a run record under `~/.agh/agent-compare/runs/` with size, line, digest and file-mix statistics.
3. **Review.** Call `agent_compare_status` with the returned run id (or omit it for the newest run) to read statistics side by side. Add `reveal: true` to compare identities in a blind run.
4. **Decide.** Compare by the stated criteria, not by who wrote the answer. Call `agent_compare_adopt` with the chosen label and an optional `note` recording why.
5. **Report.** State the adopted candidate, the deciding evidence and any statistics that were unavailable or truncated.

## Rules

- Compare the requested criteria only; do not invent quality scores.
- Blind mode does not hide statistics, only identities. Mention that before a blind judgement.
- Snapshots are limited (512 KiB per text/file); report `truncated` honestly.
- Adoption writes the run record only. It never modifies or deletes the candidate files.
- If fewer than 2 or more than 6 candidates are available, ask the user which subset to compare.
