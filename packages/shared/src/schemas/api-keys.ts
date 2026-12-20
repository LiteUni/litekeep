import { z } from 'zod'
import {
  API_KEY_ADMIN_SCOPE_RESOURCES,
  API_KEY_ADMIN_SCOPES,
  API_KEY_FULL_ACCESS_SCOPE,
  API_KEY_RESOURCE_SCOPES,
  API_KEY_SCOPE_ACCESS,
  API_KEY_SCOPE_RESOURCES,
  API_KEY_SCOPES,
  apiKeyScopesGrantScope,
  getAdminApiKeyScope,
  getApiKeyScope,
} from '../constants'

export {
  API_KEY_ADMIN_SCOPE_RESOURCES,
  API_KEY_ADMIN_SCOPES,
  API_KEY_FULL_ACCESS_SCOPE,
  API_KEY_RESOURCE_SCOPES,
  API_KEY_SCOPE_ACCESS,
  API_KEY_SCOPE_RESOURCES,
  API_KEY_SCOPES,
  apiKeyScopesGrantScope,
  getAdminApiKeyScope,
  getApiKeyScope,
}

export const zApiKeyScopeResourceSchema = z.enum(API_KEY_SCOPE_RESOURCES)
export type ZApiKeyScopeResource = z.infer<typeof zApiKeyScopeResourceSchema>

export const zApiKeyAdminScopeResourceSchema = z.enum(API_KEY_ADMIN_SCOPE_RESOURCES)
export type ZApiKeyAdminScopeResource = z.infer<typeof zApiKeyAdminScopeResourceSchema>

export const zApiKeyScopeAccessSchema = z.enum(API_KEY_SCOPE_ACCESS)
export type ZApiKeyScopeAccess = z.infer<typeof zApiKeyScopeAccessSchema>

export const zApiKeyScopeSchema = z.enum(API_KEY_SCOPES)
export type ZApiKeyScope = z.infer<typeof zApiKeyScopeSchema>

export const zApiKeyScopesSchema = z.array(zApiKeyScopeSchema).min(1)
