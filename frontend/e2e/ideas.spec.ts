import { test, expect, type Page } from '@playwright/test';
import { mockAuth, createProjectViaApi } from './helpers';

const origin = (idea: string, extra: object = {}) => ({ title: `${idea} title`, authors: 'Kingma et al.', year: 2013, idea, relation: 'adapts', how: `How ${idea} was used.`, weak: null, quotes: [{ text: `The paper cites ${idea}.`, page: 1 }], library: null, url: null, ...extra });
const next = (change: string, extra: object = {}) => ({ title: `${change} title`, name: 'Later', authors: 'Ada et al.', year: 2021, arxiv: '2101.00001', doi: null, change, relation: 'extends', how: `How ${change} went.`, weak: null, quotes: [{ text: `We extend it with ${change}.` }], library: null, url: 'https://arxiv.org/abs/2101.00001', ...extra });
const map = (later: object = { state: 'ready', message: null, checked: 40, total: 900 }) => ({ year: 2017, names: ['LTAB'], truncated: false, later, ideas: [
  { name: 'Learned table', here: 'Codes come from a table', quotes: [{ text: 'We use a table.', page: 1 }], origins: [origin('autoencoders'), origin('older tables', { relation: 'related' })], next: [next('sound'), next('video', { weak: 'mention' })] },
  { name: 'Copied gradients', here: 'Signals skip the lookup', quotes: [], origins: [], next: [] }] });
const record = (sourceId: string, extra: object) => ({ source_id: sourceId, status: 'complete', stage: null, error: null, map: null, updated_at: '2026-01-01', ...extra });

async function open(page: Page, answer: (method: string, path: string, sourceId: string) => object) {
  await mockAuth(page);
  await page.route('**/api/agents', route => route.fulfill({ json: { default: 'claude', agents: [{ id: 'claude', label: 'Claude', available: true }] } }));
  const project = await createProjectViaApi(page, 'Idea maps');
  const response = await page.request.post(`/api/projects/${project.id}/sources`, { data: { url: 'test/fixtures/sample.pdf', title: 'Idea paper' } });
  const source = await response.json();
  const bodies: object[] = [];
  await page.route('**/ideas**', route => {
    const request = route.request();
    if (request.method() === 'POST') bodies.push(request.postDataJSON());
    return route.fulfill({ json: answer(request.method(), new URL(request.url()).pathname, source.id) });
  });
  await page.goto(`/projects/${project.id}/sources/${source.id}`);
  await page.getByRole('button', { name: /Ideas/ }).click();
  return { project, source, bodies };
}

test('a map is made on request, shows its first half early, and opens its evidence', async ({ page }) => {
  let started = false, polls = 0;
  const { bodies } = await open(page, (method, _path, id) => {
    if (method === 'POST') { started = true; return record(id, { status: 'running', stage: 'origins' }); }
    if (!started) return record(id, { status: 'none' });
    return ++polls < 2 ? record(id, { status: 'running', stage: 'next', map: map({ state: 'pending', message: null, checked: 0, total: 0 }) }) : record(id, { map: map() });
  });
  await page.getByRole('button', { name: 'Map the ideas' }).click();
  await expect(page.getByRole('status')).toContainText('Reading the paper');
  await expect(page.getByRole('status')).toContainText('Finding later papers');
  await expect(page.getByText('Looked at 40 of the 900 papers')).toBeVisible();
  expect(bodies).toEqual([{ part: 'all', agent: 'claude' }]);

  const row = page.getByRole('button', { name: /Autoencoders/ });
  await expect(row).toContainText('Kingma et al., 2013 · Adapted');
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('“The paper cites autoencoders.”')).toBeVisible();
  await expect(page.getByRole('button', { name: 'This paper, page 1' })).toBeVisible();
  const weak = page.getByRole('button', { name: /Video/ });
  await expect(weak).toContainText('Weak evidence');
  await weak.click();
  await expect(page.getByText('The sentence only mentions the idea')).toBeVisible();
  // One mark per link and one for the idea; the related work and the weak paper are hollow.
  await expect(page.locator('.ideas-rail circle')).toHaveCount(5);
  await expect(page.locator('.ideas-rail circle.soft')).toHaveCount(2);

  await page.getByRole('button', { name: /Copied gradients/ }).click();
  await expect(page.getByText('No earlier work was identified for this idea.')).toBeVisible();
  await expect(page.getByText('No later paper was found that clearly develops this idea.')).toBeVisible();
});

test('when later papers could not be looked up, the first half stays and only they are retried', async ({ page }) => {
  const { bodies } = await open(page, (method, _path, id) => method === 'POST' ? record(id, { map: map() })
    : record(id, { map: { ...map({ state: 'unavailable', message: 'Semantic Scholar is busy.', checked: 0, total: 0 }), ideas: [{ ...map().ideas[0], next: [] }] } }));
  await expect(page.getByRole('button', { name: /Autoencoders/ })).toBeVisible();
  await expect(page.getByText('Semantic Scholar is busy.')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: /Sound/ })).toBeVisible();
  expect(bodies).toEqual([{ part: 'next', agent: 'claude' }]);
});

test('a later paper can be added to the project and opened from the map', async ({ page }) => {
  let added = false;
  const context: { project?: string; source?: string } = {};
  await page.route('**/api/extract', route => { added = true; return route.fulfill({ json: { id: 'new' } }); });
  const opened = await open(page, (_method, _path, id) => { context.source = id; return record(id, { map: { ...map(), ideas: [{ ...map().ideas[0], next: [next('sound', added ? { library: { project_id: context.project, source_id: 'new' } } : {})] }] } }); });
  context.project = opened.project.id;
  await page.getByRole('button', { name: /Sound/ }).click();
  await page.getByRole('button', { name: 'Add to project' }).click();
  await expect(page.getByRole('button', { name: /Sound/ })).toContainText('In your library');
  await page.getByRole('button', { name: 'Open in pdfpal' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${opened.project.id}/sources/new$`));
});

test('a failure says why and the map fits a narrow panel', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 800 });
  await open(page, (_method, _path, id) => record(id, { status: 'failed', error: 'The assistant did not answer within 5 minutes.', map: map() }));
  await expect(page.getByRole('alert')).toContainText('did not answer within 5 minutes');
  await page.getByRole('button', { name: /Autoencoders/ }).click();
  await expect(page.getByRole('button', { name: /Post$/ })).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.ideas').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('the main idea shows its original words and stays open when later papers arrive', async ({ page }) => {
  let ready = false;
  await open(page, (_method, _path, id) => ready
    ? record(id, { updated_at: '2026-01-02', map: map() })
    : record(id, { status: 'running', stage: 'next', map: map({ state: 'pending', checked: 0, total: 0 }) }));
  await page.getByText('Show passage', { exact: true }).click();
  await expect(page.getByText('“We use a table.”')).toBeVisible();
  ready = true;
  await expect(page.getByText('Looked at 40 of the 900 papers')).toBeVisible();
  await expect(page.getByText('“We use a table.”')).toBeVisible();
  await page.getByRole('button', { name: /Copied gradients/ }).click();
  await expect(page.getByText('“We use a table.”')).toHaveCount(0);
});
