Draftbox
========

Git hosting for non-technical users: write and edit Markdown and text
documents in the browser, keep every version, and share with Git when
needed. See [AGENTS.md](AGENTS.md) for the product outline.

Features
--------

* Login exclusively through OAuth (Google, GitHub, any OpenID Connect
  provider). Registration is open, by invitation link, or by
  pre-registration through the admin API, in any combination.
* Repositories, private by default, with a clear explanation of what
  "public" means. Public repositories can be browsed and cloned without
  an account. Who may make repositories public is configurable: every
  account, accounts approved by an administrator, or nobody.
* In-browser file editor with Markdown preview, file upload, rename and
  delete, version history with changes, and tags. Fountain screenplays
  (`.fountain`) are shown and previewed in screenplay format. Advanced mode adds
  branches; simple mode always works on `main`.
* PDF export of text files, built in the browser with pdfmake: paper
  size and orientation, base font size, a header with the document
  title and a footer with the file name, the date of the last change
  and page numbers. The user's choices are kept as their defaults.
  Hebrew is set right to left (with DejaVu Sans, loaded only when a
  document contains Hebrew). Devanagari, Bengali (and Assamese) and
  Tamil are set in Noto Sans Devanagari, Hind Siliguri and Noto Sans
  Tamil, each loaded only when a document contains the script.
* Git smart HTTP (protocol v0 and v2) with access tokens: global or
  per-repository, read-write or read-only, permanent or valid for
  1/3/6/12 months. A token can have a one-time 8-digit password that is
  exchanged for the token once.
* Data safety: a push with a token can only add commits, branches and
  tags. Forced pushes, deleting branches or tags and moving tags are
  refused unless the token was granted that permission (advanced mode).
  The checks run in a Git `update` hook that Draftbox writes to
  `<dataDir>/hooks`, so the data directory must allow executing files.
* Administration: block, unblock and delete users; approve accounts to
  make repositories public; invitation links;
  pre-registrations; branding (name, colors, logo, theme, custom CSS).
* Web interface in English, Ukrainian and German, remembered per user.

Requirements
------------

* Node.js 22.18 or newer (runs the TypeScript sources directly in
  development).
* `git` on the server: libgit2 has no server side of the pack protocol,
  so `git upload-pack` / `git receive-pack` serve clone and push. All
  other repository access, including the metadata database, goes
  through libgit2 (nodegit).
* Build tools for nodegit if no prebuilt binary matches the platform
  (`python3`, `make`, `g++`, `libssl-dev`, `libkrb5-dev`).

Running
-------

    npm install
    cp draftbox.config.example.json draftbox.config.json   # then edit
    export DRAFTBOX_SESSION_SECRET=$(openssl rand -base64 36)
    export DRAFTBOX_ENCRYPTION_KEY=$(openssl rand -base64 36)
    npm run build
    npm start

For local development `npm run dev` runs the sources without building.
Setting `"oauth": {"dev": {"enabled": true}}` adds a login form that
accepts any email address; never enable it in production.

OAuth redirect URIs to register with providers:
`<baseUrl>/auth/google/callback`, `<baseUrl>/auth/github/callback`,
`<baseUrl>/auth/<id>/callback` for OIDC providers.

Configuration values can be overridden with `DRAFTBOX_CONFIG` (path of
the config file), `DRAFTBOX_SESSION_SECRET`, `DRAFTBOX_ENCRYPTION_KEY`,
`DRAFTBOX_ADMIN_API_KEYS` (comma separated), `DRAFTBOX_PORT`,
`DRAFTBOX_DATA_DIR`, `DRAFTBOX_BASE_URL` and `DRAFTBOX_SMTP_PASSWORD`.

