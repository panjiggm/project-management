import { expect, reload, saved, test, toast, workspaceWith } from './helpers.js';

const column = (page, name) => page.getByRole('region', { name, exact: true });
const card = (page, title) => page.locator('.kcard', { hasText: title });
const drawer = page => page.locator('.drawer');

test('adds a task on the board and moves it to Done', async ({ page, request }) => {
  await workspaceWith(page, request, 'task-papan', { tasks: [{ title: 'First', status: 'done' }] });
  await page.setViewportSize({ width: 1900, height: 900 }); // every column fits, so the board doesn't scroll while dragging
  await page.goto('/task-papan/project/WR/board');
  await page.getByRole('button', { name: 'Add task to To Do' }).click();
  await page.getByLabel('New task name').fill('Buy beans');
  await page.keyboard.press('Enter');
  await expect(card(page, 'Buy beans').locator('.key')).toHaveText('WR-2');
  await page.keyboard.press('Escape');
  await card(page, 'Buy beans').dragTo(column(page, 'Done').locator('[data-col-body]'));
  await expect(column(page, 'Done').locator('.kcard')).toHaveCount(2);
  await reload(page);
  await expect(column(page, 'Done').locator('.kcard')).toHaveCount(2);
});

test('changes the date, a label, the assignee and the description', async ({ page, request }) => {
  await workspaceWith(page, request, 'task-ubah', { tasks: [{ title: 'Edit me' }] });
  await page.goto('/task-ubah/project/WR/board');
  await card(page, 'Edit me').click();
  const pick = async (label, choose) => {
    await drawer(page).locator(`.kv [data-pop=${label}]`).first().click();
    await choose(page.locator('.pop.floating'));
  };
  await pick('assignee', pop => pop.getByRole('menuitemradio', { name: /Budi/ }).click());
  await pick('labels', pop => pop.getByRole('menuitemradio').first().click());
  await page.keyboard.press('Escape');
  await pick('date', pop => pop.getByRole('button', { name: 'Tomorrow' }).click());
  await page.locator('#d-desc').click();
  await page.keyboard.type('Two sugars');
  await page.keyboard.press('Escape');
  await reload(page);
  await card(page, 'Edit me').click();
  await expect(drawer(page).locator('.kv [data-pop=assignee]')).toContainText('Budi');
  await expect(drawer(page).locator('.kv [data-pop=labels]')).not.toContainText('Add labels');
  await expect(drawer(page).locator('.kv [data-field=due]')).toContainText('Tomorrow');
  await expect(page.locator('#d-desc')).toHaveText('Two sugars');
});

test('takes a subtask from a line of text to a task', async ({ page, request }) => {
  await workspaceWith(page, request, 'task-sub', { tasks: [{ title: 'Parent' }] });
  await page.goto('/task-sub/task/WR-1');
  await page.getByLabel('Add subtask').fill('Child');
  await page.keyboard.press('Enter');
  await page.getByRole('checkbox', { name: 'Complete subtask Child' }).click();
  await reload(page);
  await expect(page.getByRole('checkbox', { name: 'Reopen subtask Child' })).toBeVisible();
  await page.getByRole('button', { name: 'Child', exact: true }).click();
  await drawer(page).locator('[data-a=promoteSub]').click();
  await expect(toast(page, 'Converted “Child” to a task')).toBeVisible();
  await reload(page);
  await page.goto('/task-sub/project/WR/list');
  await expect(page.locator('.trow .key')).toHaveText(['WR-1', 'WR-2']);
});

test('deletes several tasks at once, with Undo', async ({ page, request }) => {
  await workspaceWith(page, request, 'task-massal', { tasks: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }] });
  await page.goto('/task-massal/project/WR/list');
  for (const title of ['One', 'Two']) await page.getByRole('checkbox', { name: `Select ${title}` }).click();
  await page.locator('[data-a=bulkDelete]').click();
  await page.locator('.modal').getByRole('button', { name: 'Delete 2 tasks' }).click();
  await expect(page.locator('.trow')).toHaveCount(1);
  await toast(page, 'Deleted 2 tasks').getByRole('button', { name: 'Undo' }).click();
  await reload(page);
  await expect(page.locator('.trow')).toHaveCount(3);
});

