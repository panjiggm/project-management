import { PASSWORD, expect, joined, mailsTo, newestLink, reload, signInThere, test, toast, verifiedAccount, workspaceWith } from './helpers.js';

const row = (page, who) => page.locator('tr[data-ctx=member]', { hasText: who });
const menuOf = async (page, who, action) => {
  await row(page, who).getByRole('button', { name: 'Member options' }).click();
  await page.locator(`.pop.floating [data-a=${action}]`).click();
};

test('manages members', async ({ page, request }) => {
  await workspaceWith(page, request, 'anggota');
  await page.goto('/anggota/members');
  await page.getByRole('button', { name: 'Invite member' }).click();
  await page.getByLabel('Email addresses').fill('rina@e2e.test, joko');
  await page.getByRole('button', { name: 'Send invites' }).click();
  await expect(page.getByText("joko isn't a valid email address")).toBeVisible();
  await page.getByLabel('Email addresses').fill('rina@e2e.test, joko@e2e.test');
  await page.getByRole('button', { name: 'Send invites' }).click();
  await expect(toast(page, '2 invitations sent')).toBeVisible();
  await expect(row(page, 'rina@e2e.test')).toContainText('Invited');
  expect(await mailsTo(request, 'joko@e2e.test')).toHaveLength(1);
  await row(page, 'rina@e2e.test').getByRole('button', { name: 'Member', exact: true }).click();
  await page.locator('.pop.floating').getByRole('button', { name: 'Guest' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Make guest' }).click();
  await expect(toast(page, 'rina is now a Guest')).toBeVisible();
  await menuOf(page, 'joko@e2e.test', 'removeMember');
  await page.locator('.modal').getByRole('button', { name: 'Cancel invitation' }).click();
  await expect(row(page, 'joko@e2e.test')).toHaveCount(0);
  await reload(page);
  await expect(page.locator('tr[data-ctx=member]')).toHaveCount(2);
  await expect(row(page, 'rina@e2e.test')).toContainText('Guest');
});

test('a removed person leaves at once', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'pamit', { tasks: [{ title: 'Buy beans' }] });
  const other = await joined(browser, request, owner, { email: 'tono@e2e.test', name: 'Tono Hadi', project: owner.projects[0], perm: 'edit' });
  await owner.command('task.update', { id: owner.tasks[0], patch: { assignee: other.me } });
  await other.page.goto('/pamit/project/WR/list');
  await expect(other.page.locator('.trow')).toContainText('Tono Hadi');
  await page.goto('/pamit/project/WR/list');
  await expect(page.locator('.trow')).toContainText('Tono Hadi');
  await page.goto('/pamit/members');
  await expect(row(page, 'Tono Hadi')).toContainText('Online');
  await menuOf(page, 'Tono Hadi', 'removeMember');
  await expect(page.locator('.modal')).toContainText('1 open task');
  await page.locator('.modal').getByRole('button', { name: 'Remove member' }).click();
  await expect(other.page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(row(page, 'Tono Hadi')).toHaveCount(0);
  await page.goto('/pamit/project/WR/list');
  await expect(page.locator('.trow')).toContainText('Unassigned');
  other.check();
});

test("a member can't change roles or settings", async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'aturan');
  const other = await joined(browser, request, owner, { email: 'wati@e2e.test', name: 'Wati Lestari' });
  await other.page.goto('/aturan/members');
  await expect(row(other.page, 'Budi Santoso')).toContainText('Owner');
  await expect(other.page.getByRole('button', { name: 'Invite member' })).toHaveCount(0);
  await expect(other.page.locator('[data-pop=role]')).toHaveCount(0);
  await other.page.goto('/aturan/settings/workspace');
  await expect(other.page.getByText('/aturan')).toBeVisible();
  await expect(other.page.locator('.set-body button, .set-body input:enabled')).toHaveCount(0);
  await other.page.goto('/aturan/settings/permissions');
  await expect(other.page.getByLabel('Members can create projects')).toBeDisabled();
  // The other person sees a new role at once, with what comes with it.
  await page.goto('/aturan/members');
  await row(page, 'Wati').getByRole('button', { name: 'Member', exact: true }).click();
  await page.locator('.pop.floating').getByRole('button', { name: 'Admin' }).click();
  await expect(other.page.getByLabel('Members can create projects')).toBeEnabled();
  await other.page.getByLabel('Members can create projects').click();
  await other.page.goto('/aturan/settings/profile');
  await other.page.getByLabel('Job title').fill('Barista');
  await other.page.getByRole('button', { name: 'Save profile' }).click();
  await expect(toast(other.page, 'Profile updated')).toBeVisible();
  await page.goto('/aturan/settings/permissions');
  await expect(page.getByLabel('Members can create projects')).not.toBeChecked();
  await page.goto('/aturan/members');
  await row(page, 'Wati').locator('[data-a=go]').click();
  await expect(page.locator('.page')).toContainText('Barista');
  other.check();
});

