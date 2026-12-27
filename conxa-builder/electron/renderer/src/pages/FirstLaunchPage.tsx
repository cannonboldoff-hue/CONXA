import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, LogIn, Play, Plus } from 'lucide-react'
import { accessMe } from '@/api/accessApi'
import { allowedModes } from '@/lib/shellMode'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'
import { cmd } from '@/lib/ipc'
import { useTourStore } from '@/store/tourStore'
import type { StatusKind } from '@/lib/status'

type DepsStatus = {
  chromium: boolean
  runtime: boolean
  app: boolean
  all_ready: boolean
  versions?: Record<string, string | null | undefined>
}

const STEPS = [
  { n: 1, title: 'Record it once', body: 'Do the task like you normally would.' },
  { n: 2, title: 'Answer a few questions', body: 'What changes each time, and where a person must say yes.' },
  { n: 3, title: 'Test, then approve', body: 'Watch it run. Your admin releases it to your team.' },
]

const RUN_CARDS = [
  { Icon: LogIn, title: 'Sign in to your apps', to: '/my-applications' },
  { Icon: Play, title: 'Run it', to: '/chat' },
  { Icon: CalendarClock, title: 'Schedule it', to: '/schedule' },
]

/** Staff who only run: three pictures, each opening its place, and a short practice in Chat. Shown until answered. */
function RunWelcome() {
  const seeIntro = useTourStore((s) => s.seeIntro)
  const setPicking = useTourStore((s) => s.setPicking)
  const navigate = useNavigate()
  const go = (to: string) => { seeIntro(); navigate(to) }
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-10">
      <div className="flex w-full max-w-[640px] flex-col gap-7">
        <h1 className="text-2xl font-semibold leading-tight text-[var(--text-primary)]">Your tasks, done the same way every time</h1>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {RUN_CARDS.map(({ Icon, title, to }) => (
            <button
              key={to}
              type="button"
              onClick={() => go(to)}
              className="flex flex-col items-center gap-3 rounded-[10px] border border-white/8 px-3 py-7 text-sm font-medium text-[var(--text-primary)] outline-none hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-brand/55"
            >
              <Icon aria-hidden className="size-9 text-brand" />
              {title}
            </button>
          ))}
        </div>
        <p className="text-[0.9375rem] text-[var(--text-secondary)]">Would you like a short tour?</p>
        <div className="flex gap-2.5">
          <Button variant="brand" onClick={() => { go('/chat'); setPicking(true) }}>Yes, show me</Button>
          <Button variant="ghost" onClick={() => go('/chat')}>No, thanks</Button>
        </div>
      </div>
    </div>
  )
}

function CheckRow({ kind, title, hint, trailing }: { kind: StatusKind; title: string; hint?: string; trailing?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 text-[0.8125rem]">
      <StatusGlyph kind={kind} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{title}</span>
        {hint && <span className="text-xs text-[var(--text-secondary)]">{hint}</span>}
      </span>
      {trailing}
    </div>
  )
}

/** `/welcome`: run-only staff get the three cards, people who build get the how-to-start screen. */
export function FirstLaunchPage() {
  const me = useQuery({ queryKey: ['access-me'], queryFn: accessMe, retry: false, staleTime: 60_000 }).data
  return allowedModes(me).includes('builder') ? <BuildWelcome /> : <RunWelcome />
}

/**
 * What a brand-new workspace sees instead of an empty list: what the three-step flow is, how to start,
 * and — honestly — whether this computer is ready (signed in, recording browser, test runner). A failing
 * check says what it needs and offers the fix; it never blocks the page.
 */
