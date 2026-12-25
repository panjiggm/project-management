# Assist Projects

A calm, structured project management workspace: home dashboard, inbox, my tasks, projects with
board / list / table / calendar / timeline / files views, members, teams, activity and settings.

The browser app is plain JavaScript ES modules and CSS, bundled by [Vite](https://vite.dev), without a
UI framework. One Cloudflare Worker serves it together with the API, and stores its data in D1.

Accounts, workspaces and personal settings work with real data. Projects, tasks and the other pages
are still being connected, and stay hidden until then (`src/core/features.js`).

![Assist Projects home dashboard](docs/preview.png)

## Getting started

Requires Node.js 22.19+ or 24+ (`.nvmrc` pins 22).

1. Run `npm install`.
2. Copy `.dev.vars.example` to `.dev.vars` and fill in both values. Only the emails listed there can sign up.
3. Run `npm run db:migrate:local`, and again whenever there is a new migration.
4. Run `npm run dev` and open http://localhost:5173.

Emails are not sent on your computer. Open http://localhost:5173/api/dev/outbox to find the verification link.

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
  sync/                 talks to the API: session, account, preferences
  ui/                   shared render helpers, toasts, the select dropdown
  shell/                render loop and router, sidebar/topbar layout, skeletons, view engine
  components/           task list renderer
  pages/                one module per route
  views/                project views: board, table, calendar, timeline, files, overview
  overlays/             task drawer, modals, popovers, context menu, command palette
  features/             teams, subtasks, archive (rendering)
  actions/              user actions, event wiring, keyboard shortcuts, drag and drop
worker/
  index.js              the API entry; everything under /api
  auth.js  session.js   sign-in with Better Auth
  routes/               one module per group of addresses
  db/                   Drizzle schema
  email/                templates and sending
  room.js               Durable Object for live updates, not used yet
```

### Layers

Dependencies point downward:

1. `core/` depends on nothing else in the app.
2. `ui/`, `shell/`, `components/`, `pages/`, `views/`, `overlays/` and `features/` render HTML from state.
3. `actions/` change state and re-render. Each action module registers its handlers on the
   shared action table (`A`) when it loads, so `main.js` imports them after `actions/actions.js`.

## Conventions

- **Rendering:** each page or view is a function that returns an HTML string from the store
  (`S`). `render()` rebuilds the shell and keeps focus and scroll positions.
- **Interactions:** elements declare `data-a="actionName"`. `actions/events.js` delegates the
  click to `A.actionName`. Inputs use `data-in`, blur handlers use `data-blur`.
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

A push to `feat/cloudflare-backend` runs the same checks and then deploys staging.
[docs/deploy.md](docs/deploy.md) explains the setup (in Indonesian). There is no production environment yet.

## License

[MIT](LICENSE)
