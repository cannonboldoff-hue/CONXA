import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Which release this dashboard is, shown at the foot of the sidebar (Vercel gives the commit; local builds say "dev").
  env: { NEXT_PUBLIC_APP_VERSION: (process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 7) },
}

export default nextConfig