function BuildWelcome() {
  const { identity } = useAuth()
  const qc = useQueryClient()
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState('')
  const deps = useQuery({ queryKey: ['deps-status'], queryFn: () => cmd<DepsStatus>('deps_status'), retry: false })
  const d = deps.data
  const tourMode = useTourStore((s) => s.mode)
  const setTourMode = useTourStore((s) => s.setMode)
  const navigate = useNavigate()

  const install = async () => {
    setInstalling(true)
    setInstallError('')
    try {
      await cmd('deps_apply')
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : 'The install did not finish.')
    } finally {
      setInstalling(false)
      void qc.invalidateQueries({ queryKey: ['deps-status'] })
    }
  }

  // Asked once, on a new computer or after an update. "No" goes home; with nothing built yet, home is the page below.
  if (tourMode === null) {
    return (
      <div className="flex h-full items-center justify-center overflow-y-auto p-10">
        <div className="flex w-full max-w-[560px] flex-col gap-6">
          <h1 className="text-2xl font-semibold leading-tight text-[var(--text-primary)]">Welcome to Conxa</h1>
          <p className="text-[0.9375rem] leading-relaxed text-[var(--text-secondary)]">
            Would you like a short tour? It shows you how to teach Conxa a job, on a practice website.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <Button variant="brand" onClick={() => setTourMode('beginner')}>Yes, show me</Button>
            <Button variant="outline" onClick={() => { setTourMode('experienced'); navigate('/') }}>No, thanks</Button>
          </div>
        </div>
      </div>
    )
  }

  const runtimeVersion = d?.versions?.['conxa-runtime'] ?? d?.versions?.['conxa-app']
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-10">
      <div className="flex w-full max-w-[640px] flex-col gap-7">
        <div className="space-y-2.5">
          <h1 className="text-2xl font-semibold leading-tight text-[var(--text-primary)]">Teach Conxa your first workflow</h1>
          <p className="text-[0.9375rem] leading-relaxed text-[var(--text-secondary)]">
            Show it once. It runs on your computer, the same way, every time.
          </p>
        </div>

        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {STEPS.map((s) => (
            <li key={s.n} className="flex flex-col gap-1.5 rounded-[10px] border border-white/8 p-3.5">
              <span className="text-xs text-[var(--text-meta)]">{s.n}</span>
              <span className="text-sm font-medium text-[var(--text-primary)]">{s.title}</span>
              <span className="text-[0.8125rem] leading-snug text-[var(--text-secondary)]">{s.body}</span>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button asChild variant="brand">
            <Link to="/new"><Plus className="size-4" />New workflow</Link>
          </Button>
        </div>

        <section aria-label="This computer" className="space-y-2.5 border-t border-white/8 pt-4">
          <h2 className="text-xs font-medium text-[var(--text-meta)]">This computer</h2>
          <div className="space-y-2">
            <CheckRow
              kind={identity ? 'ok' : 'warn'}
              title={identity ? 'Signed in to Conxa Cloud' : 'Not signed in to Conxa Cloud'}
              trailing={identity?.org_name ? <span className="text-[var(--text-meta)]">{identity.org_name}</span> : undefined}
            />
            {d && d.chromium ? (
              <CheckRow kind="ok" title="Recording browser installed" trailing={<span className="text-[var(--text-meta)]">Chromium</span>} />
            ) : d ? (
              <CheckRow
                kind="warn"
                title="Recording browser not installed"
                hint={installError || 'Needed before you can record. About 150 MB, one time.'}
                trailing={<Button type="button" variant="outline" size="sm" disabled={installing} onClick={() => void install()}>{installing ? 'Installing…' : 'Install now'}</Button>}
              />
            ) : (
              <CheckRow kind="none" title={deps.isError ? 'Couldn’t check the recording browser' : 'Checking the recording browser…'} />
            )}
            {d && d.runtime && d.app ? (
              <CheckRow kind="ok" title="Local test runner ready" trailing={runtimeVersion ? <span className="text-[var(--text-meta)]">{runtimeVersion}</span> : undefined} />
            ) : d ? (
              <CheckRow
                kind="warn"
                title="Local test runner not installed"
                hint={installError || 'Needed before you can test a workflow.'}
                trailing={<Button type="button" variant="outline" size="sm" disabled={installing} onClick={() => void install()}>{installing ? 'Installing…' : 'Install now'}</Button>}
              />
            ) : null}
          </div>
        </section>
      </div>
    </div>
  )
}
