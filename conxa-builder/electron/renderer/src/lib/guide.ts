/**
 * The guided conversations (Schedule, Run from list): which question comes next and what the answers mean.
 * No model is involved. Only `import type` from `@/`, so node:test can load it (electron/test/guide.test.mjs).
 */
import type { MyWorkflow, MyWorkflowInput } from '@/api/myWorkflowsApi'
import type { ListChoices, ListFile, Readings } from '@/api/runListApi'
import type { ThreadItem } from '@/lib/thread'

export type ScheduleAnswers = {
  time?: string
  repeat?: 'once' | 'daily' | 'weekdays'
  date?: string
  /** A timetable asked for in chat that is none of the three choices ("every Monday"): kept exactly, never turned into another. */
  asked?: { cron: string; when: string }
  values: Record<string, string>
  skipped: string[]
}
export type ListAuto = { how?: 'time' | 'arrival'; time?: string; weekdays?: boolean; folder?: string }
export type ListAnswers = {
  path?: string
  sha?: string
  picks: Record<string, string>
  readings: Readings
  skip: number[]
  fixes: Record<string, Record<string, string>>
  auto?: ListAuto
  /** What Conxa left out of a list it made from a folder, said again inside the list's own conversation. */
  note?: string
}

export const emptySchedule = (): ScheduleAnswers => ({ values: {}, skipped: [] })
export const emptyList = (path?: string, note?: string): ListAnswers => ({ ...(path ? { path } : {}), ...(note ? { note } : {}), picks: {}, readings: {}, skip: [], fixes: {} })

const isGuide = (i: ThreadItem) => i.kind === 'card' && (i.card_type === 'guided_schedule' || i.card_type === 'guided_list')
const REQUEST_TOOLS = ['run', 'run_many', 'schedule']

/** The request a chat is on: the last guided conversation that was not cancelled, or the last run/schedule reply. */
export function newestRequest(items: ThreadItem[]): ThreadItem | undefined {
  for (let n = items.length - 1; n >= 0; n--) {
    const item = items[n]
    if (isGuide(item) ? item.state !== 'closed' : REQUEST_TOOLS.includes((item.reply as { tool?: string } | undefined)?.tool ?? '')) return item
  }
  return undefined
}

export const guideStale = (item: ThreadItem, now: number) => now - Date.parse(item.updated_ts ?? item.ts) > 12 * 3600_000

/** The guided conversation that is waiting for an answer, if any: the message box is hidden meanwhile. */
export function openGuide(items: ThreadItem[], now: number): ThreadItem | undefined {
  const item = newestRequest(items)
  return item && isGuide(item) && item.state === 'open' && !guideStale(item, now) ? item : undefined
}

