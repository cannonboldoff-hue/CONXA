import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Folder, Paperclip, ShieldCheck, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AssistantMessage, ConversationDivider, EventRow, QuestionDock, ThreadSkeleton, UserMessage } from '@/components/conversation/parts'
import { cardComponent } from '@/components/conversation/cards'
import { RunReply } from '@/components/conversation/RunReply'
import { SavedFile, splitSavedFiles } from '@/components/myWorkflows/SavedFile'
import { OutputsView } from '@/components/myWorkflows/RunOutputs'
import { ReportProblemButton } from '@/components/myWorkflows/ReportProblemButton'
import { useRunInChat } from '@/pages/MyWorkflowsPage'
import type { ChatReply, ReportedRun, RunOutput } from '@/api/myWorkflowsApi'
import { selectThread, useThreadStore } from '@/store/threadStore'
import { editableMessageId, visibleItems, type ThreadItem } from '@/lib/thread'
import { selectAttached, setAttached, useAttachStore } from '@/store/attachStore'
import { useConnectionStore } from '@/store/connectionStore'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import type { RunLine } from '@/lib/runLog'
import { cn } from '@/lib/utils'

function ItemView({ threadId, item, onEdit }: { threadId: string; item: ThreadItem; onEdit?: (text: string) => void }) {
  switch (item.kind) {
    case 'user_message':
      return <UserMessage text={String(item.text ?? '')} ts={item.ts} onEdit={onEdit} />
    case 'new_conversation':
      return <ConversationDivider ts={item.ts} />
    case 'assistant_message':
      if (item.reply) return <RunReply itemId={item.id} reply={item.reply as ChatReply} ts={item.ts} />
      if (item.failed) return <FailedRunNote text={String(item.text ?? '')} run={item.failed as ReportedRun} steps={item.steps as RunLine[] | undefined} chatId={threadId.replace(/^chat:/, '')} ts={item.ts} />
      return <SavedFilesNote text={String(item.text ?? '')} outputs={item.outputs as RunOutput[] | undefined} ts={item.ts} ran={Boolean(item.for)} steps={item.steps as RunLine[] | undefined} />
    case 'event':
      return <EventRow item={item} />
    case 'card': {
      const Card = cardComponent(item.card_type)
      return <Card threadId={threadId} item={item} />
    }
    default:
      return null
  }
}

/** The steps of a run that has ended, kept under its line in the chat. */
function RunSteps({ steps }: { steps?: RunLine[] }) {
  if (!steps?.length) return null
  return (
    <ol aria-label="Steps" className="ml-9 space-y-1">
      {steps.map((l) => (
        <li key={l.key} className="flex items-start gap-2.5">
          <span className="mt-[3px]"><StatusGlyph kind={l.state === 'done' ? 'ok' : l.state === 'failed' ? 'fail' : l.state === 'needs_you' ? 'warn' : 'none'} /></span>
          <span className={l.state === 'failed' ? 'text-status-error' : 'text-[var(--text-primary)]'}>{l.text}</span>
        </li>
      ))}
    </ol>
  )
}

function FailedRunNote({ text, run, chatId, ts, steps }: { text: string; run: ReportedRun; chatId: string; ts?: string; steps?: RunLine[] }) {
  const again = useRunInChat()
  return (
    <div className="space-y-1.5">
      <AssistantMessage text={text} ts={ts} />
      <RunSteps steps={steps} />
      <div className="ml-9 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={again.isPending} onClick={() => again.mutate({ ...run, inputs_used: run.inputs, chat_id: chatId },
          { onSuccess: (r) => void useThreadStore.getState().load(`chat:${r.chat_id}`) })}>Run again</Button>
        <ReportProblemButton run={run} />
      </div>
    </div>
  )
}

/** A message that may hold what a run read (as a table) and "Saved file:" lines: names in the text, a Show in folder button each. */
function SavedFilesNote({ text, outputs, ts, ran, steps }: { text: string; outputs?: RunOutput[]; ts?: string; ran?: boolean; steps?: RunLine[] }) {
  const { text: shown, paths } = splitSavedFiles(text)
  return (
    <div className="space-y-1.5" data-tour={ran ? 'chat-done' : undefined}>
      <AssistantMessage text={shown} ts={ts} />
      <RunSteps steps={steps} />
      {outputs && <div className="ml-9"><OutputsView outputs={outputs} /></div>}
      {paths.map((p) => <div key={p} className="ml-9"><SavedFile path={p} label={false} /></div>)}
    </div>
  )
}