const invite = (owner, email) => owner.command('member.invite', { people: [{ id: crypto.randomUUID(), email }], role: 'member' });
const joinTitle = page => page.getByRole('heading', { name: 'Join Studio' });

test('joins from an invitation', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'undang');
  await invite(owner, 'lina@e2e.test');
  await page.goto('/undang/members');
  await expect(row(page, 'lina@e2e.test')).toContainText('Invited');
  const theirs = await (await browser.newContext()).newPage();
  await theirs.goto(await newestLink(request, 'lina@e2e.test'));
  await expect(joinTitle(theirs)).toBeVisible();
  await theirs.getByRole('button', { name: 'Create account' }).click();
  await expect(theirs.getByLabel('Work email')).toHaveValue('lina@e2e.test');
  await theirs.getByLabel('Full name').fill('Lina Sari');
  await theirs.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await theirs.getByRole('button', { name: 'Create account' }).click();
  await expect(theirs.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await theirs.goto(await newestLink(request, 'lina@e2e.test', 1));
  await expect(theirs.getByLabel('Email')).toHaveValue('lina@e2e.test');
  await signInThere(theirs, 'lina@e2e.test');
  await expect(joinTitle(theirs)).toBeVisible();
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs).toHaveURL('/undang');
  await expect(theirs.getByRole('heading', { name: /, Lina$/ })).toBeVisible();
  await expect(row(page, 'Lina Sari')).toContainText('Active');
});

test('someone with an account joins', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'punya');
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await workspaceWith(theirs, request, 'lama');
  await invite(owner, 'lama@e2e.test');
  const link = await newestLink(request, 'lama@e2e.test');
  await theirs.goto(link);
  // Cancelled while they were looking at it.
  await theirs.route('**/invites/accept', r => r.fulfill({ status: 404, json: { error: { code: 'INVITE_INVALID', message: 'Too late' } } }));
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs.getByText('has expired or was already used')).toBeVisible();
  await theirs.unroute('**/invites/accept');
  await theirs.reload();
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs).toHaveURL('/punya');
  await theirs.goto('/lama');
  await theirs.goto(link);
  await expect(theirs).toHaveURL('/punya');
  // The same email opened on their phone, where they aren't signed in.
  const phone = await (await browser.newContext()).newPage();
  await phone.goto(link);
  await expect(phone.getByText('Already joined? Sign in to open the workspace.')).toBeVisible();
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await signInThere(phone, 'lama@e2e.test');
  await expect(phone).toHaveURL('/punya');
});

test('explains which account to use', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'tukar');
  await invite(owner, 'mira@e2e.test');
  await verifiedAccount(request, 'mira@e2e.test', 'Mira');
  const theirs = await (await browser.newContext()).newPage();
  await workspaceWith(theirs, request, 'bukan');
  await theirs.goto((await mailsTo(request, 'mira@e2e.test'))[0]);
  await expect(theirs.getByText("This invitation is for mira@e2e.test. You're signed in as bukan@e2e.test.")).toBeVisible();
  await theirs.getByRole('button', { name: 'Switch account' }).click();
  await expect(theirs.getByLabel('Email')).toHaveValue('mira@e2e.test');
  await signInThere(theirs, 'mira@e2e.test');
  await theirs.getByRole('button', { name: 'Join workspace' }).click();
  await expect(theirs).toHaveURL('/tukar');
});

