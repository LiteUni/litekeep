export async function waitUntil(f: () => Promise<boolean>, description: string, timeoutMs = 60000): Promise<void> {
  const startTime = Date.now()

  while (Date.now() - startTime < timeoutMs) {
    console.warn(`Waiting for ${description}...`)
    try {
      const res = await f()
      if (res) {
        console.warn(`${description}: success`)
        return
      }
    } catch (error) {
      console.warn(`${description}: error, retrying...: ${String(error)}`)
    }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }

  throw new Error(`${description}: timeout after ${timeoutMs}ms`)
}
