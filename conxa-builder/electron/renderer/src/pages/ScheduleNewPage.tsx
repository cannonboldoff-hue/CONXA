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
  const [at, setAt] = useState('08:00')
  const [weekdays, setWeekdays] = useState(false)
  const save = useMutation({
    mutationFn: () => {
      const [h, m] = at.split(':').map((n) => String(Number(n)))
      return scheduleMyWorkflow(workflow!, values, `${m} ${h} * * ${weekdays ? '1-5' : '*'}`)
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
          if (workflow && at && !missingInputs(workflow, values)) save.mutate()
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
            <label className="flex items-center gap-2 text-sm text-[#a3a3a3]">
              <input type="checkbox" checked={weekdays} onChange={(e) => setWeekdays(e.target.checked)} /> Weekdays only
            </label>
          </div>
        </fieldset>
        <Button type="submit" variant="brand" disabled={!workflow || !at || missingInputs(workflow, values) || save.isPending}>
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
