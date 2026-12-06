import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { myWorkflowHistory, myWorkflows, type ChatReply } from '@/api/myWorkflowsApi'
import { WorkflowForm } from '@/components/myWorkflows/WorkflowForm'
import { AssistantMessage } from '@/components/conversation/parts'
import { Button } from '@/components/ui/button'
import { useState } from 'react'

const path = (w: { workspace_id: string; skill: string }) =>
  `/my-workflows/${encodeURIComponent(w.workspace_id)}/${encodeURIComponent(w.skill)}`

/** What Conxa says back in a Chat-tab chat. It only proposes: the person's button runs or schedules. */
export function RunReply({ reply, ts }: { reply: ChatReply; ts?: string }) {
  const navigate = useNavigate()
  const flows = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const history = useQuery({ queryKey: ['my-workflow-history'], queryFn: myWorkflowHistory, enabled: reply.tool === 'status' })
  const workflows = flows.data?.workflows ?? []
  const [values, setValues] = useState<Record<string, string>>(
    reply.tool === 'run' || reply.tool === 'schedule' ? reply.inputs : {},
  )

  if (reply.tool === 'list') {
    return <AssistantMessage ts={ts} text={workflows.length ? `Your workflows:\n${workflows.map((w) => w.name).join('\n')}` : 'Nothing has been shared with you yet.'} />
  }
  if (reply.tool === 'status') {
    const runs = history.data?.runs.slice(0, 5) ?? []
    return (
      <AssistantMessage
        ts={ts}
        text={runs.length
          ? runs.map((r) => `${r.name}: ${r.ok ? 'finished' : 'did not finish'}, ${new Date(r.at * 1000).toLocaleString()}`).join('\n')
          : 'Nothing has been run on this computer yet.'}
      />
    )
  }
  const found = reply.tool !== 'help' && workflows.find((w) => w.skill === reply.skill && w.workspace_id === reply.workspace_id)
  if (reply.tool === 'help' || !found) {
    return <AssistantMessage ts={ts} text={workflows.length
      ? 'I did not catch which workflow you mean. Try its name, for example "Run Download GST returns for April". I can also list your workflows, tell you how recent runs went, or schedule one.'
      : 'Nothing has been shared with you yet, so there is nothing to run. Ask your admin to release a workflow to your group.'} />
  }
  const missing = found.inputs.some((i) => !i.optional && !values[i.name]?.trim())
  const query = new URLSearchParams({ workspace: found.workspace_id, skill: found.skill })
  return (
    <div className="space-y-2">
      <AssistantMessage ts={ts} text={`I can ${reply.tool === 'run' ? 'run' : 'schedule'} ${found.name} for you.${reply.tool === 'schedule' ? ` It would run ${reply.when}.` : ''}`} />
      <div className="ml-9 space-y-3 rounded-[10px] border border-white/[0.08] p-4">
        <WorkflowForm workflow={found} values={values} onChange={setValues} />
        <div className="flex gap-2">
          <Button
            variant="brand"
            size="sm"
            disabled={missing}
            onClick={() => navigate(path(found), { state: { values, start: true } })}
          >
            Run
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/schedule/new?${query}`, { state: { values } })}
          >
            Schedule it
          </Button>
        </div>
      </div>
    </div>
  )
}
