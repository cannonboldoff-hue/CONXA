import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CalendarClock, CircleHelp, ListChecks, Play } from 'lucide-react'
import { chatCreate, chatList } from '@/api/conversationApi'
import { choseAutoApprove, loadAutoApprove, myWorkflows, readChatFiles, runChat, saveAutoApprove, type ChatReply } from '@/api/myWorkflowsApi'
import { useOpenGuide } from '@/pages/MyWorkflowsPage'
import { emptyList, openGuide as waitingGuide } from '@/lib/guide'
import { CmdError } from '@/lib/ipc'
import { errorMessage } from '@/api/workflowApi'
import { startChatRun } from '@/lib/chatRun'
import { useRunStore } from '@/store/runStore'
import { useRunQueue } from '@/store/runQueue'
import { claimRequest, holdsTurn, releaseRequest } from '@/lib/runQueue'
import { PageHeader } from '@/components/layout/PageHeader'
import { Conversation } from '@/components/conversation/Conversation'
import { putBack } from '@/store/attachStore'
import { useThreadStore, selectThread } from '@/store/threadStore'
import { getDemo, guideSteps } from '@/lib/tourScripts'
import { tourActive, useTourStore } from '@/store/tourStore'
import { requestToStart } from '@/lib/thread'

/** Ideas under a new Chat-tab chat's composer. */
const RUN_STARTERS = [
  { title: 'Run a workflow', body: 'Say which one, and what to fill in.', text: 'Run Download GST returns for April', Icon: Play },
  { title: 'What ran today?', body: 'See whether your workflows finished.', text: 'Did my workflows finish today?', Icon: ListChecks },
  { title: 'Schedule something', body: 'Pick a workflow and a time.', text: 'Every weekday at 9, run ', Icon: CalendarClock },
  { title: 'What can you do?', body: 'See the workflows you can use.', text: 'What workflows can I use?', Icon: CircleHelp },
]

type Starter = { title: string; body: string; text: string; Icon: typeof Play }

/** Chats whose message is being answered right now. Outside the page, so leaving and coming back does not lose it. */
const asking = new Set<string>()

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
 * and open read-only.
 */
