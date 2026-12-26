import type { Metadata } from "next"
import { PracticeShell } from "./_shell"

// A pretend company used by the Build Studio tour. Kept out of search engines; nothing here is real.
export const metadata: Metadata = { title: "Northwind Practice", robots: { index: false, follow: false } }

// A dropped connection can lose one of the page's own files, and the page then says "Loading…" for ever; the guide
// cannot help, because it is in those files. This runs without them: not started after 10 s, load again, three times at most.
const RELOAD_IF_STUCK = `setTimeout(function () {
  var n = Number(sessionStorage.getItem("practice_reloads")) || 0
  if (window.__practiceReady || n >= 3) return
  sessionStorage.setItem("practice_reloads", String(n + 1))
  location.reload()
}, 10000)`

export default function PracticeLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: RELOAD_IF_STUCK }} />
      <PracticeShell>{children}</PracticeShell>
    </>
  )
}
