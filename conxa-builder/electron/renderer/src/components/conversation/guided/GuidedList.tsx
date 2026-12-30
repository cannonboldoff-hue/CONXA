import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { runChatNote, type MyWorkflowInput } from '@/api/myWorkflowsApi'
import { openList, scheduleList, startList, type ListFile, type ListProblem, type ListProgress, type ListStart, type Reading } from '@/api/runListApi'
import { errorMessage } from '@/api/workflowApi'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import { ClockPicker } from '@/components/conversation/guided/ClockPicker'
import { Ask, Pick, Said, Unusable, persistGuide, useGuide } from '@/components/conversation/guided/GuideParts'
import { AssistantMessage, CardShell } from '@/components/conversation/parts'
import { fileName, SavedFile } from '@/components/myWorkflows/SavedFile'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { autoQuestion, clockText, emptyList, listChoices, listQuestion, listReadings, type ListAnswers, type ListAuto } from '@/lib/guide'
import { listRunning, startListRun, stopListRun, useListRun } from '@/lib/listRun'
import { holdsTurn } from '@/lib/runQueue'
import { useOpenGuide } from '@/pages/MyWorkflowsPage'
import { SCHEDULES_KEY } from '@/pages/SchedulePage'
import { useRunStore } from '@/store/runStore'
import { useThreadStore } from '@/store/threadStore'

const READING_CHOICES: Record<string, Reading> = {
  DMY: { kind: 'date', order: 'DMY' },
  MDY: { kind: 'date', order: 'MDY' },
  YMD: { kind: 'date', order: 'YMD' },
  'dot,': { kind: 'number', decimal: '.', thousands: ',' },
  'comma.': { kind: 'number', decimal: ',', thousands: '.' },
  'comma ': { kind: 'number', decimal: ',', thousands: ' ' },
  'comma-': { kind: 'number', decimal: ',', thousands: '' },
}
const READING_LABELS: Record<string, string> = {
  DMY: 'day / month / year (31/12/2026)',
  MDY: 'month / day / year (12/31/2026)',
  YMD: 'year / month / day (2026-12-31)',
  'dot,': '1,234.56',
  'comma.': '1.234,56',
  'comma ': '1 234,56',
  'comma-': '1234,56',
}
const readingKey = (r: Reading) =>
  r.kind === 'date' ? r.order : r.decimal === '.' ? 'dot,' : r.thousands === '.' ? 'comma.' : r.thousands === ' ' ? 'comma ' : 'comma-'

/** Why a column was only guessed. */
const WHY: Record<string, string> = { similar: 'from a similar name', values: 'from what is in the column', model: 'by reading your list, but it is not sure' }

const AS_WRITTEN = 'typed exactly as in the list'
const EVERY = '*/5 * * * *'

