import Link from 'next/link'
import { SUPPORT_EMAIL } from '@/lib/contact'

export function AboutTab() {
  const version = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local'
  return (
    <div className="space-y-4 text-sm text-zinc-300">
      <p>Version <span className="font-mono text-zinc-100">{version}</span></p>
      <p>
        <Link className="underline underline-offset-2" href="/docs/terms">Terms</Link>
        {' · '}
        <Link className="underline underline-offset-2" href="/docs/privacy">Privacy</Link>
      </p>
      <p>Support: <a className="underline underline-offset-2" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></p>
    </div>
  )
}
