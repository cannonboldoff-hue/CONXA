import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Download, ExternalLink, FileText, FolderOpen, Globe, Loader2, Maximize2, Minimize2, PanelRightClose, Plus, RotateCw, X } from 'lucide-react'
import { flowFinishRecording, flowSignInCancel, flowSignInDone } from '@/api/conversationApi'
import { useFlowAction } from '@/components/conversation/cards/useFlowAction'
import { useNativeViewRegion } from '@/components/shell/useNativeViewRegion'
import { Button } from '@/components/ui/button'
import { useRunStore } from '@/store/runStore'
import { activeTab, useBrowserStore, type FlowControls, type PanelDownload, type PanelRun, type PanelTab } from '@/store/browserStore'
import { cn } from '@/lib/utils'
import { mod } from '@/lib/platform'
import { NEEDS_ACTION_HINT } from '@/lib/errorMessages'

type Phase = 'test' | 'ready' | 'signin' | 'recording' | 'paused'

function phaseOf(run: PanelRun, flow: FlowControls | null): Phase {
  if (run.kind === 'test') return 'test'
  // Until the site's first page is up every tab is still a blank marker page.
  if (run.tabs.every((t) => !t.url)) return 'ready'
  if (run.kind === 'signin') return 'signin'
  return flow?.state === 'paused' ? 'paused' : 'recording'
}

/** The conversation card carries every control. When the browser is widened the conversation is folded
 *  to a rail, so the one button a person still must be able to press lives in the tab row. */
function WidePrimary({ flow }: { flow: FlowControls }) {
  const { busy, run } = useFlowAction(flow.workflowId)
  const cls = 'mb-1 mr-1 h-7 shrink-0 self-end'
  if (flow.kind === 'signin') {
    return <Button variant="brand" size="sm" className={cls} disabled={busy} onClick={() => run(() => flowSignInDone(flow.workflowId, flow.cardId))}>Done signing in</Button>
  }
  return (
    <Button variant="brand" size="sm" className={cls} disabled={busy || !flow.count} title={!flow.count ? NEEDS_ACTION_HINT : undefined} onClick={() => run(() => flowFinishRecording(flow.workflowId, flow.cardId))}>
      Finish and save
    </Button>
  )
}

/** The ✕ of a Build chat sign-in: the same as the card's Cancel button. */
function SignInClose({ flow, className }: { flow: FlowControls; className: string }) {
  const { busy, run } = useFlowAction(flow.workflowId)
  return (
    <Button type="button" variant="ghost" size="icon-sm" className={className} disabled={busy} aria-label="Close and cancel sign-in" title="Close and cancel sign-in" onClick={() => run(() => flowSignInCancel(flow.workflowId, flow.cardId))}>
      <X className="size-4" />
    </Button>
  )
}

/** A tab's icon: the site's favicon, a spinner while it loads, a globe otherwise. */
function TabIcon({ tab }: { tab: PanelTab }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [tab.favicon])
  if (tab.loading) return <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--text-meta)] motion-reduce:animate-none" aria-hidden />
  if (tab.favicon && !broken) return <img src={tab.favicon} alt="" className="size-4 shrink-0" onError={() => setBroken(true)} draggable={false} />
  return <Globe className="size-3.5 shrink-0 text-[var(--text-meta)]" aria-hidden />
}

/** The top row, as in Claude's browser: every tab with its icon, title and close button, then + for a new
 *  tab; at the right, widen and close. Nothing else sits in the pane: the run's state and its controls live
 *  on the conversation's card. */