test('explains an old invitation', async ({ page, request }) => {
  await page.goto('/invite/tidak-ada');
  await expect(page.getByText('This invitation has expired or was already used. Ask for a new one.')).toBeVisible();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/login?next=%2Finvite%2Ftidak-ada');
  await workspaceWith(page, request, 'basi');
  await page.goto('/invite/tidak-ada');
  await page.getByRole('button', { name: 'Go to Home' }).click();
  await expect(page).toHaveURL('/basi');
});

const share = page => page.locator('.modal', { hasText: 'Share “' });

test('opens a private project for someone', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'rahasia', { projects: [{ name: 'Payroll' }], tasks: [{ title: 'Count beans' }] });
  await owner.command('project.setAccess', { id: owner.projects[0], access: 'private' });
  const sari = await joined(browser, request, owner, { email: 'sari-rahasia@e2e.test' });
  await sari.page.goto('/rahasia/projects');
  await sari.page.locator('.content').getByText('Payroll').click();
  await sari.page.getByRole('button', { name: 'Request access' }).click();
  await expect(sari.page.getByRole('button', { name: 'Requested' })).toBeDisabled();

  await page.goto('/rahasia/project/PAY/board');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await share(page).getByLabel('Add people').pressSequentially('sari');
  await share(page)
    .getByRole('button', { name: /Sari Dewi/ })
    .click();
  await expect(toast(page, 'Sari Dewi can now edit Payroll')).toBeVisible();
  await expect(sari.page.locator('.kcard')).toContainText('Count beans');
  sari.check();
});

test('shows a new project to members at once, and takes it from someone who becomes a guest', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'muncul', { projects: [{ name: 'Website' }] });
  const sari = await joined(browser, request, owner, { email: 'sari-muncul@e2e.test' });
  await owner.command('project.addMember', { id: owner.projects[0], member: sari.me, perm: 'edit' });
  await sari.page.goto('/muncul');
  const list = sari.page.locator('#side-projects');
  await expect(list).toContainText('Website');
  await page.goto('/muncul/projects');
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name').fill('Open house');
  await page.locator('.modal').getByRole('button', { name: 'Create project' }).click();
  await expect(list).toContainText('Open house');
  await owner.command('member.setRole', { id: sari.me, role: 'guest' });
  await expect(list).not.toContainText('Open house');
  await expect(list).toContainText('Website');
  sari.check();
});

test('a shared link to a private project asks for access', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'tautan', { projects: [{ name: 'Payroll' }], tasks: [{ title: 'Count beans' }] });
  await owner.command('project.setAccess', { id: owner.projects[0], access: 'private' });
  const sari = await joined(browser, request, owner, { email: 'sari-tautan@e2e.test' });
  for (const path of ['project/PAY/list', 'task/PAY-1']) {
    await sari.page.goto('/tautan/' + path);
    await expect(sari.page.getByRole('heading', { name: "You don't have access" })).toBeVisible();
    await expect(sari.page.getByRole('button', { name: 'Request access' })).toBeVisible();
    await expect(sari.page.getByText('Count beans')).toHaveCount(0);
  }
  sari.check();
});

test('closes a project that is no longer shared', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'dicabut', { projects: [{ name: 'Payroll' }], tasks: [{ title: 'Count beans' }] });
  const [id] = owner.projects;
  await owner.command('project.setAccess', { id, access: 'private' });
  const sari = await joined(browser, request, owner, { email: 'sari-dicabut@e2e.test' });
  await owner.command('project.addMember', { id, member: sari.me, perm: 'edit' });
  await sari.page.goto('/dicabut/task/PAY-1');
  await expect(sari.page.locator('.drawer')).toContainText('Count beans');
  await sari.page.locator('#d-cmt').fill('Half a comment');

  await page.goto('/dicabut/project/PAY/board');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await share(page).getByRole('button', { name: 'Permission for Sari Dewi' }).click();
  await page.getByRole('option', { name: 'Remove from project' }).click();
  await expect(toast(page, 'Removed Sari Dewi')).toBeVisible();
  await expect(sari.page.locator('.drawer')).toHaveCount(0);
  await expect(sari.page.getByRole('heading', { name: "You don't have access" })).toBeVisible();
  await expect(toast(sari.page, "Your comment wasn't posted").getByRole('button', { name: 'Copy text' })).toBeVisible();
  sari.check();
});

