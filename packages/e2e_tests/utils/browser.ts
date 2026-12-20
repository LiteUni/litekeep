import type { LitekeepClient } from './api.ts'
import type { Locator, Page } from 'playwright/test'
import { chromium, expect } from 'playwright/test'
import { inject, it as base } from 'vitest'
import { createTestUser, getApiClient, requireData } from './api.ts'
import { waitUntil } from './general.ts'

export const it = base.extend<{ page: Page }>({
  // Vitest fixture pattern requires empty object destructuring when no deps are used
  // oxlint-disable-next-line no-empty-pattern
  page: async ({}, use) => {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({
        baseURL: `http://localhost:${inject('litekeepPort')}`,
        viewport: { width: 1440, height: 900 },
        locale: 'en-US',
      })
      page.setDefaultTimeout(10000)
      await use(page)
    } finally {
      await browser.close()
    }
  },
})

export async function goto(page: Page, url: string) {
  await page.goto(url)
}

export async function reload(page: Page) {
  await page.reload()
}

export async function waitForHydration(locator: Locator) {
  await expect(locator.first()).toBeVisible()
}

export async function submitSignInForm(page: Page, email: string, password: string) {
  await goto(page, '/signin')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

export async function signIn(page: Page, email: string, password = 'test1234') {
  await submitSignInForm(page, email, password)
  await expect(page).toHaveURL(/\/dashboard\/bookmarks$/, { timeout: 30000 })
}

export function bookmarkCards(page: Page) {
  return page.locator('[data-bookmark-index]').filter({ visible: true })
}

export function bookmarkEditor(page: Page) {
  return page.getByRole('textbox', {
    name: 'Paste a link, write a note or drop an image…',
    exact: true,
  })
}

export const WORKER_TEST_TIMEOUT = 180000

export async function waitForTaggingToFinish(client: LitekeepClient, bookmarkId: string) {
  await waitUntil(
    async () => {
      const bookmark = requireData(
        await client.GET('/bookmarks/{bookmarkId}', {
          params: { path: { bookmarkId } },
        }),
      )
      return bookmark.taggingStatus !== 'pending'
    },
    'Tagging job is done',
    90000,
  )
}

export async function createWebTestUser(): Promise<{ client: LitekeepClient; email: string }> {
  const client = getApiClient(await createTestUser())
  const { email } = requireData(await client.GET('/users/me'))
  if (email === null || email === undefined || email.length === 0) {
    throw new Error('The test user must have an email address')
  }
  return { client, email }
}
