import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CalendarClock, CircleHelp, ListChecks, Play } from 'lucide-react'
import { chatCreate, chatList } from '@/api/conversationApi'
import { runChat } from '@/api/myWorkflowsApi'
import { errorMessage } from '@/api/workflowApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { Conversation } from '@/components/conversation/Conversation'
import { useThreadStore, selectThread } from '@/store/threadStore'

const NOTE = 'General chat · can read your groups and workflow names, can’t change anything'

/** Ideas under a new Chat-tab chat's composer. */
const RUN_STARTERS = [
  { title: 'Run a workflow', body: 'Say which one, and what to fill in.', text: 'Run Download GST returns for April', Icon: Play },
  { title: 'What ran today?', body: 'See whether your workflows finished.', text: 'Did my workflows finish today?', Icon: ListChecks },
  { title: 'Schedule something', body: 'Pick a workflow and a time.', text: 'Every weekday at 9, run ', Icon: CalendarClock },
  { title: 'What can you do?', body: 'See the workflows you can use.', text: 'What workflows can I use?', Icon: CircleHelp },
]

type Starter = { title: string; body: string; text: string; Icon: typeof Play }

function Starters({ items, heading, fill }: { items: Starter[]; heading: string; fill: (t: string) => void }) {
  return (
    <section aria-labelledby="chat-starters" className="flex flex-col gap-3">
      <h3 id="chat-starters" className="text-xs font-medium text-[var(--text-meta)]">{heading}</h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(18rem,1fr))] gap-2.5">
        {items.map(({ title, body, text, Icon }) => (
          <button
            key={title}
            type="button"
            onClick={() => fill(text)}
            className="flex min-h-[76px] items-start gap-3 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3.5 text-left transition-colors hover:border-[var(--border-default)] hover:bg-[var(--bg-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/55"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
              <Icon className="size-[15px]" aria-hidden />
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-[0.8125rem] font-medium text-[var(--text-primary)]">{title}</span>
              <span className="text-xs leading-[1.45] text-[var(--text-meta)]">{body}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

/**
 * The Chat tab. Ask in plain words: Conxa can list, report, and fill a form for a workflow; the
 * person's own button runs or schedules it. Chats from before the two tabs were planning chats
 * (read-only over groups and workflow names) and still open as they were.
 */
export function ChatPage() {
  const { chatId } = useParams<{ chatId?: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const location = useLocation()
  const send = useThreadStore((s) => s.send)
  const threadId = chatId ? `chat:${chatId}` : null
  const loaded = useThreadStore((s) => selectThread(threadId)(s).loaded)
  const chatsQ = useQuery({ queryKey: ['chats'], queryFn: () => chatList(false), retry: false })
  const chat = chatsQ.data?.chats.find((c) => c.id === chatId)
  const title = chat?.title ?? 'Chat'
  const first = (location.state as { first?: string } | null)
  const plan = chat ? chat.mode !== 'run' : false

  const sendRun = useCallback(async (text: string) => {
    if (!threadId || !chatId) return
    const t = useThreadStore.getState()
    const local = `local-${Date.now()}`
    t.onItem(threadId, { id: local, ts: new Date().toISOString(), kind: 'user_message', text })
    try {
      await runChat(text, chatId)
    } catch (e) {
      toast.error(errorMessage(e, 'Chat could not answer.'))
    } finally {
      t.onItem(threadId, { id: `retract-${local}`, ts: '', kind: 'retract', ids: [local] })
      await t.load(threadId)
      void qc.invalidateQueries({ queryKey: ['chats'] })
    }
  }, [threadId, chatId, qc])

  // A new chat is created on its first message, which is then sent once its thread is open.
  const pending = useRef<string | null>(first?.first ?? null)
  useEffect(() => {
    if (threadId && loaded && pending.current) {
      const text = pending.current
      pending.current = null
      if (plan) void send(threadId, text).then(() => qc.invalidateQueries({ queryKey: ['chats'] }))
      else void sendRun(text)
    }
  }, [threadId, loaded, send, qc, plan, sendRun])

  const startChat = async (text: string) => {
    const { chat: made } = await chatCreate(undefined, 'run')
    qc.invalidateQueries({ queryKey: ['chats'] })
    navigate(`/chat/${made.id}`, { replace: true, state: { first: text } })
  }

  return (
    <>
      {chatId ? <PageHeader title={title} /> : null}
      <div className="h-full">
        {plan ? (
          <Conversation
            key={threadId ?? 'new'}
            threadId={threadId ?? 'chat:__new__'}
            placeholder="Plan a workflow, or ask how something works"
            composerNote={<>{NOTE}. Replies use your workspace’s AI credits.</>}
          />
        ) : (
          <Conversation
            key={threadId ?? 'new'}
            threadId={threadId ?? 'chat:__new__'}
            virtual={!threadId}
            onSend={threadId ? sendRun : startChat}
            noEdit
            centerWhenEmpty
            placeholder="What do you need done?"
            composerNote={<>Conxa sees your workflow names and whether recent runs finished. What a run reads or returns is never sent.</>}
            empty={
              <div className="flex flex-col items-center gap-3 text-center">
                <h2 className="text-[2rem] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">What do you need done?</h2>
                <p className="max-w-[32.5rem] text-[0.9375rem] text-[var(--text-secondary)]">
                  Ask in plain words. Conxa can run or schedule your workflows. Nothing runs until you press its button.
                </p>
              </div>
            }
            emptyBelow={(fill) => <Starters items={RUN_STARTERS} heading="Start from an example" fill={fill} />}
          />
        )}
      </div>
    </>
  )
}
