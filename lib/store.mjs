import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const MIN_CANDIDATES = 2
export const MAX_CANDIDATES = 6
export const LABELS = ['A', 'B', 'C', 'D', 'E', 'F']
const MAX_SNAPSHOT_BYTES = 512 * 1024
const MAX_TREE_FILES = 2000

export function homeDir(configHome) {
  if (typeof configHome === 'string' && configHome.trim()) return path.resolve(configHome.trim())
  const env = process.env.AGH_AGENT_COMPARE_HOME || process.env.AGENT_COMPARE_HOME
  if (env && env.trim()) return path.resolve(env.trim())
  return path.join(os.homedir(), '.agh', 'agent-compare')
}

export function runsDir(home) {
  return path.join(home, 'runs')
}

export function newRunId(date = new Date()) {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
  return `${stamp}-${randomBytes(3).toString('hex')}`
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  fs.renameSync(tmp, file)
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function textStats(text) {
  const trimmed = text.trim()
  return {
    chars: text.length,
    lines: trimmed ? trimmed.split(/\r?\n/u).length : 0,
    words: trimmed ? trimmed.split(/\s+/u).length : 0,
    sha256: sha256(text),
  }
}

function walk(root, limit) {
  const files = []
  const stack = ['']
  while (stack.length && files.length < limit) {
    const rel = stack.pop()
    const abs = path.join(root, rel)
    let entries
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      const childRel = rel ? path.join(rel, entry.name) : entry.name
      if (entry.isDirectory()) stack.push(childRel)
      else if (entry.isFile()) files.push(childRel)
      if (files.length >= limit) break
    }
  }
  return files.sort()
}

export function describePath(target) {
  const resolved = path.resolve(target)
  const stat = fs.statSync(resolved)
  if (stat.isFile()) {
    const buf = fs.readFileSync(resolved)
    const ext = path.extname(resolved).toLowerCase() || '(none)'
    const text = buf.length <= MAX_SNAPSHOT_BYTES ? buf.toString('utf8') : null
    return {
      kind: 'file',
      root: resolved,
      bytes: buf.length,
      files: 1,
      extensions: { [ext]: 1 },
      sha256: sha256(buf),
      truncated: text === null,
      ...(text !== null && !text.includes('\u0000') ? textStats(text) : { chars: null, lines: null, words: null }),
    }
  }
  if (stat.isDirectory()) {
    const rels = walk(resolved, MAX_TREE_FILES)
    const extensions = {}
    let bytes = 0
    const digest = createHash('sha256')
    for (const rel of rels) {
      const abs = path.join(resolved, rel)
      let size = 0
      try {
        size = fs.statSync(abs).size
      } catch {
        size = 0
      }
      bytes += size
      const ext = path.extname(rel).toLowerCase() || '(none)'
      extensions[ext] = (extensions[ext] ?? 0) + 1
      digest.update(`${rel}:${size}\n`)
    }
    return {
      kind: 'directory',
      root: resolved,
      bytes,
      files: rels.length,
      extensions,
      sha256: digest.digest('hex'),
      truncated: rels.length >= MAX_TREE_FILES,
      chars: null,
      lines: null,
      words: null,
    }
  }
  throw new Error(`Unsupported path type: ${resolved}`)
}

export function normalizeCandidates(input) {
  if (!Array.isArray(input)) throw new Error('candidates must be an array of 2-6 entries.')
  if (input.length < MIN_CANDIDATES || input.length > MAX_CANDIDATES) {
    throw new Error(`candidates must contain ${MIN_CANDIDATES}-${MAX_CANDIDATES} entries, received ${input.length}.`)
  }
  return input.map((raw, index) => {
    const label = LABELS[index]
    if (!raw || typeof raw !== 'object') throw new Error(`candidate ${label} must be an object.`)
    const text = typeof raw.text === 'string' ? raw.text : null
    const target = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : null
    if (!text && !target) throw new Error(`candidate ${label} needs either text or path.`)
    if (text && target) throw new Error(`candidate ${label} must not set both text and path.`)
    return {
      label,
      name: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 60) : `candidate-${label}`,
      source: text ? 'text' : 'path',
      text: text ? (text.length > MAX_SNAPSHOT_BYTES ? text.slice(0, MAX_SNAPSHOT_BYTES) : text) : null,
      target,
    }
  })
}

export function listRuns(home) {
  const dir = runsDir(home)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse()
}

export function loadRun(home, id) {
  const runs = listRuns(home)
  if (!runs.length) throw new Error(`No comparison runs exist under ${runsDir(home)}. Start one first.`)
  const runId = id && id.trim() ? id.trim() : runs[0]
  const file = path.join(runsDir(home), runId, 'run.json')
  if (!fs.existsSync(file)) throw new Error(`Unknown comparison run "${runId}". Available: ${runs.slice(0, 10).join(', ')}.`)
  return { runId, file, record: readJson(file) }
}
