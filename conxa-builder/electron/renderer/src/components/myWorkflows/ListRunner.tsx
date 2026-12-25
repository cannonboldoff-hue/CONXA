import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import type { MyWorkflow } from '@/api/myWorkflowsApi'
import { openList, scheduleList, startList, suggestColumns, type ListChoices, type ListFile, type ListProgress, type ListStart, type Reading, type Readings } from '@/api/runListApi'
import { errorMessage } from '@/api/workflowApi'
import { runChatNote } from '@/api/myWorkflowsApi'
import { useThreadStore } from '@/store/threadStore'
import { clearFinishedListRun, startListRun, stopListRun, useListRun } from '@/lib/listRun'
import { Button } from '@/components/ui/button'

const muted = 'text-sm text-[#a3a3a3]'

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

async function postListEnd(chatId: string, name: string, end: ListProgress) {
  const said = `${name}, from your list: ${end.done} of ${end.total} finished${end.failed ? `, ${end.failed} did not (row ${(end.failed_rows ?? []).join(', ')})` : ''}.`
    + (end.stopped ? ` ${end.stopped}` : '') + (end.results_path ? `\nResults: ${end.results_path}` : '')
  await runChatNote(chatId, said, '').catch(() => undefined)
  await useThreadStore.getState().load(`chat:${chatId}`)
}

/** Fields whose column was only guessed, and how, until the person looks at them. */
const WHY: Record<string, string> = { similar: 'from a similar name', values: 'from what is in the column', ai: 'with the AI' }
const guessesIn = (how: Record<string, string>) => Object.fromEntries(Object.entries(how).filter(([, h]) => h in WHY).map(([f, h]) => [f, WHY[h]]))