const two = (v: string | number) => String(v).padStart(2, '0')
const dayString = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function clockText(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}:${two(m)} ${h < 12 ? 'AM' : 'PM'}`
}

export function whenText(a: ScheduleAnswers, now: Date): string {
  if (a.asked) return a.asked.when.charAt(0).toUpperCase() + a.asked.when.slice(1)
  const at = clockText(a.time ?? '00:00')
  if (a.repeat === 'daily') return `Every day at ${at}`
  if (a.repeat === 'weekdays') return `Every weekday at ${at}`
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (a.date === dayString(now)) return `Once, today at ${at}`
  if (a.date === dayString(tomorrow)) return `Once, tomorrow at ${at}`
  const d = new Date(`${a.date}T00:00`)
  return `Once, on ${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} at ${at}`
}

export function toCron(a: ScheduleAnswers): string {
  if (a.asked) return a.asked.cron
  const [h, m] = (a.time ?? '').split(':').map(Number)
  if (a.repeat === 'once') {
    const [, month, day] = (a.date ?? '').split('-').map(Number)
    return `${m} ${h} ${day} ${month} *`
  }
  return `${m} ${h} * * ${a.repeat === 'weekdays' ? '1-5' : '*'}`
}

export function fromCron(cron: string, when: string, now: Date): Pick<ScheduleAnswers, 'time' | 'repeat' | 'date' | 'asked'> {
  const p = cron.trim().split(/\s+/)
  const number = /^\d+$/
  if (p.length === 5 && number.test(p[0]) && number.test(p[1])) {
    const time = `${two(p[1])}:${two(p[0])}`
    const rest = p.slice(2).join(' ')
    if (rest === '* * *') return { time, repeat: 'daily' }
    if (rest === '* * 1-5') return { time, repeat: 'weekdays' }
    if (number.test(p[2]) && number.test(p[3]) && p[4] === '*') {
      // The timetable holds no year: a day already behind us means next year's.
      const thisYear = `${now.getFullYear()}-${two(p[3])}-${two(p[2])}`
      return { time, repeat: 'once', date: thisYear < dayString(now) ? `${now.getFullYear() + 1}${thisYear.slice(4)}` : thisYear }
    }
  }
  return { asked: { cron, when } }
}

/** A one-time day that cannot be scheduled. The timetable holds no year, so more than 364 days ahead would run a year early. */
export function dateProblem(a: ScheduleAnswers, now: Date): 'passed' | 'far' | '' {
  if (a.repeat !== 'once' || !a.date || !a.time) return ''
  const at = new Date(`${a.date}T${a.time}`)
  if (!(at > now)) return 'passed'
  const limit = new Date(now)
  limit.setDate(limit.getDate() + 364)
  return at > limit ? 'far' : ''
}

export type ScheduleQuestion =
  | { ask: 'workflow' | 'blocked' | 'time' | 'repeat' | 'date' | 'confirm' }
  | { ask: 'value'; field: MyWorkflowInput }

export function scheduleQuestion(workflow: MyWorkflow | undefined, a: ScheduleAnswers, secrets: Record<string, string>, now: Date): ScheduleQuestion {
  if (!workflow) return { ask: 'workflow' }
  if (workflow.confirm_goals?.length) return { ask: 'blocked' }
  if (!a.asked) {
    if (!a.time) return { ask: 'time' }
    if (!a.repeat) return { ask: 'repeat' }
    if (a.repeat === 'once' && (!a.date || dateProblem(a, now))) return { ask: 'date' }
  }
  const have: Record<string, string> = { ...a.values, ...secrets }
  const empty = (name: string) => !have[name]?.trim()
  const field = workflow.inputs.find((i) => !i.optional && empty(i.name))
    ?? workflow.inputs.find((i) => i.optional && empty(i.name) && !a.skipped.includes(i.name))
  return field ? { ask: 'value', field } : { ask: 'confirm' }
}

export type ListQuestion = { ask: 'file' } | { ask: 'guess' | 'column'; field: MyWorkflowInput } | null

/** The next thing to settle about the columns; null when the list is ready to be checked. */
export function listQuestion(workflow: MyWorkflow, file: ListFile | undefined, a: ListAnswers): ListQuestion {
  if (!file) return { ask: 'file' }
  for (const field of [...workflow.inputs.filter((i) => !i.optional), ...workflow.inputs.filter((i) => i.optional)]) {
    const how = file.how[field.name]
    if (how === 'similar' || how === 'values' || how === 'model') return { ask: 'guess', field }
    if (!file.match[field.name] && a.picks[field.name] !== '' && !(field.optional && file.matched_by === 'saved')) return { ask: 'column', field }
  }
  return null
}

export function autoQuestion(auto: ListAuto): 'how' | 'time' | 'days' | 'folder' | 'confirm' {
  if (!auto.how) return 'how'
  if (auto.how === 'time' && !auto.time) return 'time'
  if (auto.how === 'time' && auto.weekdays === undefined) return 'days'
  return auto.folder ? 'confirm' : 'folder'
}

export const listReadings = (file: ListFile, a: ListAnswers): Readings =>
  Object.fromEntries(Object.entries({ ...file.readings, ...a.readings }).filter(([field]) => file.match[field]))

export const listChoices = (a: ListAnswers): ListChoices => ({
  skip_rows: a.skip,
  overrides: Object.fromEntries(
    Object.entries(a.fixes)
      .map(([row, f]) => [row, Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim()))] as const)
      .filter(([, f]) => Object.keys(f).length),
  ),
})
