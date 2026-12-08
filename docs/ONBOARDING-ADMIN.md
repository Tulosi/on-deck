# Admin onboarding and the Admin panel (draft)

Status: draft for review, nothing built. The standard-user onboarding comes second and is only touched on here
where the two meet.

## Decisions (Dec 8, 2026)

- **Built in vs entered by the admin.** A key whose limits are per IP address ships built in, and the admin can
  replace it with their own. A key whose limits are per key (so every install would share one daily quota) is
  entered by the admin. Of today's services only **TMDB** is per IP, so it's the only built-in key; the shared
  caching proxy idea for the others is dropped.
- **One admin on the hosted site**: the owner. The hosted site is a proof of concept and a personal tool; it
  gets the admin onboarding first, on Supabase, ahead of the move to self-hosting.
- **The guide also sets who can sign up**: open, invite-only or closed.
- **Keys are encrypted with one install key** (`APP_SECRET`), not Supabase Vault, so the same code moves to SQLite.
- **Invite links**: just a link, good for 7 days and one account, always for a Member (changed Dec 8, 2026: no name,
  email or note).
- **Hosted site sign-up**: invite-only from the start.
- **Roles**: four fixed roles, Owner, Admin, People manager and Member (see Roles below).
- **Email**: On Deck can send email through an SMTP server the admin sets up (see Email below).
- **Hosted-site email** stays on Supabase's built-in sender until the 1.0 move.

## What exists today

- **App-wide keys** (TMDB, Twitch/IGDB, Hardcover, MDBList, OMDb, IsThereAnyDeal, gg.deals, Steam) are Supabase
  Edge Function secrets, set by hand with `npx supabase secrets set`, and read with `secret()` / `Deno.env.get`.
  The steps live in [API-KEYS.md](API-KEYS.md). Nothing in the app can see or change them.
- **Per-person connections** (Plex, Jellyfin, Seerr tokens) are already entered in Settings → Connections and
  stored in Vault per user. They stay personal: they belong to the standard onboarding, not this one.
- **Install secrets** (`JOB_SECRET`, VAPID push keys) are generated values, not sign-ups. Nobody should be asked
  to make these by hand; the install creates them.
- There is **no admin role**. Everyone who signs up is the same kind of user.

## The idea in one paragraph

A new **Admin** area, in the nav only for the admin, separate from the admin's own Settings. Its main page,
**Services**, lists every outside service On Deck uses, whether it's working, and what it powers. The first time the
admin opens On Deck, a **setup guide** walks through the same services one at a time: why it's needed, what it
costs (all free), how long it takes, numbered steps with direct links and pictures, then a field to paste the key
with **Test and save**. Every step but the first can be skipped and finished later from Services.

## Who is the admin

- **Self-hosted (1.0):** on first launch (no accounts yet), On Deck opens on one screen only, **Create the admin
  account**: name, email, password, with a line saying this account manages the install. No sample library, no
  sign-in or sign-up page, nothing else reachable until it's done (the way Jellyfin and Seerr start). Saving it
  signs the admin in and goes straight into the setup guide below. The server enforces it too: "create the first
  account" only works while there are no accounts, so nobody can claim the install later.
- **Hosted site (today):** one admin, the owner's account, set once in the database (`profiles.is_admin`). No way
  to claim it from the app. The owner reaches the setup guide from Admin the first time they open it.
- The first admin is the **Owner**; other people can be given admin roles later (see Roles).

The check happens on the server (every admin-only function verifies the caller is an admin); hiding the nav
item is only for tidiness.

## The nav

```
Home
Library ▾
Calendar
Collections ▾
Logbook
Archive
──────────
Admin        ← only for the admin; shows a dot while setup is unfinished or a key is failing
Settings
```

