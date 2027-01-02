# Hennings Alternativ Jul — public website

Static marketing + volunteer-signup site for a 56-year-old Oslo Christmas
charity. Norwegian-language content throughout (all copy, form labels, and
error messages are in Norwegian — keep it that way in new UI text).

This repo is the **public website only**. It talks to a separate Django/DRF
backend over HTTP and links out to a separate React admin dashboard; neither
lives in this repo:

- Backend (API + Django admin) — repo `qr_app` (GitHub: `Darzaguhl/qr_app`,
  fork remote `Darzaguhl/hennings-alternativ-jul-app`). Exposes
  `/api/register/`, `/api/token/`, `/api/public/event/`,
  `/api/oppgave-slots/{id}/signup/`, `/api/x1-signups/`,
  `/api/password-setup/...`, etc.
- Admin dashboard — repo `hennings-alternativ-jul-admin` (React/Vite). Linked
  from the front page footer's "Admin" link via `window.ADMIN_URL`. Only organisers
  and oppgaveledere get past its login; volunteers are sent to `min-side.html`.

When a task needs backend or admin-dashboard changes, that's a different
repo/checkout — don't go looking for Django or React source in here.

## Stack

Plain HTML/CSS/vanilla JS. **No build step, no bundler, no package.json, no
test framework, no linter.** Every `<script>` is loaded directly by the
browser as a `<script src="...">` tag — no modules, no imports, no npm
dependency of any kind.

## Running / previewing locally

