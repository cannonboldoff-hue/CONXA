/** The computer Studio runs on. `window.conxa` is absent in plain-node tests, so every read is guarded. */
export const IS_MAC = typeof window !== 'undefined' && window.conxa?.platform === 'darwin'

/**
 * Shows a shortcut the way this computer's keyboard names it: "Ctrl+W" and "Ctrl K" stay as written on
 * Windows; on a Mac they read "⌘W" and "⌘K". Write every shortcut label with "Ctrl" and pass it through here.
 */
export function mod(label: string): string {
  return IS_MAC ? label.replace(/Ctrl\+?\s?/g, '⌘') : label
}
