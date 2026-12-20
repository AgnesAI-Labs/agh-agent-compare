# agh-agent-compare

Compare 2-6 candidate answers, files or directories for one idea — blind or open — then review and adopt a winner.

Converted from the upstream `agent-compare` 4.1.0 package into a native AGH community plugin (`tools` + `skills` surfaces).

## Tools

| Tool | Purpose |
| --- | --- |
| `agent_compare_start` | Snapshot 2-6 candidates (inline text or file/directory paths) into a run record with labels A-F and comparable statistics. |
| `agent_compare_status` | Read a run: labels, size/line/digest/file-mix statistics, mode and adopted choice. |
| `agent_compare_adopt` | Record the adopted label and an optional note. |

## Differences from the original package

The original package mounted a host half (agent factory sessions, `/agent-compare/api` web routes) and a client UI half. Those host-process surfaces do not exist in this AGH host, so this conversion keeps the comparison workflow and drops the host-only transport:

- No parallel agent spawning: collect candidate answers first, then pass them in.
- No Web UI or HTTP routes: review happens through `agent_compare_status`.
- Statistics instead of rendered previews: characters, lines, words, file count, byte size, extensions and SHA-256.

## Data location

Runs are stored under `$AGH_AGENT_COMPARE_HOME` (or `~/.agh/agent-compare`), one directory per run with `run.json` and text snapshots.

## License

MIT — see [LICENSE](LICENSE).