const labelOf = (i: MyWorkflowInput) => i.label || i.name.replace(/_/g, ' ')
const times = (n: number) => `${n} ${n === 1 ? 'time' : 'times'}`
const rowsText = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`
const notRun = (p: ListProgress) =>
  ((p.before ?? 0) > 0 ? `, ${p.before} already run before` : '')
  + ((p.changed ?? 0) > 0 ? `, ${p.changed} not run because the file changed (attach the folder again)` : '')
const counts = (p: ListProgress) =>
  `${p.done} of ${p.total} finished`
  + (p.failed > 0 ? `, ${p.failed} did not (row ${(p.failed_rows ?? []).join(', ')})` : '')
  + ((p.skipped ?? 0) > 0 ? `, ${p.skipped} left out by you` : '')
  + notRun(p)
  + (p.remaining > 0 ? `, ${p.remaining} still to run` : '') + '.'
const whenAuto = (auto: ListAuto) => `${auto.weekdays ? 'Every weekday' : 'Every day'} at ${clockText(auto.time ?? '09:00')}`

/** "Run from list" asked one thing at a time: the file, the columns, the rows that need a look, then one yes. */
export function GuidedList({ threadId, item }: CardProps) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const open = useOpenGuide()
  const { flows, ref, workflow, answers, save, usable } = useGuide<ListAnswers>(threadId, item, emptyList)
  const [file, setFile] = useState<ListFile>()
  const [checked, setChecked] = useState<ListStart>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [editing, setEditing] = useState<{ name: string; what: 'column' | 'reading' }>()
  const [askRestart, setAskRestart] = useState(false)
  const [typed, setTyped] = useState<Record<string, string>>({})   // values typed for the row on screen
  const [time, setTime] = useState('09:00')
  const [saved, setSaved] = useState('')
  const [seenError, setSeenError] = useState(false)
  // A list keeps running when the person goes to another chat (BUG-33): it lives in lib/listRun, not here.
  const live = useListRun()
  const mine = live?.cardId === item.card_id
  const running = Boolean(mine && live?.running)
  const single = useRunStore((s) => (holdsTurn(s.active) ? s.active?.workflow.name : undefined))

  /** Every answer comes here with the full next answers: read the file again and, when the columns are settled, check every row. */
  const step = async (next: ListAnswers, restart = false) => {
    if (!workflow) return
    setBusy(true); setProblem(''); setEditing(undefined); setChecked(undefined); setAskRestart(false); setTyped({})
    setSeenError(true)   // a fresh look: the last run's error has been read
    let now = next
    try {
      const path = now.path
      if (!path) { setFile(undefined); return }
      const opened = await openList(workflow, path, now.picks)
      // Row numbers belong to this very file: after an edit they would leave out or change the wrong row.
      if (now.sha !== opened.sha) now = { ...now, sha: opened.sha, skip: [], fixes: {} }
      setFile(opened)
      // A column still to settle: nothing is checked before that. Nothing is checked while a list runs either: it writes the journal.
      if (listQuestion(workflow, opened, now) || listRunning()) return
      setChecked(await startList(workflow, path, opened.match, listReadings(opened, now), restart, listChoices(now)))
    } catch (e) {
      setFile(undefined)
      setProblem(errorMessage(e, 'The list could not be used.'))
    } finally {
      void save(now, 'open')
      setBusy(false)
    }
  }

  const loaded = useRef(false)   // StrictMode runs effects twice
  useEffect(() => {
    if (loaded.current || !workflow || !usable) return
    loaded.current = true
    // A card left at "running" when Conxa closed is read again from its journal: rows already started never run again.
    if ((item.state === 'open' || item.state === 'running') && answers.path && !running && !(mine && live?.error)) void step(answers)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflow, usable])

  // The run ended with rows left: check again, so a workflow that changed in between can carry on.
  const wasRunning = useRef(running)
  useEffect(() => {
    if (wasRunning.current && !running && !live?.error && (live?.progress?.remaining ?? 0) > 0 && usable) void step(answers)
    wasRunning.current = running
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running])

  const choose = async () => {
    const picked = await window.conxa.pickFile({ filters: [{ name: 'Lists', extensions: ['csv', 'xlsx', 'tsv'] }] })
    if (picked?.[0]) void step(emptyList(picked[0]))   // another file starts from nothing
  }

  /** Also runs after the person left this chat: API calls and stores only. */
  const listEnded = async (end: ListProgress, name: string) => {
    void persistGuide(threadId, item, answers, end.remaining > 0 ? 'open' : 'done',
      end.remaining > 0 ? {} : { result: notRun(end) ? 'The list has finished. Some files were not run; see below.' : 'Every row has been run. How it went is below.' })
    const said = `${name}, from your list: ${end.done} of ${end.total} finished${end.failed ? `, ${end.failed} did not (row ${(end.failed_rows ?? []).join(', ')})` : ''}${notRun(end)}.`
      + (end.stopped ? ` ${end.stopped}` : '') + (end.results_path ? `\nSaved file: ${end.results_path}` : '')
    await runChatNote(threadId.replace(/^chat:/, ''), said, '').catch(() => undefined)
    await useThreadStore.getState().load(threadId)
  }

  if (item.state === 'closed') return <AssistantMessage text="OK. No list was started." />

  if (running && live) {
    const p = live.progress
    return (
      <CardShell
        glyph="run"
        title={`Running ${live.name} from your list`}
        footer={<Button variant="outline" size="sm" disabled={live.stopping} onClick={stopListRun}>
          <Loader2 className="size-3.5 animate-spin" />
          {live.stopping ? 'Stopping after this row…' : 'Stop after this row'}
        </Button>}
      >
        {p && <p role="status">{counts(p)}</p>}
        {live.waiting && <p role="status" className="mt-2 text-amber-400">{live.waiting}</p>}
        {p?.stopped && <p className="mt-2 text-amber-400">{p.stopped}</p>}
        {p?.results_path && <p className="mt-2 break-all text-xs text-[var(--text-meta)]">Results: {fileName(p.results_path)}</p>}
      </CardShell>
    )
  }
  if (flows.isPending) return <AssistantMessage text="Getting it ready…" />

  const done = item.state === 'done' || Boolean(saved)
  const asking = !done && usable && !busy
  const picks = answers.picks
  const cancel = <Button variant="ghost" size="sm" disabled={busy} onClick={() => void save(answers, 'closed')}>Cancel</Button>
  const another = <Button variant="outline" size="sm" disabled={busy} onClick={() => void choose()}>Choose another file</Button>
  const rowNo = (n: number) => file?.lines?.[n - 1] ?? n + 1   // the spreadsheet's own row number
  const example = (i: MyWorkflowInput, column: string) => {
    const value = i.sensitive ? '' : file?.sample[0]?.[column]
    return value ? `for example ${value.slice(0, 30)}` : undefined
  }
  const pickColumn = (name: string, column: string) => {
    const { [name]: _reading, ...readings } = answers.readings   // a reading does not follow its field to another column
    void step({ ...answers, picks: { ...picks, [name]: column }, readings })
  }
  const link = (text: string, onClick: () => void, label: string) => asking && (
    <button type="button" aria-label={label} onClick={onClick} className="ml-2 text-xs text-[var(--text-meta)] underline hover:text-[var(--text-primary)]">{text}</button>
  )

  // ── what has been answered ──
  const said: ReactNode[] = []
  if (answers.path) {
    said.push(<AssistantMessage key="file-q" text="Which list should I use?" />)
    said.push(<Said key="file" text={fileName(answers.path)} onChange={asking ? () => void choose() : undefined} />)
  }
  const leftOut = answers.skip.length > 0 && (
    <p className="mt-2">
      Left out: row {answers.skip.map(rowNo).join(', ')}. These will not run.
      {link('Put them back', () => void step({ ...answers, skip: [] }), 'Put them back')}
    </p>
  )
  if (file && workflow) {
    said.push(
      <div key="found" className="space-y-1">
        <AssistantMessage text={[`I found ${rowsText(file.rows)}.`, ...(answers.note ? [answers.note] : []), ...(file.notes ?? [])].join('\n')} />
        {file.tidied.cells > 0 && (
          <p className="ml-9 text-sm text-[var(--text-secondary)]">
            Conxa tidied {file.tidied.cells} {file.tidied.cells === 1 ? 'cell' : 'cells'} (extra spaces, capital letters in codes). Nothing else was changed.
            {file.tidied.examples.map((e) => ` Row ${e.row}, ${e.label}: “${e.from}” becomes “${e.to}”.`).join('')}
          </p>
        )}
      </div>,
    )
    const readings = listReadings(file, answers)
    const lines = workflow.inputs.flatMap((i) => {
      const column = file.match[i.name]
      if (!column) {
        // An optional field left out can still be given a column.
        if (!i.optional || (picks[i.name] !== '' && file.matched_by !== 'saved')) return []
        return [<li key={i.name}>{labelOf(i)}: not taken from the list{link('Change', () => setEditing({ name: i.name, what: 'column' }), `Change the column for ${labelOf(i)}`)}</li>]
      }
      if (['similar', 'values', 'model'].includes(file.how[i.name])) return []   // still to be asked
      const reading = readings[i.name]
      return [
        <li key={i.name} className="break-words">
          {labelOf(i)}: “{column}”{example(i, column) ? `, ${example(i, column)}` : ''}
          {link('Change', () => setEditing({ name: i.name, what: 'column' }), `Change the column for ${labelOf(i)}`)}
          {(reading || file.unclear[i.name]) && (
            <span className="block text-xs text-[var(--text-meta)]">
              {reading ? `read as ${READING_LABELS[readingKey(reading)]}${reading.kind === 'date' && reading.order === i.date_order ? ', the way this workflow was recorded' : ''}` : AS_WRITTEN}
              {link('Change', () => setEditing({ name: i.name, what: 'reading' }), `Change how ${labelOf(i)} is read`)}
            </span>
          )}
          {file.warnings[i.name] && <span className="block text-amber-400">{file.warnings[i.name]}</span>}
        </li>,
      ]
    })
    if (lines.length) {
      said.push(
        <div key="columns" className="space-y-1">
          <AssistantMessage text="I will fill the fields like this:" />
          <ul className="ml-9 space-y-1 text-sm text-[var(--text-secondary)]">{lines}</ul>
        </div>,
      )
    }
  }
  const auto = answers.auto
  if (auto && !done) {
    const setAuto = (next: Partial<ListAuto>) => () => void save({ ...answers, auto: { ...auto, ...next } })
    const turn = (key: string, q: string, a: string, next: Partial<ListAuto>) => {
      said.push(<AssistantMessage key={`${key}-q`} text={q} />)
      said.push(<Said key={key} text={a} onChange={asking ? setAuto(next) : undefined} />)
    }
    if (auto.how) turn('how', 'When should I run new lists?', auto.how === 'time' ? 'At a set time' : 'As soon as a new list arrives', { how: undefined })
    if (auto.how === 'time' && auto.time) turn('time', 'What time?', clockText(auto.time), { time: undefined })
    if (auto.how === 'time' && auto.weekdays !== undefined) turn('days', 'Which days?', auto.weekdays ? 'Every weekday' : 'Every day', { weekdays: undefined })
    if (auto.folder) turn('folder', 'Which folder will the lists be in?', fileName(auto.folder), { folder: undefined })
  }

  if (done) {
    return (
      <div className="space-y-5">
        {said}
        <AssistantMessage text={saved || String(item.result ?? '')} />
        <div className="ml-9 flex flex-wrap gap-2">
          {answers.auto && <Button variant="outline" size="sm" onClick={() => navigate('/schedule')}>See your schedules</Button>}
          <Button variant="outline" size="sm" disabled={open.isPending}
            onClick={() => open.mutate({ kind: 'list', workspace_id: ref?.workspace_id, skill: ref?.skill, chat_id: threadId.replace(/^chat:/, ''), answers: { ...answers, auto: undefined } })}>
            Use this list again
          </Button>
        </div>
      </div>
    )
  }
  if (!usable) {
    return (
      <div className="space-y-5">
        {said}
        <Unusable threadId={threadId} kind="list" workflow={ref} answers={answers} />
      </div>
    )
  }

  // ── the question waiting now ──
  const listRun = live?.running ? live : null   // another card's list: this one was handled above
  const otherRun = listRun && `Another list is running (${listRun.name}${listRun.progress ? `, ${listRun.progress.done + listRun.progress.failed} of ${listRun.progress.total} done` : ''}).`
  const chooseFirst = (
    <Ask question="Which list should I use?" note="An Excel or CSV file, one row for each time it should run."
      footer={<><Button variant="brand" size="sm" disabled={busy} onClick={() => void choose()}>Choose the file</Button>{cancel}</>}>
      {problem && <p role="alert" className="text-red-400">{problem}</p>}
    </Ask>
  )

  const columnQuestion = (field: MyWorkflowInput) => (
    <Ask question={`Which column holds the ${labelOf(field)}?`}
      footer={<>{another}{editing && <Button variant="ghost" size="sm" onClick={() => setEditing(undefined)}>Back</Button>}{cancel}</>}>
      {!editing && <p>I am not sure which column it is.</p>}
      <div className="space-y-1.5">
        {file?.headers.map((h) => <Pick key={h} label={h} detail={example(field, h)} onClick={() => pickColumn(field.name, h)} />)}
        {field.optional
          ? <Pick label="Leave it empty" onClick={() => pickColumn(field.name, '')} />
          : <p>If your list does not have it, add a column for it and choose the file again.</p>}
      </div>
    </Ask>
  )

  const autoAsk = (a: ListAuto) => {
    const give = (next: Partial<ListAuto>) => void save({ ...answers, auto: { ...a, ...next } })
    const back = <Button variant="ghost" size="sm" onClick={() => { setProblem(''); void save({ ...answers, auto: undefined }) }}>Back</Button>
    const footer = <>{back}{cancel}</>
    const which = autoQuestion(a)
    if (which === 'how') {
      return (
        <Ask question="When should I run new lists?" footer={footer}>
          <div className="space-y-1.5">
            <Pick label="At a set time" onClick={() => give({ how: 'time' })} />
            <Pick label="As soon as a new list arrives" onClick={() => give({ how: 'arrival' })} />
          </div>
        </Ask>
      )
    }
    if (which === 'time') {
      return (
        <Ask question="What time?" footer={<><Button variant="brand" size="sm" onClick={() => give({ time })}>Continue</Button>{footer}</>}>
          <ClockPicker value={time} onChange={setTime} />
        </Ask>
      )
    }
    if (which === 'days') {
      return (
        <Ask question="Which days?" footer={footer}>
          <div className="space-y-1.5">
            <Pick label="Every day" onClick={() => give({ weekdays: false })} />
            <Pick label="Every weekday" detail="Monday to Friday" onClick={() => give({ weekdays: true })} />
          </div>
        </Ask>
      )
    }
    if (which === 'folder') {
      return (
        <Ask question="Which folder will the lists be in?" note="Finished lists move to a “done” folder inside it."
          footer={<>
            <Button variant="brand" size="sm" onClick={() => void window.conxa.pickFile({ directory: true }).then((p) => { if (p?.[0]) give({ folder: p[0] }) })}>Choose the folder</Button>
            {footer}
          </>} />
      )
    }
    const setUp = async () => {
      if (!workflow || !file || !answers.path || !a.folder) return
      const [h, m] = (a.time ?? '09:00').split(':').map(Number)
      setBusy(true)
      setProblem('')
      try {
        const got = await scheduleList(workflow, answers.path, a.folder, a.how === 'arrival' ? EVERY : `${m} ${h} * * ${a.weekdays ? '1-5' : '*'}`, file.match, listReadings(file, answers))
        const result = (a.how === 'arrival'
          ? `Every time a new list lands in ${got.folder}, it will be run, even when Conxa is closed.`
          : `${whenAuto(a)}, the newest list in ${got.folder} will be run, even when Conxa is closed.`)
          + (got.running ? '' : ' Open Conxa again if it does not start.')
        setSaved(result)
        void qc.invalidateQueries({ queryKey: SCHEDULES_KEY })
        await save(answers, 'done', { result })
      } catch (e) {
        setProblem(errorMessage(e, 'The schedule could not be saved.'))
      } finally {
        setBusy(false)
      }
    }
    return (
      <Ask
        question={a.how === 'arrival'
          ? `Every time a new list lands in ${fileName(a.folder ?? '')}, I will run it. Shall I set it up?`
          : `${whenAuto(a)}, I will run the newest list in ${fileName(a.folder ?? '')}. Shall I set it up?`}
        footer={<><Button variant="brand" size="sm" disabled={busy} onClick={() => void setUp()}>{busy && <Loader2 className="size-3.5 animate-spin" />}{busy ? 'Saving…' : 'Yes, set it up'}</Button>{footer}</>}
      >
        {problem && <p role="alert" className="text-amber-400">{problem}</p>}
      </Ask>
    )
  }

  const problemAsk = (p: ListProblem, start: ListStart) => {
    const reason = p.unreadable
      ?? [p.missing.length ? `nothing in ${p.missing.join(', ')}` : '', ...(p.invalid ?? []).map((i) => `${i.label} “${i.value}” ${i.reason}`)].filter(Boolean).join('; ')
    const bad = p.invalid ?? []
    const given = Object.fromEntries(bad.map((i) => [i.field, typed[i.field] ?? '']).filter(([, v]) => v.trim()))
    const giveThese = () => void step({ ...answers, fixes: { ...answers.fixes, [p.row]: { ...answers.fixes[p.row], ...given } } })
    const leave = (rows: number[]) => void step({ ...answers, skip: [...new Set([...answers.skip, ...rows])] })
    const all = start.problem_numbers ?? []
    return (
      <Ask
        question={`Row ${rowNo(p.row)} needs a look.`}
        note={`Nothing has been run. ${start.problem_rows} ${start.problem_rows === 1 ? 'row needs' : 'rows need'} a look.`}
        footer={<>
          <Button variant="outline" size="sm" onClick={() => leave([p.row])}>Leave this row out</Button>
          {all.length > 1 && <Button variant="outline" size="sm" onClick={() => leave(all)}>Leave all {all.length} rows out</Button>}
          {/* For a value put right in the spreadsheet itself. */}
          <Button variant="outline" size="sm" onClick={() => void step(answers)}>Check again</Button>
          {another}
          {cancel}
        </>}
      >
        <p role="alert" className="text-amber-400">{reason}</p>
        {bad.length > 0 && (
          <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (Object.keys(given).length) giveThese() }}>
            {bad.map((i) => (
              <label key={i.field} className="block space-y-1">
                <span>{i.label}, row {rowNo(p.row)}</span>
                <Input value={typed[i.field] ?? ''} placeholder="Type the right value" onChange={(e) => setTyped((t) => ({ ...t, [i.field]: e.target.value }))} />
              </label>
            ))}
            <Button type="submit" variant="brand" size="sm" disabled={!Object.keys(given).length}>Use this</Button>
          </form>
        )}
        {leftOut}
      </Ask>
    )
  }

  const goAsk = (now: ListProgress) => {
    if (!workflow) return null
    const confirms = now.confirm_goals ?? []
    const ran = now.done + now.failed + now.unknown.length
    const n = now.remaining
    const stopped = mine && live?.batchId === now.batch_id ? live.progress?.stopped : undefined   // never another file's (UX-64)
    const byItself = confirms.length === 0 && !file?.from_folder && (
      <Button variant="outline" size="sm" onClick={() => void save({ ...answers, auto: {} })}>Run lists like this by themselves</Button>
    )
    const history = (
      <>
        {ran > 0 && <p className="mt-2">{counts(now)}</p>}
        {now.unknown.length > 0 && (
          <p className="mt-2 text-amber-400">Check by hand, Conxa closed while running row {now.unknown.join(', ')}. It will not be run again.</p>
        )}
        {stopped && <p className="mt-2 text-amber-400">{stopped}</p>}
        {ran > 0 && now.results_path && <div className="mt-2"><SavedFile path={now.results_path} /></div>}
        {leftOut}
      </>
    )
    if (n > 0) {
      const wait = otherRun ? `${otherRun} Start this one when it finishes.` : single ? `${single} is still running. The list can start when it has finished.` : ''
      const yes = () => {
        void save(answers, 'running')
        setChecked(undefined)   // the running numbers are the truth from here on (BUG-57)
        setSeenError(false)
        startListRun(item.card_id ?? '', workflow.name, now.batch_id, () => void qc.invalidateQueries({ queryKey: ['my-workflow-history'] }), now, {
          approved: confirms.length > 0,
          onEnd: (end) => void listEnded(end, workflow.name),
        })
      }
      return (
        <Ask question={`This runs ${workflow.name} ${times(n)}. Shall I start?`}
          footer={<>
            <Button variant="brand" size="sm" disabled={Boolean(wait)} onClick={yes}>Yes, run {rowsText(n)}</Button>
            {another}
            {byItself}
            {cancel}
          </>}>
          <p>One after another. Anything it sends or saves happens {times(n)}.</p>
          {history}
          {confirms.length > 0 && (
            <p className="mt-2 text-amber-400">{confirms.join(' ')} Your yes answers this for {n === 1 ? 'this row' : `all ${n} rows`}.</p>
          )}
          {wait && <p role="status" className="mt-2 text-amber-400">{wait}</p>}
        </Ask>
      )
    }
    if (ran === 0) {
      return (
        <Ask question={notRun(now) ? `Nothing to run${notRun(now)}.` : 'Every row is left out, so there is nothing to run.'} footer={<>{another}{byItself}{cancel}</>}>{leftOut}</Ask>
      )
    }
    if (askRestart) {
      return (
        <Ask question={`Starting over runs ${rowsText(ran)} again, so anything they send or save happens again.`}
          footer={<>
            <Button variant="outline" size="sm" disabled={Boolean(otherRun)} onClick={() => void step(answers, true)}>Yes, start over</Button>
            <Button variant="ghost" size="sm" onClick={() => void save(answers, 'closed')}>Keep as it is</Button>
          </>}>
          {otherRun && <p role="status" className="text-amber-400">{otherRun} Start this one over when it finishes.</p>}
        </Ask>
      )
    }
    return (
      <Ask question={notRun(now) ? `Nothing more will run${notRun(now)}.` : 'These rows were already run, so nothing more will run.'}
        footer={<>
          <Button variant="outline" size="sm" onClick={() => setAskRestart(true)}>Start this list over</Button>
          {another}
          {byItself}
          {cancel}
        </>}>
        {history}
      </Ask>
    )
  }

  const draw = () => {
    if (ref && !workflow) {
      return <Ask question={flows.isError ? 'Your workflows could not be read.' : "This workflow isn't shared with you any more."} footer={cancel} />
    }
    if (!workflow) return null
    if (busy && !(checked && answers.auto)) return <AssistantMessage text="Checking the list…" />
    if (mine && live?.error && !seenError) {
      return (
        <div className="ml-9 flex flex-wrap items-center gap-3 text-sm">
          <p role="alert" className="text-red-400">{live.error}</p>
          <Button variant="outline" size="sm" onClick={() => void step(answers)}>Check the list again</Button>
        </div>
      )
    }
    if (!file) return chooseFirst
    if (editing) {
      const field = workflow.inputs.find((i) => i.name === editing.name)
      if (!field) return null
      if (editing.what === 'column') return columnQuestion(field)
      const kind = listReadings(file, answers)[field.name]?.kind ?? file.unclear[field.name]
      const read = (reading?: Reading) => {
        const { [field.name]: _old, ...rest } = answers.readings
        void step({ ...answers, readings: reading ? { ...rest, [field.name]: reading } : rest })
      }
      return (
        <Ask question={`How is the ${labelOf(field)} written in your list?`}
          footer={<><Button variant="ghost" size="sm" onClick={() => setEditing(undefined)}>Back</Button>{cancel}</>}>
          <div className="space-y-1.5">
            {Object.entries(READING_LABELS).filter(([k]) => READING_CHOICES[k].kind === kind).map(([k, label]) => (
              <Pick key={k} label={label} onClick={() => read(READING_CHOICES[k])} />
            ))}
            {file.unclear[field.name] && <Pick label="Exactly as in the list" onClick={() => read()} />}
          </div>
        </Ask>
      )
    }
    const q = listQuestion(workflow, file, answers)
    if (q?.ask === 'guess') {
      const column = file.match[q.field.name]
      return (
        <Ask question={`Is “${column}” the right column for ${labelOf(q.field)}?`}
          footer={<>
            <Button variant="brand" size="sm" onClick={() => pickColumn(q.field.name, column)}>Yes, that’s right</Button>
            <Button variant="outline" size="sm" onClick={() => setEditing({ name: q.field.name, what: 'column' })}>Pick another column</Button>
            {cancel}
          </>}>
          <p>Conxa picked it {WHY[file.how[q.field.name]]}{example(q.field, column) ? `, ${example(q.field, column)}` : ''}.</p>
          {file.warnings[q.field.name] && <p className="mt-2 text-amber-400">{file.warnings[q.field.name]}</p>}
        </Ask>
      )
    }
    if (q?.ask === 'column') return columnQuestion(q.field)
    if (answers.auto) return autoAsk(answers.auto)
    if (checked?.problems.length) return problemAsk(checked.problems[0], checked)
    if (checked) return goAsk(checked as ListProgress)
    if (mine && live?.progress?.remaining === 0) return null   // the run just ended: the card is being closed
    return (
      <Ask question={otherRun ? `${otherRun} This one can be checked when it has finished.` : 'Shall I check the list?'}
        footer={<><Button variant="brand" size="sm" disabled={Boolean(otherRun)} onClick={() => void step(answers)}>Check the list</Button>{another}{cancel}</>} />
    )
  }

  return (
    <div className="space-y-5">
      {said}
      {draw()}
    </div>
  )
}
