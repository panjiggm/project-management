import { beforeEach, expect, it, vi } from 'vitest';
import { clickToast, el, fire, reset, said, sent, settle, toasts } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: name => `<i class="${name}"></i>`, I: {}, LOGO: () => '', wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', () => ({
  ...{ go: () => {}, render: () => {}, fxSet: () => {}, fxc: () => '', focusKey: () => null, tryFocus: () => {}, autosize: () => {} },
  ...{ reduceMotion: () => true, showPage: () => {}, ROUTE_ICONS: {} },
}));
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: vi.fn(), upload: vi.fn() }));
const { fakeApi } = await import('./page.js');
const { ApiFailure, api, upload } = await import('../../src/sync/api.js');
const { D, S, filesOf, proj, task } = await import('../../src/core/store.js');
const { uploads } = await import('../../src/sync/uploads.js');
const { A, IN } = await import('../../src/actions/actions.js');
for (const name of ['files', 'drag-drop', 'rights']) await import(`../../src/actions/${name}.js`);
const { tellFailed } = await import('../../src/actions/files.js');
const { showProgress } = await import('../../src/views/files.js');
const { renderShell } = await import('../../src/shell/layout.js');
const { drawerHtml } = await import('../../src/overlays/drawer.js');
const { modalHtml } = await import('../../src/overlays/modals.js');
const { popHtml } = await import('../../src/overlays/popovers.js');
const { boardHtml } = await import('../../src/views/board.js');
const { actHtml } = await import('../../src/components/task-list.js');
const { searchAll } = await import('../../src/pages/search.js');

const MB = 1024 * 1024;
const aFile = (id, name, more) => ({ id, project: 'p1', task: null, name, size: 2 * MB, by: 'm2', at: 1_700_000_000_000, ...more });
const file = id => D().files.find(f => f.id === id);
const picked = (name, size = 5) => ({ name, size, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }) });
const tab = ui => {
  Object.assign(S.ui, { route: 'project', params: { id: 'p1', tab: 'files' }, ...ui });
  return renderShell();
};
beforeEach(async () => {
  uploads.clear();
  await settle();
  reset(S);
  api.mockReset().mockImplementation(fakeApi);
  upload.mockReset().mockImplementation(() => new Promise(() => {}));
  D().files = [aFile('f1', 'photo.png', { task: 't1' }), aFile('f2', 'plan.pdf'), aFile('f3', 'page.html')];
  Object.assign(S.ui, { fileQ: '', fileType: 'all', fileSort: 'date', fileView: 'grid', drafts: {} });
});

it('sends a rename, a detach and a delete, each with a way back', async () => {
  A.renameFile(el({ id: 'f1' }));
  expect(S.ui.modals[0]).toMatchObject({ value: 'photo.png', max: 200 });
  S.ui.modals.pop().run('new/name.png');
  expect([file('f1').name, said()]).toEqual(['new-name.png', 'Renamed to new-name.png']);
  clickToast();
  expect(file('f1').name).toBe('photo.png');
  A.detachFile(el({ id: 'f1' }));
  expect([file('f1').task, filesOf('t1'), said()]).toEqual([null, [], 'Removed photo.png from the task. It is still in Files.']);
  clickToast();
  expect(filesOf('t1')).toEqual([file('f1')]);
  A.delFile(el({ id: 'f1' }));
  A.confirmOk();
  expect([file('f1'), said()]).toEqual([undefined, 'Deleted photo.png']);
  clickToast();
  expect(file('f1').task).toBe('t1');
  await settle();
  expect(sent).toEqual([
    { type: 'file.rename', payload: { id: 'f1', name: 'new-name.png' } },
    { type: 'file.rename', payload: { id: 'f1', name: 'photo.png' } },
    { type: 'file.setTask', payload: { id: 'f1', task: null } },
    { type: 'file.setTask', payload: { id: 'f1', task: 't1' } },
    { type: 'file.delete', payload: { id: 'f1' } },
    { type: 'file.restore', payload: { id: 'f1' } },
  ]);
});
it.each(['', 'photo.png'])('renaming to "%s" sends nothing', async name => {
  A.renameFile(el({ id: 'f1' }));
  S.ui.modals.pop().run(name);
  await settle();
  expect([sent, file('f1').name]).toEqual([[], 'photo.png']);
});