test('keeps what is being typed when an answer arrives', async ({ page, request }) => {
  await workspaceWith(page, request, 'task-ketik');
  await page.route('**/commands', async route => {
    await new Promise(resolve => setTimeout(resolve, 1000));
    await route.continue();
  });
  await page.goto('/task-ketik/project/WR/board');
  await page.getByRole('button', { name: 'New task' }).first().click();
  await page.getByRole('textbox', { name: 'Task name' }).fill('Zero');
  await page.getByRole('button', { name: 'Create task' }).click();
  await page.getByRole('button', { name: 'Add task to To Do' }).click();
  await page.getByLabel('New task name').pressSequentially('Still typing', { delay: 20 });
  await saved(page);
  await expect(page.getByLabel('New task name')).toHaveValue('Still typing');
  await expect(page.getByLabel('New task name')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card(page, 'Still typing').locator('.key')).toHaveText('WR-2');
});

test('opens a task from its link, also after it moved to another project', async ({ page, request, context }) => {
  const { command, projects, tasks } = await workspaceWith(page, request, 'task-link', {
    projects: [{ name: 'Web Redesign' }, { name: 'Mobile App' }],
    tasks: [{ title: 'Follow me' }],
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/task-link/project/WR/board');
  await card(page, 'Follow me').click();
  await expect(page).toHaveURL('/task-link/project/WR/board');
  await drawer(page).getByRole('button', { name: 'Copy link' }).click();
  await expect(toast(page, 'Link copied')).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(link).pathname).toBe('/task-link/task/WR-1');

  await command('task.move', { id: tasks[0], project: projects[1] });
  const other = await context.newPage();
  await other.goto(link);
  await expect(drawer(other).getByLabel('Task title')).toHaveValue('Follow me');
  await expect(other.getByRole('heading', { name: 'Mobile App' })).toBeVisible();
  await drawer(other).getByRole('button', { name: 'Close' }).click();
  await expect(other).toHaveURL('/task-link/project/MA/board');
  await other.goto('/task-link/task/WR-99');
  await expect(other.getByText('Page not found')).toBeVisible();
});

test('a click that takes a moment works right after typing', async ({ page, request }) => {
  await workspaceWith(page, request, 'tekan', { tasks: [{ title: 'Press me' }] });
  await page.goto('/tekan/task/WR-1');
  await page.locator('#d-desc').click();
  await page.keyboard.type('Two sugars');
  await saved(page);
  await drawer(page).getByRole('button', { name: 'Mark complete' }).click({ delay: 150 });
  await expect(drawer(page).getByRole('button', { name: 'Completed' })).toBeVisible();
});

test('keeps saying that a description is too long', async ({ page, request }) => {
  await workspaceWith(page, request, 'panjang', { tasks: [{ title: 'Essay' }] });
  await page.goto('/panjang/project/WR/board');
  await card(page, 'Essay').click();
  const editor = page.locator('#d-desc');
  const notice = drawer(page).getByRole('alert');
  await expect(editor).toBeVisible();
  await expect(notice).toBeHidden();
  // Putting it in directly: the browser's own editor needs seconds for text this long.
  await editor.evaluate(el => {
    el.textContent = 'word '.repeat(20_001);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(notice).toHaveText('Too long to save. Your latest changes are only on this screen until you shorten it.');
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  await card(page, 'Essay').click();
  await expect(notice).toBeVisible();
  expect((await editor.textContent()).length).toBe(100_005);
  await editor.fill('Short');
  await expect(notice).toBeHidden();
  await reload(page);
  await card(page, 'Essay').click();
  await expect(editor).toHaveText('Short');
});
