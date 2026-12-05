// Renders the frozen legal snapshots (Terms, Privacy) from src/content/publicDocs.ts.
// Usage: node scripts/render_legal.mjs <version> [outDir] [sourceTs]
// Writes terms-<version>.md and privacy-<version>.md. Never overwrite an older snapshot.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ts = require('typescript')

const [version, outDir = '../backend/app/legal', src = 'src/content/publicDocs.ts'] = process.argv.slice(2)
if (!version) throw new Error('version required, e.g. 2026-12-06')

let code = fs.readFileSync(src, 'utf8').replace("from '@/lib/contact'", "from './contact_stub.cjs'")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-'))
fs.writeFileSync(path.join(tmp, 'contact_stub.cjs'), "exports.SUPPORT_EMAIL = 'founder@conxa.in'\n")
const out = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
fs.writeFileSync(path.join(tmp, 'docs.cjs'), out.outputText)
const { publicDocs } = require(path.join(tmp, 'docs.cjs'))

const cell = (s) => String(s).replace(/\|/g, '\|')
function block(b) {
  switch (b.type) {
    case 'paragraphs': return b.items.join('\n\n')
    case 'bullets': return b.items.map((i) => `- ${i}`).join('\n')
    case 'numbered': return b.items.map((i, n) => `${n + 1}. ${i}`).join('\n')
    case 'callout': return `> **${b.title}**\n>\n> ${b.body}`
    case 'table': return [`| ${b.columns.map(cell).join(' | ')} |`, `| ${b.columns.map(() => '---').join(' | ')} |`, ...b.rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n')
    case 'links': return b.items.map((i) => `- [${i.label}](${i.href}): ${i.description}`).join('\n')
    default: throw new Error('unknown block ' + b.type)
  }
}
function render(slug) {
  const d = publicDocs.find((x) => x.slug === slug)
  const parts = [`# ${d.title}`, `Version: ${slug}-${version}\nLast updated: ${d.lastUpdated}`, d.description, `## Summary\n\n${d.summary.map((s) => `- ${s}`).join('\n')}`]
  for (const s of d.sections) {
    parts.push(`## ${s.title}`)
    if (s.intro) parts.push(s.intro)
    for (const b of s.blocks) parts.push(block(b))
  }
  return parts.join('\n\n') + '\n'
}
fs.mkdirSync(outDir, { recursive: true })
for (const slug of ['terms', 'privacy']) fs.writeFileSync(path.join(outDir, `${slug}-${version}.md`), render(slug), 'utf8')
console.log('wrote', version)
