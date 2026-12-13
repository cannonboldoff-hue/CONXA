import { useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { myWorkflows, scheduleMyWorkflow } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { WorkflowForm, missingInputs } from '@/components/myWorkflows/WorkflowForm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SCHEDULES_KEY } from '@/pages/SchedulePage'

/** Pick a workflow, fill its fields, choose a time. */
export function ScheduleNewPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const listQ = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const all = listQ.data?.workflows ?? []
  const key = (w: { workspace_id: string; skill: string }) => `${w.workspace_id}\u0000${w.skill}`
  const [picked, setPicked] = useState(`${params.get('workspace') ?? ''}\u0000${params.get('skill') ?? ''}`)
  const workflow = all.find((w) => key(w) === picked)
  const carried = (useLocation().state as { values?: Record<string, string> } | null)?.values
  const [values, setValues] = useState<Record<string, string>>(carried ?? {})
  // The time asked for in chat arrives filled in (T-BUG-10); "once" carries its day too.
  const [askedM, askedH, askedDay, askedMonth, askedDow] = (params.get('cron') ?? '').split(' ')
  const two = (v: string | number) => String(v).padStart(2, '0')
  const timed = /^\d+$/.test(askedH ?? '') && /^\d+$/.test(askedM ?? '')
  const onDay = timed && /^\d+$/.test(askedDay ?? '') && /^\d+$/.test(askedMonth ?? '')
  const [at, setAt] = useState(timed ? `${two(askedH)}:${two(askedM)}` : '08:00')
  const [repeat, setRepeat] = useState(onDay ? 'once' : askedDow === '1-5' ? 'weekdays' : 'daily')
  const now = new Date()
  const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  const [date, setDate] = useState(onDay ? `${now.getFullYear()}-${two(askedMonth)}-${two(askedDay)}` : today)
  const inThePast = repeat === 'once' && new Date(`${date}T${at}`) <= now
  const save = useMutation({
    mutationFn: () => {
      const [h, m] = at.split(':').map((n) => String(Number(n)))
      const [, month, day] = date.split('-').map(Number)
      return scheduleMyWorkflow(workflow!, values, repeat === 'once' ? `${m} ${h} ${day} ${month} *` : `${m} ${h} * * ${repeat === 'weekdays' ? '1-5' : '*'}`)
    },
    onSuccess: (r) => {
      if (r.problem) return
      qc.invalidateQueries({ queryKey: SCHEDULES_KEY })
      toast.success(`Scheduled: runs ${r.when}.`)
      navigate('/schedule')
    },
  })

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 overflow-y-auto p-6">
      <PageHeader title="New schedule" onBack={() => navigate('/schedule')} />
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (workflow && at && !inThePast && !missingInputs(workflow, values)) save.mutate()
        }}
      >
        <label className="block space-y-1 text-sm text-[#a3a3a3]">
          <span>Workflow</span>
          <Select value={picked} onValueChange={(v) => { setPicked(v); setValues({}) }}>
            <SelectTrigger aria-label="Workflow" className="w-full"><SelectValue placeholder="Pick a workflow" /></SelectTrigger>
            <SelectContent>
              {all.map((w) => <SelectItem key={key(w)} value={key(w)}>{w.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </label>
        {workflow && <WorkflowForm workflow={workflow} values={values} onChange={setValues} />}
        <fieldset className="space-y-2">
          <legend className="text-sm text-[#a3a3a3]">When should it run?</legend>
          <label className="flex items-center gap-2 text-sm text-[#e8e6e3]">
            <input type="radio" name="trigger" checked readOnly /> At a time
          </label>
          <div className="flex items-center gap-4 pl-6">
            <Input type="time" aria-label="Time of day" className="w-32" value={at} onChange={(e) => setAt(e.target.value)} />
            <select aria-label="How often" className="h-9 rounded-md border border-white/10 bg-[#111] px-2 text-sm text-[#e8e6e3]"
              value={repeat} onChange={(e) => setRepeat(e.target.value)}>
              <option value="once">Once</option>
              <option value="daily">Every day</option>
              <option value="weekdays">Weekdays</option>
            </select>
            {repeat === 'once' && <Input type="date" aria-label="Day" className="w-40" min={today} value={date} onChange={(e) => setDate(e.target.value)} />}
          </div>
          {inThePast && <p className="pl-6 text-sm text-amber-400">That time has already passed. Pick a later one.</p>}
        </fieldset>
        <Button type="submit" variant="brand" disabled={!workflow || !at || !date || inThePast || missingInputs(workflow, values) || save.isPending}>
          {save.isPending && <Loader2 className="size-4 animate-spin" />}
          Save schedule
        </Button>
        {(save.data?.problem || save.error) && (
          <p role="alert" className="text-sm text-amber-400">
            {save.data?.problem ?? errorMessage(save.error, 'The schedule could not be saved.')}
          </p>
        )}
      </form>
    </div>
  )
}
