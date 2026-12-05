import { cmd } from '@/lib/ipc'

export type CompanyAi = { uses_company: boolean; model: string; watches_video: boolean }
export type ModelTest = { text: boolean; json: boolean; screenshots: boolean; tools: boolean; problem: string }

export const companyAi = () => cmd<CompanyAi>('company_ai')
export const testCompanyAi = () => cmd<ModelTest>('company_ai_test')
