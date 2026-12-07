import type { Metadata } from 'next'
import { DownloadCards } from '@/components/marketing/home/DownloadCards'
import { WRAP } from '@/components/marketing/home/ui'
import { createPublicPageMetadata } from '@/lib/siteMetadata'

export const metadata: Metadata = createPublicPageMetadata({
  title: 'Download Conxa | CONXA',
  description: 'Download Conxa for Windows or Mac. Record a task once; it runs on your own computer.',
  path: '/download',
})

export default function DownloadPage() {
  return (
    <section aria-labelledby="dl-title" className={`${WRAP} pt-28 pb-20`}>
      <h1 id="dl-title" className="m-0 text-[clamp(2.05rem,5vw,3.5rem)] font-semibold leading-[1.05] tracking-[-0.04em]">
        Download Conxa
      </h1>
      <p className="mt-4 max-w-[560px] text-[#9ba3af]">
        One app for everyone in your company. Pick your computer, install it, then sign in with your work email.
      </p>
      <DownloadCards />
    </section>
  )
}
