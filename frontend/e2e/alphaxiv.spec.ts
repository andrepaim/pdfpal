import { test, expect } from '@playwright/test'
import { mockAuth, createProjectViaApi } from './helpers'

test.beforeEach(async ({ page }) => {
  await mockAuth(page)
  const folder = { id: 'one', name: 'Bookmarked', parent: null, count: 83, returned: 50, truncated: true }
  const cards = [1, 2].map((i) => ({
    id: String(i),
    workId: '2310.1234' + i,
    title: 'Research paper ' + i,
    rank: i,
    date: '',
    preview: '',
    link: null,
    revision: 2,
    authors: [],
    folders: [],
    matches: [],
    state: 'ready',
  }))
  let failed = false
  await page.route('**/api/alphaxiv/*', async (route) => {
    const name = route.request().url().split('/').pop()
    if (name === 'status')
      return route.fulfill({
        json: { state: 'connected', tools: { feed: true, saved: true, similar: true }, generation: 'fixture' },
      })
    if (name === 'import') {
      if (!failed && route.request().postDataJSON().candidateId === '2') {
        failed = true
        return route.fulfill({ status: 409, json: { detail: 'Download failed' } })
      }
      return route.fulfill({ json: { status: 'added', sourceId: 'source', searchable: true } })
    }
    return route.fulfill({
      json: { cards: name === 'folders' ? [] : cards, folders: [folder], omitted: 1, fetched: Date.now() },
    })
  })
})

test('Saved warns about truncation, imports selected papers and retries only failures', async ({ page }) => {
  const project = await createProjectViaApi(page, 'Alpha project')
  const attempts: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/alphaxiv/import')) attempts.push(r.postDataJSON().candidateId)
  })
  await page.goto('/projects/' + project.id)
  await page
    .getByRole('button', { name: /Add Source/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'Discover' }).click()
  await page.getByRole('button', { name: 'Saved', exact: true }).click()
  await page.getByLabel(/Bookmarked/).check()
  await page.getByRole('button', { name: 'Show papers' }).click()
  await expect(page.getByText(/50 of 83/)).toBeVisible()
  await page.getByRole('button', { name: 'Select visible' }).click()
  await page.getByRole('button', { name: /Review 2/ }).click()
  await page.getByRole('button', { name: /Import 2/ }).click()
  await page.getByRole('button', { name: 'Retry failed' }).click()
  await expect(page.getByText('Saved', { exact: true }).filter({ visible: true })).toHaveCount(2)
  expect(attempts).toEqual(['1', '2', '2'])
})

test('Similar waits for explicit submission and works when citations fail', async ({ page }) => {
  const project = await createProjectViaApi(page, 'Alpha reader')
  const source = await (
    await page.request.post('/api/projects/' + project.id + '/sources', {
      data: { url: 'test/fixtures/sample.pdf', title: 'Private title' },
    })
  ).json()
  let queries = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/alphaxiv/similar')) queries++
  })
  await page.route('**/related*', (route) => route.fulfill({ status: 503, json: { detail: 'offline' } }))
  await page.goto('/projects/' + project.id + '/sources/' + source.id)
  await page.getByRole('button', { name: /Related/ }).click()
  await page.getByRole('button', { name: 'Similar' }).click()
  await expect(page.getByLabel('Question')).toHaveValue('')
  expect(queries).toBe(0)
  await page.getByLabel('Question').fill('What is self attention?')
  await page.getByLabel('Keywords', { exact: false }).fill('attention')
  await page.getByRole('button', { name: 'Find papers' }).click()
  await expect(page.getByText('Research paper 1')).toBeVisible()
  expect(queries).toBe(1)
})

test('For You makes no automatic metadata requests and hides previous account cards', async ({ page }) => {
  const project = await createProjectViaApi(page, 'Feed project')
  const paths: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/alphaxiv/') && r.method() === 'POST') paths.push(r.url().split('/').pop()!)
  })
  await page.goto('/projects/' + project.id)
  await page
    .getByRole('button', { name: /Add Source/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'Discover' }).click()
  await page.getByRole('button', { name: 'For You' }).click()
  await expect(page.locator('.ax article strong')).toHaveText(['Research paper 1', 'Research paper 2'])
  expect(paths).toEqual(['feed'])
  await page.route('**/api/alphaxiv/disconnect', (r) =>
    r.fulfill({ json: { generation: 'changed', state: 'disconnected' } }),
  )
  await page.getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.getByRole('button', { name: 'Connect alphaXiv' })).toBeVisible()
  await expect(page.getByText('Research paper 1')).toHaveCount(0)
})
