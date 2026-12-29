# Assist Projects

A calm, structured project management workspace: home dashboard, inbox, my tasks, projects with
board / list / table / calendar / timeline / files views, members, teams, activity and settings. Claude
and Grok Bot can read and change projects and tasks too ([Connecting Claude or Grok Bot](#connecting-claude-or-grok-bot)).

The browser app is plain JavaScript ES modules and CSS, bundled by [Vite](https://vite.dev), without a
UI framework. One Cloudflare Worker serves it together with the API, and stores its data in D1 and files in R2.

![Assist Projects home dashboard](docs/preview.png)

## Getting started

Requires Node.js 22.19+ or 24+ (`.nvmrc` pins 22).

1. Run `npm install`.
2. Copy `.dev.vars.example` to `.dev.vars` and fill in both values. Only the emails listed there, and people who
   were invited to a workspace, can sign up.
3. Run `npm run db:migrate:local`, and again whenever there is a new migration.
4. Run `npm run dev` and open http://localhost:5173.

Emails are not sent on your computer. Open http://localhost:5173/api/dev/outbox to find the links for
verifying an address or accepting an invitation.

```bash
npm run build     # production build
npm test          # unit and Worker tests
npm run test:e2e  # browser tests on a built copy; run "npx playwright install chromium" once first
npm run lint      # ESLint
npm run format    # Prettier
```

## Project structure

```
index.html              HTML entry; loads src/main.js
public/                 brand mark, and the security headers (_headers)
cloudflare.config.ts    the Worker: one configuration per environment
migrations/             D1 migrations, made with "npm run db:generate"
shared/                 rules that the browser and the Worker both use
test/                   unit, worker and e2e tests
vite.config.js          Vite config, including the Lucide icon-subset plugin
eslint.config.js        lint rules (ESLint flat config); formatting by Prettier (.prettierrc.json)
.github/workflows/      CI, and the staging deploy
docs/preview.png        README screenshot
src/
  main.js               entry: imports styles and modules, then boots the app
  styles/
    index.css           imports every stylesheet in cascade order
    tokens.css          colours, spacing, type, radius, the shared --gutter
    base.css  components.css  shell.css  panels.css  overlays.css  states.css  motion.css  responsive.css
    views/              list, board, table, calendar, timeline, projects & files
    pages/              settings, auth & onboarding
  core/                 utilities, constants, icons, store (state + lookups), theme
  sync/                 talks to the API: session, account, preferences, connected apps, the queue of changes, live updates
  ui/                   shared render helpers, toasts, the select dropdown
  shell/                render loop and router, sidebar/topbar layout, skeletons, view engine
  components/           task list renderer
  pages/                one module per route
  views/                project views: board, table, calendar, timeline, files, overview
  overlays/             task drawer, modals, popovers, context menu, command palette
  features/             teams, subtasks, archive (rendering)
  actions/              user actions, event wiring, keyboard shortcuts, drag and drop
worker/
  index.js              the API entry; everything under /api and /.well-known
  auth.js  session.js   sign-in with Better Auth
  oauth.js              lets apps such as Claude act for someone, and ends that
  mcp/                  what Claude talks to (/api/mcp): the tools
  routes/               one module per group of addresses
  access.js             who may see and change what
  invites.js            invitations by email
  html.js               cleans task descriptions
  read/                 turns rows into the data that the pages use
  commands/             every change a browser can ask for
  db/                   Drizzle schema
  email/                templates and sending
  files.js              the only module that touches the bucket with files
  live.js               the live connection
  cleanup.js  purge.js  every day: old records, and what was deleted a week ago
  room.js               Durable Object that tells browsers about changes, and who is online
```

### Layers

Dependencies point downward:

1. `core/` depends on nothing else in the app.
2. `ui/`, `shell/`, `components/`, `pages/`, `views/`, `overlays/` and `features/` render HTML from state.
3. `actions/` change state and re-render. Each action module registers its handlers on the
   shared action table (`A`) when it loads, so `main.js` imports them after `actions/actions.js`.

## People and access

| In a workspace                             | Owner | Admin | Member                                   | Guest |
| ------------------------------------------ | ----- | ----- | ---------------------------------------- | ----- |
| Create projects                            | yes   | yes   | if the workspace allows it               | no    |
| Invite people                              | yes   | yes   | guests to their own projects, if allowed | no    |
| Change roles, teams and workspace settings | yes   | yes   | no                                       | no    |
| Delete the workspace                       | yes   | no    | no                                       | no    |

In a project someone can **view**, **comment**, **edit** or have **full access**; each includes the ones before it.
The lead has full access, and so do owners and admins, except in private projects that they aren't in. Members can
comment in every project that isn't private. Guests see only the projects they were added to, and can at most
comment. They get no email addresses, teams or other people. `worker/access.js` decides all of this; the browser
only hides what would be refused (`src/actions/rights.js`).

An invitation is a link in an email that works for 7 days, only for that address, and lets that address sign up.
A workspace can send 50 a day, and so can a person in all their workspaces together, 20 at a time and one per minute to the same person.

Someone who is mentioned, gets a task, or has a task that was commented on or moved gets a notification in the app.
Settings → Notifications turns each kind off. There are no emails about these.

### Two-factor authentication

Settings → Two-factor authentication asks for a code from an authenticator app at every sign-in with a password.
Ten recovery codes, each for one sign-in, are for when the phone is gone. Without those either, only the owner of
the server can open the account again ([docs/deploy.md](docs/deploy.md)). Signing in with Google doesn't ask for a code.

## Connecting Claude or Grok Bot

Claude and Grok Bot can work with your projects and tasks over [MCP](https://modelcontextprotocol.io). The address is
`https://projects.assistlabs.co/api/mcp` (staging: `https://projects-staging.assistlabs.co/api/mcp`). Settings →
Connected apps shows it with a copy button while nothing is connected.

- **Claude on the web:** in Claude's settings, under Connectors, add a custom connector and paste the address. The menu
  names change now and then. The connector then also works in the desktop and phone apps.
- **Claude Code:** run the command below, then `/mcp` inside Claude Code to sign in.

  ```bash
  claude mcp add --transport http assist-projects https://projects.assistlabs.co/api/mcp
  ```

- **Grok Bot:** give it the address in the chat and ask it to connect. It comes from the makers of Cursor, so the page
  where you press Allow may show that name, and `www.cursor.com` as where you'll be sent.

The browser opens, you sign in as usual and press Allow. Only Claude and Grok Bot on the web, and apps on your own computer that take the answer over `http` on `localhost`, `127.0.0.1` or
`[::1]`, can connect. A desktop app with its own scheme, such as `cursor://…`, is refused too.

| Tool                   | What it does                                                              |
| ---------------------- | ------------------------------------------------------------------------- |
| `list_workspaces`      | your workspaces and your role in each                                     |
| `list_members`         | the people you may see, to give them tasks                                |
| `list_projects`        | the projects you can open                                                 |
| `get_project`          | one project with its description, milestones and task counts              |
| `search_tasks`         | tasks by title or number, project, status, priority, label, person or due |
| `get_task`             | one task with its description, subtasks and what it waits for             |
| `create_project`       | a new project, led by you, from a template if you like                    |
| `update_project`       | name, description, status, icon, color and dates                          |
| `set_project_archived` | archive or restore a project                                              |
| `create_task`          | a new task, with subtasks                                                 |
| `update_tasks`         | change 1 to 50 tasks, all or none                                         |
| `move_task`            | move a task to another project                                            |
| `set_tasks_archived`   | archive or restore 1 to 50 tasks                                          |
| `add_subtask`          | add a subtask                                                             |
| `update_subtask`       | title, done, person and due date of a subtask                             |

Claude can't delete anything, and it can't touch comments, files, members, teams, access or workspace settings. It can
read milestones and subtask notes but not change them, and it can't change who leads a project. One change to access
comes with assigning: as in the app, a member who gets a task or subtask in a project that is open to the workspace joins it.

A connection acts as you: it sees and changes what you may, in every workspace you are in now or join later, and the
changes carry your name. Disconnect it in Settings → Connected apps, which takes effect at once. A new password (changed
or reset) ends every connection. Signing out doesn't, also not "Sign out of all other sessions". After 30 days without
use Claude has to connect again. Each person can make 120 requests a minute.

## Data

| What                                                                               | Where                                                |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Accounts, workspaces, members, teams, projects, tasks, comments, notifications     | D1                                                   |
| The contents of files                                                              | R2                                                   |
| Theme, notification choices and other preferences                                  | D1, with your account                                |
| Which apps you connected, and their tokens                                         | D1                                                   |
| How a view is sorted, filtered and grouped, the collapsed sidebar, recent searches | `localStorage`, on this device                       |
| Changes that are not saved yet, unsent comments, and uploads                       | Memory only. The browser warns before the tab closes |

`GET /api/w/:slug/bootstrap` fills `S.data` with everything the person may see. After that the page changes
`S.data` first, shows it, and sends a command to `POST /api/w/:slug/commands`. Commands wait in one queue
(`src/sync/queue.js`), go out in order, and are tried again until the server answers. Each has an id, so
sending it twice changes nothing twice. The answer holds the final version of everything that changed. When the
server refuses a command, the page explains why and loads the data again.

### Files

A file belongs to a project, and can be attached to a task. `PUT /api/w/:slug/files/:id/content` streams it to R2, up
to 50 MB a file and 2 GB a workspace. `worker/files.js` first writes a row that counts towards the space, then stores
the contents, checks the access again, and only then shows the file to others. The browser picks the id, so trying
again after a lost connection gives one file. Cancelling gives the space back. Renaming, attaching and deleting are commands like any other.

The bucket has no public address. Every download goes through the Worker, which checks the access each time and decides
the type from the name: common images and PDFs open in the browser, everything else is downloaded.

### Deleting

Deleting hides something and Undo brings it back. A week later the daily job (`worker/purge.js`) removes it for good,
with everything in it. Archiving keeps everything. For files the contents go first and the row after that, so nothing
stays in the bucket without a row. The database refuses to remove a task or project that still has files.

### Live updates

After a command is saved, the Worker tells the workspace's Durable Object (`worker/room.js`) its number, and the
room passes that on to every open browser over a WebSocket (`GET /api/w/:slug/live`). The number is all it carries.
A browser that is behind asks `GET /api/w/:slug/changes?since=…`, which checks what that person may see. The room
also says who is online.

The WebSocket only makes things faster. The page also asks when it connects, when the tab is opened again, and every
minute while it is visible. `change_log` keeps seven days; after a longer absence the page loads everything again.
Changes from elsewhere wait until our own are saved, and the page isn't redrawn while someone types or drags.

Names, theme and other preferences still need a reload in other tabs.

### Adding a command

1. In `worker/commands/`, add `'thing.verb': { payload, run }` to the module of that thing. `payload` is a strict
   Zod schema made from `fields.js`.
2. In `run(ctx, payload)`, first look the thing up through `access.js`, which refuses what this person may not
   touch. This also goes for every other id in the payload. Then collect the statements with `ctx.write()`, name
   what changed with `ctx.changed()`, and add a line to the activity with `ctx.log()`. The engine runs all of it as
   one transaction.
3. A new kind of entity also needs a reader in `worker/read/entities.js` and a place in `src/sync/changes.js`.
4. Test it in `test/worker/commands/`, and add its ids to `foreign-ids.test.js`, which tries ids from another
   workspace.
5. In `src/actions/`, call `mutate(change, commands)`. Use `undoToast()` when it can be undone.

## Conventions

- **Rendering:** each page or view is a function that returns an HTML string from the store
  (`S`). `render()` rebuilds the shell and keeps focus and scroll positions.
- **Interactions:** elements declare `data-a="actionName"`. `actions/events.js` delegates the
  click to `A.actionName`. Inputs use `data-in`, blur handlers use `data-blur`.
- **Text from people:** wrap it in `esc()` where it enters HTML, never when saving it.
  `test/unit/xss.test.js` checks every page, menu and dialog.
- **Layout:** every page edge uses `var(--gutter)`, so the breadcrumb, page header, toolbar,
  list, table and board start on the same line.
- **Dropdowns:** write a normal `<select class="select">`. `ui/select.js` renders it as the
  design-system menu and keeps the native element as the source of truth.
- **Icons:** call `ic('name')` with any [Lucide](https://lucide.dev) icon name. The
  `virtual:icons` plugin bundles only the icons the source uses.

## Continuous integration

Every pull request and every push to `main` runs lint, the format check, all tests and a production
build (`.github/workflows/ci.yml`).

## Deploy

A push to `main` runs the same checks and then deploys staging. Production is deployed by hand: Actions →
Production → Run workflow.
[docs/deploy.md](docs/deploy.md) explains the setup (in Indonesian).

## License

[MIT](LICENSE)
