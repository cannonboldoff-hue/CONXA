import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const two = (n: number) => String(n).padStart(2, '0')
const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const MINUTES = HOURS.map((_, i) => i * 5)

/** A round clock: hour, then minutes, and AM or PM. The box under it takes any exact minute. `value` is "HH:MM". */
export function ClockPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [face, setFace] = useState<'hours' | 'minutes'>('hours')
  const [h, m] = value.split(':').map(Number)
  const hour = h % 12 || 12
  const set = (hour24: number, minute: number) => onChange(`${two(hour24)}:${two(minute)}`)
  const angle = (face === 'hours' ? (h % 12) * 30 : m * 6) * (Math.PI / 180)
  const chip = (on: boolean) => cn('rounded-[8px] px-2 py-1 hover:bg-white/[0.08]', on && 'bg-white/[0.16] text-[var(--text-primary)]')
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex flex-wrap items-center justify-center gap-4">
        <div className="flex items-center text-2xl text-[var(--text-secondary)]">
          <button type="button" aria-label={`Hour: ${hour}`} aria-pressed={face === 'hours'} className={chip(face === 'hours')} onClick={() => setFace('hours')}>{hour}</button>
          <span aria-hidden>:</span>
          <button type="button" aria-label={`Minutes: ${two(m)}`} aria-pressed={face === 'minutes'} className={chip(face === 'minutes')} onClick={() => setFace('minutes')}>{two(m)}</button>
        </div>
        <div className="flex gap-1 text-sm">
          {(['AM', 'PM'] as const).map((half) => {
            const on = (half === 'PM') === h >= 12
            return (
              <button key={half} type="button" aria-pressed={on} className={chip(on)} onClick={() => set((h % 12) + (half === 'PM' ? 12 : 0), m)}>{half}</button>
            )
          })}
        </div>
      </div>
      <div className="relative size-52 shrink-0 rounded-full border border-[var(--border-default)] bg-[var(--bg-raised)]">
        <svg aria-hidden viewBox="0 0 208 208" className="pointer-events-none absolute inset-0 text-[var(--text-meta)]">
          <line x1="104" y1="104" x2={104 + 66 * Math.sin(angle)} y2={104 - 66 * Math.cos(angle)} stroke="currentColor" strokeWidth="2" />
          <circle cx="104" cy="104" r="3" fill="currentColor" />
        </svg>
        {(face === 'hours' ? HOURS : MINUTES).map((n, i) => {
          const a = i * 30 * (Math.PI / 180)
          const on = face === 'hours' ? n === hour : n === m
          return (
            <button
              key={`${face}${n}`}
              type="button"
              aria-pressed={on}
              aria-label={face === 'hours' ? `${n} o'clock` : `${n} minutes`}
              style={{ left: `calc(50% + ${84 * Math.sin(a)}px)`, top: `calc(50% - ${84 * Math.cos(a)}px)` }}
              className={cn('absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-full text-sm text-[var(--text-secondary)] hover:bg-white/[0.08]', on && 'bg-white/[0.16] text-[var(--text-primary)]')}
              onClick={() => {
                if (face === 'minutes') return set(h, n)
                set((n % 12) + (h >= 12 ? 12 : 0), m)
                setFace('minutes')
              }}
            >
              {face === 'hours' ? n : two(n)}
            </button>
          )
        })}
      </div>
      <label className="flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--text-meta)]">
        Or type the exact time
        <Input type="time" aria-label="Or type the exact time" className="w-32" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
      </label>
    </div>
  )
}
