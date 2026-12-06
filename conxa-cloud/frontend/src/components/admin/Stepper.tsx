export function Stepper({ step, total, labels }: { step: number; total: number; labels: string[] }) {
  return (
    <div aria-live="polite">
      <p className="text-xs text-zinc-400">
        Step {step} of {total}
        {labels[step - 1] ? ` · ${labels[step - 1]}` : ''}
      </p>
      <div className="mt-2 h-0.5 rounded-full bg-white/8">
        <div className="h-full rounded-full bg-zinc-300 motion-safe:transition-[width] motion-safe:duration-150" style={{ width: `${(step / total) * 100}%` }} />
      </div>
    </div>
  )
}
