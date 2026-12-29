import { cmd } from '@/lib/ipc'

export type SkillPackageWorkflowSummary = {
  workflow_slug: string
  display_label?: string
  modified_at: number
  files: string[]
}

export type SkillPackageSummary = {
  package_name: string
  package_folder?: string
  package_path?: string
  modified_at: number
  workflows: SkillPackageWorkflowSummary[]
  files: string[]
}

export type SkillPackageFiles = {
  package_name: string
  bundle_name?: string
  files: Record<string, string>
}

// ─────────────────────────────────────────────────
// Skill packages
// ─────────────────────────────────────────────────

export function fetchSkillPackageList(): Promise<{ packages: SkillPackageSummary[]; bundle_root: string }> {
  return cmd('list_skill_packages')
}

export function fetchSkillPackageFiles(bundleName: string): Promise<SkillPackageFiles> {
  return cmd<SkillPackageFiles>('list_skill_package_files', { package_name: bundleName })
}