function TabStrip({ run, seen, wide, flow, myRun, signIn, onToggleWide, onClose }: {
  run: PanelRun
  /** A sign-in started from My applications: the runtime opens it as a plain run, so the page it belongs to says so. */
  signIn: boolean
  /** A workflow the person started from My workflows or Chat: only its Done button ends the browser. */
  myRun: boolean
  seen: Set<string>
  wide: boolean
  flow: FlowControls | null
  onToggleWide: () => void
  onClose: () => void
}) {
  // Closing a finished test frees the browser; closing anything else only hides it, and it keeps going.
  const frees = (run.kind === 'test' && run.finished && !myRun) || signIn
  const closeLabel = signIn ? 'Close and cancel sign-in' : myRun ? 'Hide browser — it stays as it is' : frees ? 'Close browser' : run.kind === 'test' ? 'Hide browser — a running test keeps going' : 'Hide browser — it keeps going'
  const iconBtn = 'text-[var(--text-meta)]'
  return (
    <div className="flex h-10 shrink-0 items-stretch bg-[#1f1f1f] pl-1.5 pr-1">
    <div className="flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto pt-1.5" role="tablist" aria-label="Browser tabs">
      {run.tabs.map((t) => (
        <div
          key={t.id}
          role="tab"
          aria-selected={t.active}
          tabIndex={0}
          title={t.url || t.label}
          onClick={() => window.conxa.panel.selectTab({ runId: run.runId, tabId: t.id })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') window.conxa.panel.selectTab({ runId: run.runId, tabId: t.id })
          }}
          // Middle-click closes a tab, as in a browser.
          onAuxClick={(e) => {
            if (e.button === 1) void window.conxa.panel.closeTab({ runId: run.runId, tabId: t.id })
          }}
          className={cn(
            'group flex h-full min-w-0 max-w-56 flex-1 basis-40 cursor-default select-none items-center gap-2 rounded-t-[8px] pl-2.5 pr-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-brand/55',
            t.active ? 'bg-[#262626] text-[var(--text-primary)]' : 'text-[var(--text-meta)] hover:bg-white/[0.05]',
          )}
        >
          <TabIcon tab={t} />
          <span className="min-w-0 flex-1 truncate">{t.label || 'New tab'}</span>
          {t.openedBy === 'site' && !seen.has(t.id) && (
            <span className="shrink-0 rounded-[4px] bg-[#d97757]/15 px-1 text-[0.625rem] font-medium text-[#d97757]">New</span>
          )}
          <button
            type="button"
            aria-label={`Close ${t.label || 'tab'}`}
            title={mod("Close tab (Ctrl+W)")}
            onClick={(e) => {
              e.stopPropagation()
              void window.conxa.panel.closeTab({ runId: run.runId, tabId: t.id })
            }}
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-full text-[var(--text-meta)] outline-none hover:bg-white/10 hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-brand/55',
              !t.active && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            )}
          >
            <X className="size-3" />
          </button>
        </div>
      ))}
      <button
        type="button"
        aria-label="New tab"
        title={mod("New tab (Ctrl+T)")}
        onClick={() => void window.conxa.panel.newTab({ runId: run.runId }).then(() => window.dispatchEvent(new Event('conxa:focus-address')))}
        className="mb-1 ml-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-[var(--text-meta)] outline-none hover:bg-white/10 hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-brand/55"
      >
        <Plus className="size-4" />
      </button>
    </div>
    <div className="flex shrink-0 items-center gap-0.5 pl-1">
      {wide && flow && <WidePrimary flow={flow} />}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={iconBtn}
        aria-label={wide ? 'Show the conversation' : 'Widen the browser'}
        title={wide ? 'Show the conversation' : 'Widen the browser'}
        onClick={onToggleWide}
      >
        {wide ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
      </Button>
      {run.kind === 'signin' && flow?.kind === 'signin' ? (
        <SignInClose flow={flow} className={iconBtn} />
      ) : (
        <Button type="button" variant="ghost" size="icon-sm" className={iconBtn} aria-label={closeLabel} title={closeLabel} onClick={onClose}>
          {frees ? <X className="size-4" /> : <PanelRightClose className="size-4" />}
        </Button>
      )}
    </div>
    </div>
  )
}

