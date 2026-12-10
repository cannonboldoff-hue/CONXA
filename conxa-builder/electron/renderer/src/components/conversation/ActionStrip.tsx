import { useState } from 'react'
import { toast } from 'sonner'
import { flowDoAction, type Lifecycle } from '@/api/conversationApi'
import { Button } from '@/components/ui/button'
import { useFlowAction } from '@/components/conversation/cards/useFlowAction'
import { useOpenEdit } from '@/components/conversation/cards/CompileClarifyCards'
import { ACTION_INFO } from '@/lib/actions'

/** The next step at every stage, always visible: one button per action the lifecycle allows right now.
 *  Typing the same thing in chat runs the same action — this is just the discoverable version. */
export function ActionStrip({ workflowId, lifecycle }: { workflowId: string; lifecycle: Lifecycle | undefined }) {
  const { busy, run } = useFlowAction(workflowId)
  const [pending, setPending] = useState('')
  const openEdit = useOpenEdit(`wf:${workflowId}`)
  const actions = (lifecycle?.allowed_actions ?? []).filter((a) => ACTION_INFO[a]?.strip)
  // No button to show, but "checking" is a wait the person should see: nothing else on screen says why Test isn't there yet.
  if (!lifecycle || (actions.length === 0 && lifecycle.substate !== 'checking')) return null

  const press = (id: string) => {
    const info = ACTION_INFO[id]
    if (info.kind === 'nav') {
      if (info.target === 'edit') openEdit?.()
      return
    }
    setPending(id)
    void run(async () => {
      const r = await flowDoAction(workflowId, id)
      if (r.ok === false && r.message) toast.error(r.message)
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2 py-1" role="group" aria-label="Next steps">
      {lifecycle.substate === 'approved' ? (
        // Done, so green and not clickable. A change or a new test run brings back the orange Approve.
        <Button size="sm" disabled className="bg-emerald-600 text-white disabled:opacity-100">✓ Approved</Button>
      ) : (
        <span className="text-xs text-[var(--text-meta)]">{lifecycle.note}</span>
      )}
      {actions.map((id) => (
        <Button key={id} size="sm" variant={ACTION_INFO[id].primary ? 'brand' : 'outline'} disabled={busy} onClick={() => press(id)}>
          {/* The pressed button says what is happening instead of just dimming (UX-13). */}
          {busy && pending === id ? (id === 'record' ? 'Opening the browser…' : 'Working…') : ACTION_INFO[id].label}
        </Button>
      ))}
    </div>
  )
}