There's nothing to install or build. Serve the directory with any static
file server so `fetch()` calls and relative paths behave like production
(don't just double-click the HTML files — `file://` breaks some of this):

```bash
python3 -m http.server 4173
```

Then open `http://localhost:4173/index.html` (or `/pamelding.html`,
`/set-password.html`). A `.claude/launch.json` config named `static-site`
already runs this on port 4173 for the `run`/preview tooling.

To exercise the signup/login/password-setup flows against a **local**
backend instead of preprod, temporarily point `js/config.js` at
`http://localhost:8000` (see Gotchas below) and run the backend from its own
repo.

There is no test suite. "Testing" a change here means loading the page in a
browser and clicking through it — see the `run` skill / preview tooling.

## Folder structure

```
index.html          Single-page marketing site (hero, om oss, tilbud,
                     vakter, frivillig, sponsorer, gi, kontakt) — all
                     sections are anchor-linked (#om, #vakter, ...)
pamelding.html       Volunteer signup form (its own page, linked from
                     index.html's #frivillig section)
set-password.html    Lets a volunteer who registered passwordless set a
                     password afterward, so they can log into the mobile
                     app. Reached via a link emailed by the backend.
min-side.html        «Min side»: a volunteer logs in to see their vakter,
                     take themselves off one, and edit their profile
min-plan.html        «Min plan»: where a volunteer was told they are placed, with a
                     feedback form. Reached from the link in the «Din plassering»
                     e-mail (the secret token is in the #fragment); not a login
css/styles.css       One stylesheet for the whole site, organized in
                     labeled sections (/* ========== Section ========== */)
                     in the same order as index.html's sections
nyhetsbrev.html      Where the newsletter's confirmation e-mail leads: one button that puts the
                     address on the list (the signed token is in the #fragment)
js/nyhetsbrev.js     nyhetsbrev.html only
js/config.js         Sets window.API_BASE_URL / window.ADMIN_URL. Committed
                     defaults point at preprod (Render overwrites this file
                     per-environment at deploy time — see Gotchas)
js/main.js           index.html only: year stamp, admin link, nav toggle,
                     newsletter form (hidden unless the server says the list is
                     set up; the list itself is kept in Resend)
js/vakt-counts.js    index.html only: the number signed up beside each row under
                     «Vakter» (rows name their vakter in data-vakter)
js/signup.js         pamelding.html only: the three-step signup (vakter,
                     oppgaver, send). Loads the active event from the public
                     API, live-validates vakt combinations and X1
                     eligibility, handles both anonymous registration and
                     returning-volunteer login, submits signups
js/session.js        min-side.html and pamelding.html: the volunteer's login
                     (sessionStorage), token renewal, authorised fetch
js/min-side.js       min-side.html only: own vakter (status, placement,
                     change oppgaver, feedback, withdraw), the app card,
                     practical information, «Julene dine», profile with the
                     profile picture (initials when there is none)
js/set-password.js   set-password.html only: loads/validates the emailed
                     token, submits the new password
js/min-plan.js       min-plan.html only: reads the token from the #fragment, shows
                     the person's published placements (with the oppgave's
                     instruction text and their arbeidspakker), sends feedback
                     (`Authorization: PlanLink <token>`, in-memory only)
images/               Logo, favicons, apple-touch-icon, the film's poster
video/frivillig.mp4  The film for volunteers (720p copy), shown on the front page,
                     the signup receipt and «Min side». The app plays this same
                     file (the API gives its address as `video_url`)
```

Each HTML page is self-contained: it loads `css/styles.css` plus only the
JS file(s) it needs. There's no shared layout/include mechanism — shared
markup (header, footer) is copy-pasted across pages, so a header/footer
change usually needs to be applied to all three HTML files by hand.

## Key conventions

- **Design tokens live at the top of `css/styles.css`** (`:root` block —
  greens, golds, creams, inks, font stacks, radii, shadows). Use the
  `var(--...)` tokens instead of hardcoding colors/fonts.
- **CSS is organized in the same order as `index.html`'s sections**, each
  under a `/* ========== Name ========== */` banner comment, ending with a
  shared `/* ========== Responsive ========== */` block at the bottom
  (breakpoints at 900px and 560px). Add new component styles near their
  related section, not at the end of the file.
- **Build form/dynamic DOM with `createElement`/`textContent`, never
  `innerHTML`.** `js/signup.js` renders shift/oppgave titles that come from
  whoever has admin access on the event — interpolating that into
  `innerHTML` would make a compromised admin account a stored-XSS vector
  against every site visitor. This was a deliberate fix (see git history:
  "Build vakt/oppgave signup options via DOM APIs, not innerHTML") — don't
  reintroduce `innerHTML` with any string that ultimately originates from
  the backend/admin.
  - `js/signup.js`'s comment above `oppgaveSlotOptionEl` states this
    reasoning explicitly — read it before touching that function.
- **Form pages (`pamelding.html`, `set-password.html`) share a small class
  vocabulary**: `.signup-card`, `.signup-intro`, `.signup-fields` /
  `.signup-field` / `.signup-label` / `.signup-input` / `.signup-hint`,
  `.signup-status` (`role="status" aria-live="polite"` for async
  success/error text), `.signup-error`, `.btn` / `.btn-primary` /
  `.btn-text`. Reuse these instead of inventing new form styling per page.
- **Error/status text is surfaced from the real backend response**, not
  generic messages — e.g. `js/signup.js` extracts the first field-specific
  DRF validation error (`body?.field?.[0]`) and falls back to `body?.detail`
  or a generic Norwegian string only if neither is present. A backend
  `ValidationError` raised with a plain string serializes as a **bare JSON
  array** (`["message"]`), not `{detail: "message"}` — code that parses
  `/api/x1-signups/` responses has to handle both shapes.
- **Shift-signup requests are sent sequentially, not with `Promise.all`.**
  The backend rejects a vakt that would conflict with or complete a run of
  3 consecutive vakter *already signed up for in this same submission* —
  parallel requests would race past that check. Keep new multi-request
  submit flows sequential for the same reason (see the comment above the
  signup loop in `js/signup.js`).
- **Vakt-combination rules are validated client-side to grey out invalid
  options live**, then re-validated server-side (the client-side copy is a
  UX nicety, not the source of truth — never trust it as the only check).
  The numbers are per-event settings (edited on the admin dashboard's
  Vakter page, read from the public event API by `readRules`). Rules
  currently mirrored: `ShiftConflict` admin-declared pairs (not derived
  from time overlap — see the model's docstring on the backend, two shifts
  can genuinely overlap in time and still be a legal combination), the most
  vakter in a row (default 2), the most oppgaver per vakt (default 2),
  "Hva som helst" (an oppgave with `is_flexible`) coming on top of the
  choices as a fallback, and X1 (vaktleder) eligibility (default ≥3
  distinct vakter total, ≥2 of them with `vakt_number` in 5–10).
- **The signup is three steps in one form** (`pamelding.html`): tick the
  vakter, choose oppgaver once for all of them (changeable per vakt), then
  review and send. Step 2 is skipped when no chosen vakt has more than one
  specific oppgave. Each step is a browser history entry, so the phone's
  back button goes one step back. A logged-in volunteer's earlier vakter
  come from `/api/events/{id}/my-schedule/`.
- **Vakt counts** («12 av 20 påmeldt · mangler 8») come from each public
  shift's `signed_up`/`needed`; both are null when the event has turned
  them off (dashboard → Arrangement → Påmelding). The same place decides
  whether only approved signups count (`vakt_counts_mode`, which turns
  «påmeldt» into «godkjent») and whether numbers per oppgave are shown
  (`slot.signup_count`, null by default).
- **The front page's vakt list is written by hand.** Numbers are matched to
  it by the code a vakt's title starts with («Vakt 1.A – …» ↔
  `data-vakter="1.A,1.B"`), so a renamed or added vakt needs the row updated.
