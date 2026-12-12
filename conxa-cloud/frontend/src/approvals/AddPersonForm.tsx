'use client'

import { useEffect, useReducer, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import { addPerson, fetchPeopleV2, removePerson, type PersonV2 } from '@/api/adminApi'
import { fetchGroups } from '@/api/workflowsApi'
import { AccessSelect } from '@/components/admin/AccessSelect'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { Stepper } from '@/components/admin/Stepper'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useMe } from '@/settings/useMe'
import { ApiError, errorMessage } from '@/lib/apiBase'
import { queryKeys } from '@/lib/queryKeys'
import { canSubmit, confirmSentence, withBuildInRun } from '@/approvals/accessRules'

const DRAFT = 'conxa-add-person-draft'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const LABELS = ['Who', 'What they can do', 'Check and confirm']

type State = {
  step: 1 | 2 | 3 | 'done'
  first: string
  last: string
  email: string
  run: string[]
  build: string[]
  admin: boolean
  errors: Record<string, string>
  result?: PersonV2 & { invite_sent: boolean }
}
type Action =
  | { type: 'set'; patch: Partial<State> }
  | { type: 'reset' }

const empty: State = { step: 1, first: '', last: '', email: '', run: [], build: [], admin: false, errors: {} }
const reducer = (s: State, a: Action): State => (a.type === 'reset' ? empty : { ...s, ...a.patch })

function loadDraft(): State {
  try {
    const raw = sessionStorage.getItem(DRAFT)
    return raw ? { ...empty, ...JSON.parse(raw), step: 1, errors: {}, result: undefined } : empty
  } catch {
    return empty
  }
}