it("offers only reading to someone who can't edit", () => {
  const menu = () => popHtml({ type: 'ctx', ctx: 'file', id: 'f1', x: 0, y: 0 });
  const all = () => tab() + tab({ fileView: 'list' }) + drawerHtml(task('t1')) + menu();
  const changes = ['type="file"', 'data-dropzone', 'renameFile', 'dupFile', 'delFile', 'detachFile'];
  for (const x of changes) expect(all()).toContain(x);
  for (const perm of ['view', 'comment']) {
    proj('p1').perm = perm;
    for (const x of changes) expect(all()).not.toContain(x);
    for (const x of ['previewFile', '/api/w/kopi/files/f1/content?download', 'copyLink']) expect(menu()).toContain(x);
  }
});
it("a shortcut or a drop can't add or change a file you may only view", async () => {
  proj('p1').perm = 'comment';
  for (const name of ['renameFile', 'detachFile', 'delFile', 'dupFile']) A[name](el({ id: 'f1' }));
  IN.uploadFiles({ files: [picked('a.txt')], dataset: { project: 'p1' }, value: 'x' });
  fire('drop', { dataTransfer: { files: [picked('a.txt')] }, target: { closest: () => ({ dataset: { dropzone: 'p1' } }) } });
  await settle();
  expect([sent, S.ui.modals, uploads.list()]).toEqual([[], [], []]);
  expect(said()).toBe('You can view this project, but not change it.');
});

