import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { loadAutoApprove, myWorkflowHistory, myWorkflows, readChatFiles, type ChatReply } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { workflowPath as path } from '@/pages/MyWorkflowsPage'
import { WorkflowForm } from '@/components/myWorkflows/WorkflowForm'
import { AssistantMessage } from '@/components/conversation/parts'
import { Button } from '@/components/ui/button'
import { useState } from 'react'

/** What Conxa says back in a Chat-tab chat. It proposes: the person's button runs or schedules ("auto approve" presses it in ChatPage). */
export function RunReply({ reply, ts }: { reply: ChatReply; ts?: string }) {
  const navigate = useNavigate()
  const flows = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const history = useQuery({ queryKey: ['my-workflow-history'], queryFn: myWorkflowHistory, enabled: reply.tool === 'status' })
  const workflows = flows.data?.workflows ?? []
  const [values, setValues] = useState<Record<string, string>>(
    reply.tool === 'run' || reply.tool === 'schedule' ? reply.inputs : {},
  )

  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState('')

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
  const files = reply.files
  const read = async () => {
    setReading(true)
    setProblem('')
    try {
      const got = await readChatFiles(found, files?.paths ?? [])
      setValues((have) => ({ ...got.values, ...have }))
      if (!Object.keys(got.values).length) setProblem('Nothing for these fields was found in the files.')
    } catch (e) {
      setProblem(errorMessage(e, 'The files could not be read.'))
    } finally {
      setReading(false)
    }
  }
  return (
    <div className="space-y-2">
      <AssistantMessage ts={ts} text={`I can ${reply.tool === 'run' ? 'run' : 'schedule'} ${found.name} for you.${reply.tool === 'schedule' ? ` It would run ${reply.when}.` : ''}`} />
      <div className="ml-9 space-y-3 rounded-[10px] border border-white/[0.08] p-4">
        {files && (
          <div className="space-y-2 text-xs text-[#8e8e8e]">
            <p className="break-all">
              {files.paths.length > 3 ? `${files.paths.length} files attached.` : files.paths.map((p) => p.split(/[\\/]/).pop()).join(', ')}
            </p>
            {files.list && (
              <Button variant="outline" size="sm" onClick={() => navigate(path(found), { state: { listPath: files.list } })}>
                Run for every row
              </Button>
            )}
            {files.read && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" disabled={reading} onClick={read}>
                  {reading ? 'Reading…' : 'Read these files'}
                </Button>
                <span>They would be sent to {files.goes_to}. Check the values before you run.</span>
              </div>
            )}
            {problem && <p role="alert" className="text-amber-400">{problem}</p>}
          </div>
        )}
        <WorkflowForm workflow={found} values={values} onChange={setValues} />
        {reply.tool === 'run' && reply.ask_first && loadAutoApprove() && (
          <p className="text-xs text-[#8e8e8e]">This one can do something that cannot be undone, so press Run yourself.</p>
        )}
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
