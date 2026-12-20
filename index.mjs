import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  LABELS, MAX_CANDIDATES, MIN_CANDIDATES, describePath, homeDir, listRuns, loadRun, newRunId,
  normalizeCandidates, runsDir, sha256, textStats, writeJsonAtomic,
} from './lib/store.mjs'

const Kind = Symbol.for('TypeBox.Kind')
const Optional = Symbol.for('TypeBox.Optional')
const optional = (schema) => ({ ...schema, [Optional]: 'Optional' })
const string = (extra = {}) => ({ [Kind]: 'String', type: 'string', ...extra })
const enumeration = (...values) => ({
  [Kind]: 'Union',
  anyOf: values.map((value) => ({ [Kind]: 'Literal', type: 'string', const: value })),
})
const objectSchema = (properties, required = []) => ({
  [Kind]: 'Object',
  type: 'object',
  additionalProperties: false,
  ...(required.length ? { required } : {}),
  properties,
})

const here = path.dirname(fileURLToPath(import.meta.url))

const startParameters = objectSchema(
  {
    idea: string({ minLength: 2, maxLength: 4000, description: 'The shared idea or task every candidate answers.' }),
    mode: optional(enumeration('blind', 'open')),
    home: optional(string({ minLength: 1, maxLength: 4096 })),
    candidates: {
      [Kind]: 'Array',
      type: 'array',
      minItems: MIN_CANDIDATES,
      maxItems: MAX_CANDIDATES,
      items: objectSchema({
        label: optional(string({ minLength: 1, maxLength: 60 })),
        text: optional(string({ minLength: 1, maxLength: 400000 })),
        path: optional(string({ minLength: 1, maxLength: 4096 })),
      }),
    },
  },
  ['idea', 'candidates'],
)

const statusParameters = objectSchema({
  run: optional(string({ minLength: 1, maxLength: 128 })),
  reveal: optional({ [Kind]: 'Boolean', type: 'boolean' }),
  home: optional(string({ minLength: 1, maxLength: 4096 })),
})

const adoptParameters = objectSchema(
  {
    label: string({ minLength: 1, maxLength: 1 }),
    run: optional(string({ minLength: 1, maxLength: 128 })),
    note: optional(string({ minLength: 1, maxLength: 2000 })),
    home: optional(string({ minLength: 1, maxLength: 4096 })),
  },
  ['label'],
)

const readOnlyMeta = {
  isReadOnly: true,
  isDestructive: false,
  isConcurrencySafe: true,
  isOpenWorld: false,
}
const writeMeta = {
  isReadOnly: false,
  isDestructive: false,
  isConcurrencySafe: false,
  isOpenWorld: false,
}

const ok = (text) => ({ content: [{ type: 'text', text }] })
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true })

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

function extensionSummary(extensions) {
  return Object.entries(extensions || {})
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 5)
    .map(([ext, count]) => `${ext}:${count}`)
    .join(' ')
}

function identityOf(candidate, record) {
  return record.mode === 'open' ? `${candidate.label} (${candidate.name})` : candidate.label
}

function candidateLine(candidate, record) {
  const stats = candidate.stats
  const size = stats.kind === 'text' ? `${stats.chars} chars, ${stats.lines} lines, ${stats.words} words` : `${stats.files} files, ${formatBytes(stats.bytes)}`
  const ext = extensionSummary(stats.extensions)
  return [
    `- ${identityOf(candidate, record)}: ${candidate.source === 'path' ? candidate.target : 'inline text'}`,
    `  ${size}; sha256 ${stats.sha256.slice(0, 16)}${ext ? `; ${ext}` : ''}${stats.truncated ? '; truncated at snapshot limit' : ''}`,
  ].join('\n')
}

function renderRun(runId, record, { reveal = false } = {}) {
  const identities = record.mode === 'open' || reveal
  const lines = [
    `Comparison ${runId}`,
    `Idea: ${record.idea}`,
    `Mode: ${record.mode}${identities ? ' (identities visible)' : ' (identities hidden until reveal=true)'}`,
    `Created: ${record.createdAt}`,
    `Candidates: ${record.candidates.length}`,
    '',
    ...record.candidates.map((candidate) => candidateLine(candidate, { ...record, mode: identities ? 'open' : 'blind' })),
  ]
  if (record.adopted) {
    lines.push('', `Adopted: ${record.adopted.label}${record.adopted.name ? ` (${record.adopted.name})` : ''} at ${record.adopted.at}`)
    if (record.adopted.note) lines.push(`Adoption note: ${record.adopted.note}`)
  }
  lines.push('', `Records: ${path.join(runsDir(record.home), runId)}`)
  return lines.join('\n')
}