Admin pages (each a tab inside Admin, like Settings' tabs):

1. **Services**: the keys (this draft).
2. **People**: managing accounts, roles and who can sign up (see People and Roles below).
3. **Email**: how On Deck sends invites and password resets (see Email below).
4. **Jobs**: when the daily check and the price job last ran and whether they worked. Today that's only
   visible in GitHub and Supabase logs.

Services, People (with roles) and Email are in scope for the first build; Jobs is listed so the structure has room for it.

## Services page

One row per service, grouped by what it powers. Each row has:

- the service name and what it powers in On Deck's words ("Movie and TV search, posters, cast")
- a status: **Working** (with when it was last checked), **Not set up**, **Failing** (with the reason in plain
  words, e.g. "The token expired on Mar 3"), or **Optional, not set up**
- **Set up** (opens that service's step of the guide) or **Replace key** and **Test**
- for keys that expire (Hardcover): the expiry date, and a warning two weeks before

Keys are write-only: once saved, the page shows only the last four characters (`••••a91f`), never the key.

Groups and order (also the order of the guide):

| Step | Service | Powers | Needed? | Fields |
|---|---|---|---|---|
| 1 | TMDB | Movies and TV: search, details, posters, cast, trailers, More like this | **Built in**; own key optional | API Read Access Token |
| 2 | IGDB (through Twitch) | Games: search, details, covers | Needed for games | Client ID, Client Secret |
| 3 | Hardcover | Books: search, details, covers | Needed for books | API token (expires) |
| 4 | MDBList | IMDb and Rotten Tomatoes scores | Optional | API key |
| 5 | OMDb | Backup source for IMDb scores | Optional | API key |
| 6 | IsThereAnyDeal | Game prices from official stores | Optional | API key |
| 7 | gg.deals | Key-shop prices | Optional | API key |
| 8 | Steam | "You already own this" for games | Optional | Web API key |

When a service isn't set up, the part of the app it powers says so instead of failing: e.g. Search shows "Game
search isn't set up yet" with, for the admin only, a link to Admin → Services.

## People

Managing who has an account. Same look as Services: a list, one row per person.

**Each row:** name, email, the date they joined, when they were last active, and a small count of what's in their
library ("212 titles"). The admin's own row is marked "You" and can't be removed or disabled.

**Actions per person** (in a ⋯ menu on the row):
- **Send a password reset**: emails them a reset link. On an install without email set up, **Copy reset link**
  instead, for the admin to pass on (good for 24 hours, one use).
- **Disable account**: they're signed out everywhere and can't sign in; their library is kept. **Enable** undoes it.
  The row shows "Disabled".
- **Remove account**: deletes the account and everything in it (library, history, collections, connections). A
  confirmation names the person and the number of titles, and needs their email typed to confirm. It can't be
  undone, and says so. Suggests **Disable** instead for anyone who might come back.

**Above the list:**
- **Who can join**: open, invite-only or closed (the same choice as in the setup guide).
- **Make an invite link**: one click makes a link to copy and send, good for 7 days and one account. No name,
  email or note: it always makes a Member, and the role can be changed afterwards from their row. Pending invites
  are listed under the people, with **Copy link** and **Cancel invite**.
- **Add account directly** (for people who won't do it themselves, e.g. family on a home server): name, email and
  a temporary password the admin passes on; they're asked to choose a new one at first sign-in.

**What the admin doesn't see:** anyone else's library, ratings, notes or history, and their connection tokens
(Plex, Jellyfin, Seerr, Steam). The count of titles is the only peek. The admin manages accounts, not what people
track.

Every People action runs through a server function that checks the caller's role allows it; the browser never gets
other people's data directly.

## Roles

Fixed roles rather than a grid of checkboxes: easier to understand on a home server, and easy to add to later.

| Role | Services (keys) | People | Jobs | Notes |
|---|---|---|---|---|
| **Owner** | Yes | Everything, including changing roles | Yes | The first account. Exactly one. Can't be disabled, removed or demoted; can hand ownership to another admin. |
| **Admin** | Yes | Everything except changing the Owner, and except making Admins (only the Owner can) | Yes | For a partner or co-runner of the server. |
| **People manager** | No | Invite, add, reset passwords, disable and enable. Can't remove accounts or change roles. | No | For a trusted family member who helps people get in. |
| **Member** | No | No | No | Everyone else. The Admin nav item isn't shown. |

- Roles are set from the ⋯ menu on a person's row (**Change role**). The Owner can give any role; an Admin can give
  People manager or Member.
- What the screen shows follows the role: a People manager sees Admin → People only, with only the actions they
  can use.
- No role can see another person's library, ratings, notes, history or connection tokens.
- Later, if needed: a per-Member "Can invite people" switch, so a member can invite friends without any admin powers.

## Email

**Email is optional, and costs nothing.** Every feature works without it: invites and password resets give the
admin a link to copy and pass on (by text, chat, anything), and the Owner recovers with a server command. Email
only adds convenience: links arrive by themselves, and people can reset their own password without asking.

**How a self-hosted On Deck sends email:** On Deck signs in to a mail provider's SMTP server with a username and
password (like a phone's mail app does) and hands over each message; the provider delivers it. On Deck never
sends mail straight from the home server: most internet providers block the mail port, home addresses are on spam
blocklists, and mail without the provider's sender records (SPF, DKIM, DMARC) lands in spam. This is how Seerr,
Immich and Vaultwarden do it.

**The choices, in the order the guide shows them:**

1. **Skip: use copy-a-link** ($0). Fine for a household server; the way Jellyfin works.
2. **A free Gmail or iCloud account** ($0, no domain). On Deck sends from that address using an app password, a
   separate password the account makes for one app, which can be revoked any time.
   - Gmail: turn on 2-Step Verification, then create an app password at Google Account → Security → App passwords.
     Server `smtp.gmail.com`, port 587. About 500 emails a day.
   - iCloud Mail: Apple Account → Sign-In and Security → App-Specific Passwords. Server `smtp.mail.me.com`, port 587;
     the username is the full iCloud address. About 1,000 a day.
   - Worth knowing: recipients see that address as the sender; the odd message may land in spam; the provider can
     change its rules. A dedicated free account (e.g. a new Gmail just for the server) keeps a personal address out
     of it.
   - Not offered: Outlook.com (Microsoft is switching off password-based sending for personal accounts), Proton and
     Fastmail (paid plans only).
3. **If you own a domain: an email service made for apps** (free tier; a domain is usually $10–15 a year). Resend,
   Brevo, Mailgun, Postmark or Amazon SES: free tiers of a few hundred a day or a few thousand a month, far more
   than On Deck needs. Mail comes from your own address (`ondeck@yourdomain.com`) and has the best chance of
   reaching inboxes. Setup means adding a few DNS records the service gives you. Free dynamic-DNS names (DuckDNS and
   similar) can't hold those records, so they don't work for this.
4. **Other SMTP server**: any host, port and login, for people who already run their own mail.

Free-tier limits and app-password steps change; each preset shows the date it was last checked.

**Admin → Email** (a tab, and an optional step in the setup guide after Who can join):
- The four choices above as cards. Picking Gmail or iCloud fills in the server and port and shows that service's
  app-password steps (with a picture of where the setting is), then asks only for the address and app password.
- The domain services and Other show host, port, security (STARTTLS or SSL/TLS, chosen from the port), username,
  password, and From name and address.
- Passwords are stored encrypted like the keys.
- **Send a test email** (to the admin's own address), with errors in plain words ("The password was rejected.
  For Gmail, use an app password, not your normal one.").
- Shows a link to switch back to copy-a-link at any time.

**What On Deck emails:** invites, password resets, and later possibly opt-in alerts as an alternative to push
notifications. Email address confirmation at sign-up happens only when email is set up. The wording and design of
each email is a separate small task.

**Without email set up**, Admin → Email shows "Using copy-a-link" (not a warning), and new accounts don't need to
confirm their address.

**If the Owner is locked out** (forgot the password, no email set up, or email broken): recovery needs access to
the server itself, the way Jellyfin and the *arr apps work, so nobody can do it from the web.
- A command run inside the container: `docker exec ondeck ondeck reset-owner-password`. It prints a one-time reset
  link (good for 1 hour) and changes nothing until the link is used.
- The link opens a **Choose a new password** page. Using it signs the Owner out everywhere else.
- The sign-in page's "Forgot password?" says this when email isn't set up: "No email is set up on this server.
  Ask your admin to reset it. If you're the owner, run `ondeck reset-owner-password` on the server." with a link
  to the help page.
- Each use is written to the server log (when, and that the Owner's password was reset).
- **Only this command can reset the Owner**, not other Admins, so an Admin can't take over the install. Everyone
  else is reset from People as usual.
- **Hosted site:** not needed; Supabase's own reset email covers it.

**On the hosted site today**, account emails come from Supabase's built-in sender, limited to a few an hour.
Setting the same SMTP details in Supabase (Authentication → Emails → SMTP) fixes that. At the 1.0 move, On Deck's
own server sends everything through the Admin → Email settings, on both.

**Technically:** one small `sendEmail()` on the server using a standard SMTP library, reading the encrypted
settings; templates as plain HTML plus a text version.

## The setup guide

Full-page, outside the normal layout, like sign-in. A progress rail on the left (or a step count on phones),
the step on the right.

**Welcome.** One screen: what's about to happen ("Movies and TV work already. Games, books, scores and prices
come from free outside services, and each needs a key from that service. About 15 minutes for all of them."), and a
choice: **Set up everything** or **Do it later** (straight to the sign-up step, then Done).

**Each service step** has the same parts, top to bottom:

1. **What it's for**, one sentence, and a small line: Free · About 3 minutes · Needs an account at themoviedb.org.
2. **Steps**, numbered, each a sentence or two, with a **direct link** to the exact page (not the site's home
   page), and a picture where the page is hard to find your way around (see Pictures below).
3. **Paste the key**: the field(s), with a show/hide toggle, and **Test and save**. The test calls the service
   once from the server. Success shows what it found ("Found *The Matrix* (1999). Movies and TV are ready.");
   failure says what's likely wrong ("That looks like the API key, not the Read Access Token: it should be much
   longer and start with eyJ").
4. **Skip for now** and **Back**.

The TMDB step is different: it says "Using On Deck's built-in key. Movies and TV are ready." with **Use my own key
instead** (which opens the usual steps and field) and **Next**. Services shows it as "Built in", with the same
option, and **Use the built-in key again** once an own key is saved.

**Who can join** (after the services). Three choices, with what each means:
- **Invite only** (selected by default): the admin makes invite links in Admin → People and sends them however
  they like. No email setup needed.
- **Open**: anyone who can reach this On Deck can make an account. Warns if the install is reachable from the
  internet.
- **Closed**: no new accounts; only the admin.

Changeable any time in Admin → People.

**Done.** A summary: what's working, what was skipped and what that means ("Book search is off until Hardcover is
set up"), a link to Admin → Services, and **Go to On Deck**. If the admin hasn't set up their own account bits yet,
this hands over to the standard-user onboarding.

The guide can be left at any point; Admin shows a "Finish setting up (3 of 8)" banner until every required step is
done or the optional ones were skipped on purpose.

### Step content (first pass)

**1. TMDB.** Create a free account at themoviedb.org and confirm the email. Open Settings → API
(`https://www.themoviedb.org/settings/api`) and request a key: choose **Developer**, accept the terms, fill in
the short form (personal, non-commercial use; any URL, e.g. your On Deck address). Copy the **API Read Access
Token** (the long one), not the short API Key. *Picture: the API page with the Read Access Token box marked.*

**2. IGDB (through Twitch).** IGDB is run by Twitch, so you sign in with a Twitch account. Turn on two-factor
authentication on Twitch first (required for the developer console). At `https://dev.twitch.tv/console/apps`
choose **Register Your Application**: any name (must be unique, e.g. "On Deck Yourname"), OAuth Redirect URL
`http://localhost` (it's never used), Category **Application Integration**, Client Type **Confidential**. Open
the app, copy the **Client ID**, then **New Secret** and copy the secret (it's shown once). *Pictures: the
register form filled in; the Manage page with Client ID and New Secret marked.*

**3. Hardcover.** Create an account at hardcover.app, open Settings → API (`https://hardcover.app/account/api`)
and copy the token. Note the expiry date shown there: On Deck will remind you before it runs out.
*Picture: the API page, token and expiry marked.*

**4. MDBList.** Sign in at mdblist.com (it uses Trakt or another account to sign in), open Preferences → API
(`https://mdblist.com/preferences/#api`) and copy the key. Free: 1,000 lookups a day, plenty since scores are
saved on each title.

**5. OMDb.** Request a free key at `https://www.omdbapi.com/apikey.aspx` (choose FREE), then click the activation
link in the email; the key doesn't work until you do. Only used when MDBList can't answer.

**6. IsThereAnyDeal.** Sign in at isthereanydeal.com, open `https://isthereanydeal.com/apps/my/`, register an
app (any name), and copy its **API key**. Ignore the OAuth details; On Deck doesn't use them.

**7. gg.deals.** Sign in at gg.deals and copy your API key from your account's API page. Self-host note: on the
hosted site gg.deals blocks Supabase's servers, so key-shop prices come from a GitHub job; a self-hosted server
usually reaches gg.deals directly, so this needs no extra setup there.

**8. Steam.** At `https://steamcommunity.com/dev/apikey`, sign in, enter any domain name (your On Deck address is
fine), accept the terms and copy the key. Steam only gives keys to accounts that have spent at least US$5.
Each person still adds their own Steam profile in their Settings; this key just lets On Deck look it up.

### Pictures

Real screenshots of other sites are the most helpful but go stale when those sites change their design. Proposal:

- **Direct links first.** Most "where is it" questions disappear when the link opens the exact page.
- **Pictures only where a page is busy** or the right value is easy to confuse with another (TMDB's two keys,
  Twitch's register form and New Secret button, Hardcover's expiry). That's about five pictures in all.
- **Cropped screenshots with one marked box each**, taken from a throwaway account so no personal details show,
  stored in `public/setup/` with the date they were taken. The alt text says the same thing as the picture, so the
  step still works if the picture is out of date.
- Each picture's caption says "As of Dec 2026"; a check during each release confirms the links still open the
  right pages.

## Where the keys are stored (the important technical choice)

Today the keys can only be set from Terminal. For an Admin page to save them, the server has to read them from
somewhere the app can write:

- A table `app_secrets (name, value, last4, saved_at, checked_at, status, detail)`, readable only by the server
  (no browser access at all, not even for the admin). The admin page writes through an Edge Function that checks
  the caller is an admin, then tests and saves the key.
- `secret()` reads that table first and falls back to the environment variable, so the hosted site keeps working
  unchanged and keys can move over one at a time. Cache the value in memory for a few minutes.
- **Encryption (decided):** keys are encrypted with a single install key (`APP_SECRET`, generated at install like
  `JOB_SECRET`; on the hosted site, a Supabase secret set once), the same code on Supabase today and SQLite later.
  Not Vault, which doesn't come with us to SQLite.
- **The built-in TMDB key** is used when no own key is saved. In the self-hosted image it's part of the build; on
  the hosted site it's the current `TMDB_READ_TOKEN`.

## What changes for the standard user

Nothing in this draft. Notes for the second part: the standard onboarding will cover personal things only
(media types you care about, region and streaming services, Plex/Jellyfin/Seerr, Steam profile, importing
history). If a service the person needs isn't set up, it says "Your admin hasn't set up book search yet" rather
than sending them to Admin.
