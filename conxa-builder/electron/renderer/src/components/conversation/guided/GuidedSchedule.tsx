import { useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { scheduleMyWorkflow, type MyWorkflowInput } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import { ClockPicker } from '@/components/conversation/guided/ClockPicker'
import { Ask, Pick, Said, Unusable, useGuide } from '@/components/conversation/guided/GuideParts'
import { AssistantMessage } from '@/components/conversation/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { clockText, dateProblem, emptySchedule, scheduleQuestion, toCron, whenText, type ScheduleAnswers } from '@/lib/guide'
import { SCHEDULES_KEY } from '@/pages/SchedulePage'

const REPEATS = [
  { id: 'once', label: 'One time only' },
  { id: 'daily', label: 'Every day' },
  { id: 'weekdays', label: 'Every weekday (Monday to Friday)' },
] as const

const labelOf = (i: MyWorkflowInput) => i.label || i.name.replace(/_/g, ' ')
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const inDays = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return day(d)
}
const spokenDay = (date: string) => new Date(`${date}T00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

/** Conxa's question and the person's pick, once it is given. */
function Turn({ question, answer, onChange }: { question: string; answer: string; onChange?: () => void }) {
  return (
    <>
      <AssistantMessage text={question} />
      <Said text={answer} onChange={onChange} />
    </>
  )
}

/** "When should it run?" asked one thing at a time, then one yes. */
export function GuidedSchedule({ threadId, item }: CardProps) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { flows, workflows, ref, setRef, workflow, answers, save, usable } = useGuide<ScheduleAnswers & { picked?: boolean }>(threadId, item, emptySchedule)
  const [secrets, setSecrets] = useState<Record<string, string>>({})   // never written into the chat
  const [typed, setTyped] = useState({ name: '', text: '' })
  const [time, setTime] = useState('09:00')
  const [anotherDay, setAnotherDay] = useState(false)
  const [date, setDate] = useState(() => inDays(1))
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [saved, setSaved] = useState('')   // saved for sure: the yes is never offered again, even if the card did not keep it
  const [, redraw] = useState(0)
  const sent = useRef(false)

  if (item.state === 'closed') return <AssistantMessage text="OK. Nothing was scheduled." />
  if (flows.isPending) return <AssistantMessage text="Getting it ready…" />

  const done = item.state === 'done' || Boolean(saved)
  const question = scheduleQuestion(workflow, answers, secrets, new Date())
  const asking = !done && usable
  const change = (next: Partial<ScheduleAnswers>) => () => {
    setProblem('')
    setAnotherDay(false)
    void save({ ...answers, ...next })
  }
  const can = (act: () => void) => (asking && !busy ? act : undefined)

  const answered: ReactNode[] = []
  const turn = (key: string, q: string, a: string, onChange?: () => void) =>
    answered.push(<Turn key={key} question={q} answer={a} onChange={onChange && can(onChange)} />)
  const name = workflow?.name ?? ref?.name ?? 'it'
  if (answers.picked && ref) {
    turn('workflow', 'Which workflow should run by itself?', name, () => {
      setRef(undefined)
      setSecrets({})
      void save({ ...answers, picked: false, values: {}, skipped: [] })
    })
  }
  if (answers.asked) {
    turn('asked', `When should ${name} run?`, whenText(answers, new Date()), change({ asked: undefined }))
  } else {
    if (answers.time) turn('time', `What time should ${name} run?`, clockText(answers.time), change({ time: undefined }))
    if (answers.repeat) turn('repeat', 'How often should it run?', REPEATS.find((r) => r.id === answers.repeat)!.label, change({ repeat: undefined, date: undefined }))
    if (answers.repeat === 'once' && answers.date && question.ask !== 'date') turn('date', 'Which day?', spokenDay(answers.date), change({ date: undefined }))
  }
  for (const i of workflow?.inputs ?? []) {
    const value = i.sensitive ? secrets[i.name] : answers.values[i.name]
    const skipped = answers.skipped.includes(i.name)
    if (!value && !skipped) continue
    turn(i.name, `What is the ${labelOf(i)}?`, value ? (i.sensitive ? '••••' : value) : 'Left empty', () => {
      const { [i.name]: _secret, ...rest } = secrets
      const { [i.name]: _value, ...values } = answers.values
      setSecrets(rest)
      void save({ ...answers, values, skipped: answers.skipped.filter((n) => n !== i.name) })
    })
  }

  const cancel = <Button variant="ghost" size="sm" disabled={busy} onClick={() => void save(answers, 'closed')}>Cancel</Button>

  if (done) {
    return (
      <div className="space-y-5">
        {answered}
        <AssistantMessage text={saved || String(item.result ?? '')} />
        <div className="ml-9"><Button variant="outline" size="sm" onClick={() => navigate('/schedule')}>See your schedules</Button></div>
      </div>
    )
  }
  if (!usable) {
    return (
      <div className="space-y-5">
        {answered}
        <Unusable threadId={threadId} kind="schedule" workflow={ref} answers={answers} />
      </div>
    )
  }

  const yes = async () => {
    if (!workflow || sent.current) return
    if (dateProblem(answers, new Date())) return redraw((n) => n + 1)   // the time passed while this waited: ask the day again
    sent.current = true
    setBusy(true)
    setProblem('')
    try {
      const r = await scheduleMyWorkflow(workflow, { ...answers.values, ...secrets }, toCron(answers))
      // Kept in the chat for later, so the day is named: "tomorrow" would be wrong by then.
      const result = `Scheduled. ${whenText(answers, new Date(0))}.${r.problem ? ` ${r.problem}` : ''}`
      setSaved(result)
      void qc.invalidateQueries({ queryKey: SCHEDULES_KEY })
      await save(answers, 'done', { result })
    } catch (e) {
      sent.current = false
      setProblem(errorMessage(e, 'The schedule could not be saved.'))
    } finally {
      setBusy(false)
    }
  }

  const draw = () => {
    if (ref && !workflow) {
      return <Ask question={flows.isError ? 'Your workflows could not be read.' : "This workflow isn't shared with you any more."} footer={cancel} />
    }
    if (question.ask === 'workflow') {
      const needle = search.trim().toLowerCase()
      const shown = [...workflows].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        .filter((w) => w.name.toLowerCase().includes(needle))
      return (
        <Ask question="Which workflow should run by itself?" note={workflows.length ? undefined : 'Nothing has been shared with you yet.'} footer={cancel}>
          <div className="space-y-1.5">
            {workflows.length > 8 && <Input aria-label="Search your workflows" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />}
            {shown.map((w) => (
              <Pick key={`${w.workspace_id}:${w.skill}`} label={w.name}
                onClick={() => void save({ ...answers, picked: true }, 'open', { workflow: { workspace_id: w.workspace_id, skill: w.skill, name: w.name } })} />
            ))}
          </div>
        </Ask>
      )
    }
    if (!workflow) return null
    if (question.ask === 'blocked') {
      return (
        <Ask
          question={`${workflow.name} asks for your yes before one of its steps, so someone has to be there. It can't run by itself.`}
          footer={<Button variant="ghost" size="sm" onClick={() => void save(answers, 'closed')}>Close</Button>}
        />
      )
    }
    if (question.ask === 'time') {
      return (
        <Ask question={`What time should ${workflow.name} run?`}
          footer={<><Button variant="brand" size="sm" onClick={() => void save({ ...answers, time })}>Continue</Button>{cancel}</>}>
          <ClockPicker value={time} onChange={setTime} />
        </Ask>
      )
    }
    if (question.ask === 'repeat') {
      return (
        <Ask question="How often should it run?" footer={cancel}>
          <div className="space-y-1.5">
            {REPEATS.map((r) => <Pick key={r.id} label={r.label} onClick={() => void save({ ...answers, repeat: r.id, date: undefined })} />)}
          </div>
        </Ask>
      )
    }
    if (question.ask === 'date') {
      const wrong = dateProblem(answers, new Date())
      const setDay = (d: string) => void save({ ...answers, date: d })
      return (
        <Ask question="Which day?" footer={cancel}>
          <div className="space-y-1.5">
            {wrong && <p role="alert" className="text-amber-400">{wrong === 'passed' ? 'That time has already passed. Pick a later one.' : 'Pick a day within the next year.'}</p>}
            {!dateProblem({ ...answers, date: inDays(0) }, new Date()) && <Pick label="Today" onClick={() => setDay(inDays(0))} />}
            <Pick label="Tomorrow" onClick={() => setDay(inDays(1))} />
            <Pick label="Another day" onClick={() => setAnotherDay(true)} />
            {anotherDay && (
              <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (date) setDay(date) }}>
                <Input type="date" aria-label="Day" className="w-44" autoFocus min={inDays(0)} max={inDays(364)} value={date} onChange={(e) => setDate(e.target.value)} />
                <Button type="submit" variant="brand" size="sm" disabled={!date}>Continue</Button>
              </form>
            )}
          </div>
        </Ask>
      )
    }
    if (question.ask === 'value') {
      const field = question.field
      const label = labelOf(field)
      const text = typed.name === field.name ? typed.text : ''
      const setText = (v: string) => setTyped({ name: field.name, text: v })
      const give = (value: string) => {
        if (!value.trim()) return
        setTyped({ name: '', text: '' })
        if (!field.sensitive) return void save({ ...answers, values: { ...answers.values, [field.name]: value } })
        setSecrets((s) => ({ ...s, [field.name]: value }))
      }
      const skip = (names: string[]) => void save({ ...answers, skipped: [...answers.skipped, ...names] })
      const left = workflow.inputs.filter((i) => i.optional && !answers.values[i.name] && !secrets[i.name] && !answers.skipped.includes(i.name))
      return (
        <Ask
          question={`What is the ${label}?`}
          note={field.sensitive ? 'It is kept encrypted on this computer and not shown in this chat.' : undefined}
          footer={<>
            {field.optional && <Button variant="outline" size="sm" onClick={() => skip([field.name])}>Leave it empty</Button>}
            {field.optional && left.length > 1 && <Button variant="outline" size="sm" onClick={() => skip(left.map((i) => i.name))}>Leave the rest empty</Button>}
            {cancel}
          </>}
        >
          {field.enum?.length ? (
            <div className="space-y-1.5">{field.enum.map((o) => <Pick key={o} label={o} onClick={() => give(o)} />)}</div>
          ) : (
            <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); give(text) }}>
              <Input key={field.name} autoFocus aria-label={label} className="min-w-[12rem] flex-1" type={field.sensitive ? 'password' : 'text'} value={text} onChange={(e) => setText(e.target.value)} />
              {workflow.file_inputs?.includes(field.name) && (
                <Button type="button" variant="outline" size="sm" onClick={() => void window.conxa.pickFile().then((p) => { if (p?.[0]) setText(p[0]) })}>Choose the file</Button>
              )}
              <Button type="submit" variant="brand" size="sm" disabled={!text.trim()}>Continue</Button>
            </form>
          )}
        </Ask>
      )
    }
    const used = workflow.inputs
      .map((i) => ({ i, value: i.sensitive ? secrets[i.name] : answers.values[i.name] }))
      .filter((x) => x.value)
    return (
      <Ask
        question={`${whenText(answers, new Date())}. Shall I schedule it?`}
        footer={<><Button variant="brand" size="sm" disabled={busy} onClick={() => void yes()}>{busy && <Loader2 className="size-3.5 animate-spin" />}{busy ? 'Saving…' : 'Yes, schedule it'}</Button>{cancel}</>}
      >
        {used.length > 0 && (
          <ul className="mb-2">
            {used.map(({ i, value }) => <li key={i.name} className="break-words">{labelOf(i)}: {i.sensitive ? '••••' : value}</li>)}
          </ul>
        )}
        <p>It runs even when Conxa is closed, as long as this computer is on. If a website asks something nobody is there to answer, it stops and tells you.</p>
        {problem && <p role="alert" className="mt-2 text-amber-400">{problem}</p>}
      </Ask>
    )
  }

  return (
    <div className="space-y-5">
      {/* With "Which workflow?" being asked again, the later answers wait until it is picked. */}
      {ref && answered}
      {draw()}
    </div>
  )
}
