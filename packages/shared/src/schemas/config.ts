import { z } from 'zod'

export const zClientConfigSchema = z.object({
  publicUrl: z.string(),
  publicApiUrl: z.string(),
  demoMode: z
    .object({
      email: z.string().optional(),
      password: z.string().optional(),
    })
    .optional(),
  auth: z.object({
    disableSignups: z.boolean(),
    disablePasswordAuth: z.boolean(),
    oauthAutoRedirect: z.boolean(),
  }),
  inference: z.object({
    isConfigured: z.boolean(),
    inferredTagLang: z.string(),
    enableAutoTagging: z.boolean(),
    enableAutoSummarization: z.boolean(),
  }),
  chat: z.object({
    enabled: z.boolean(),
  }),
  search: z.object({
    semanticSearchEnabled: z.boolean(),
    warmOnFocus: z.boolean(),
  }),
  crawler: z.object({
    videoDownloadOnDemand: z.boolean(),
  }),
  legal: z.object({
    termsOfServiceUrl: z.string().optional(),
    privacyPolicyUrl: z.string().optional(),
  }),
  problemReports: z.object({
    enabled: z.boolean(),
  }),
  serverVersion: z.string().optional(),
  disableNewReleaseCheck: z.boolean(),
})

export type ZClientConfig = z.infer<typeof zClientConfigSchema>