Outgoing email (confirmation links for users' contact addresses) is
configured in the `mail` section: `"transport": "smtp"` with an `smtp`
block (see the example config), or `"transport": "sendmail"` to use the
local sendmail binary (`sendmailPath`, default `/usr/sbin/sendmail`).
Without a `mail` section, messages are only written to the server log.

Run behind a TLS-terminating reverse proxy; set `trustProxy` so that
rate limiting sees client addresses. Draftbox then uses the last
address in `X-Forwarded-For`, so exactly one proxy must sit in front of
it and that proxy must append the client address to the header.

`corsOrigins` lists the origins of web clients on other domains that
may call Git smart HTTP and the one-time password exchange API, such as
`["https://app.example.com"]`. The default `["*"]` allows any origin;
`[]` turns CORS off. These interfaces authenticate with tokens sent in
the `Authorization` header, never with cookies, so cross-origin access
gives a page nothing it could not do with its own token. The
administrative API never sends CORS headers: its keys must stay on
servers.

`staticCacheSeconds` (default 60) sets how long browsers may cache
static files such as `app.js` and `app.css`.

`limits` sets the default storage quota (`storageQuotaMb`, default 100)
and time limit (`timeLimitDays` after registration, default `null`,
i.e. unlimited) of user accounts. Invitations and pre-registrations can
grant other values. An account that exceeds its quota or time limit
becomes read-only: its repositories can still be browsed and cloned,
but new commits through the web editor or `git push` are refused.
Administrator accounts (addresses in `admins.emails`) are never
limited.

`publicRepos` sets who may make repositories public:

* `"admin-approved"` (default): accounts that an administrator approved
  (in the user list of the administration pages, or through the admin
  API), and the administrator accounts;
* `"allowed"`: every account;
* `"disabled"`: nobody, including administrators.

On start, Draftbox makes every public repository private whose owner
the policy does not allow public repositories (and logs which ones), so
a stricter policy takes effect at the next restart. Withdrawing an
account's approval makes its public repositories private at once.

OAuth providers
---------------

Every configured OAuth provider is fully trusted. Draftbox identifies
accounts by the email address a provider reports as verified: a login
through any provider with the address of an existing account signs in
to that account, and a login with an address listed in `admins.emails`
gets administrator rights. A provider that lets its users claim or
self-verify arbitrary addresses (for example, a public Gitea, Forgejo
or Keycloak instance with open registration) therefore gives its users
access to any Draftbox account, including administrator accounts.

Only configure providers whose email verification you rely on, such as
Google, GitHub or your organization's own single sign-on, and never
enable the `dev` provider on a reachable server.

Using Git
---------

    git clone https://draftbox.example.com/<user>/<repo>.git

Git asks for a user name (anything) and a password: use an access token
created under "Access tokens". By default a token cannot rewrite or
remove anything that was pushed before; `git push --force`,
`git push --delete` and replacing a tag are refused with a message
naming the missing permission.

APIs
----

Exchange a one-time password for its token (rate limited, single use):

    curl -X POST -H 'Content-Type: application/json' \
      -d '{"password":"12345678"}' https://draftbox.example.com/api/v1/token-exchange

Administrative API, authenticated with one of `adminApiKeys`
(at least 16 characters):

    curl -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
      -d '{"email":"new.user@example.com","note":"order 1234"}' \
      https://draftbox.example.com/api/v1/admin/preregistrations

| Method | Path | Purpose |
|--------|------|---------|
| GET    | /api/v1/admin/preregistrations | list pre-registrations |
| POST   | /api/v1/admin/preregistrations | allow an email address to register (`email`, `note`, `storageQuotaMb`, `timeLimitDays`) |
| GET    | /api/v1/admin/preregistrations/{email} | pre-registration and account status |
| DELETE | /api/v1/admin/preregistrations/{email} | withdraw a pre-registration |
| POST   | /api/v1/admin/invitations | create an invitation link (`note`, `expiresDays`, `storageQuotaMb`, `timeLimitDays`) |
| GET    | /api/v1/admin/users/{email} | account, its limits and storage use, and `publicRepos` (`approved`, and `allowed` under the current policy) |
| PATCH  | /api/v1/admin/users/{email}/limits | change an account's limits (`storageQuotaMb`, `writableUntil`) |
| PATCH  | /api/v1/admin/users/{email}/public-repos | approve the account to make repositories public (`{"approved": true}`) or withdraw the approval (`false`, makes its public repositories private) |

`storageQuotaMb` and `timeLimitDays` (counted from registration) set the
limits of the account created with the pre-registration or invitation;
when omitted, the configured defaults apply, and `null` or `0` means
unlimited.

In a limits change, an absent field stays unchanged, `"default"` returns
to the configured default and `null` (or `0` for the quota) means
unlimited; `writableUntil` is a date (writable through that day, UTC) or
an ISO timestamp:

    curl -X PATCH -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
      -d '{"storageQuotaMb":500,"writableUntil":"2027-06-30"}' \
      https://draftbox.example.com/api/v1/admin/users/new.user@example.com/limits

Data
----

Everything lives under `dataDir`:

* `meta.git` - bare repository used as the database; every change is a
  commit on `main` (layout documented in `src/db/models.ts`). Its
  history doubles as an audit log, and it can be backed up with
  `git clone --mirror`.
* `repos/<id>.git` - user repositories, named by a stable id so that
  renaming users or repositories does not move data.

Development
-----------

    npm test             # unit, web flow and Git-over-HTTP tests
    npm run typecheck
    npm run check-ascii  # code must be ASCII only (see AGENTS.md)


Use of LLM
----------

Most of the code has been generated by Claude AI under my thorough
supervision. As this is a non-commercial and open source project, the
author would never find enough time to program it by hand.

If anyone finds any copyright infringement in the source code, the
original authors are welcome to contact me and negotiate a satisfying
solution.

License
-------

Draftbox is licensed under the Apache License, Version 2.0; see
`LICENSE`.