const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`)

function downloadStatus(d: PanelDownload): string {
  const size = d.totalBytes > 0 ? `${fmtBytes(d.receivedBytes)} of ${fmtBytes(d.totalBytes)}` : fmtBytes(d.receivedBytes)
  switch (d.state) {
    case 'progressing': return `Downloading… ${size}`
    case 'completed': return `${fmtBytes(d.receivedBytes)} • Done`
    case 'cancelled': return 'Cancelled'
    default: return 'Failed - interrupted'
  }
}

/** Chrome's Downloads popover: drops from the toolbar icon over the page. */
function DownloadsPopover({ run, onClose }: { run: PanelRun; onClose: () => void }) {
  const act = (id: string, action: 'cancel' | 'retry' | 'show' | 'open' | 'clear') => void window.conxa.panel.downloadAction({ runId: run.runId, id, action })
  const rows = [...run.downloads].reverse()
  const icon = 'flex size-7 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-brand/55'
  return (
    <div className="absolute right-2 top-1 z-10 w-80 max-w-[calc(100%-1rem)] rounded-[12px] bg-[#2b2b2b] p-2 shadow-xl ring-1 ring-white/10" role="dialog" aria-label="Downloads" onClick={(e) => e.stopPropagation()}>
      <ul className="max-h-72 overflow-y-auto">
        {rows.length === 0 && <li className="px-2 py-2 text-sm text-[var(--text-meta)]">No downloads yet.</li>}
        {rows.map((d) => {
          const pct = d.totalBytes > 0 ? Math.min(100, Math.round((d.receivedBytes / d.totalBytes) * 100)) : null
          const bad = d.state === 'cancelled' || d.state === 'interrupted'
          return (
            <li key={d.id} className="flex items-center gap-3 rounded-[8px] px-2 py-2 hover:bg-white/[0.05]">
              <FileText className="size-5 shrink-0 text-[var(--text-secondary)]" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-[var(--text-primary)]" title={d.filename}>{d.filename}</p>
                <p className={cn('truncate text-xs', bad ? 'text-status-warn' : 'text-[var(--text-meta)]')}>{downloadStatus(d)}</p>
                {d.state === 'progressing' && (
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100}>
                    <div className={cn('h-full bg-[#8ab4f8]', pct === null && 'w-1/3 animate-pulse motion-reduce:animate-none')} style={pct === null ? undefined : { width: `${pct}%` }} />
                  </div>
                )}
              </div>
              {d.state === 'progressing' && <button type="button" aria-label={`Cancel ${d.filename}`} title="Cancel" className={icon} onClick={() => act(d.id, 'cancel')}><X className="size-4" /></button>}
              {bad && <button type="button" aria-label={`Retry ${d.filename}`} title="Retry" className={icon} onClick={() => act(d.id, 'retry')}><RotateCw className="size-4" /></button>}
              {d.state === 'completed' && (
                <>
                  <button type="button" aria-label={`Open ${d.filename}`} title="Open" className={icon} onClick={() => act(d.id, 'open')}><ExternalLink className="size-4" /></button>
                  <button type="button" aria-label={`Show ${d.filename} in folder`} title="Show in folder" className={icon} onClick={() => act(d.id, 'show')}><FolderOpen className="size-4" /></button>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {rows.some((d) => d.state !== 'progressing') && (
        <div className="mt-1 flex justify-end border-t border-white/10 px-2 pt-1.5">
          <button type="button" className="text-xs text-[#8ab4f8] hover:underline" onClick={() => { act('', 'clear'); onClose() }}>Clear list</button>
        </div>
      )}
    </div>
  )
}

/** What the address bar shows at rest, as in Claude's browser: just the site ("github.com"). */
function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '') || url
  } catch {
    return url
  }
}

/** Back / forward / reload-or-stop and an address bar you can type a site or a search into. */
function Toolbar({ run, tab, dlOpen, onToggleDownloads }: { run: PanelRun; tab: PanelTab; dlOpen: boolean; onToggleDownloads: () => void }) {
  const active = run.downloads.filter((d) => d.state === 'progressing')
  const failed = run.downloads.some((d) => d.state === 'cancelled' || d.state === 'interrupted')
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null) // null = showing the page's own address
  const justFocused = useRef(false) // the click that focused the box must not drop the select-all on mouse-up
  const typed = useRef(false) // the person changed the text; an untouched draft follows the page
  const clearDraft = () => {
    typed.current = false
    setDraft(null)
  }
  const nav = (action: 'back' | 'forward' | 'reload' | 'stop') => window.conxa.panel.navigate({ runId: run.runId, tabId: tab.id, action })

  // Switching tabs drops what was half-typed, as in a browser.
  useEffect(clearDraft, [tab.id])

  // The page moved on (a redirect, or Next on a new workflow) while the bar held an untouched copy of the old address:
  // follow the page, never keep showing the old site (BUG-04).
  useEffect(() => {
    if (!typed.current) setDraft(null)
  }, [tab.url])

  // Ctrl+L / F6 inside the page, or the + button: put the cursor in the address bar.
  useEffect(() => {
    const focus = () => {
      input.current?.focus()
      input.current?.select()
    }
    const onWindow = () => focus()
    window.addEventListener('conxa:focus-address', onWindow)
    let off: (() => void) | undefined
    try {
      off = window.conxa.panel.onShortcut((msg) => {
        if (msg.runId === run.runId && msg.action === 'focus-address') focus()
      })
    } catch {
      /* an older preload: only the button focuses it */
    }
    return () => {
      window.removeEventListener('conxa:focus-address', onWindow)
      off?.()
    }
  }, [run.runId])

  const shown = draft ?? hostOf(tab.url) // the full address only while it is being edited

  return (
    <div className="flex h-10 shrink-0 items-center gap-0.5 bg-[#262626] px-1.5">
      <Button type="button" variant="ghost" size="icon-sm" className="text-[var(--text-meta)]" disabled={!tab.canGoBack} aria-label="Back" title="Back (Alt+Left)" onClick={() => nav('back')}><ArrowLeft className="size-4" /></Button>
      <Button type="button" variant="ghost" size="icon-sm" className="text-[var(--text-meta)]" disabled={!tab.canGoForward} aria-label="Forward" title="Forward (Alt+Right)" onClick={() => nav('forward')}><ArrowRight className="size-4" /></Button>
      {tab.loading ? (
        <Button type="button" variant="ghost" size="icon-sm" className="text-[var(--text-meta)]" aria-label="Stop loading" title="Stop" onClick={() => nav('stop')}><X className="size-4" /></Button>
      ) : (
        <Button type="button" variant="ghost" size="icon-sm" className="text-[var(--text-meta)]" aria-label="Reload" title={mod("Reload (Ctrl+R)")} onClick={() => nav('reload')}><RotateCw className="size-4" /></Button>
      )}
      <form
        className="ml-1 flex h-7 min-w-0 flex-1 items-center gap-2 rounded-full bg-[#1a1a1a] px-3 focus-within:ring-2 focus-within:ring-brand/55"
        onSubmit={(e) => {
          e.preventDefault()
          const v = (draft ?? '').trim()
          if (!v) return
          void window.conxa.panel.navigate({ runId: run.runId, tabId: tab.id, action: 'load', url: v })
          clearDraft()
          input.current?.blur()
        }}
      >
        <input
          ref={input}
          value={shown}
          placeholder="Search Google or type a URL"
          aria-label="Address and search bar"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            typed.current = true
            setDraft(e.target.value)
          }}
          onFocus={(e) => {
            const el = e.target
            justFocused.current = true
            if (draft === null) setDraft(tab.url)
            // The box swaps the site name for the full address on focus; select after that render, or typing is
            // appended to the old address ("https://old.site/" + "new.site/page").
            setTimeout(() => el.select(), 0)
          }}
          onMouseUp={(e) => {
            if (justFocused.current) e.preventDefault()
            justFocused.current = false
          }}
          onBlur={() => {
            if (!typed.current) setDraft(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              clearDraft()
              e.currentTarget.blur()
            }
          }}
          className={cn('min-w-0 flex-1 bg-transparent text-[0.8125rem] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-meta)]', draft === null && 'text-center')}
        />
        {run.downloads.length > 0 && (
          <button
            type="button"
            className={cn('relative -mr-2 flex size-6 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-brand/55', dlOpen && 'bg-[#3c4b66] text-[#8ab4f8]')}
            aria-label="Downloads"
            aria-expanded={dlOpen}
            title="Downloads"
            onClick={onToggleDownloads}
          >
            {active.length > 0 ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Download className="size-4" />}
            {active.length === 0 && (
              <span aria-hidden className={cn('absolute right-0.5 top-0.5 size-1.5 rounded-full', failed ? 'bg-status-warn' : 'bg-[#93b4e6]')} />
            )}
          </button>
        )}
      </form>
    </div>
  )
}

/**
 * Studio's embedded browser — a test run, a sign-in or a recording — built like Claude's: two thin rows (a tab
 * strip with + and widen / close, then back / forward / reload and an address bar that takes a site or a
 * search), the usual keys (browser_panel.js catches them inside the page) and a right-click menu. The page itself is a
 * native WebContentsView owned by the main process, drawn into the region below
 * (useNativeViewRegion). A native view floats above every element, so nothing is drawn over the
 * page, and the pane's height must change only when the person resizes it (the page's height follows
 * it): the run's state and controls live on the conversation's card, and only in widen mode does the
 * tab row carry the one button needed. Closing a finished test frees the browser; hiding never stops a run.
 */
export function BrowserPane({ width, wide, animating = false }: { width: number; wide: boolean; animating?: boolean }) {
  const run = useBrowserStore((s) => s.run)
  const storeFlow = useBrowserStore((s) => s.flow)
  const setFolded = useBrowserStore((s) => s.setFolded)
  const signIn = useBrowserStore((s) => s.owner === '/my-applications')
  const setWide = useBrowserStore((s) => s.setWide)
  const region = useRef<HTMLDivElement>(null)
  const tab = activeTab(run)
  // The Downloads popover floats over the page, so the native page steps aside for a still of itself.
  const [dlOpen, setDlOpen] = useState(false)
  const [still, setStill] = useState<string | null>(null)
  const myRun = useRunStore((s) => s.active !== null)
  // While the pane slides in the page is hidden, never resized per frame; it gets its bounds once at the end.
  const dialogOpen = useNativeViewRegion(region, run, tab, dlOpen || animating)
  const openDownloads = async () => {
    if (dlOpen || !run || !tab) return
    setStill(await window.conxa.panel.snapshot({ runId: run.runId, tabId: tab.id }))
    setDlOpen(true)
  }
  const closeDownloads = () => {
    setDlOpen(false)
    setStill(null)
  }
  const dlCount = run?.downloads.length ?? 0
  // No auto-open: the still would freeze the page the person is working in. The icon says a download
  // exists; they open it. It also closes whenever the page underneath changes (the main process
  // re-shows the native view on a tab switch, which would land on top of the still).
  useEffect(() => {
    if (dlCount === 0) closeDownloads()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dlCount])
  useEffect(() => {
    closeDownloads()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab?.id, tab?.url])
  useEffect(() => {
    if (!dlOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeDownloads()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dlOpen])
  // Site-opened tabs the person hasn't looked at yet.
  const [seen, setSeen] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (tab && !seen.has(tab.id)) setSeen((s) => new Set(s).add(tab.id))
  }, [tab, seen])

  if (!run || !tab) return null
  const flow = storeFlow?.runId === run.runId ? storeFlow : null
  const phase = phaseOf(run, flow)

  return (
    <>
      <section
        data-tour={run.kind === 'test' ? 'run-browser' : undefined}
        aria-label={run.kind === 'test' && myRun ? 'Run browser' : run.kind === 'test' ? 'Test browser' : run.kind === 'signin' ? 'Sign-in browser' : 'Recording browser'}
        className={cn('flex min-h-0 flex-col bg-[#262626]', wide ? 'min-w-0 flex-1' : 'shrink-0')}
        style={{ width: wide ? undefined : width }}
        // The same browser keys browser_panel.js catches inside the page, for when the keyboard is in
        // the browser's own bar (the address field, a tab) rather than the page.
        onKeyDown={(e) => {
          if (!(e.ctrlKey || e.metaKey) || e.altKey) return
          const k = e.key.toLowerCase()
          if (k === 't' && !e.shiftKey) {
            e.preventDefault()
            void window.conxa.panel.newTab({ runId: run.runId }).then(() => window.dispatchEvent(new Event('conxa:focus-address')))
          } else if (k === 'w') {
            e.preventDefault()
            void window.conxa.panel.closeTab({ runId: run.runId, tabId: tab.id })
          } else if (k === 'l') {
            e.preventDefault()
            window.dispatchEvent(new Event('conxa:focus-address'))
          }
        }}
      >
        <TabStrip
          run={run}
          seen={seen}
          wide={wide}
          flow={flow}
          myRun={myRun && run.kind === 'test'}
          signIn={signIn && run.kind === 'test'}
          onToggleWide={() => setWide(!wide)}
          onClose={() => ((run.kind === 'test' && signIn) || (run.kind === 'test' && run.finished && !(myRun)) ? void window.conxa.panel.closeRun({ runId: run.runId }) : setFolded(true))}
        />
        <Toolbar run={run} tab={tab} dlOpen={dlOpen} onToggleDownloads={() => (dlOpen ? closeDownloads() : void openDownloads())} />

        {/* The native view is drawn into this region. */}
        <div ref={region} data-tour={run.kind === 'signin' ? 'signin-region' : undefined} className="relative min-h-0 flex-1 bg-[#1a1a1a]" onClick={dlOpen ? closeDownloads : undefined}>
          {dlOpen && still && <img src={still} alt="" draggable={false} className="absolute inset-0 size-full object-cover object-top" />}
          {dlOpen && <DownloadsPopover run={run} onClose={closeDownloads} />}
          {animating ? null : dialogOpen && !dlOpen ? (
            <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-[var(--text-meta)]">Browser hidden while this dialog is open</p>
          ) : phase === 'ready' ? (
            <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-[var(--text-meta)]">Opening {run.kind === 'signin' ? 'the sign-in page' : 'the site'}…</p>
          ) : null}
        </div>
      </section>
    </>
  )
}
