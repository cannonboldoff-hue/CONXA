import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'

const isPublic = createRouteMatcher([
  '/',
  '/pricing',
  '/download',
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
  '/docs(.*)',
  '/claim(.*)',
  // Invitation links land here before the person has an account.
  '/welcome(.*)',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/__clerk(.*)',
  // Download links on the public /download page, asked for by signed-out visitors.
  '/api/v1/updates/studio-manifest',
  '/api/v1/webhooks/(.*)',
])
// The Build Studio tour's practice company needs a Conxa sign-in, but not a workspace.
// Connecting a computer needs a sign-in too: an agent-only person belongs to no organization.
const isPractice = createRouteMatcher(['/practice(.*)', '/connect(.*)', '/employee-email(.*)'])
const isOnboarding = createRouteMatcher(['/onboarding(.*)'])

export default clerkMiddleware(async (auth, req) => {
  if (isPublic(req)) return

  const { userId, orgId } = await auth()

  if (!userId) {
    const signInUrl = new URL('/sign-in', req.url)
    signInUrl.searchParams.set('redirect_url', req.url)
    return NextResponse.redirect(signInUrl)
  }

  // Server calls are never bounced to the form: the server itself answers a person with no company.
  if (!orgId && !isOnboarding(req) && !isPractice(req) && !req.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.redirect(new URL('/onboarding', req.url))
  }

})

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc|__clerk)(.*)',
  ],
}
