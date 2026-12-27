import { Welcome } from './Welcome'

export const metadata = { title: 'Welcome to Conxa', robots: { index: false } }

/** Where the emailed link lands: signed in, then the dashboard (admin) or "Open / Download Conxa". */
export default function WelcomePage() {
  return <Welcome />
}
