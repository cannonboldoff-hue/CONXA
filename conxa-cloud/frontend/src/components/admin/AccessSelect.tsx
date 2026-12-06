'use client'

import { useId, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronDown, Circle } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

type Group = { group_id: string; name: string }

type Props = {
  label: 'Run workflows' | 'Build workflows'
  help: string
  groups: Group[]
  value: string[]
  /** Shown checked and not removable (Run: the groups in Build). */
  locked?: string[]
  lockedNote?: string
  onChange: (ids: string[]) => void
}

const NONE = '__none__'

export function AccessSelect({ label, help, groups, value, locked = [], lockedNote, onChange }: Props) {
  const uid = useId()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)

  const names = useMemo(() => Object.fromEntries(groups.map((g) => [g.group_id, g.name])), [groups])
  const shown = useMemo(
    () => groups.filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase())),
    [groups, q],
  )
  const options = [{ group_id: NONE, name: 'None' }, ...shown]
  const selected = value.length

  const summary =
    selected === 0 ? null : selected <= 2 ? value.map((id) => names[id] ?? id).join(', ') : `${selected} groups`
  const aria = `${label}, ${selected === 0 ? 'none selected' : `${selected} selected`}, ${groups.length} groups available`

  const toggle = (id: string) => {
    if (id === NONE) return onChange(value.filter((v) => locked.includes(v)))
    if (locked.includes(id)) return
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  }

  const onKey = (e: React.KeyboardEvent) => {
    const last = options.length - 1
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(last, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(last) }
    else if (e.key === 'Enter' || (e.key === ' ' && (e.target as HTMLElement).tagName !== 'INPUT')) {
      e.preventDefault()
      toggle(options[active]!.group_id)
    }
  }

  return (
    <div className="space-y-1.5">
      <p id={`${uid}-l`} className="text-sm font-medium text-zinc-100">{label}</p>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) { setQ(''); setActive(0) } }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={aria}
            aria-haspopup="listbox"
            aria-expanded={open}
            className="flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400/70"
          >
            <span className={cn('truncate', summary ? 'text-zinc-100' : 'text-zinc-500')}>{summary ?? 'None'}</span>
            <ChevronDown className="size-4 shrink-0 text-zinc-400" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="w-(--radix-popover-trigger-width) p-1"
          onOpenAutoFocus={(e) => { e.preventDefault(); boxRef.current?.focus() }}
        >
          <div ref={boxRef} tabIndex={-1} onKeyDown={onKey} className="outline-none">
            {groups.length > 6 && (
              <Input
                aria-label="Search groups"
                placeholder="Search groups"
                value={q}
                onChange={(e) => { setQ(e.target.value); setActive(0) }}
                className="mb-1 h-9 border-white/10 bg-white/[0.03]"
              />
            )}
            {groups.length === 0 ? (
              <div className="px-2 py-3 text-sm text-zinc-300">
                <p>No groups yet.</p>
                <Link href="/workflows" className="mt-1 inline-block underline underline-offset-2">Create a group in Workflows</Link>
              </div>
            ) : (
              <ul role="listbox" aria-multiselectable="true" aria-labelledby={`${uid}-l`} aria-activedescendant={`${uid}-o${active}`} className="max-h-60 overflow-y-auto">
                {options.map((o, i) => {
                  const none = o.group_id === NONE
                  const isLocked = locked.includes(o.group_id)
                  const on = none ? selected === 0 : value.includes(o.group_id)
                  return (
                    <li
                      key={o.group_id}
                      id={`${uid}-o${i}`}
                      role="option"
                      aria-selected={on}
                      aria-disabled={isLocked || undefined}
                      onClick={() => toggle(o.group_id)}
                      onMouseMove={() => setActive(i)}
                      className={cn(
                        'flex min-h-11 cursor-default items-center gap-2 rounded-md px-2 text-sm md:min-h-9',
                        i === active && 'bg-white/[0.07]',
                        isLocked && 'text-zinc-400',
                      )}
                    >
                      {on ? <Check className="size-4 shrink-0 text-cyan-300" aria-hidden /> : <Circle className="size-4 shrink-0 text-zinc-500" aria-hidden />}
                      <span className="flex-1 truncate">{o.name}</span>
                      {isLocked && lockedNote && <span className="text-[11px] text-zinc-500">{lockedNote}</span>}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <p className="text-xs text-zinc-400">{help}</p>
    </div>
  )
}
