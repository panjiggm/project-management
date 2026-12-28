import { test as plain } from '@playwright/test';
import { expect, workspaceWith } from './helpers.js';

const EVIL = `"'><img src=x onerror="window.__xss=1">`;
const DESC = `${EVIL}<img src=x onerror="window.__xss=1"><a href="javascript:window.__xss=1">x</a><p>Fine</p>`;

/* The plain test and no security policy, because that would hide a mistake here. */
plain.use({ bypassCSP: true, extraHTTPHeaders: { 'cf-connecting-ip': '10.99.0.1' } });
plain('runs nothing that someone typed', async ({ page, request }) => {
  const projects = [{ name: `Bad ${EVIL}`, desc: EVIL }];
  const tasks = [{ title: EVIL, desc: DESC, due: '2027-01-01', assignee: null, priority: 'high' }];
  const { command, ...ids } = await workspaceWith(page, request, 'jahat', { projects, tasks });
  const [project] = ids.projects;
  const view = crypto.randomUUID();
  const subtask = crypto.randomUUID();
  await command('subtask.create', { id: subtask, task: ids.tasks[0], title: EVIL });
  await command('subtask.update', { id: subtask, patch: { note: EVIL } });
  await command('milestone.create', { id: crypto.randomUUID(), project, name: EVIL, date: '2027-01-02' });
  await command('view.create', { id: view, project, name: EVIL, type: 'list', filters: [] });
  await command('favorite.set', { kind: 'project', id: project, on: true });
  await command('favorite.set', { kind: 'task', id: ids.tasks[0], on: true });

  const { projects: saved } = await (await page.request.get('/api/w/jahat/bootstrap')).json();
  const { key } = saved[0];
  const pages = ['', '/mytasks', '/favorites', '/search', '/overview', '/projects', '/tasks', '/calendar', '/timeline', '/activity', '/archive'];
  const tabs = ['overview', 'board', 'list', 'table', 'calendar', 'timeline', 'activity', `v:${view}`].map(tab => `/project/${key}/${tab}`);
  const check = async where => {
    await expect(page.locator('.side'), where).toContainText('Bad "\'><img');
    await expect(page.locator('img[src="x"], a[href^="javascript" i]'), where).toHaveCount(0);
    expect(await page.evaluate(() => window.__xss), where).toBeUndefined();
  };
  for (const path of [...pages, ...tabs]) {
    await page.goto('/jahat' + path);
    await check(path);
  }
  await page.goto(`/jahat/task/${key}-1`);
  await expect(page.locator('#d-desc')).toContainText('Fine');
  await check('task');
  await page.locator('[data-a=openSub]').first().click();
  await expect(page.locator('#s-note')).toHaveValue(EVIL);
  await check('subtask');
  await page.goto('/jahat/search');
  await page.locator('#search-page-q').fill('img');
  await expect(page.locator('.content mark').first()).toBeVisible();
  await check('search results');
});