- **Taking yourself off a vakt** depends on the event: where
  `cancel_needs_approval` is on (the default), «Min side» asks for a written
  reason (`/api/shifts/{id}/cancel-request/`) and the volunteer stays on the
  vakt until a planner answers; otherwise they withdraw themselves. Send
  `via: "web"` with both, so planners see where it came from. The server
  enforces the rule.
- **The volunteer's login is kept in `sessionStorage`** (`js/session.js`),
  shared by `min-side.html` and `pamelding.html`, so it ends when the tab is
  closed. Never `localStorage`. `min-plan.html` keeps its link token in
  memory only.
- **«Min side» follows the app's layout**: «Neste vakt» on top, then
  «Senere». Oppgaver on a vakt are changed with
  `PUT /api/shifts/{id}/my-oppgaver/` (`slots`, first choice first, and
  `flexible`); the approval status stays. Check-in times are not shown.
- **«Beskjeder»** (`/api/users/me/messages/`) is everything sent to the volunteer,
  newest first; showing it marks it read (`…/read/` with `up_to`). The section
  stands above «Neste vakt» while something is new.
- **Tilbakemeldinger** on a placement show what one wrote, then «Lest» or the
  answer (`feedback` on `my-schedule` and `/api/plan/`). Sending one changes no
  signup, and the forms say how to take oneself off.
- **«Julene dine»** comes from `/api/users/me/history/`: what one has done
  (vakter, days, hours by the vaktplan, how often each oppgave, arbeidspakke
  steps and driving stops ticked off) and the achievements. Only vakter one has
  checked in for, one's own, no ranking. The achievements are defined on the
  backend and can be switched off (dashboard → Arrangement → Appen); the one
  marked `rare` («En ekte leder», there every day of a Christmas) is shown apart.
- **The nudges to install the app** show only when store links are entered
  there (`app_ios_url` / `app_android_url`, https only), and notifications
  are only mentioned when the public event's `app_push` is true.
- **The map of the house is not in this repo**, which is public. It is kept in
  the backend's database and fetched from `/api/events/{id}/map/` by those who
  may see it (`my-schedule` says so with `map`). Show it in an iframe with
  `sandbox="allow-scripts"` and `srcdoc`, never with `allow-same-origin`.
- All user-facing strings are Norwegian (Bokmål), matching the rest of the
  copy's tone: warm, direct, non-corporate.

## Deploy

Render (static site hosting) builds and deploys this repo directly. Its
Build Command overwrites `js/config.js` per-environment (preprod vs prod)
before publishing, which is how the same committed code serves two
different API backends. There's no CI here — pushing to `main` is the
deploy trigger (see `js/signup.js`'s top-of-file comment for the exact
mechanism).

## Gotchas

- **`js/config.js` is committed with preprod URLs as the default/fallback**
  (`https://hennings-alternativ-jul-api-preprod.onrender.com` /
  `-admin-preprod.onrender.com`). This is intentional — Render replaces the
  file at deploy time. When testing locally against a local backend, back
  the file up first (`cp js/config.js js/config.js.orig`), point it at
  `http://localhost:8000` / `http://localhost:5173`, test, then restore the
  backup and confirm `git status --short` shows no diff before committing
  anything else. Never commit a localhost `config.js`.
- **No build step means no safety net.** There's no linter, type checker,
  or test suite to catch a typo'd `getElementById` id or a broken selector
  — the only way to verify a change works is to actually load the page in
  a browser and exercise it (fill the form, click through, check the
  network tab / console for errors).
- **Shared markup is duplicated, not templated.** The header/footer markup
  in `index.html`, `pamelding.html`, and `set-password.html` are separate
  copies. A change to one (e.g. the admin link, the logo, nav items) needs
  to be checked against the other two — nothing enforces they stay in sync.
- **`pamelding.html`'s vakt/oppgave picker depends on live data shape from
  the backend** (`event.shifts`, `event.oppgave_slots`, `event.conflicts`,
  each shift's `vakt_number`). If the backend's `PublicEventSerializer`
  changes shape, `js/signup.js`'s rendering and validation logic needs a
  matching update — there's no shared type contract between the repos.
- Workflow note from past sessions: this repo pushes **directly to `main`**
  (no PR process), unlike the backend/admin-dashboard repos which use
  feature branches + PRs. Keep following that pattern unless told
  otherwise.
