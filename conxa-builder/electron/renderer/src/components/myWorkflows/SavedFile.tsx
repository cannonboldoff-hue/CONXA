import { FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'

/** The file's own name, not the long path to it (which also holds the Windows user name). */
export const fileName = (path: string) => path.split(/[\\/]/).pop() || path

const PREFIX = 'Saved file: '

/** The paths in a run's chat note ("Saved file: <path>" lines) and the note with names only. */
export function splitSavedFiles(text: string): { text: string; paths: string[] } {
  const paths: string[] = []
  const shown = text.split('\n').map((line) => {
    if (!line.startsWith(PREFIX)) return line
    const path = line.slice(PREFIX.length).trim()
    paths.push(path)
    return PREFIX + fileName(path)
  })
  return { text: shown.join('\n'), paths }
}

/** A saved file by name, with a button that shows it in its folder. The full path is only a hover away. */
export function SavedFile({ path, label = true }: { path: string; label?: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-2 break-all text-xs text-[var(--text-secondary)]">
      {label && <span title={path}>Saved file: {fileName(path)}</span>}
      <Button type="button" variant="outline" size="sm" onClick={() => void window.conxa.showInFolder(path)}>
        <FolderOpen className="size-3.5" aria-hidden /> Show in folder
      </Button>
    </p>
  )
}