export function AddPersonForm() {
  const qc = useQueryClient()
  const { me } = useMe()
  const [s, dispatch] = useReducer(reducer, empty)
  const [ready, setReady] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [undoOpen, setUndoOpen] = useState(false)
  const headRef = useRef<HTMLDivElement>(null)
  const set = (patch: Partial<State>) => dispatch({ type: 'set', patch })

  // Restore a draft after load (sessionStorage is not there on the server).
  useEffect(() => {
    const d = loadDraft()
    if (d !== empty) set({ first: d.first, last: d.last, email: d.email, run: d.run, build: d.build })
    setReady(true)
  }, [])
  useEffect(() => {
    if (!ready || s.step === 'done') return
    const dirty = s.first || s.last || s.email || s.run.length || s.build.length
    if (dirty) sessionStorage.setItem(DRAFT, JSON.stringify({ first: s.first, last: s.last, email: s.email, run: s.run, build: s.build }))
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [ready, s])

  const people = useQuery({ queryKey: ['people'], queryFn: () => fetchPeopleV2(), retry: false })
  const groupsQ = useQuery({ queryKey: queryKeys.groups, queryFn: fetchGroups })
  const groups = (groupsQ.data?.groups ?? [])
    .filter((g) => g.status !== 'deleted' && g.status !== 'rejected' && g.status !== 'pending')
    .map((g) => ({ group_id: g.group_id, name: g.group_name }))
  const names = Object.fromEntries(groups.map((g) => [g.group_id, g.name]))
  const existing = people.data?.people.find((p) => p.email.toLowerCase() === s.email.trim().toLowerCase())

  const sentence = s.admin
    ? `Invite ${s.first.trim()} ${s.last.trim()} (${s.email.trim()}) as an admin of ${me?.workspace.name ?? 'your company'}. They can do everything you can: release workflows, add and remove people, choose the AI and manage billing. This is recorded in the audit log.`
    : confirmSentence({ first: s.first.trim(), last: s.last.trim(), email: s.email.trim(), run: s.run, build: s.build, names })

  const add = useMutation({
    mutationFn: () =>
      addPerson({
        email: s.email.trim(),
        first_name: s.first.trim(),
        last_name: s.last.trim(),
        run_groups: s.admin ? [] : withBuildInRun(s.run, s.build),
        build_groups: s.admin ? [] : s.build,
        confirm_text: sentence,
        admin: s.admin,
      }),
    onSuccess: (r) => {
      sessionStorage.removeItem(DRAFT)
      setServerError(null)
      set({ step: 'done', result: r })
      qc.invalidateQueries({ queryKey: ['people'] })
    },
    onError: (e) => {
      const code = e instanceof ApiError ? e.code : undefined
      if (code === 'email_is_admin')
        set({ step: 1, errors: { email: 'This email already runs its own Conxa company. Ask them to use a different email, or invite another address.' } })
      else if (code === 'email_exists') set({ step: 1, errors: { email: 'This person already has access. Find them in the list on the right.' } })
      else if (code === 'email_is_employee') set({ step: 1, errors: { email: 'This email already works for another company on Conxa, so it cannot be an admin here. Use a different email.' } })
      else if (code === 'group_not_found') {
        set({ step: 2, errors: { groups: 'A group you picked no longer exists. Pick again.' } })
        groupsQ.refetch()
      } else setServerError(errorMessage(e))
    },
  })
  const undo = useMutation({
    mutationFn: () => removePerson(s.result!.email, `Cancel ${s.first}'s invitation`),
    onSuccess: () => { setUndoOpen(false); dispatch({ type: 'reset' }); qc.invalidateQueries({ queryKey: ['people'] }) },
  })

  function next1() {
    const errors: Record<string, string> = {}
    if (!s.first.trim()) errors.first = 'Please add their first name.'
    if (!s.last.trim()) errors.last = 'Please add their last name.'
    if (!s.email.trim()) errors.email = 'Please add their email.'
    else if (!EMAIL.test(s.email.trim())) errors.email = 'That does not look like an email address.'
    if (Object.keys(errors).length || existing) return set({ errors })
    set({ errors: {}, step: s.admin ? 3 : 2 })   // an admin holds every group: nothing to pick
    headRef.current?.focus()
  }

  const blur = (k: 'first' | 'last' | 'email') => {
    const v = s[k].trim()
    const msg = !v ? { first: 'Please add their first name.', last: 'Please add their last name.', email: 'Please add their email.' }[k] : k === 'email' && !EMAIL.test(v) ? 'That does not look like an email address.' : ''
    set({ errors: { ...s.errors, [k]: msg } })
  }

  if (s.step === 'done' && s.result) {
    return (
      <section aria-labelledby="add-h" className="space-y-4" role="status">
        <h2 id="add-h" className="sr-only">Add a person</h2>
        <p className="flex items-start gap-2 text-sm text-zinc-100">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-300" aria-hidden />
          {s.result.invite_sent === false
            ? `We added ${s.first}, but the email could not be sent. Use Resend in the list.`
            : `Invitation sent to ${s.first} (${s.email}).`}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => dispatch({ type: 'reset' })}>Add another person</Button>
          <Button variant="outline" className="min-h-11 sm:min-h-8" onClick={() => setUndoOpen(true)}>Undo invitation</Button>
        </div>
        <ConfirmSheet
          open={undoOpen}
          onOpenChange={setUndoOpen}
          title="Cancel this invitation?"
          sentence={`Cancel ${s.first}’s invitation? They will not be able to sign in.`}
          confirmLabel="Cancel invitation"
          destructive
          pending={undo.isPending}
          error={undo.error ? errorMessage(undo.error) : null}
          onConfirm={() => undo.mutate()}
        />
      </section>
    )
  }

  const fieldErr = (k: string) => s.errors[k]
  const Field = ({ k, label, type = 'text' }: { k: 'first' | 'last' | 'email'; label: string; type?: string }) => (
    <div className="space-y-1.5">
      <Label htmlFor={`add-${k}`}>{label}</Label>
      <Input
        id={`add-${k}`}
        type={type}
        autoComplete="off"
        value={s[k]}
        aria-invalid={!!fieldErr(k)}
        aria-describedby={fieldErr(k) ? `add-${k}-e` : undefined}
        onChange={(e) => set({ [k]: e.target.value, errors: { ...s.errors, [k]: '' } } as Partial<State>)}
        onBlur={() => s[k] && blur(k)}
        className="h-11 md:h-9"
      />
      {fieldErr(k) && <p id={`add-${k}-e`} className="text-xs text-red-300">{fieldErr(k)}</p>}
    </div>
  )

  return (
    <section aria-labelledby="add-h" className="space-y-6">
      <h2 id="add-h" className="text-sm font-semibold text-zinc-100">Add a person</h2>
      <div ref={headRef} tabIndex={-1} className="outline-none"><Stepper step={s.step as number} total={3} labels={LABELS} /></div>

      {s.step === 1 && (
        <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); next1() }}>
          <div className="grid gap-4 sm:grid-cols-2">
            {Field({ k: 'first', label: 'First name' })}
            {Field({ k: 'last', label: 'Last name' })}
          </div>
          {Field({ k: 'email', label: 'Email', type: 'email' })}
          {existing && (
            <p className="text-xs text-amber-200">
              {existing.first_name || existing.email} already has access. Change their access in the list on the right.
            </p>
          )}
          <div className="flex items-start gap-3">
            <Switch id="add-admin" checked={s.admin} onCheckedChange={(admin) => set({ admin })} className="mt-0.5" />
            <div className="space-y-0.5">
              <Label htmlFor="add-admin">Make this person an admin</Label>
              <p className="text-xs text-zinc-400">They can do everything you can: release workflows, add and remove people, choose the AI and manage billing.</p>
            </div>
          </div>
          <Button type="submit" disabled={!!existing} className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8">Next</Button>
        </form>
      )}

      {s.step === 2 && (
        <div className="space-y-5">
          {s.errors.groups && <p role="alert" className="text-sm text-red-300">{s.errors.groups}</p>}
          <div className="grid gap-5 md:grid-cols-2">
            <AccessSelect
              label="Run workflows"
              help="None means no workflows on their computer and no Chat tab."
              groups={groups}
              value={withBuildInRun(s.run, s.build)}
              locked={s.build}
              lockedNote="also builds"
              onChange={(run) => set({ run, errors: {} })}
            />
            <AccessSelect
              label="Build workflows"
              help="None means the Builder tab stays hidden in Conxa for them."
              groups={groups}
              value={s.build}
              onChange={(build) => set({ build, run: withBuildInRun(s.run, build), errors: {} })}
            />
          </div>
          {!canSubmit(s.run, s.build) && <p className="text-xs text-zinc-400">Choose at least one group to run or build.</p>}
          <div className="flex gap-2">
            <Button variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => set({ step: 1 })}>Back</Button>
            <Button disabled={!canSubmit(s.run, s.build)} className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => set({ step: 3, errors: {} })}>Next</Button>
          </div>
        </div>
      )}

      {s.step === 3 && (
        <div className="space-y-5">
          <p className="text-base leading-relaxed text-zinc-300">{sentence}</p>
          {serverError && (
            <p role="alert" className="text-sm text-red-300">{serverError}</p>
          )}
          <div className="flex gap-2">
            <Button variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => set({ step: s.admin ? 1 : 2 })}>Back</Button>
            <Button disabled={add.isPending} className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => add.mutate()}>
              {add.isPending ? 'Sending…' : serverError ? 'Try again' : 'Confirm and send invitation'}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