export function ChatPage() {
  const { chatId } = useParams<{ chatId?: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const location = useLocation()
  const elsewhere = useRunStore(useShallow((s) => {
    const a = s.active
    return a?.status === 'running' && a.chat?.path && a.chat.path !== location.pathname ? { name: a.workflow.name, path: a.chat.path } : null
  }))
  const threadId = chatId ? `chat:${chatId}` : null
  const loaded = useThreadStore((s) => selectThread(threadId)(s).loaded)
  const lastKind = useThreadStore((s) => { const all = selectThread(threadId)(s).items; return all[all.length - 1]?.kind })
  const lastId = useThreadStore((s) => { const all = selectThread(threadId)(s).items; return all[all.length - 1]?.id })
  const chatsQ = useQuery({ queryKey: ['chats'], queryFn: () => chatList(false), retry: false })
  const chat = chatsQ.data?.chats.find((c) => c.id === chatId)
  const title = chat?.title ?? 'Chat'
  const first = (location.state as { first?: string; files?: string[]; opened?: string } | null)
  const [auto, setAutoState] = useState(loadAutoApprove)
  const setAuto = (on: boolean) => {
    setAutoState(on)
    saveAutoApprove(on)
  }
  const plan = chat ? chat.mode !== 'run' : false
  // The guide's Chat steps: the normal chat, with the request for its practice workflow already typed.
  const guide = useTourStore((s) => (tourActive(s) ? s.demo : null))
  const guideAt = useTourStore((s) => guideSteps(s.demo)[s.step]?.id)
  const mine = useQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false), enabled: Boolean(guide), refetchOnMount: 'always', retry: false })
  const practiceName = mine.data?.workflows.find((w) => w.workspace_id === 'practice' && w.name.startsWith(getDemo(guide)?.workflowName ?? '-'))?.name
  const draft = guideAt === 'chat-send' && practiceName ? `Run ${practiceName}` : undefined
  // While a guided conversation waits for an answer the message box is hidden, so nothing typed there goes to an AI.
  const guideOpen = useThreadStore((s) => Boolean(waitingGuide(selectThread(threadId)(s).items, Date.now())))
  const { mutate: openList } = useOpenGuide()

  // "Auto approve": what the person's presses would have done. Anything doubtful stays as a card to press.
  const approve = useCallback(async (reply: ChatReply, itemId: string) => {
    if (reply.tool !== 'run' || reply.ask_first !== false || reply.check?.length || reply.overrode) return
    const files = reply.files
    if (files && (files.note || !(files.read || files.upload))) return   // a note says something was not used; a list never starts here
    if (files?.read && !choseAutoApprove()) return
    // One request, one run: a press of this card's own Run now that got in first, or one already started or queued, wins (EZ-58).
    const taken = () => useRunStore.getState().active?.chat?.itemId === itemId || Boolean(useRunQueue.getState().queues[itemId])
    if (taken() || !claimRequest(itemId)) return
    try {
      const read = files?.read ? (await readChatFiles(reply, files.paths)).values : {}
      const values = { ...read, ...reply.inputs }
      if (!chatId || !reply.missing.every((n) => values[n])) return
      const flows = await qc.fetchQuery({ queryKey: ['my-workflows'], queryFn: () => myWorkflows(false) })
      const flow = flows.workflows.find((w) => w.skill === reply.skill && w.workspace_id === reply.workspace_id)
      if (!flow || taken()) return
      // Another run is going: this one waits its turn and says so, instead of staying a card that did nothing (BUG-39).
      if (holdsTurn(useRunStore.getState().active)) useRunQueue.getState().begin(itemId, chatId, [{ workflow: flow, inputs: values, askFirst: false }])
      else startChatRun(qc, chatId, itemId, flow, values, (message) => toast(message))
    } finally {
      releaseRequest(itemId)
    }
  }, [qc, chatId])

  // The chat on screen now: an answer that arrives after the person moved on must not pull them back.
  const here = useRef<string | undefined>(chatId)
  useEffect(() => { here.current = chatId; return () => { here.current = undefined } }, [chatId])

  const sendRun = useCallback(async (text: string, files?: string[]) => {
    if (!threadId || !chatId) return
    const t = useThreadStore.getState()
    const local = `local-${Date.now()}`
    asking.add(chatId)
    t.onItem(threadId, { id: local, ts: new Date().toISOString(), kind: 'user_message', text })
    let reply: ChatReply | undefined
    let itemId: string | null | undefined
    try {
      ({ reply, item_id: itemId } = await runChat(text, chatId, files))
    } catch (e) {
      // An AI problem is saved in the thread by the backend; only other failures need a pop-up.
      if (!(e instanceof CmdError && e.code === 'ai_unavailable')) toast.error(errorMessage(e, 'Chat could not answer.'))
    } finally {
      t.onItem(threadId, { id: `retract-${local}`, ts: '', kind: 'retract', ids: [local] })
      await t.load(threadId)
      asking.delete(chatId)
      void qc.invalidateQueries({ queryKey: ['chats'] })
    }
    const card = requestToStart(selectThread(threadId)(useThreadStore.getState()).items, itemId)
    if (reply?.tool === 'run' && card && reply.files?.list && !reply.check?.length && here.current === chatId) {
      // A spreadsheet goes straight to matching its columns, whatever "Auto approve" says: this runs nothing, and the
      // list conversation names the workflow and waits for the person's own yes.
      openList({ kind: 'list', workspace_id: reply.workspace_id, skill: reply.skill, chat_id: chatId, answers: emptyList(reply.files.list, reply.files.note) })
    } else if (reply && card && loadAutoApprove()) {
      await approve(reply, card.id).catch((e) => toast.error(errorMessage(e, 'It could not be started.')))
    }
    const unused = reply && (reply.tool === 'help' || reply.keep
      || ((reply.tool === 'run' || reply.tool === 'schedule') && reply.files?.note && !reply.files.list))
    const left = reply?.keep ?? files ?? []
    // Nothing used them: they stay attached in this chat, also when the person is in another one by now.
    if (unused && left.length) putBack(threadId, left, reply?.folder)
  }, [threadId, chatId, qc, approve, openList])

  // Run pressed in My workflows opened this chat with the workflow's card: "Auto approve" presses Run now for it once, when
  // nothing is missing and nothing can't-be-undone is asked first (approve() checks both) (UX-01). A chat opened before counts
  // as loaded while it still holds only its older requests, so this waits for the very card that press made (MD-46).
  const opened = useRef<string | null>(null)
  useEffect(() => {
    if (!first?.opened) return
    opened.current = first.opened
    navigate(location.pathname, { replace: true, state: null })   // going back here later never starts it again
  }, [first, navigate, location.pathname])
  useEffect(() => {
    if (!opened.current) return
    const card = requestToStart(selectThread(threadId)(useThreadStore.getState()).items, opened.current)
    if (!card) return
    opened.current = null   // used up even with "Auto approve" off: switching it on later must not start this
    if (loadAutoApprove()) void approve(card.reply as ChatReply, card.id).catch((e) => toast.error(errorMessage(e, 'It could not be started.')))
  }, [threadId, lastId, approve])

  // A new chat is created on its first message, which is then sent once its thread is open.
  const pending = useRef<string | null>(first?.first ?? null)
  useEffect(() => {
    if (threadId && loaded && pending.current) {
      const text = pending.current
      pending.current = null
      void sendRun(text, first?.files)
    }
  }, [threadId, loaded, sendRun, first])

  const startChat = async (text: string, files?: string[]) => {
    const { chat: made } = await chatCreate(undefined, 'run')
    qc.invalidateQueries({ queryKey: ['chats'] })
    navigate(`/chat/${made.id}`, { replace: true, state: { first: text, files } })
  }

  return (
    <>
      {chatId ? <PageHeader title={title} /> : null}
      {elsewhere && (
        <p role="status" className="px-6 py-2 text-center text-xs text-[var(--text-meta)]">
          {elsewhere.name} is running in another chat.{' '}
          <button type="button" className="underline hover:text-[var(--text-primary)]" onClick={() => navigate(elsewhere.path)}>Open</button>
        </p>
      )}
      <div className="h-full">
        {plan ? (
          <Conversation
            key={threadId ?? 'new'}
            threadId={threadId ?? 'chat:__new__'}
            noEdit
            disabledReason="This is an older chat, kept for reading. Start a new chat to run or schedule workflows."
          />
        ) : (
          <Conversation
            key={threadId ?? 'new'}
            threadId={threadId ?? 'chat:__new__'}
            virtual={!threadId}
            onSend={threadId ? sendRun : startChat}
            noEdit
            readOnly={guideOpen}
            draft={draft}
            approval={{ auto, setAuto }}
            tail={chatId && lastKind === 'user_message' && !asking.has(chatId)
              ? <p role="status" className="text-xs text-[var(--text-meta)]">This message got no answer. Nothing was run. Send it again.</p>
              : null}
            centerWhenEmpty
            placeholder="What do you need done?"
            empty={
              <div className="flex flex-col items-center gap-3 text-center">
                <h2 className="text-[2rem] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">What do you need done?</h2>
                <p className="max-w-[32.5rem] text-[0.9375rem] text-[var(--text-secondary)]">
                  Ask in plain words. Conxa can run or schedule your workflows.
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
