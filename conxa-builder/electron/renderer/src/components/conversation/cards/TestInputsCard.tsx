import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { flowTestRun, getLifecycle } from '@/api/conversationApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CardShell } from '@/components/conversation/parts'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import { workflowIdOf, useAction, shortValue, plural, columnWords } from './testCardShared'

type InputSpec = { id: string; label: string; type: string; options: string[]; required: boolean; value: string | number | boolean; suspect?: boolean; columns?: string[]; secret?: boolean; file?: boolean }

/** Test inputs: fill them in the way a real request would, then run. Nothing is published by a test. */
export function TestInputsCard({ threadId, item }: CardProps) {
  const wf = workflowIdOf(threadId)
  const { busy, run } = useAction(threadId)
  const specs = (Array.isArray(item.inputs) ? item.inputs : []) as InputSpec[]
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(specs.map((s) => [s.id, String(s.value ?? '')])))
  const guard = item.guard !== false
  const showBrowser = item.show_browser !== false
  const aiSteps = Number(item.agent_step_count ?? 0)
  const [tried, setTried] = useState(false)
  // A one-line box drops line breaks without a word, so text with more than one line gets a box that keeps them.
  const [multiline, setMultiline] = useState<Record<string, boolean>>(() => Object.fromEntries(specs.map((s) => [s.id, String(s.value ?? '').includes('\n')])))
  const toLines = (id: string, box: HTMLInputElement, text: string) => {
    const cur = values[id] ?? ''
    const next = cur.slice(0, box.selectionStart ?? cur.length) + text.replace(/\r\n?/g, '\n') + cur.slice(box.selectionEnd ?? cur.length)
    setValues((v) => ({ ...v, [id]: next }))
    setMultiline((m) => ({ ...m, [id]: true }))
  }
  // A person should never have to type a full path: pick the file, or a folder to send every file in it.
  const browse = async (id: string, directory: boolean) => {
    const picked = await window.conxa.pickFile({ directory })
    if (picked?.[0]) setValues((v) => ({ ...v, [id]: picked[0] }))
  }
  const state = String(item.state)
  const missing = specs.filter((s) => s.required && !(values[s.id] ?? '').trim())
  // The backend refuses a test while a reply is still being written (it may suggest a change). Say so on the card instead
  // of a button that looks ready and a refusal that only flashes by (MD-02).
  const lifecycleQ = useQuery({ queryKey: ['lifecycle', wf], queryFn: () => getLifecycle(wf), retry: false })
  const notYet = lifecycleQ.data && !lifecycleQ.data.lifecycle.allowed_actions.includes('test') ? lifecycleQ.data.lifecycle.note : ''

  if (state !== 'open') {
    return (
      <div className="flex items-center gap-2.5 text-sm">
        <StatusGlyph kind={state === 'submitted' ? 'ok' : 'none'} />
        <span className="text-[var(--text-primary)]">Test inputs</span>
        <span className="text-[var(--text-meta)]">· {specs.map((s) => `${s.label}: ${s.secret && values[s.id] ? '••••••' : shortValue(values[s.id] ?? '') || '—'}`).join(' · ')}</span>
      </div>
    )
  }

  return (
    <CardShell
      title="Test inputs"
      meta={`from this workflow’s ${plural(specs.length, 'input')} · draft ${String(item.version ?? '')}`}
      footer={
        <>
          <Button
            variant="brand"
            size="sm"
            data-tour="test-run"
            disabled={busy || Boolean(notYet)}
            onClick={() => {
              if (!missing.length) return void run(() => flowTestRun(wf, String(item.card_id), values, guard, showBrowser, aiSteps > 0))
              setTried(true)
              document.getElementById(`ti-${missing[0].id}`)?.focus()   // brings the first empty box into view (T-UX-36)
            }}
          >
            Run test
          </Button>
          <span className="text-xs text-[var(--text-meta)]" role={notYet ? 'status' : undefined}>
            {notYet ? `Not yet: ${notYet}.` : Number(item.irreversible_count) > 0
              ? `Builds a fresh test copy first (a few seconds). This test can really do something that can’t be undone${guard ? ', and you’ll be asked before it happens.' : ' and will not ask first.'}`
              : 'Builds a fresh test copy first (a few seconds). Tests don’t publish anything.'}
          </span>
        </>
      }
    >
      <div className="space-y-3">
        {specs.length === 0 && <p className="text-[var(--text-meta)]">This workflow has no inputs to fill in.</p>}
        {specs.map((s) => {
          const bad = tried && s.required && !(values[s.id] ?? '').trim()
          return (
            <div key={s.id}>
              <label htmlFor={`ti-${s.id}`} className="text-sm text-[var(--text-primary)]">{s.label}</label>
              <span className="ml-2 text-xs text-[var(--text-meta)]">{s.columns ? 'Table' : s.file ? 'File' : s.type === 'date' ? 'Date' : s.options.length ? 'Choice' : s.secret ? 'Hidden' : 'Text'} · {s.required ? 'required' : 'optional'}</span>
              {s.columns ? (
                <>
                  <textarea
                    id={`ti-${s.id}`}
                    rows={4}
                    value={values[s.id] ?? ''}
                    placeholder={s.columns.map(columnWords).join(' | ')}
                    onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                    aria-invalid={bad}
                    className="mt-1 w-full rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand/55"
                  />
                  <p className="mt-1 text-xs text-[var(--text-meta)]">One row per line, with {s.columns.map(columnWords).join(' | ')} separated by |. The workflow repeats once per row.</p>
                </>
              ) : multiline[s.id] && !s.secret ? (
                <>
                  <textarea
                    id={`ti-${s.id}`}
                    rows={4}
                    autoFocus
                    value={values[s.id] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                    aria-invalid={bad}
                    className="mt-1 w-full rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand/55"
                  />
                  <p className="mt-1 text-xs text-[var(--text-meta)]">This has more than one line. The line breaks are kept and typed as they are.</p>
                </>
              ) : s.options.length > 0 ? (
                <select
                  id={`ti-${s.id}`}
                  value={values[s.id] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand/55"
                >
                  <option value="">—</option>
                  {s.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <Input
                  id={`ti-${s.id}`}
                  type={s.secret ? 'password' : 'text'}
                  autoComplete={s.secret ? 'off' : undefined}
                  value={values[s.id] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text')
                    if (s.secret || !/[\r\n]/.test(text)) return
                    e.preventDefault()
                    toLines(s.id, e.currentTarget, text)
                  }}
                  onKeyDown={(e) => {
                    // Shift+Enter starts a new line, as in the chat box.
                    if (s.secret || e.key !== 'Enter' || !e.shiftKey || e.nativeEvent.isComposing) return
                    e.preventDefault()
                    toLines(s.id, e.currentTarget, '\n')
                  }}
                  aria-invalid={bad}
                  className="mt-1 font-mono text-sm"
                />
              )}
              {s.file && (
                <>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => void browse(s.id, false)}>Choose file</Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => void browse(s.id, true)}>Choose folder</Button>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-meta)]">A folder uploads every file in it, where the page accepts many files.</p>
                </>
              )}
              {bad && <p className="mt-1 text-xs text-status-error">✕ Required — the workflow {s.file ? 'uploads this' : 'types this in'}.</p>}
              {s.suspect && <p className="mt-1 text-xs text-[var(--text-meta)]">The last test couldn’t find what this points to — check the value.</p>}
            </div>
          )
        })}

        {aiSteps > 0 && (
          <p className="text-xs text-[var(--text-meta)]">This workflow has {plural(aiSteps, 'part')} the AI agent does on its own. The test uses AI credits.</p>
        )}

      </div>
    </CardShell>
  )
}