it('only opens pictures and PDFs, and downloads everything', () => {
  const menu = id => popHtml({ type: 'ctx', ctx: 'file', id, x: 0, y: 0 });
  expect(['f1', 'f2', 'f3'].map(id => [menu(id).includes('Open<'), menu(id).includes('Download<')])).toEqual([
    [true, true],
    [true, true],
    [false, true],
  ]);
  const dialog = id => modalHtml({ type: 'filePreview', id });
  expect(dialog('f1')).toContain('<img src="/api/w/kopi/files/f1/content"');
  expect([dialog('f1'), dialog('f2'), dialog('f3')].map(html => html.includes('Open in new tab'))).toEqual([false, true, false]);
  for (const id of ['f1', 'f2', 'f3']) expect(dialog(id)).toContain(`href="/api/w/kopi/files/${id}/content?download"`);
});
it('shows small pictures in the grid, and only an icon for big ones and other files', () => {
  D().files.push(aFile('f4', 'big.jpg', { size: 5 * MB + 1 }), aFile('f5', 'drawing.svg'));
  const html = tab();
  expect([...html.matchAll(/<img src="([^"]+)" loading="lazy"/g)].map(m => m[1])).toEqual(['/api/w/kopi/files/f1/content']);
  expect(html).toContain('up to 50 MB each');
  expect(html).toContain('2.0 MB');
});
it('finds, filters and sorts files by what they are', () => {
  const names = ui => ['photo.png', 'plan.pdf', 'page.html'].filter(n => tab(ui).includes(`${n}</span>`));
  expect(names({ fileType: 'img' })).toEqual(['photo.png']);
  expect(names({ fileType: 'all', fileQ: 'P' })).toHaveLength(3);
  expect(names({ fileQ: 'plan' })).toEqual(['plan.pdf']);
  expect(searchAll('plan').files.map(f => f.id)).toEqual(['f2']);
  expect(searchAll('sari').people.map(m => m.id)).toEqual(['m2']);
});
it('counts attachments on a card', () => {
  expect(boardHtml(D().tasks, 'p:p1')).toContain('aria-label="1 attachments"');
});

it('sends the files of a new task to that task', async () => {
  A.newTask({ dataset: { project: 'p1' } });
  S.ui.form.title = 'Trip';
  IN.formFiles({ files: [picked('a.txt'), picked('b.txt'), picked('film.mov', 50 * MB + 1)], dataset: {}, value: 'x' });
  expect(said()).toBe('film.mov is too big. Files can be up to 50 MB.');
  A.formRmFile(el({ i: '0' }));
  expect(modalHtml(S.ui.modals[0])).toContain('b.txt');
  A.submitTask();
  const { id } = D().tasks.at(-1);
  expect(uploads.list()).toMatchObject([{ name: 'b.txt', slug: 'kopi', project: 'p1', task: id }]);
  await settle();
  expect(sent[0]).toMatchObject({ type: 'task.create', payload: { id } });
});
it('takes files that are dropped on a task, and keeps the page for any other drop', async () => {
  const prevented = vi.fn();
  const drop = zone => fire('drop', { preventDefault: prevented, dataTransfer: { files: [picked('a.txt')] }, target: { closest: () => zone } });
  drop(null);
  expect([prevented.mock.calls.length, uploads.list()]).toEqual([1, []]);
  S.ui.drawer = 't1';
  drop({ dataset: {} });
  expect(uploads.list()).toMatchObject([{ name: 'a.txt', project: 'p1', task: 't1' }]);
});

it('shows a running upload with Cancel, and a failed one with its reason', async () => {
  IN.uploadFiles({ files: [picked('a.txt')], dataset: { project: 'p1', task: 't1' }, value: 'x' });
  await vi.waitFor(() => expect(upload).toHaveBeenCalled());
  for (const html of [tab(), drawerHtml(task('t1'))]) {
    expect(html).toContain('a.txt');
    expect(html).toContain('data-a="cancelUpload"');
    expect(html).not.toContain('data-a="retryUpload"');
  }
  expect(() => showProgress(uploads.list()[0])).not.toThrow();
  A.cancelUpload(el({ id: uploads.list()[0].id }));
  expect(uploads.list()).toEqual([]);
  upload.mockRejectedValueOnce(new ApiFailure(413, 'FULL', 'This workspace is full.'));
  IN.uploadFiles({ files: [picked('b.txt'), picked('film.mov', 50 * MB + 1)], dataset: { project: 'p1' }, value: 'x' });
  await vi.waitFor(() => expect(uploads.list().map(u => u.state)).toEqual(['failed', 'failed']));
  const html = tab();
  for (const x of ['This workspace is full.', 'Files can be up to 50 MB.', '>Dismiss<']) expect(html).toContain(x);
  expect(html.split('data-a="retryUpload"')).toHaveLength(2);
  expect(drawerHtml(task('t1'))).not.toContain('b.txt');
});
it('says once that an upload failed when its row is not on the screen', async () => {
  upload.mockRejectedValue(new ApiFailure(404, 'NOT_FOUND', "That project doesn't exist anymore."));
  const failing = async () => {
    uploads.clear();
    IN.uploadFiles({ files: [picked('a.txt')], dataset: { project: 'p1' }, value: 'x' });
    await vi.waitFor(() => expect(uploads.list()[0].state).toBe('failed'));
    tellFailed();
  };
  tab();
  await failing();
  expect(toasts).toHaveLength(0);
  S.ui.route = 'home';
  await failing();
  tellFailed();
  expect([toasts.length, said()]).toEqual([1, "a.txt wasn't uploaded. That project doesn't exist anymore."]);
});

it('copies a file, or says why not', async () => {
  api.mockResolvedValueOnce({ seq: 1 });
  await A.dupFile(el({ id: 'f1' }));
  expect(api).toHaveBeenCalledWith('/api/w/kopi/files/f1/copy', { method: 'POST', body: { id: expect.stringMatching(/^[0-9a-f-]{36}$/) } });
  expect(said()).toBe('File duplicated');
  api.mockRejectedValueOnce(new ApiFailure(413, 'FULL', 'This workspace is full.'));
  await A.dupFile(el({ id: 'f1' }));
  expect(said()).toBe('This workspace is full.');
});
it('gives the space back when someone cancels', async () => {
  IN.uploadFiles({ files: [picked('a.txt')], dataset: { project: 'p1' }, value: 'x' });
  await settle();
  const [{ id }] = uploads.list();
  A.cancelUpload(el({ id }));
  expect(api).toHaveBeenLastCalledWith(`/api/w/kopi/files/${id}/content`, { method: 'DELETE', body: {} });
  expect(uploads.list()).toEqual([]);
});
it('makes one copy when it has to ask twice', async () => {
  const copyId = () => api.mock.lastCall[1].body.id;
  api.mockRejectedValueOnce(new ApiFailure(0, 'OFFLINE', 'No answer.'));
  await A.dupFile(el({ id: 'f1' }));
  const first = copyId();
  await A.dupFile(el({ id: 'f2' }));
  expect(copyId()).not.toBe(first);
  await A.dupFile(el({ id: 'f1' }));
  expect(copyId()).toBe(first);
  // Answered, so the next one is a new copy.
  await A.dupFile(el({ id: 'f1' }));
  expect(copyId()).not.toBe(first);
  // No answer, but the copy is there: whoever asks again wants another.
  api.mockRejectedValueOnce(new ApiFailure(0, 'OFFLINE', 'No answer.'));
  await A.dupFile(el({ id: 'f1' }));
  const arrived = copyId();
  D().files.push(aFile(arrived, 'photo copy.png'));
  await A.dupFile(el({ id: 'f1' }));
  expect(copyId()).not.toBe(arrived);
});
it('copies a link that opens the file', async () => {
  const writeText = vi.fn().mockResolvedValue();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  await A.copyLink(el({ id: 'p1' }));
  expect(writeText).toHaveBeenCalledWith('https://app.test/kopi/project/WR');
  await A.copyLink(el({ id: 'f1' }));
  expect(writeText).toHaveBeenCalledWith('https://app.test/kopi/project/WR/files?file=f1');
});
it('says in the activity what was uploaded, and where', () => {
  const text = a =>
    actHtml({ by: 'm2', at: 1, project: 'p1', ...a })
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ');
  expect(text({ verb: 'uploaded', task: 't1', extra: 'photo.png' })).toContain('Sari uploaded photo.png to Task t1');
  expect(text({ verb: 'uploaded', task: null, extra: 'photo.png' })).toContain('Sari uploaded photo.png to Project WR');
});
