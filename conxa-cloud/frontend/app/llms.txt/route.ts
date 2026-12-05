import { publicDocs } from '@/content/publicDocs'
import { absoluteUrl } from '@/lib/siteMetadata'

export const dynamic = 'force-static'

export function GET() {
  const docsList = publicDocs
    .map((doc) => `- ${doc.title}: ${absoluteUrl(`/docs/${doc.slug}`)} - ${doc.description}`)
    .join('\n')

  const body = `# CONXA

CONXA lets a person record a browser workflow once, then lets their team run it on their own computers from one app.

## Priority topics

- Record once: a builder shows a workflow in the Conxa app, answers a few plain questions, tests it, and submits it.
- Approval and release: an admin approves each version and releases it to a group of people.
- Local runs: people sign in to the Conxa app, and released workflows run in a browser on their own computer with no AI by default. Browser sessions and website credentials stay on that computer; CONXA Cloud coordinates sign-in, approval, billing and usage counts.
- Your AI: the admin chooses the AI for building and for chat: CONXA’s AI, the company’s own AI, or a small model on each computer.
- Safe use: workflows should only be built and run for accounts, products, and data the user is authorized to operate.

## Canonical docs

- Docs index: ${absoluteUrl('/docs')}
- How Runs Work On Your Computer: ${absoluteUrl('/docs/runtime')}
- Platform Overview: ${absoluteUrl('/docs/platform')}
- Security: ${absoluteUrl('/docs/security')}
- Acceptable Use: ${absoluteUrl('/docs/acceptable-use')}

## All public docs

${docsList}
`

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  })
}
