import { expect, reload, test, toast, workspaceWith } from './helpers.js';

const HIDDEN = ['inbox', 'notifications', 'teams', 'team'];
const side = page => page.locator('#side-projects .sproj .sitem[data-drag-proj]');
const menu = async (page, name, item) => {
  await page.locator('#side-projects').getByText(name, { exact: true }).click({ button: 'right' });
  await page.locator('.pop.floating').getByRole('button', { name: item, exact: true }).click();
};

test('creates a project from a template, and it is still there later', async ({ page, request }) => {
  await workspaceWith(page, request, 'proj-baru', { projects: [] });
  await page.goto('/proj-baru');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByLabel('Project name').fill('Kopi Susu');
  await page
    .getByRole('radio', { name: /Website|Web/ })
    .first()
    .click();
  await page.locator('.modal').getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL('/proj-baru/project/KS/board');
  await expect(page.locator('.kcard')).toHaveCount(6);
  await reload(page);
  await expect(page.getByRole('heading', { name: 'Kopi Susu' })).toBeVisible();
  await expect(page.locator('.kcard .key', { hasText: /^KS-1$/ })).toHaveCount(1);
});

test('renames, archives and deletes a project, with Undo', async ({ page, request }) => {
  const { projects } = await workspaceWith(page, request, 'proj-ubah', { tasks: [{ title: 'Stay with me' }] });
  await page.goto('/proj-ubah/project/WR/list');
  await menu(page, 'Web Redesign', 'Rename & edit');
  await page.getByLabel('Project name').fill('Website');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await reload(page);
  await expect(side(page)).toHaveText(['Website']);

  await menu(page, 'Website', 'Archive project');
  await page.locator('.modal').getByRole('button', { name: 'Archive project' }).click();
  await expect(side(page)).toHaveCount(0);
  await toast(page, 'Archived').getByRole('button', { name: 'Undo' }).click();
  await expect(side(page)).toHaveCount(1);

  await menu(page, 'Website', 'Delete project');
  await page.locator('#confirm-in').fill('Website');
  await page.locator('.modal').getByRole('button', { name: 'Delete project' }).click();
  await expect(side(page)).toHaveCount(0);
  await toast(page, 'Deleted').getByRole('button', { name: 'Undo' }).click();
  await reload(page);
  await expect(side(page)).toHaveText(['Website']);
  await page.goto('/proj-ubah/project/WR/list');
  await expect(page.locator(`.trow`)).toContainText('Stay with me');
  expect(projects).toHaveLength(1);
});

test('keeps the order of the sidebar', async ({ page, request }) => {
  await workspaceWith(page, request, 'proj-urut', { projects: [{ name: 'One' }, { name: 'Two' }, { name: 'Three' }] });
  await page.goto('/proj-urut');
  await expect(side(page)).toHaveText(['Three', 'Two', 'One']);
  await side(page).nth(2).dragTo(side(page).nth(0));
  await expect(side(page)).toHaveText(['One', 'Three', 'Two']);
  await reload(page);
  await expect(side(page)).toHaveText(['One', 'Three', 'Two']);
});

test('keeps a saved view', async ({ page, request }) => {
  await workspaceWith(page, request, 'proj-view', { tasks: [{ title: 'Open one' }] });
  await page.goto('/proj-view/project/WR/list');
  await page.getByRole('button', { name: 'Save view' }).click();
  await page.getByLabel('View name').fill('Mine');
  await page.locator('.modal').getByRole('button', { name: /Save/ }).click();
  await expect(page).toHaveURL(/\/project\/WR\/v:/);
  await reload(page);
  await expect(page.locator('.tab.on')).toHaveText('Mine');
  await expect(page.locator('.trow')).toContainText('Open one');
});

test('shows nothing that leads to a page that is not ready', async ({ page, request }) => {
  await workspaceWith(page, request, 'proj-siap', { tasks: [{ title: 'A task' }] });
  const pages = [
    '',
    '/mytasks',
    '/favorites',
    '/search',
    '/overview',
    '/projects',
    '/tasks',
    '/calendar',
    '/timeline',
    '/activity',
    '/members',
    '/archive',
    '/settings/projects',
    '/settings/members',
    '/settings/permissions',
  ];
  const tabs = ['overview', 'board', 'list', 'table', 'calendar', 'timeline', 'activity'].map(tab => `/project/WR/${tab}`);
  for (const path of [...pages, ...tabs, '/task/WR-1']) {
    await page.goto('/proj-siap' + path);
    await expect(page.locator('.side'), path).toBeVisible();
    await expect(page.getByText('Page not found'), path).toHaveCount(0);
    await expect(page.getByText('Something went wrong'), path).toHaveCount(0);
    const routes = await page.locator('[data-r]').evaluateAll(els => els.map(e => e.dataset.r));
    expect(
      routes.filter(r => HIDDEN.includes(r)),
      path,
    ).toEqual([]);
    await expect(page.locator('[data-a=share],[data-a=newTeam],[data-tab=files],[data-k=drawerTab],[data-in=uploadFiles]'), path).toHaveCount(0);
  }
});

test('keeps the choices in a dialog when an answer arrives', async ({ page, request }) => {
  await workspaceWith(page, request, 'pilih', { tasks: [{ title: 'Open one' }] });
  let answer;
  await page.route('**/commands', async route => {
    await new Promise(resolve => (answer = resolve));
    await route.continue();
  });
  await page.goto('/pilih/project/WR/list');
  await page.locator('.trow [data-a=ctxBtn]').click();
  await page.locator('.pop.floating').getByText('Mark complete').click();
  await page.getByRole('button', { name: 'Save view' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('View name').fill('Mine');
  await dialog.getByRole('button', { name: 'Layout' }).click();
  await page.getByRole('option', { name: 'Board' }).click();
  await dialog.evaluate(el => (el.dataset.old = 'yes'));
  await expect.poll(() => Boolean(answer)).toBe(true);
  answer();
  await expect(page.locator('[data-old]')).toHaveCount(0); // drawn again
  await expect(dialog.getByLabel('View name')).toHaveValue('Mine');
  await expect(dialog.getByRole('button', { name: 'Layout' })).toHaveText('Board');
});
