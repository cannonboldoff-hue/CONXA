import { cmd } from '@/lib/ipc'

export type AiJob = 'building' | 'running'
export type ModelTest = { text: boolean; json: boolean; json_schema: boolean; screenshots: boolean; tools: boolean; problem: string }
export type CompanyAi = {
  uses_company: boolean
  model: string
  watches_video: boolean
  running: { uses_company: boolean; model: string; tested: Partial<ModelTest> }
}

export const companyAi = () => cmd<CompanyAi>('company_ai')
export const testCompanyAi = (job: AiJob) => cmd<ModelTest>('company_ai_test', { job })
