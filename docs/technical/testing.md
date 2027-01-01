# Testing and verification

Use Node 24, then run:

```bash
npm run check
npm run test:launch
npm run test:contract
npm run build
npm run test:e2e
```

`npm run check` audits authored CSS against the installed Command Center theme contract, validates
the generated documentation navigation, and type-checks the application.

`npm run build` produces the Vite application and Docusaurus documentation in the same `dist/`
directory.

`npm run test:e2e` builds in the explicit test mode and uses a cross-origin host fixture. The
browser suite checks the navigation's seven destinations, that the pages call only the connector
routes they use, the direct development transport, asset registration, account review,
registration, and credential rotation with keys stored encrypted by the API, removing an account's
keys (one account and the bulk action) and storing new ones, the account delete preflight with its
counts, a blocked delete that changes nothing, the delete with its exact confirmation, the account
owner's refusals, bars-feed CRUD over the two feed sources, a portfolio's own bars configuration
(no account or source sent, no delete), a `portfolios` feed edited without its source and kept
while portfolios name it, the detail of a portfolio with its account and signal, the account and
signal filters, a portfolio not yet adopted that runs like any other, portfolio run and
delete with no create or edit form, the owner-only refusal (`403`, read as "Only the portfolio's
owner can do this."), the Signals list, detail, rename and delete, rebalance create and edit, the
portfolio scheduled-run toggle (`PATCH {scheduled}`) with the shared Job's schedule shown
read-only, the iframe handshake, delegated request headers, live theme changes, documentation
routes, and Command Center layout geometry at phone, tablet, and desktop widths.

The asset fixture implements the observable registration-operation contract. Browser coverage
proves that both planning and execution poll to terminal success and display every producer step
through the SDK progress list before presenting the corresponding result.

Rebalance and bars tests assert each create body exactly with `request.postDataJSON()`, and the
portfolio tests assert that the page sends no create or edit request. The fixture mirrors the
connector's portfolio update and rebalance request models (connector ADR 0009): it rejects unknown
fields with 422, including the retired `portfolio_prices_frequency` and `forward_fill_to_now` and
any strategy outside `calendar_event_signal` and `immediate_signal`, applies the connector's defaults, and serves the
API's discovery columns and filters. It mirrors the account-owned model of connector ADR 0028: two
accounts, the second another owner's (`409 account_owned_by_another`); signal definitions; one
bars configuration per portfolio; a portfolio not yet adopted, which runs as before, and the
`portfolios` feed it names, which the fixture refuses to delete while it does;
the account delete preflight and its exact confirmation, with blockers that tests set through the
mock-only `POST /__account-delete-blockers`; and the connector's signal and portfolio create
routes, which only tests call, to give a new account something to delete. It refuses a change to a
portfolio of another owner with `403 portfolio_owned_by_another`.

The authentication tests check both transports against the fixture's request log: every request
from the embedded application carries the delegated `Authorization: Bearer` and
`X-Resource-Release-UID`, and a Vite development server (port 4275) proxies every request with the
session token from `scripts/e2e-mainsequence-cli.mjs`, a stand-in for `mainsequence auth token`,
while its browser requests carry no token.

The Alpaca Agent tests run inside the host fixture, whose configuration answer names a synthetic
Agent and Environment and whose host page records every platform request the application sends
through the bridge (answering each with 404). They check that the launcher appears only when the API
names an Agent, that a visit that does not open the rail sends no write, that opening it gets or
creates the session of the API's Agent, as the host's person, with every platform read scoped to the
API's Environment, that the rail floats below 1400px and docks beside the narrowed page from 1400px,
and that with `agent_uid: null` the assistant is hidden and the pages keep working.

The browser fixture uses a fake ResourceRelease UID and synthetic delegated and session tokens. It
does not call Alpaca or Main Sequence.

## Integration checks

`npm run test:contract` loads the sibling backend's OpenAPI and resource discovery from
its Python environment. It checks the routes, response fields, strategies and submission statuses
used by the site without contacting the platform.

Start `npm run dev:stack` and use `npm run dev:stack:check` to verify local SQLite, Markets,
the API, TAU and Vite. Run `npm run test:local` to load all six pages in Chromium and send a
read-only MCP asset query through the Agent rail. This uses the configured model provider
and appends a local chat turn. The fixture suite exercises account writes and job submissions.

## Shared accounts

The site uses `@dev-mainsequence/markets-connectors` 0.3.2 for account management,
holdings and paginated account pickers. Account actions follow the API's
`accounts` flags. The workspace keeps key entry inside the current user session.
Install from the public npm registry with `npm ci`. To upgrade, use
`npm install --save-exact @dev-mainsequence/markets-connectors@<version>`
and commit both package files after running
`npx command-center-sdk code-repository sync --path .`.

`npm run test:contract` compares the installed package's managed account
routes and sync fields with the Python API. The browser fixture implements
capability discovery, caller-specific key requests and account operations
with synthetic credentials. Keep operation identifiers and timestamps valid
when adding fixtures. Enable tracing only for runs without credentials.

## Dependency checks

Run `npm ci` and `npm run audit:dependencies` with Node 24 before pushing.
The same checks run on pull requests, pushes to main and weekly. High or
critical findings in production dependencies fail the audit. The full audit
also fails on critical findings in build tools. Review the remaining warnings
with `npm audit`.

The documentation build uses the Command Center SDK's scoped overrides for
Docusaurus's `tinypool` and SockJS's `websocket-driver`. Remove each override
when its parent accepts a patched version. Verify the lockfile with a clean
install, the audits, `npm run test:e2e` and `npm run build`. Keep development
servers on loopback.

The two Playwright development servers run different Agent modes. Each
uses its own Vite cache so both can hold a cache lock at the same time.