test('a guest sees only their project', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'tamu', {
    projects: [{ name: 'Website' }, { name: 'Payroll' }],
    tasks: [{ title: 'Paint beans' }, { title: 'Count beans', project: 1 }],
  });
  await page.goto('/tamu/project/WEB/board');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await share(page).getByLabel('Add people').fill('tamu-1@e2e.test');
  await share(page).getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(toast(page, 'Invitation sent to tamu-1@e2e.test')).toBeVisible();

  const guest = await joined(browser, request, owner, { email: 'tamu-2@e2e.test', role: 'guest', project: owner.projects[0], perm: 'comment' });
  await guest.page.goto('/tamu');
  const side = guest.page.getByRole('navigation', { name: 'Main' });
  await expect(side).toContainText('Website');
  await expect(side).not.toContainText('Payroll');
  await expect(side.getByRole('button', { name: /Members|Teams/ })).toHaveCount(0);
  await guest.page.keyboard.press('ControlOrMeta+k');
  await guest.page.getByRole('combobox').fill('beans');
  await expect(guest.page.getByRole('option', { name: /Paint beans/ })).toBeVisible();
  await expect(guest.page.getByRole('option', { name: /Count beans/ })).toHaveCount(0);
  await guest.page.goto('/tamu/search?q=beans');
  await expect(guest.page.locator('.content')).not.toContainText('Count beans');
  await guest.page.goto('/tamu/project/PAY/board');
  await expect(guest.page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  guest.check();
});

test('makes, changes and deletes a team', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'regu', { projects: [{ name: 'Website' }] });
  const sari = await joined(browser, request, owner, { email: 'sari-regu@e2e.test' });
  await sari.page.goto('/regu');
  await page.goto('/regu/teams');
  await page.locator('.content').getByRole('button', { name: 'New team' }).first().click();
  const dialog = page.locator('.modal');
  await expect(dialog.locator('.iconpick rect[width="14"][height="14"]')).toHaveCount(0); // what an unknown icon looks like
  await dialog.getByLabel('Team name').fill('Design');
  await dialog.getByText('Sari Dewi').click();
  await dialog.getByRole('button', { name: 'Create team' }).click();
  await expect(page.getByRole('heading', { name: 'Design' })).toBeVisible();
  await expect(page.locator('.content')).toContainText('Sari Dewi');
  await expect(sari.page.getByRole('navigation', { name: 'Main' })).toContainText('Design');

  await page.getByRole('button', { name: 'Edit team' }).click();
  await dialog.getByLabel('Team name').fill('Looks');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(sari.page.getByRole('navigation', { name: 'Main' })).toContainText('Looks');

  await page.goto('/regu/project/WEB/overview');
  await page.getByRole('button', { name: 'Project settings' }).click();
  await dialog.getByRole('button', { name: 'Team' }).click();
  await page.getByRole('option', { name: 'Looks' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await reload(page);
  await page.locator('.content').getByRole('button', { name: 'Looks' }).click();
  await expect(page.locator('.content')).toContainText('Website');

  await page.getByRole('button', { name: 'Edit team' }).click();
  await dialog.getByRole('button', { name: 'Delete team' }).click();
  await dialog.getByRole('button', { name: 'Delete team' }).click();
  await expect(toast(page, 'Deleted Looks')).toBeVisible();
  await expect(sari.page.getByRole('navigation', { name: 'Main' })).not.toContainText('Looks');
  await page.goto('/regu/project/WEB/overview');
  await expect(page.locator('.kv')).toContainText('No team');
  await page.goto('/regu/members');
  await expect(row(page, 'Sari Dewi')).toContainText('No team');
  sari.check();
});

const box = page => page.getByRole('textbox', { name: 'Comment' });
const side = page => page.getByRole('navigation', { name: 'Main' });