/** One workflow, once per row of a spreadsheet: match the columns, check every row, confirm, then run. */
export function ListRunner({ workflow, initialPath, auto, chatId }: { workflow: MyWorkflow; initialPath?: string; auto?: boolean; chatId?: string }) {
  const [path, setPath] = useState('')
  const [file, setFile] = useState<ListFile>()
  const [match, setMatch] = useState<Record<string, string>>({})
  const [guessed, setGuessed] = useState<Record<string, string>>({}) // fields whose column Conxa only guessed, until the person picks
  const [readings, setReadings] = useState<Readings>({})
  const [checked, setChecked] = useState<ListStart>()
  const [progress, setProgress] = useState<ListProgress>()
  const [skip, setSkip] = useState<number[]>([])
  const [warnings, setWarnings] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [fixes, setFixes] = useState<Record<string, Record<string, string>>>({})
  const [busy, setBusy] = useState<'' | 'reading' | 'running'>('')
  const [problem, setProblem] = useState('')
  const [at, setAt] = useState('08:00')
  const [weekdays, setWeekdays] = useState(false)
  const [scheduled, setScheduled] = useState('')
  const [confirmRestart, setConfirmRestart] = useState(false)
  const qc = useQueryClient()
  // A list keeps running when the person goes to another page (BUG-33): it lives in lib/listRun, not here.
  const live = useListRun()
  const key = `${workflow.workspace_id}:${workflow.skill}`
  // A second file of the same workflow never shows the first file's progress as its own (UX-64).
  const mine = live?.key === key && (!file || live.file === path)
  const running = !!live?.running
  const mineRunning = running && mine
  const blocked = busy !== '' || running

  const attempt = async (what: 'reading' | 'running', work: () => Promise<void>) => {
    setBusy(what)
    setProblem('')
    try {
      await work()
    } catch (e) {
      setProblem(errorMessage(e, 'The list could not be used.'))
    } finally {
      setBusy('')
    }
  }

  const load = async (from: string) => {
    clearFinishedListRun()
    setFile(undefined)   // a refused file must not leave the last file's form on screen
    setChecked(undefined)
    setConfirmRestart(false)
    const opened = await openList(workflow, from)
    setPath(from)
    setFile(opened)
    setMatch(opened.match)
    setGuessed(guessesIn(opened.how))
    setWarnings(opened.warnings)
    setReadings(opened.readings)
    setChecked(undefined)
    setProgress(undefined)
    setSkip([])
    setFixes({})
    setScheduled('')
    return opened
  }

  const choose = () =>
    attempt('reading', async () => {
      const picked = await window.conxa.pickFile({ filters: [{ name: 'Lists', extensions: ['csv', 'xlsx', 'tsv'] }] })
      if (picked?.[0]) await load(picked[0])
    })

  const schedule = () =>
    attempt('reading', async () => {
      const picked = await window.conxa.pickFile({ directory: true })
      if (!picked?.[0]) return
      const [h, m] = at.split(':').map(Number)
      const done = await scheduleList(workflow, path, picked[0], `${m} ${h} * * ${weekdays ? '1-5' : '*'}`, match, readings)
      setScheduled(`${weekdays ? 'Every weekday' : 'Every day'} at ${at}, the newest list in ${done.folder} will be run, even when Conxa is closed.${done.running ? '' : ' Open Conxa again if it does not start.'}`)
    })

  const scheduleOnArrival = () =>
    attempt('reading', async () => {
      const picked = await window.conxa.pickFile({ directory: true })
      if (!picked?.[0]) return
      const done = await scheduleList(workflow, path, picked[0], '*/5 * * * *', match, readings)
      setScheduled(`Every time a new list lands in ${done.folder}, it will be run, even when Conxa is closed.${done.running ? '' : ' Open Conxa again if it does not start.'}`)
    })

  const choices = (rows: number[]): ListChoices => ({
    skip_rows: rows,
    overrides: Object.fromEntries(
      Object.entries(fixes)
        .map(([row, f]) => [row, Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim()))] as const)
        .filter(([, f]) => Object.keys(f).length),
    ),
  })

  const check = (restart: boolean, leaveOut: number[] = skip) =>
    attempt('reading', async () => {
      setProgress(undefined)
      setSkip(leaveOut)
      setChecked(await startList(workflow, path, match, readings, restart, choices(leaveOut)))
    })

  const run = async (batchId: string) => {
    startListRun(key, workflow.name, batchId, () => void qc.invalidateQueries({ queryKey: ['my-workflow-history'] }), state, {
      file: path,
      approved: confirms.length > 0,
      // A list started from a chat reports back there (UX-56).
      onEnd: chatId ? (end) => void postListEnd(chatId, workflow.name, end) : undefined,
    })
    setChecked(undefined)   // the running numbers are the truth from here on, also once it has finished (BUG-57)
  }

  // A list attached in chat opens here. With "auto approve" it also matches and checks, never runs: the person sees
  // which columns were used and how dates were read, then presses Run (T-UX-12).
  const opened = useRef(false)
  useEffect(() => {
    if (!initialPath || opened.current) return
    opened.current = true
    void attempt('reading', async () => {
      const first = await load(initialPath)
      let { match: columns, readings: how } = first
      if (!auto || Object.values(first.how).some((h) => h === 'similar' || h === 'values')) return   // a guess waits for the person
      const gap = () => workflow.inputs.some((i) => !i.optional && !columns[i.name])
      if (gap()) {
        const got = await suggestColumns(workflow, initialPath)
        ;({ match: columns, readings: how } = got)
        setMatch(columns)
        setReadings(how)
        setGuessed(guessesIn(got.how))
        setWarnings(got.warnings)
        if (Object.keys(guessesIn(got.how)).length) return // an AI guess waits for the person
      }
      if (gap()) return
      const ready = await startList(workflow, initialPath, columns, how, false)
      setChecked(ready)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPath])

  const rowNo = (n: number) => file?.lines?.[n - 1] ?? n + 1   // the spreadsheet's own row number
  // A column Conxa only guessed is never used until the person has looked at it.
  const unsure = workflow.inputs.some((i) => guessed[i.name] && match[i.name])

  // What was just checked ("Start this list over") beats the numbers of a run that has finished; a run in progress beats both (BUG-45).
  const state = (mineRunning ? live?.progress : undefined) ?? progress ?? (checked?.problems.length ? undefined : (checked as ListProgress | undefined)) ?? (mine ? live?.progress : undefined)
  // The author's "confirm before" steps, from the version that was checked: one yes covers the whole list.
  const confirms = state?.confirm_goals ?? []

  return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="ghost" disabled={blocked} onClick={choose}>
        {busy === 'reading' && <Loader2 className="size-3.5 animate-spin" />}
        Run from a list…
      </Button>
      {running && !mine && live && (
        <p role="status" className="text-sm text-amber-400">
          Another list is running ({live.name}{live.progress ? `, ${live.progress.done + live.progress.failed} of ${live.progress.total} done` : ''}). Start this one when it finishes.
        </p>
      )}
      {mine && !file && live?.progress && (
        <div role="status" className="space-y-1 text-sm text-[#e8e6e3]">
          <p>
            {live.progress.done} of {live.progress.total} finished
            {live.progress.failed > 0 && `, ${live.progress.failed} did not`}
            {(live.progress.skipped ?? 0) > 0 && `, ${live.progress.skipped} left out by you`}
            {live.progress.remaining > 0 && `, ${live.progress.remaining} still to run`}.
          </p>
          {live.progress.stopped && <p className="text-amber-400">{live.progress.stopped}</p>}
          {live.progress.results_path && <p className="break-all text-xs text-[#a3a3a3]">Results: {live.progress.results_path}</p>}
          {mineRunning && (
            <Button type="button" size="sm" variant="outline" disabled={live.stopping} onClick={stopListRun}>
              <Loader2 className="size-3.5 animate-spin" />
              {live.stopping ? 'Stopping after this row…' : 'Stop after this row'}
            </Button>
          )}
        </div>
      )}
      {mine && live?.waiting && <p role="status" className="text-sm text-amber-400">{live.waiting}</p>}
      {mine && live?.error && <p role="alert" className="text-sm text-red-400">{live.error}</p>}

      {file && (
        <div className="space-y-2 rounded-[8px] border border-white/[0.08] p-3">
          <p className={`${muted} break-all`}>{path}: {file.rows} rows. Say which column fills each field.</p>
          {workflow.inputs.map((i) => (
            <label key={i.name} className="flex items-center justify-between gap-3 text-sm text-[#a3a3a3]">
              <span>
                {i.label || i.name.replace(/_/g, ' ')}
                {i.optional && ' (optional)'}
              </span>
              <select
                className="rounded-md border border-white/10 bg-[#111] px-2 py-1 text-[#e8e6e3]"
                value={match[i.name] ?? ''}
                disabled={blocked}
                onChange={(e) => {
                  setGuessed(({ [i.name]: _unsure, ...rest }) => rest)
                  setWarnings(({ [i.name]: _warned, ...rest }) => rest)
                  setMatch((m) => ({ ...m, [i.name]: e.target.value }))
                  setReadings(({ [i.name]: _gone, ...rest }) => rest)
                  setChecked(undefined)
                }}
              >
                <option value="">Not in the list</option>
                {file.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                    {!i.sensitive && file.sample[0]?.[h] ? ` (for example ${file.sample[0][h].slice(0, 30)})` : ''}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {workflow.inputs.filter((i) => guessed[i.name] && match[i.name]).map((i) => (
            <p key={`guess-${i.name}`} className="text-sm text-amber-400">
              Please check “{i.label || i.name.replace(/_/g, ' ')}”: Conxa picked “{match[i.name]}” {guessed[i.name]}.{' '}
              <button type="button" className="underline" onClick={() => setGuessed(({ [i.name]: _unsure, ...rest }) => rest)}>Looks right</button>
            </p>
          ))}
          {workflow.inputs.filter((i) => warnings[i.name] && match[i.name]).map((i) => (
            <p key={`warn-${i.name}`} className="text-sm text-amber-400">{warnings[i.name]}</p>
          ))}
          {workflow.inputs.filter((i) => readings[i.name]).map((i) => (
            <label key={`reading-${i.name}`} className="flex items-center justify-between gap-3 text-sm text-[#a3a3a3]">
              <span>
                {i.label || i.name.replace(/_/g, ' ')} is written
                {Object.entries(readings[i.name]).some(([k, v]) => k === 'order' && v === i.date_order) && ' (read the way this workflow was recorded)'}
              </span>
              <select
                className="rounded-md border border-white/10 bg-[#111] px-2 py-1 text-[#e8e6e3]"
                value={readingKey(readings[i.name])}
                disabled={blocked}
                onChange={(e) => {
                  setReadings((r) => ({ ...r, [i.name]: READING_CHOICES[e.target.value] }))
                  setChecked(undefined)
                }}
              >
                {Object.entries(READING_LABELS).filter(([k]) => READING_CHOICES[k].kind === readings[i.name].kind).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </label>
          ))}
          {(file.notes ?? []).map((n) => <p key={n} className={muted}>{n}</p>)}
          {file.tidied.cells > 0 && (
            <p className={muted}>
              Conxa tidied {file.tidied.cells} {file.tidied.cells === 1 ? 'cell' : 'cells'} (extra spaces, capital letters in codes). Nothing else was changed.
              {file.tidied.examples.map((e) => ` Row ${e.row}, ${e.label}: “${e.from}” becomes “${e.to}”.`).join('')}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={blocked || unsure} onClick={() => check(false)}>
              Check the list
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={blocked}
              onClick={() =>
                attempt('reading', async () => {
                  const got = await suggestColumns(workflow, path)
                  setMatch(got.match)
                  setGuessed(guessesIn(got.how))
                  setWarnings(got.warnings)
                  setNote(got.note)
                  setReadings(got.readings)
                  setChecked(undefined)
                })
              }
            >
              Let AI suggest the columns
            </Button>
            <span className="text-xs text-[#8e8e8e]">The AI is asked only about the fields not matched yet. It would see those columns' names and the first three rows.</span>
          </div>
          {note && <p role="status" className="text-sm text-amber-400">{note}</p>}

          <div className="space-y-1 border-t border-white/[0.08] pt-2">
            <p className={muted}>Or run it by itself: pick a folder where new lists are dropped. Finished lists move to a “done” folder inside it.</p>
            <div className="flex flex-wrap items-center gap-2 text-sm text-[#a3a3a3]">
              <input type="time" aria-label="Time of day" className="rounded-md border border-white/10 bg-[#111] px-2 py-1 text-[#e8e6e3]" value={at} onChange={(e) => setAt(e.target.value || '08:00')} />
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={weekdays} onChange={(e) => setWeekdays(e.target.checked)} /> Weekdays only
              </label>
              <Button type="button" size="sm" variant="outline" disabled={blocked || unsure} onClick={schedule}>Choose the folder and schedule</Button>
              <Button type="button" size="sm" variant="outline" disabled={blocked || unsure} onClick={scheduleOnArrival}>Run when a new list arrives</Button>
            </div>
            {scheduled && <p role="status" className="text-sm text-[#e8e6e3]">{scheduled}</p>}
          </div>

          {skip.length > 0 && (
            <p className={muted}>
              Left out: row {skip.map(rowNo).join(', ')}. These will not run.{' '}
              <button type="button" className="underline" disabled={blocked} onClick={() => { setSkip([]); setChecked(undefined) }}>
                Put them back
              </button>
            </p>
          )}

          {checked && checked.problems.length > 0 && (
            <div role="alert" className="space-y-2 text-sm text-amber-400">
              <p>
                Nothing was run. {checked.problem_rows} {checked.problem_rows === 1 ? 'row needs' : 'rows need'} a look
                {(checked.problem_rows ?? 0) > checked.problems.length && ` (the first ${checked.problems.length} are shown)`}. Type a
                corrected value, or leave the row out.
              </p>
              {checked.problems.map((p) => (
                <div key={p.row} className="space-y-1 rounded-md border border-white/[0.08] p-2">
                  <p>
                    Row {rowNo(p.row)}:{' '}
                    {p.unreadable ??
                      [p.missing.length ? `nothing in ${p.missing.join(', ')}` : '', ...(p.invalid ?? []).map((i) => `${i.label} “${i.value}” ${i.reason}`)]
                        .filter(Boolean)
                        .join('; ')}
                  </p>
                  {(p.invalid ?? []).map((i) => (
                    <label key={i.field} className="flex items-center justify-between gap-3 text-[#a3a3a3]">
                      <span>{i.label}, row {rowNo(p.row)}</span>
                      <input
                        className="rounded-md border border-white/10 bg-[#111] px-2 py-1 text-[#e8e6e3]"
                        value={fixes[String(p.row)]?.[i.field] ?? ''}
                        placeholder="Type the right value"
                        onChange={(e) => setFixes((f) => ({ ...f, [String(p.row)]: { ...f[String(p.row)], [i.field]: e.target.value } }))}
                      />
                    </label>
                  ))}
                  <Button type="button" size="sm" variant="ghost" disabled={blocked} onClick={() => check(false, [...new Set([...skip, p.row])])}>
                    Leave this row out
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={blocked} onClick={() => check(false)}>
                  Check again
                </Button>
                {(checked.problem_numbers?.length ?? 0) > 1 && (
                  <Button type="button" size="sm" variant="ghost" disabled={blocked} onClick={() => check(false, [...new Set([...skip, ...(checked.problem_numbers ?? [])])])}>
                    Leave all {checked.problem_numbers?.length} rows out
                  </Button>
                )}
              </div>
            </div>
          )}

          {state && (
            <div role="status" className="space-y-1 text-sm text-[#e8e6e3]">
              <p>
                {state.done} of {state.total} finished
                {state.failed > 0 && `, ${state.failed} did not (row ${(state.failed_rows ?? []).join(', ')})`}
                {(state.skipped ?? 0) > 0 && `, ${state.skipped} left out by you`}
                {state.remaining > 0 && `, ${state.remaining} still to run`}.
              </p>
              {state.unknown.length > 0 && !mineRunning && (
                <p className="text-amber-400">
                  Check by hand, Conxa closed while running row {state.unknown.join(', ')}. It will not be run again.
                </p>
              )}
              {state.stopped && <p className="text-amber-400">{state.stopped}</p>}
              {state.results_path && <p className="break-all text-xs text-[#a3a3a3]">Results: {state.results_path}</p>}
              {/* Only just checked, with nothing left: the numbers are an earlier run's (UX-71). */}
              {checked && state.remaining === 0 && <p className={muted}>These rows were already run, so nothing more will run. Start this list over to run them again.</p>}
              {state.remaining > 0 && !mineRunning && (
                <>
                  <p className={muted}>
                    This runs {workflow.name} {state.remaining} {state.remaining === 1 ? 'time' : 'times'}, one after another.
                    Anything it sends or saves happens {state.remaining} {state.remaining === 1 ? 'time' : 'times'}.
                  </p>
                  {confirms.length > 0 && (
                    <p className="text-sm text-amber-400">
                      {confirms.join(' ')} Your yes answers this for {state.remaining === 1 ? 'this row' : `all ${state.remaining} rows`}.
                    </p>
                  )}
                  <Button type="button" size="sm" disabled={blocked} onClick={() => run(state.batch_id)}>
                    {confirms.length > 0 ? 'Yes, run' : 'Run'} {state.remaining} {state.remaining === 1 ? 'row' : 'rows'}
                  </Button>
                </>
              )}
              {state.remaining === 0 && !mineRunning && (confirmRestart ? (
                <div className="space-y-1">
                  <p className="text-amber-400">
                    {state.done + state.failed + state.unknown.length} {state.done + state.failed + state.unknown.length === 1 ? 'row has' : 'rows have'} already run.
                    Starting over runs them again, so anything they send or save happens again.
                  </p>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={blocked} onClick={() => { setConfirmRestart(false); void check(true) }}>
                      Yes, start over
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmRestart(false)}>Keep as it is</Button>
                  </div>
                </div>
              ) : (
                <Button type="button" size="sm" variant="outline" disabled={blocked} onClick={() => setConfirmRestart(true)}>
                  Start this list over
                </Button>
              ))}
              {mineRunning && (
                <Button type="button" size="sm" variant="outline" disabled={live?.stopping} onClick={stopListRun}>
                  <Loader2 className="size-3.5 animate-spin" />
                  {live?.stopping ? 'Stopping after this row…' : 'Stop after this row'}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
    </div>
  )
}
