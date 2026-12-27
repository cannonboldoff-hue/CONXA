/** What the two guided conversations (Schedule, Run from list) share. The person picks; no model is asked. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { myWorkflows, saveGuide } from '@/api/myWorkflowsApi'
import { CardShell, Docked, UserMessage } from '@/components/conversation/parts'
import { Button } from '@/components/ui/button'
import { guideStale, newestRequest } from '@/lib/guide'
import type { ThreadItem } from '@/lib/thread'
import { useOpenGuide } from '@/pages/MyWorkflowsPage'
import { selectThread, useThreadStore } from '@/store/threadStore'

type GuideState = 'open' | 'running' | 'done' | 'closed'
type GuideWorkflow = { workspace_id: string; skill: string; name: string }

// One chain for every save: a revision is read and then appended, so two saves must never overlap.
let saving: Promise<unknown> = Promise.resolve()

/** Keep the answers on the card. Also works after the person left the chat. */
export function persistGuide(threadId: string, item: ThreadItem, answers: object, state: GuideState, extra: { workflow?: GuideWorkflow; result?: string } = {}) {
  saving = saving
    .then(() => saveGuide({ chat_id: threadId.replace(/^chat:/, ''), card_id: item.card_id ?? '', state, answers, ...extra }))
    .then((r) => { if (r.item) useThreadStore.getState().onItem(threadId, r.item) })
    .catch(() => undefined)   // the conversation goes on; only a reopen would be behind
  return saving
}

export function useGuide<A extends object>(threadId: string, item: ThreadItem, blank: () => A) {
  const flows = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), staleTime: 5 * 60_000, retry: false })
  const [picked, setPicked] = useState(item.workflow as GuideWorkflow | null | undefined)
  const [answers, setAnswers] = useState<A>(() => ({ ...blank(), ...(item.answers as Partial<A> | undefined) }))
  const newest = useThreadStore((s) => newestRequest(selectThread(threadId)(s).items)?.card_id === item.card_id)
  const workflows = flows.data?.workflows ?? []
  const save = (next: A, state: GuideState = 'open', extra: { workflow?: GuideWorkflow; result?: string } = {}) => {
    setAnswers(next)
    if (extra.workflow) setPicked(extra.workflow)
    return persistGuide(threadId, item, next, state, extra)
  }
  return {
    flows,
    workflows,
    ref: picked,
    setRef: setPicked,
    workflow: workflows.find((w) => w.workspace_id === picked?.workspace_id && w.skill === picked?.skill),
    answers,
    save,
    usable: newest && !guideStale(item, Date.now()),
  }
}

/** One of the person's picks, with a way to pick again. */
export function Said({ text, onChange }: { text: string; onChange?: () => void }) {
  return (
    <div className="space-y-1 break-words">
      <UserMessage text={text} />
      {onChange && (
        <div className="flex justify-end">
          <button type="button" aria-label={`Change: ${text}`} onClick={onChange}
            className="rounded px-1 text-xs text-[var(--text-meta)] hover:text-[var(--text-primary)]">
            Change
          </button>
        </div>
      )}
    </div>
  )
}

/** A new question takes the keyboard, so a key held down on the last answer cannot press the next one. */
function Focused({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus()   // an autoFocus box keeps it
  }, [])
  return <div ref={ref} role="group" aria-label={label} tabIndex={-1} className="break-words outline-none">{children}</div>
}

/** The question waiting above the message box. */
export function Ask({ question, note, children, footer }: { question: string; note?: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  return (
    <Docked>
      <Focused key={question} label={question}>
        <CardShell title={question} meta={note} footer={footer}>{children}</CardShell>
      </Focused>
    </Docked>
  )
}

/** A choice. Never clay and never preselected. */
export function Pick({ label, detail, onClick, disabled }: { label: string; detail?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="flex w-full flex-col rounded-[8px] border border-[var(--border-default)] px-3 py-2 text-left hover:bg-white/[0.04] disabled:opacity-50">
      <span className="text-[var(--text-primary)]">{label}</span>
      {detail && <span className="break-words text-xs text-[var(--text-meta)]">{detail}</span>}
    </button>
  )
}

/** A conversation that a newer request replaced, or that is more than 12 hours old: it waits for a press. */
export function Unusable({ threadId, kind, workflow, answers }: { threadId: string; kind: 'schedule' | 'list'; workflow?: GuideWorkflow | null; answers: object }) {
  const open = useOpenGuide()
  return (
    <div className="ml-9 flex flex-wrap items-center gap-3 text-xs text-[var(--text-meta)]">
      <span>This was left unfinished.</span>
      <Button variant="outline" size="sm" disabled={open.isPending}
        onClick={() => open.mutate({ kind, workspace_id: workflow?.workspace_id, skill: workflow?.skill, chat_id: threadId.replace(/^chat:/, ''), answers })}>
        Carry on
      </Button>
    </div>
  )
}