export const agentCompare = {
  inject: ['tools', 'skills'],
  apply(ctx) {
    ctx.tools.register({
      name: 'agent_compare_start',
      description:
        'Record a comparison of 2-6 candidate answers (or files/directories) for one idea. Each candidate supplies inline text or a path; the tool snapshots comparable statistics (size, lines, digest, file mix), assigns blind labels A-F, and stores a run record under ~/.agh/agent-compare/runs. mode=blind (default) hides candidate identities until agent_compare_status reveals them; mode=open shows them immediately. Use agent_compare_status to review runs and agent_compare_adopt to record the chosen candidate. This tool does not spawn agents itself: collect each candidate first, then compare.',
      parameters: startParameters,
      meta: writeMeta,
      async execute(args) {
        try {
          const home = homeDir(args.home)
          const mode = args.mode === 'open' ? 'open' : 'blind'
          const prepared = normalizeCandidates(args.candidates)
          const candidates = prepared.map((candidate) => {
            const stats = candidate.source === 'text'
              ? { kind: 'text', bytes: Buffer.byteLength(candidate.text, 'utf8'), files: 0, extensions: {}, truncated: false, ...textStats(candidate.text) }
              : (() => {
                const described = describePath(candidate.target)
                return described
              })()
            return { label: candidate.label, name: candidate.name, source: candidate.source, target: candidate.target, text: candidate.text, stats }
          })
          const runId = newRunId()
          const dir = path.join(runsDir(home), runId)
          mkdirSync(dir, { recursive: true })
          const record = {
            schemaVersion: 1,
            home,
            idea: args.idea.trim(),
            mode,
            createdAt: new Date().toISOString(),
            candidates: candidates.map((candidate) => ({
              ...candidate,
              text: candidate.text === null ? null : sha256(candidate.text),
              textSnapshot: candidate.text === null ? null : `candidate-${candidate.label}.txt`,
            })),
            adopted: null,
          }
          for (const candidate of candidates) {
            if (candidate.text !== null) {
              writeFileSync(path.join(dir, `candidate-${candidate.label}.txt`), candidate.text)
            }
          }
          writeJsonAtomic(path.join(dir, 'run.json'), record)
          return ok(`${renderRun(runId, record)}\n\nNext: review with agent_compare_status${mode === 'blind' ? ' (reveal=true to compare identities)' : ''}, then record the choice with agent_compare_adopt.`)
        } catch (error) {
          return fail(`agent_compare_start failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })

    ctx.tools.register({
      name: 'agent_compare_status',
      description:
        'Read a comparison run: candidate labels, comparable statistics, mode and the adopted choice. Omit run to read the newest run. reveal=true shows candidate identities for a blind run. Read-only.',
      parameters: statusParameters,
      meta: readOnlyMeta,
      async execute(args) {
        try {
          const home = homeDir(args.home)
          const { runId, record } = loadRun(home, args.run)
          const text = args.reveal || record.mode === 'open' ? renderRun(runId, record, { reveal: true }) : renderRun(runId, record)
          return ok(`${text}\n\nRecent runs: ${listRuns(home).slice(0, 5).join(', ')}`)
        } catch (error) {
          return fail(`agent_compare_status failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })

    ctx.tools.register({
      name: 'agent_compare_adopt',
      description:
        'Record the adopted candidate for a comparison run by its blind label (A-F), optionally with a note. Omit run to adopt in the newest run. Writes the run record only; it does not overwrite or delete candidate files.',
      parameters: adoptParameters,
      meta: writeMeta,
      async execute(args) {
        try {
          const home = homeDir(args.home)
          const { runId, file, record } = loadRun(home, args.run)
          const label = args.label.trim().toUpperCase()
          if (!LABELS.includes(label)) return fail(`agent_compare_adopt failed: label must be one of ${LABELS.join(', ')}.`)
          const candidate = record.candidates.find((item) => item.label === label)
          if (!candidate) return fail(`agent_compare_adopt failed: run ${runId} has no candidate ${label}.`)
          record.adopted = {
            label,
            name: candidate.name,
            source: candidate.source,
            target: candidate.target,
            note: typeof args.note === 'string' ? args.note.trim() : '',
            at: new Date().toISOString(),
          }
          writeJsonAtomic(file, record)
          return ok(`Adopted ${label}${record.mode === 'open' ? ` (${candidate.name})` : ''} in comparison ${runId}.${args.note ? `\nNote: ${args.note.trim()}` : ''}\n\n${renderRun(runId, record, { reveal: true })}`)
        } catch (error) {
          return fail(`agent_compare_adopt failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })

    ctx.skills.register({
      name: 'agent-compare',
      description: 'Compare 2-6 candidate answers, files or directories blind or open, then adopt one.',
      body: readFileSync(path.join(here, 'SKILL.md'), 'utf8'),
    })
  },
}
