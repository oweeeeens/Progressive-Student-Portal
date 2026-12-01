# Deploying the Student Portal to Railway

This guide takes the project from a local development setup to a running
deployment on [Railway](https://railway.com). Nothing here changes how local
development works: every setting below is unset or `false` on your machine, so
`npm run dev` behaves exactly as it always has.

## What gets deployed

Two services in one Railway project:

| Service | What it is |
| --- | --- |
| **Postgres** | Railway's managed PostgreSQL. Replaces the `embedded-postgres` used for local development. |
| **Student Portal** | This repository. One Node process that serves **both** the Express API and the built React frontend. |

The frontend and API are deliberately **one service on one origin**. The
frontend calls `/api/...` with no hostname (see `frontend/src/api/client.js`),
which only works if both are served from the same place — and one service
instead of two roughly halves the hosting bill, since Railway charges per
service for memory and CPU.

## Before you start

1. Push the repository to GitHub — Railway deploys from a Git repo.
2. Have a Railway account on the **Hobby** plan ($5/month, which includes $5 of
   usage credit).

## 1. Create the project and the database

1. **New Project → Deploy PostgreSQL**. Railway creates the database and a set
   of connection variables (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`,
   `PGDATABASE`, `DATABASE_URL`).
2. Leave it alone for now; the app service will reference those variables.

## 2. Create the app service

1. **New → GitHub Repo** and pick this repository.
2. Railway reads `railway.json` at the repo root, which sets:
   - **Build command** — `npm run build`
     (installs and builds the frontend, then installs backend production
     dependencies)
   - **Start command** — `npm start`
   - **Pre-deploy command** — `npm run migrate:up` (runs database migrations
     before each new version goes live)
   - **Health check** — `/api/health`, which confirms both Express *and* the
     database connection, so a deploy that cannot reach Postgres fails instead
     of going live broken.

> **Note:** Railway has deprecated `railway.json` ("Config as Code") for new
> setups, with existing files honoured until **1 December 2026**. If it is
> ignored, set the same four values by hand in the service's **Settings →
> Build / Deploy** panels. The values are the ones listed above.

## 3. Set the environment variables

On the **Student Portal** service → **Variables**. For the five `PG*` values,
use Railway's variable references so they track the database service
automatically (type `${{` in the value field to pick them).

| Variable | Value | Why |
| --- | --- | --- |
| `USE_EMBEDDED_DB` | `false` | Use the real database instead of starting a local one. |
| `PGHOST` | `${{Postgres.PGHOST}}` | Private network host (`*.railway.internal`). |
| `PGPORT` | `${{Postgres.PGPORT}}` | |
| `PGUSER` | `${{Postgres.PGUSER}}` | |
| `PGPASSWORD` | `${{Postgres.PGPASSWORD}}` | |
| `PGDATABASE` | `${{Postgres.PGDATABASE}}` | |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | Used by the migration tool only. |
| `JWT_SECRET` | a long random string | Signs login tokens. **The app refuses to start without it.** Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. |
| `JWT_EXPIRES_IN` | `8h` | A school day. |
| `SERVE_FRONTEND` | `true` | Makes Express serve the built frontend. |
| `UPLOADS_ROOT` | `/data` | Must match the volume mount path in step 4. |
| `FRONTEND_URL` | the service's public URL | Used to build password-reset links. Fill in after Railway assigns the domain. |
| `ADMIN_EMAIL` | the school's admin address | Used once, by `seed:admin`. Its capitalisation no longer matters — emails are stored and matched lower-cased. |
| `ADMIN_PASSWORD` | a strong password | Used once. Change it after the first login. |
| `ADMIN_FULL_NAME` | e.g. `System Administrator` | Used once. |
| `SMTP_HOST` | e.g. `smtp.gmail.com` | Enables "Forgot password". Leave unset and the portal says so plainly instead of pretending — see "Email" below. |
| `SMTP_PORT` | `465` | 465 for implicit TLS, 587 for STARTTLS. |
| `SMTP_USER` | the sending mailbox | |
| `SMTP_PASS` | an App Password | For Gmail this is a 16-character App Password, not the account password. |
| `SMTP_FROM` | defaults to `SMTP_USER` | Most providers refuse to send as anyone else. |
| `RESEND_API_KEY` | *(optional)* | Alternative to SMTP. Its free sender only reaches the Resend account owner — see "Email" below. |
| `RESEND_FROM_EMAIL` | `onboarding@resend.dev` | Only used when a key is set and SMTP is not. |

Do **not** set `PGSSLMODE` while using the private `PGHOST` above — that
network carries no TLS and needs none. Set it to `require` only if you ever
connect over a public proxy host.

Do **not** set `DEV_PLACEHOLDER_PASSWORD` on a deployment: it gives every newly
created account the same known password.

Do **not** set `LOGIN_RATE_LIMIT_MAX` on a deployment either. It raises the
cap on failed sign-in attempts per IP (a correct sign-in never counts), which exists to slow password guessing. It is
a development convenience — scripted work against a local server exhausts the
real limit of 10 per 15 minutes almost immediately — and the server logs a
warning at boot whenever it is set, so check the deploy logs if you are
unsure. Leaving it unset gives the strict default.

## 4. Add a volume for uploaded files

Announcement attachments are written to disk, and a deployed container's
filesystem **is wiped on every redeploy**. Without a volume, every attachment
disappears the next time you push.

1. On the Student Portal service: **Settings → Volumes → Add volume**.
2. Mount path: `/data`. Size: 1 GB is plenty (Hobby allows up to 5 GB).
3. Confirm `UPLOADS_ROOT=/data` is set (step 3). The app creates
   `/data/announcements` itself on first use.

## 5. First deploy

1. Deploy. The pre-deploy step runs the migrations, so the schema is created
   automatically — there is nothing to import by hand.
2. Create the first admin account, once, from the service's **command /
   shell**:

   ```bash
   npm run seed:admin
   ```

   It reads `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `ADMIN_FULL_NAME`, and does
   nothing if that account already exists.
3. Under **Settings → Networking**, generate a public domain, then set
   `FRONTEND_URL` to it so password-reset links point at the right place.

Every account after that is created inside the app: log in as the admin and use
**User Management → New Account**.

## 6. Check it worked

- `https://<your-domain>/api/health` returns
  `{"status":"ok","database":"connected",...}`.
- The login page loads at the domain root.
- Logging in as the admin lands on the dashboard.
- Opening a deep link directly — e.g. `https://<your-domain>/students` — loads
  the app rather than a 404. (This is the single-page-app fallback; if it
  fails, `SERVE_FRONTEND` is not set.)
- Posting an announcement with a PDF attachment, then redeploying, and the
  attachment still downloads. (This is the volume; if it fails, check the mount
  path and `UPLOADS_ROOT`.)

## Operating notes

**Cost.** Railway bills per second, roughly $10 per GB of memory per month and
$20 per vCPU per month, against the $5 of included credit. An idle API plus a
small database realistically lands around $5–10 a month if left running
continuously. **Stopped services cost nothing**, so for a capstone you can keep
the project stopped and start it for the defense and for your panel's testing.

## Demo data (for a defence or a walkthrough)

A fresh deployment has nothing in it but the admin account, which makes it
hard to show anything. Two scripts populate a complete, realistic school.
**Only do this on a demo deployment** — see the warnings below.

**Step 1 — structure (accounts, sections, subjects, students).** Temporarily
set the pre-deploy command to:

```
npm run migrate:up && npm run seed:sample
```

Deploy, wait for it to finish, then **change the pre-deploy command straight
back** to `npm run migrate:up && npm run seed:admin`. This matters:
`seed:sample` begins with `TRUNCATE school_years RESTART IDENTITY CASCADE`,
which deletes every section, student, grade and attendance record. Left in
the pre-deploy command, it would wipe the school on every future deploy.

**Step 2 — academic records (grades through the full approval chain, plus
attendance, interventions and announcements).** Run this from your own
machine, pointed at the deployment:

```bash
cd backend
SEED_BASE_URL=https://your-app.up.railway.app npm run seed:demo-data
```

On Windows PowerShell:

```powershell
cd backend
$env:SEED_BASE_URL="https://your-app.up.railway.app"; npm run seed:demo-data
```

It drives the real API — submit, principal-verify, adviser-finalize, then
attendance — so every risk assessment is calculated exactly as live use
would calculate it. No database credentials and no admin password needed; it
signs in as the staff accounts step 1 created, over HTTPS. It takes a few
minutes against a deployment, and prints each class as it goes.

### What this gives you

School year 2026-2027, three Grade 11 sections (STEM A, STEM B, ABM A) with
**36 students**, eight subjects across 21 class offerings, and three subject
teachers who each teach across sections.

| Module | What it will show |
| --- | --- |
| Students | 36 records: mixed enrollment statuses, two with no email on file, a few flagged PWD / 4Ps / ALS, most without a portal account yet |
| Daily Attendance | 20 school days already recorded (10 per quarter) per section |
| Subject Attendance | six meetings per quarter for Mathematics, Oral Communication and Earth & Life Science — deliberately sparser than the homeroom record |
| Enter Grades | Q1 and Q2 are in; **ABM A · Business Mathematics has no Q2 grades at all**, so a sheet can be filled in live |
| Verify Grades | **12 grades waiting** (STEM A · General Mathematics), with Verify and Reject on each row |
| Finalize Grades | **22 verified grades waiting** for STEM B (Earth & Life Science, PE and Health) — pick the section and Q2 |
| Rejected work | STEM A · Oral Communication was rejected with a note, so the teacher's resubmit path is visible |
| Academic Progress Tracking | all three bands populated: **12 At Risk, 9 Average/Steady, 13 Performing Well**, and all three risk levels (4 Low, 3 Medium, 5 High) |
| Interventions | six, one in each of Open, Monitoring, Resolved and Escalated |
| Analytics | two quarters of finalized grades and attendance, so every tab has a trend rather than a single point |
| Announcements | three, the first with a PDF attachment (which is also how you confirm the volume works) |
| User Management | one deactivated account and one that has never signed in, so both states are visible |

The unfinished work above sits in **the quarter that contains today**, because
Verify Grades opens on the current grading period — work parked in a later
quarter would look like an empty queue.

Test logins, all with the password `Password123!`:

| Account | Role | Worth opening for |
| --- | --- | --- |
| `principal@studentportal.local` | Principal | Verify Grades, Analytics |
| `registrar@studentportal.local` | Registrar | Students, Bulk Import, User Management |
| `guidance@studentportal.local` | Guidance counselor | Interventions, Academic Progress |
| `ict@studentportal.local` | ICT faculty | Announcements |
| `adviser@studentportal.local` | Adviser — STEM A | Daily Attendance, own section only |
| `adviser2@studentportal.local` | Adviser — STEM B | **Finalize Grades** (22 waiting) |
| `adviser3@studentportal.local` | Adviser — ABM A | Daily Attendance |
| `subject_teacher@studentportal.local` | Subject teacher | Mathematics, Personal Development |
| `teacher2@studentportal.local` | Subject teacher | **Enter Grades for ABM A · Business Mathematics** (blank) |
| `teacher3@studentportal.local` | Subject teacher | Science, UCSP, Chemistry |
| `student@studentportal.local` | Student — Carlo Santos | **High Risk**: all four factors triggered |
| `ana.reyes@example.com` | Student — Ana Reyes | Performing Well, 95 average |
| `gabriel.carpio@example.com` | Student — Gabriel Carpio | Performing Well on an improving trend, not a 90+ average |
| `katrina.yabut@example.com` | Student — Katrina Yabut | Average / Steady |
| `hannah.duran@example.com` | Student — Hannah Duran | Performing Well |
| `former.teacher@studentportal.local` | Subject teacher | **deactivated** — cannot sign in, by design |
| `new.teacher@studentportal.local` | Subject teacher | has never signed in — forced password change on first login |

Both seeds are safe to re-run: step 1 truncates the academic tables and
upserts the accounts by email, so logins stay stable, and step 2 then
rebuilds the records. **Run them in that order.** Step 2 on its own does not
work: re-submitting a grade that is already finalized is refused (that is
deliberate — see the Grade Approval Workflow note in CLAUDE.md), so the
script gets an empty list back and stops with `gradeIds must be a non-empty
array`. It does not create duplicates; it simply cannot run twice.

### Before the school uses this for real

- **Those passwords are published in this repository.** While the demo
  accounts exist on a public URL, anyone who finds the link can sign in as a
  teacher. Keep the service stopped except when demonstrating, or change the
  passwords from User Management.
- **The records are fictional.** Deactivate the demo accounts in User
  Management and re-run `seed:sample` once (which truncates the academic
  tables) before entering a single real student, so no invented grade is ever
  mistaken for a real one.
- Never run either script against a deployment that already holds real
  data.

**Email.** Before setting any of this up — **Railway's Hobby, Free and Trial
plans block outbound SMTP entirely**; only Pro and above allow it. This is
confirmed, not a guess: it was hit on this exact deployment, diagnosed down
to nodemailer's own `CONNECT_TIMEOUT` (a TCP connection that gets no
response at all, which only fails after a 2-minute clock — a wrong
credential fails immediately instead), and corroborated across several
threads on Railway's own support forum with staff replies. If this project
is still on Hobby, raw SMTP as described below **will not work**, no matter
how correct the credentials are — `npm run check:email` will report it by
name (`CONNECT_TIMEOUT`) rather than leave you guessing, which is the fast
way to recognize this if it comes up again. The two ways around it: upgrade
to Pro, or switch the transport to an HTTPS-based email API (Resend, already
wired into `emailService.js` — needs a verified sending domain to reach
arbitrary recipients; or a single-sender service like SendGrid/Brevo, which
needs new code). On this deployment the decision was to skip email entirely
and rely on the admin/registrar manual reset below — see `CLAUDE.md`'s
Forgot Password section for the full account.

SMTP is what makes "Forgot password" work, on a plan that allows it. Set `SMTP_HOST`,
`SMTP_USER` and `SMTP_PASS` (plus `SMTP_PORT`, and `SMTP_FROM` if the sending
address differs from the account) and the flow switches itself on; leave them
unset and the page says plainly that reset by email isn't available. Nothing
silently fails either way — check it with
`GET /api/auth/password-reset-availability`, which answers
`{"selfService":true}` once a transport is configured.

For a Gmail account that means `smtp.gmail.com`, port `465`, and a
**16-character App Password** rather than the account password — the
generator at <https://myaccount.google.com/apppasswords> only appears once
2-Step Verification is switched on for that account. Paste it with or without
the spaces Google displays; both work.

**Set `FRONTEND_URL` as well.** It is the one that fails *silently*: without
it, links are built against `http://localhost:5173`, the email sends
perfectly, and the recipient gets a dead link. The server now warns about
this at boot on a production deployment, and names its email transport in the
same place.

**Test the credentials, don't assume them.** `{"selfService":true}` means the
three variables are *present*, not that they *work* — a mistyped App Password
still reads as configured and fails only at send time, leaving one line in a
deploy log while the user is told a link was sent. So:

```bash
railway run npm run check:email                   # config + a real login to the mail server
railway run npm run check:email -- you@gmail.com  # the above, then an actual test message
```

It opens a real connection, authenticates, and translates what comes back —
`EAUTH` is a wrong App Password or 2-Step Verification being off, `ETIMEDOUT`
is usually the port, `EDNS` is a typo in the host. It never prints the
password. Run it locally the same way, without `railway run`, to check a
`.env`.

Without email, the only way a user gets back in is a temporary password
issued from **User Management** by an **admin or registrar** — not an adviser
and not ICT faculty, neither of whom can reset a password (`canWrite` in
`backend/routes/userRoutes.js`). The UI says exactly that, and it must keep
saying it.

`RESEND_API_KEY` still works as an alternative, but be aware the shared
`onboarding@resend.dev` sender delivers **only to the address that owns the
Resend account** — every other recipient is refused. Reaching students at
their personal addresses through Resend needs a verified sending domain. If
both are set, SMTP is used.

Do **not** set `EMAIL_DEV_FALLBACK` on a deployment: it is the developer
console fallback, and on a server it would write reset links into logs while
telling users the email was sent. (It is refused in production anyway, with a
warning in the deploy log.)

**If the demo data on a deployment falls behind the seed.** Seeds are run by
hand, never as part of a deploy, so a change to `demoDataset.js` reaches a
deployment only when somebody reseeds it — and `seed:sample` opens with
`TRUNCATE school_years RESTART IDENTITY CASCADE`, which destroys everything
that database holds. When the only thing out of date is **who teaches what**,
apply just that:

```bash
npx @railway/cli ssh
# inside the container, which has neither node nor npm on its shell PATH:
$(readlink -f /proc/1/exe) backend/scripts/applyTeacherOverrides.js
```

It reads `TEACHER_OVERRIDES` from the dataset, inserts missing class
offerings and corrects a wrong `teacher_id`, and never deletes or truncates.
Safe to re-run — a second run reports everything as already correct and
writes nothing. `/proc/1/exe` is the running app's own node binary, so it
keeps working when the platform's node version changes.

Note what this does **not** do: it syncs teaching assignments only. Sections,
subjects, students and grading periods added to the seed later still need a
full reseed, or their own targeted change.

**If an admin is locked out.** An admin account cannot be reset by a
registrar or by another admin — that rule is what stops a registrar escalating
to admin, and it also means there is no way back in through the UI. From the
Railway shell:

```
npm run reset:password -- admin@example.com
```

It prints the account's current state before changing anything and shows the
new password once. `seed:admin` will not help here: it is a no-op once the
account exists.

**Database backups.** Railway's Postgres has its own backup settings. Turn them
on before the school enters real student data.

**If a build fails** with a lockfile error, it means `package.json` and
`package-lock.json` disagree in `frontend/`, `backend/`, or the repo root. Run
`npm install` in that folder, commit the updated lockfile, and redeploy.

## Moving to another host

Nothing in this setup is Railway-specific except `railway.json`. Any host that
can run a Node process, provide the environment variables above, and mount a
writable directory will work: set the same variables, run `npm run build`, then
`npm start`, and run the migrations before first boot.