type Approval = { auto: boolean; setAuto: (on: boolean) => void }

/** The composer: Enter sends, Shift+Enter is a new line, Stop replaces Send while a turn runs. */
function Composer({
  threadId,
  placeholder,
  note,
  disabledReason,
  hero,
  prefill,
  onSend,
  approval,
}: {
  approval?: Approval
  threadId: string
  placeholder: string
  note?: ReactNode
  disabledReason?: string
  /** The larger, centred composer of an empty thread; its note sits beneath the box. */
  hero?: boolean
  /** Text to drop into the box (e.g. a starter idea); a new object each time it should apply. */
  prefill?: { text: string } | null
  onSend: (text: string, files?: string[]) => void | Promise<void>
}) {
  const { files, folder } = useAttachStore(selectAttached(threadId))
  const t = useThreadStore(selectThread(threadId))
  const cancel = useThreadStore((s) => s.cancel)
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const busy = t.turnId != null

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  useEffect(() => {
    if (!prefill) return
    setText(prefill.text)
    const el = ref.current
    if (el) {
      el.focus()
      el.setSelectionRange(prefill.text.length, prefill.text.length)
    }
  }, [prefill])

  const submit = () => {
    const v = text.trim()
    if (!v || disabledReason) return
    setText('')
    setAttached(threadId, [])
    void onSend(v, files.length ? files : undefined)
  }

  const attach = async () => {
    const picked = await window.conxa.pickFile({ multiple: true })
    if (!picked) return
    const have = selectAttached(threadId)(useAttachStore.getState())   // a reply may have put files back while the picker was open
    setAttached(threadId, [...new Set([...have.files.filter((f) => f !== have.folder), ...picked])])
  }

  // A folder goes on its own: each file in it becomes one run.
  const attachFolder = async () => {
    const picked = await window.conxa.pickFile({ directory: true })
    if (picked?.[0]) setAttached(threadId, [picked[0]], picked[0])
  }

  return (
    <div className={cn('mx-auto w-full max-w-[44rem]', hero ? 'px-0' : 'px-4 pb-4 pt-2')}>
      {t.error && !busy && <p className="mb-2 text-xs text-status-error">✕ {t.error}</p>}
      {t.queued && <p className="mb-2 text-xs text-[var(--text-meta)]">Waiting for the previous reply to finish…</p>}
      <div
        className={cn(
          'rounded-[14px] border border-[var(--border-default)] p-2.5 transition-[border-color,box-shadow] focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand/20',
          hero ? 'bg-[var(--bg-surface)]' : 'bg-[var(--bg-raised)]',
        )}
      >
        <textarea
          ref={ref}
          value={text}
          rows={hero ? 3 : 1}
          disabled={Boolean(disabledReason)}
          aria-label="Message"
          placeholder={disabledReason ?? placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          className={cn(
            'block max-h-[180px] w-full resize-none bg-transparent text-[0.9375rem] leading-[1.6] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-meta)]',
            hero ? 'min-h-[84px] px-2 pb-1 pt-1.5' : 'px-1.5 py-1',
          )}
        />
        {files.length > 0 && (
          <ul aria-label="Attached files" className="flex flex-wrap gap-1.5 px-1 pb-1">
            {/* A long list is one chip: twenty names would push the box off the screen. */}
            {(files.length > 3 ? [`${files.length} files`] : files).map((f) => (
              <li key={f} title={f} className="flex items-center gap-1 rounded-[8px] border border-[var(--border-default)] px-2 py-0.5 text-xs text-[var(--text-secondary)]">
                <span className="max-w-[14rem] truncate">{f.split(/[\\/]/).pop()}</span>
                <button type="button" aria-label="Remove" onClick={() => setAttached(threadId, files.length > 3 ? [] : files.filter((x) => x !== f), folder)}>
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-1 flex items-center gap-2">
          {approval && (
            <>
              <Button type="button" variant="ghost" size="icon-sm" disabled={Boolean(disabledReason)} onClick={attach} aria-label="Attach files or images" title="Attach files or images">
                <Paperclip className="size-4" />
              </Button>
              <Button type="button" variant="ghost" size="icon-sm" disabled={Boolean(disabledReason)} onClick={attachFolder} aria-label="Attach a folder" title="Attach a folder: the workflow runs once for each file in it">
                <Folder className="size-4" />
              </Button>
              <div role="group" aria-label="Approval" className="flex shrink-0 rounded-[8px] border border-[var(--border-default)] p-0.5 text-xs">
                {([[false, 'Ask for approval', 'You press Run now to start, and press before a file is read.'], [true, 'Auto approve', 'Reads attached files and runs without asking. A step that cannot be undone, a password in your message or an attached spreadsheet still waits for you.']] as const).map(([on, label, about]) => (
                  <button
                    key={label}
                    type="button"
                    title={about}
                    aria-pressed={approval.auto === on}
                    onClick={() => approval.setAuto(on)}
                    className={cn('rounded-[6px] px-2 py-0.5', approval.auto === on ? 'bg-white/[0.1] text-[var(--text-primary)]' : 'text-[var(--text-meta)]')}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
          <span className="min-w-0 flex-1 truncate text-xs text-[var(--text-meta)]">{hero ? null : note}</span>
          {busy ? (
            <Button type="button" variant="outline" size="sm" onClick={() => cancel(threadId)} aria-label="Stop the reply">
              <Square className="size-3" /> Stop
            </Button>
          ) : (
            <Button type="button" variant="brand" size="icon-sm" data-tour="chat-send" disabled={!text.trim() || Boolean(disabledReason)} onClick={submit} aria-label="Send">
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </div>
      {hero && note && (
        <p className="mt-2.5 flex items-center justify-center gap-1.5 text-center text-xs text-[var(--text-meta)]">
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
          <span>{note}</span>
        </p>
      )}
    </div>
  )
}

/**
 * One continuous thread: messages, event rows and stateful cards, a composer at the bottom.
 * History loads newest-first behind skeletons; older items load on demand. Cards only ever
 * show what the backend has already done — they re-render when it appends a new revision.
 */
export function Conversation({
  threadId,
  empty,
  placeholder = 'Message Conxa',
  composerNote,
  disabledReason,
  anchor,
  virtual,
  tail,
  centerWhenEmpty,
  emptyBelow,
  onSend,
  noEdit,
  approval,
  draft,
  readOnly,
}: {
  /** Nothing can be typed: an older version of a workflow's chat, or a guided conversation waiting for an answer. */
  readOnly?: boolean
  /** Text put into the box for the person (the guide). */
  draft?: string
  /** A run chat: shows the attach button and the approval switch. */
  approval?: Approval
  threadId: string
  empty?: ReactNode
  /** While the thread is empty, centre `empty` and a larger composer instead of pinning it to the bottom. */
  centerWhenEmpty?: boolean
  /** Shown under the centred composer; `fill` drops text into it. */
  emptyBelow?: (fill: (text: string) => void) => ReactNode
  placeholder?: string
  composerNote?: ReactNode
  disabledReason?: string
  anchor?: string
  /** A thread that doesn't exist yet (a brand-new chat): nothing to load, `onSend` creates it. */
  virtual?: boolean
  /** Rendered after the last item — e.g. the next step the lifecycle is waiting on. */
  tail?: ReactNode
  /** Replace the default send (e.g. a chat that must create its thread first). */
  onSend?: (text: string, files?: string[]) => void | Promise<void>
  /** No "Edit and resend" (a run chat's messages are not planning turns). */
  noEdit?: boolean
}) {
  const t = useThreadStore(selectThread(threadId))
  const offline = useConnectionStore((c) => c.cloud === 'offline')
  const load = useThreadStore((s) => s.load)
  const loadOlder = useThreadStore((s) => s.loadOlder)
  const send = useThreadStore((s) => s.send)
  const scroller = useRef<HTMLDivElement>(null)
  const [dock, setDock] = useState<HTMLDivElement | null>(null)
  const [pinned, setPinned] = useState(true)
  const pinnedRef = useRef(true)
  pinnedRef.current = pinned

  useEffect(() => {
    if (!virtual) void load(threadId)
  }, [threadId, load, virtual])

  const items = useMemo(() => visibleItems(t.items), [t.items])
  const hasItems = items.length > 0
  // A question nobody has answered is pinned above the composer, outside the scroll area, so it can never
  // scroll out of view or sit in older history. Its place in the history is a one-line pointer.
  const liveQuestion = useMemo(
    () => [...items].reverse().find((i) => i.kind === 'card' && i.card_type === 'clarify_question' && i.state === 'open'),
    [items],
  )

  // "Edit" only on the person's last message, only while nothing but a reply followed it, never mid-reply.
  const editableId = useMemo(() => (t.turnId || noEdit ? null : editableMessageId(t.items)), [t.items, t.turnId, noEdit])

  const toBottom = useCallback(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  // Follow new content only while the person is at the bottom; otherwise offer "Jump to latest".
  useLayoutEffect(() => {
    if (pinned) toBottom()
  }, [items.length, t.streaming?.text, pinned, toBottom])

  // A card that grows in place (a failure's details, a revised card) adds height without adding an item.
  useEffect(() => {
    const el = scroller.current?.firstElementChild
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (pinnedRef.current) toBottom()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [toBottom, hasItems])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 80)
    if (el.scrollTop < 40 && t.hasMore) void loadOlder(threadId)
  }

  const [prefill, setPrefill] = useState<{ text: string } | null>(null)
  useEffect(() => { if (draft) setPrefill({ text: draft }) }, [draft])
  const ready = t.loaded || Boolean(virtual)
  const showEmpty = ready && items.length === 0 && !t.streaming
  const composerProps = {
    threadId,
    placeholder,
    note: composerNote,
    // The Chat tab brings its own onSend, which is answered on this computer.
    disabledReason: disabledReason ?? (offline && !onSend ? 'You’re offline — replies need Conxa Cloud. Try again when the connection is back.' : undefined),
    onSend: onSend ?? ((text: string) => send(threadId, text, anchor)),
    approval,
    prefill,
  }

  if (centerWhenEmpty && showEmpty && !t.turnId) {
    return (
      <div className="h-full min-h-0 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[47.5rem] flex-col gap-9 px-6 pb-12 pt-[12vh]">
          {empty}
          <Composer {...composerProps} hero />
          {emptyBelow?.((text) => setPrefill({ text }))}
        </div>
      </div>
    )
  }

  return (
    <QuestionDock.Provider value={dock}>
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto" role="log" aria-live="polite" aria-label="Conversation">
        <div className="mx-auto w-full max-w-[44rem] space-y-5 px-4 py-6">
          {t.hasMore && (
            <button
              type="button"
              onClick={() => loadOlder(threadId)}
              className="mx-auto block rounded-[8px] px-3 py-1 text-xs text-[var(--text-meta)] hover:bg-white/[0.04] hover:text-[var(--text-primary)]"
            >
              {t.loadingOlder ? 'Loading earlier…' : 'Earlier · load more'}
            </button>
          )}
          {!ready && <ThreadSkeleton />}
          {showEmpty && (empty ?? <p className="text-sm text-[var(--text-meta)]">Nothing here yet.</p>)}
          {items.map((item) =>
            item === liveQuestion ? (
              <p key={item.card_id ?? item.id} className="text-xs text-[var(--text-meta)]">
                {String(item.title ?? 'A question')} — waiting for your answer below
              </p>
            ) : (
              <ItemView
                key={item.card_id ?? item.id}
                threadId={threadId}
                item={item}
                onEdit={item.id === editableId && !composerProps.disabledReason ? (text) => send(threadId, text, anchor, item.id) : undefined}
              />
            ),
          )}
          {tail}
          {t.streaming && <AssistantMessage text={t.streaming.text} streaming />}
          {t.turnId && !t.streaming && <AssistantMessage text="" streaming />}
        </div>
        {!pinned && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn('sticky bottom-3 left-1/2 z-10 -translate-x-1/2 bg-[var(--bg-raised)]')}
            onClick={() => {
              toBottom()
              setPinned(true)
            }}
          >
            <ArrowDown className="size-3.5" /> Jump to latest
          </Button>
        )}
      </div>
      {/* Every waiting question sits here: a build question below, and a run's question through `Docked`. */}
      <div ref={setDock} className="mx-auto max-h-[60vh] w-full max-w-[44rem] shrink-0 overflow-y-auto px-4 pt-2 empty:hidden [&_footer]:sticky [&_footer]:bottom-0 [&_footer]:bg-[var(--bg-surface)] [&_footer]:py-2" aria-label="Question waiting for your answer">
        {liveQuestion && <ItemView key={liveQuestion.card_id ?? liveQuestion.id} threadId={threadId} item={liveQuestion} />}
      </div>
      {!readOnly && <Composer {...composerProps} />}
    </div>
    </QuestionDock.Provider>
  )
}
