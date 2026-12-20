import type { components, paths } from './litekeep-api.d.ts'
import createClient from 'openapi-fetch'

export const createLitekeepClient = createClient<paths>

export type LitekeepApiSchemas = components['schemas']
export type { components, paths }
