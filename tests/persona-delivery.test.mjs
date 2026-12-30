import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

const patch = parse(readFileSync(join(process.cwd(), 'cordis.patch.yml'), 'utf8'))
assert.equal(Array.isArray(patch), true)
const insertion = patch[0].insert
const preset = insertion.find((entry) => entry.id === 'preset-orchestrator')
assert.ok(preset)
const prefix = preset.config.plugins.find((entry) => typeof entry?.config?.prefix === 'string').config.prefix

// The lead must know when and why to write the user-facing conclusion, and
// what the fields mean. The host enforces structure and state; the persona
// supplies the editorial judgement that cannot be enforced in a schema.
assert.match(prefix, /after every step has settled and you have weighed the reports, call `record_delivery`/)
assert.match(prefix, /`outcome` states the overall conclusion — what was actually delivered and any material limitation/)
assert.match(prefix, /`usage` is optional and says how to use or try it, such as a runnable command for a script, a test address for a feature, or where the deliverable lives/)
assert.match(prefix, /`caveats` is optional and records important known limitations, unverified parts or prerequisites/)
assert.match(prefix, /Omit `usage` when it does not apply, do not paste implementation narration or raw logs, and never invent a command, address or passing check/)
assert.match(prefix, /distinct from the workers' shared brief and notes\. It is not a verification verdict and never ends the matter/)
assert.match(prefix, /If you add more work later, the previous summary becomes stale/)
assert.match(prefix, /If an independent review is failed or inconclusive, do not cover it with a reassuring summary/)
assert.equal((prefix.match(/call `record_delivery`/g) || []).length, 2, 'exactly the initial instruction and the one after later work')

console.log('delivery persona instructions test passed')