test('talks about a task', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'obrolan', { tasks: [{ title: 'Essay' }] });
  const sari = await joined(browser, request, owner, { email: 'sari-obrolan@e2e.test' });
  await sari.page.goto('/obrolan');
  await page.goto('/obrolan/task/WR-1');
  await box(page).pressSequentially('Can you look, @sar');
  await page.locator('.pop').getByRole('button', { name: 'Sari Dewi' }).click();
  await box(page).pressSequentially('please?');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.locator('.cmt .mention')).toHaveText('@Sari Dewi');
  await expect(box(page)).toHaveValue('');

  await expect(side(sari.page).getByRole('button', { name: /^Inbox/ })).toHaveText('Inbox1');
  await side(sari.page)
    .getByRole('button', { name: /^Inbox/ })
    .click();
  await sari.page.getByRole('button', { name: /mentioned you in Essay/ }).click();
  await expect(side(sari.page).getByRole('button', { name: /^Inbox/ })).toHaveText('Inbox');
  await sari.page.getByRole('textbox', { name: 'Reply' }).fill('Looks good');
  await sari.page.getByRole('button', { name: 'Reply', exact: true }).click();

  const reply = page.locator('.cmt', { hasText: 'Looks good' });
  await expect(reply).toContainText('Sari Dewi');
  await reply.getByRole('button', { name: 'Add reaction' }).click();
  await page.getByRole('button', { name: 'React 🎉' }).click();
  const seen = sari.page.locator('.cmt', { hasText: 'Looks good' });
  await expect(seen.getByRole('button', { name: '🎉 1' })).toBeVisible();

  await seen.getByRole('button', { name: 'Delete comment' }).click();
  await expect(reply).toHaveCount(0);
  await toast(sari.page, 'Comment deleted').getByRole('button', { name: 'Undo' }).click();
  await expect(reply.getByRole('button', { name: '🎉 1' })).toBeVisible();
  await reload(sari.page);
  await sari.page.goto('/obrolan/task/WR-1');
  await expect(sari.page.locator('.cmt')).toHaveCount(2);
  sari.check();
});

test('turns off a kind of notification', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'hening', { tasks: [{ title: 'Essay' }, { title: 'Poem' }] });
  const sari = await joined(browser, request, owner, { email: 'sari-hening@e2e.test' });
  await sari.page.goto('/hening/settings/notifications');
  const saved = sari.page.waitForResponse('**/api/me/notif-prefs');
  await sari.page.getByRole('checkbox', { name: 'Assignments' }).click();
  expect((await saved).status()).toBe(200);
  await owner.command('task.update', { id: owner.tasks[0], patch: { assignee: sari.me } });
  await owner.command('comment.create', { id: crypto.randomUUID(), task: owner.tasks[1], text: 'Hi', mentions: [sari.me] });
  await sari.page.goto('/hening/notifications');
  await expect(sari.page.locator('.nrow')).toHaveCount(1);
  await expect(sari.page.locator('.nrow')).toContainText('mentioned you in Poem');
  await sari.page.goto('/hening/settings/notifications');
  await expect(sari.page.getByRole('checkbox', { name: 'Assignments' })).not.toBeChecked();
  sari.check();
});

test('keeps a comment that was refused', async ({ page, request, browser }) => {
  const owner = await workspaceWith(page, request, 'tertolak', { tasks: [{ title: 'Essay' }] });
  const sari = await joined(browser, request, owner, { email: 'sari-tertolak@e2e.test', project: owner.projects[0], perm: 'edit' });
  await sari.page.goto('/tertolak/task/WR-1');
  await box(sari.page).fill('A long story');
  await sari.context.setOffline(true);
  await sari.page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(sari.page.locator('.cmt')).toContainText('A long story');
  await owner.command('project.setPerm', { id: owner.projects[0], member: sari.me, perm: 'view' });
  await sari.context.setOffline(false);
  await expect(toast(sari.page, "Your comment wasn't posted.")).toBeVisible();
  await expect(sari.page.locator('.cmt')).toHaveCount(0);
  await expect(box(sari.page)).toHaveCount(0);
  await expect(sari.page.locator('.drawer')).toContainText('A long story');
  await expect(sari.page.locator('.drawer').getByRole('button', { name: 'Copy text' })).toBeVisible();
  sari.check();
});
