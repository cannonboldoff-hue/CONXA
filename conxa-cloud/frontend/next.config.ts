import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Which release this dashboard is, shown at the foot of the sidebar (Vercel gives the commit; local builds say "dev").
  env: { NEXT_PUBLIC_APP_VERSION: (process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 7) },
  // The pages live at /people, /audit and so on; the same words under /dashboard land on them, not on a 404 (BUG-12). /dashboard/impact, /workflows, /runs and /healing are real pages and stay.
  async redirects() {
    return [
      { source: '/dashboard/:page(people|audit|fleet|usage|approvals|settings|billing|team|packages)', destination: '/:page', permanent: false },
    ]
  },
}

export default nextConfig
