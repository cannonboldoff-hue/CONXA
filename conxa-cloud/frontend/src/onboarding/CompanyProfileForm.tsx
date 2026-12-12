'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth, useClerk, useOrganizationList, useUser } from '@clerk/nextjs'
import { fetchMe } from '@/api/productApi'
import { submitOnboarding, type Position } from '@/api/adminApi'
import { Stepper } from '@/components/admin/Stepper'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ApiError, errorMessage } from '@/lib/apiBase'

const CODES = ['+91', '+1', '+44', '+61', '+65', '+971', '+966', '+974', '+49', '+33', '+81', '+86']
const POSITIONS: { v: Position; l: string }[] = [
  { v: 'owner', l: 'Founder or Co-Founder' },
  { v: 'director', l: 'Director' },
  { v: 'finance_head', l: 'Finance or accounts head' },
  { v: 'manager', l: 'Manager' },
  { v: 'it_ops', l: 'IT or operations' },
  { v: 'other', l: 'Other' },
]
const SELECT = 'h-11 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm text-zinc-100 md:h-9'

type Draft = { company: string; first: string; last: string; code: string; otherCode: string; phone: string; position: '' | Position; positionOther: string }
const EMPTY: Draft = { company: '', first: '', last: '', code: '+91', otherCode: '', phone: '', position: '', positionOther: '' }

