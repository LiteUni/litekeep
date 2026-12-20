import * as z from 'zod/mini'

const captureMessageType = 'CAPTURE_PAGE'

const captureResponseSchema = z.object({
  success: z.boolean(),
  html: z.optional(z.string()),
  error: z.optional(z.string()),
})

type CaptureResponse = z.infer<typeof captureResponseSchema>

async function sendCaptureMessage(tabId: number): Promise<CaptureResponse> {
  const rawResponse: unknown = await chrome.tabs.sendMessage(tabId, { type: captureMessageType })
  return captureResponseSchema.parse(rawResponse)
}

/**
 * Injects the SingleFile capture script on demand and returns serialized page HTML
 */
export async function captureTabHtml(tabId: number): Promise<string> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['src/content-scripts/singlefile-content-script.js'],
  })

  const response = await sendCaptureMessage(tabId)
  if (!response.success || response.html === undefined || response.html === '') {
    throw new Error(response.error ?? 'Failed to capture page snapshot')
  }
  return response.html
}
