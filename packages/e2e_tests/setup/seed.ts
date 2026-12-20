import type { TestProject } from 'vitest/node'
import { exchangeApiKey, signUpUser } from '../utils/api.ts'

export async function setup({ provide }: TestProject) {
  await signUpUser({
    name: 'Test User',
    email: 'admin@example.com',
    password: 'test1234',
  })

  const { key } = await exchangeApiKey({
    email: 'admin@example.com',
    password: 'test1234',
    keyName: 'test-key',
  })
  provide('adminApiKey', key)
  return () => ({})
}

declare module 'vitest' {
  export interface ProvidedContext {
    adminApiKey: string
  }
}
