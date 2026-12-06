// Pure rules for the add-a-person form and the access editor. Only erasable TS syntax,
// so test/accessRules.test.mjs runs it with node's type stripping.

type Names = Record<string, string>

/** Everyone who builds in a group also runs it: union, run first, then new build ids. */
export function withBuildInRun(run: string[], build: string[]): string[] {
  return [...run, ...build.filter((id) => !run.includes(id))]
}

/** At least one group to run or build is needed before an invitation can go out. */
export function canSubmit(run: string[], build: string[]): boolean {
  return run.length + build.length > 0
}

/** "GST Team", "GST Team and TDS Team", "GST Team, TDS Team and VAT Team". */
export function listNames(ids: string[], names: Names): string {
  const n = ids.map((id) => names[id] ?? id)
  if (n.length <= 1) return n.join('')
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}

export function confirmSentence(p: { first: string; last: string; email: string; run: string[]; build: string[]; names: Names }): string {
  const run = withBuildInRun(p.run, p.build)
  const parts = [`${p.first} ${p.last}`.trim() + ` (${p.email}) will be able to run workflows in ${listNames(run, p.names)}`]
  if (p.build.length) parts[0] += ` and build workflows in ${listNames(p.build, p.names)}`
  parts[0] += '.'
  parts.push(
    p.build.length
      ? `${p.first} will see the Chat and Builder tabs in Conxa.`
      : `${p.first} will see the Chat tab in Conxa, and will not see the Builder tab.`,
  )
  parts.push(`We will email ${p.first} an invitation.`)
  return parts.join(' ')
}

type Access = { run: string[]; build: string[] }

export function changeSentence(p: { first: string; before: Access; after: Access; names: Names }): string {
  const b = { run: withBuildInRun(p.before.run, p.before.build), build: p.before.build }
  const a = { run: withBuildInRun(p.after.run, p.after.build), build: p.after.build }
  const diff = (x: string[], y: string[]) => x.filter((id) => !y.includes(id))
  const out: string[] = []
  const addRun = diff(a.run, b.run)
  const dropRun = diff(b.run, a.run)
  const addBuild = diff(a.build, b.build)
  const dropBuild = diff(b.build, a.build)
  if (addRun.length) out.push(`${p.first} will now run workflows in ${listNames(addRun, p.names)}.`)
  if (dropRun.length) out.push(`${p.first} will no longer run workflows in ${listNames(dropRun, p.names)}. Those workflows leave their computer at the next sync.`)
  if (addBuild.length) out.push(`${p.first} will now build in ${listNames(addBuild, p.names)}.`)
  if (dropBuild.length) out.push(`${p.first} will no longer build in ${listNames(dropBuild, p.names)}; the Builder tab hides if this was their last group.`)
  return out.join(' ')
}