export function CompanyProfileForm() {
  const router = useRouter()
  const { setActive } = useClerk()
  const { user } = useUser()
  const [d, setD] = useState<Draft>(EMPTY)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const key = user ? `conxa-onboarding-draft:${user.id}` : null
  const email = user?.primaryEmailAddress?.emailAddress ?? ''

  // A new sign-in may have no company selected: pick the one they already belong to, never ask again.
  const { orgId } = useAuth()
  const { userMemberships } = useOrganizationList({ userMemberships: true })
  const ownOrg = userMemberships.data?.[0]?.organization.id
  useEffect(() => {
    if (ownOrg && !orgId) void setActive({ organization: ownOrg }).then(() => window.location.assign('/dashboard'))
  }, [ownOrg, orgId, setActive])

  // An employee email never sees this form.
  useEffect(() => {
    // A finished profile goes straight on; an employee email leaves; anything else shows the form.
    fetchMe()
      .then((me) => {
        if (!me.profile_complete && me.auth_required) return
        // An admin made by another admin has a company but no active one yet: open it, or the page bounces back here.
        if (!orgId && me.workspace.id.startsWith('org_')) void setActive({ organization: me.workspace.id }).then(() => window.location.assign('/dashboard'))
        else router.replace('/dashboard')
      })
      .catch((e) => { if (e instanceof ApiError && e.code === 'employee_email') router.replace('/employee-email') })
  }, [router, orgId, setActive])

  useEffect(() => {
    if (!key || loaded) return
    try {
      const raw = localStorage.getItem(key)
      if (raw) setD({ ...EMPTY, ...JSON.parse(raw) })
      else setD((x) => ({ ...x, first: user?.firstName ?? '', last: user?.lastName ?? '' }))
    } catch { /* a broken draft is ignored */ }
    setLoaded(true)
  }, [key, loaded, user])

  const set = (patch: Partial<Draft>) => {
    const next = { ...d, ...patch }
    setD(next)
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch) && !(k === 'phone' && 'code' in patch))))
    if (key) localStorage.setItem(key, JSON.stringify(next))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const err: Record<string, string> = {}
    if (!d.company.trim()) err.company = 'Please add your company name.'
    if (!d.first.trim()) err.first = 'Please add your first name.'
    if (!d.last.trim()) err.last = 'Please add your last name.'
    const digits = d.phone.replace(/[\s-]/g, '')
    if (!digits) err.phone = 'Please add a phone number.'
    else if (!/^\d{6,15}$/.test(digits)) err.phone = 'Please check the phone number.'
    if (!d.position) err.position = 'Please choose your position.'
    if (d.position === 'other' && !d.positionOther.trim()) err.positionOther = 'Please describe your position.'
    setErrors(err)
    if (Object.keys(err).length) {
      const first = ['company', 'first', 'last', 'phone', 'position', 'positionOther'].find((k) => err[k])
      formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus()
      return
    }
    setPending(true)
    setFormError(null)
    try {
      const code = d.code === 'other' ? `+${d.otherCode.replace(/\D/g, '')}` : d.code
      const r = await submitOnboarding({
        company_name: d.company.trim(), first_name: d.first.trim(), last_name: d.last.trim(),
        phone: `${code}${digits}`, position: d.position as Position,
        ...(d.position === 'other' ? { position_other: d.positionOther.trim() } : {}),
      })
      if (key) localStorage.removeItem(key)
      await setActive({ organization: r.org_id })
      // A full load so the sign-in check sees the new company.
      window.location.assign('/dashboard')
    } catch (e2) {
      if (e2 instanceof ApiError && e2.code === 'employee_email') return router.replace('/employee-email')
      setFormError(errorMessage(e2))
      setPending(false)
    }
  }

  const fe = (k: string) => errors[k]
  const bad = (k: string) => ({ 'aria-invalid': !!fe(k), 'aria-describedby': fe(k) ? `${k}-e` : undefined, 'data-field': k })
  const errText = (k: string) => (fe(k) ? <p id={`${k}-e`} className="text-xs text-red-300">{fe(k)}</p> : null)

  return (
    <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0d0f12] p-8">
      <img src="/conxa-icon.png" alt="Conxa" width={32} height={32} className="mb-5 size-8" />
      <Stepper step={2} total={2} labels={['Your account', 'Your company']} />
      <h1 className="mt-4 text-xl font-semibold text-zinc-50">Tell us about your company</h1>
      <p className="mt-1 text-sm text-zinc-400">This takes a minute. You can’t use the dashboard until it’s done.</p>
      <form ref={formRef} noValidate onSubmit={submit} className="mt-6 space-y-5">
        <div className="space-y-1.5">
          <Label htmlFor="company">Company name</Label>
          <Input id="company" value={d.company} onChange={(e) => set({ company: e.target.value })} className="h-11 md:h-9" {...bad('company')} />
          <p className="text-xs text-zinc-400">Shown to your team in Conxa and in emails.</p>
          {errText('company')}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="first">First name</Label><Input id="first" value={d.first} onChange={(e) => set({ first: e.target.value })} className="h-11 md:h-9" {...bad('first')} />{errText('first')}</div>
          <div className="space-y-1.5"><Label htmlFor="last">Last name</Label><Input id="last" value={d.last} onChange={(e) => set({ last: e.target.value })} className="h-11 md:h-9" {...bad('last')} />{errText('last')}</div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" value={email} readOnly aria-readonly className="h-11 md:h-9" />
          <p className="text-xs text-zinc-400">This is the email you sign in with.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="phone">Phone number</Label>
          <div className="flex gap-2">
            <select aria-label="Country code" className={`${SELECT} w-24 shrink-0`} value={d.code} onChange={(e) => set({ code: e.target.value })}>
              {CODES.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="other">Other</option>
            </select>
            {d.code === 'other' && <Input aria-label="Country code number" placeholder="+___" value={d.otherCode} onChange={(e) => set({ otherCode: e.target.value })} className="h-11 w-20 shrink-0 md:h-9" />}
            <Input id="phone" type="tel" inputMode="tel" value={d.phone} onChange={(e) => set({ phone: e.target.value })} className="h-11 md:h-9" {...bad('phone')} />
          </div>
          {errText('phone')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="position">Position in the company</Label>
          <select id="position" className={`${SELECT} w-full`} value={d.position} onChange={(e) => set({ position: e.target.value as Draft['position'] })} {...bad('position')}>
            <option value="">Choose one</option>
            {POSITIONS.map((p) => <option key={p.v} value={p.v}>{p.l}</option>)}
          </select>
          {errText('position')}
        </div>
        {d.position === 'other' && (
          <div className="space-y-1.5">
            <Label htmlFor="positionOther">Your position</Label>
            <Input id="positionOther" value={d.positionOther} onChange={(e) => set({ positionOther: e.target.value })} className="h-11 md:h-9" {...bad('positionOther')} />
            {errText('positionOther')}
          </div>
        )}
        {formError && <p role="alert" className="text-sm text-red-300">{formError}</p>}
        <Button type="submit" disabled={pending} className="min-h-11 w-full bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-9">{pending ? 'Creating your company…' : 'Create my company'}</Button>
      </form>
    </div>
  )
}
