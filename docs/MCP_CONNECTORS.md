# Connections: an app library for MCP servers

Jarvis could already use MCP servers, but adding one meant knowing its address, command and key names, or asking
Jarvis to go and find them. The app library keeps a curated list of services with their **official** MCP servers so
connecting one is a click — in the panel or in a sentence.

## Use it

### In the panel

1. Open the panel → **Abilities** → **Connections**.
2. Press **Browse app library**.
3. Search (for example “issues”, “files”, “docs”) or pick a category / **Popular**.
4. On a card, press **Connect**:
   - **Browser sign-in** (OAuth): Jarvis saves the server and opens your browser to sign in. If the service refuses
     automatic client registration, the card asks for an **OAuth client ID** first (see below).
   - **Needs a key**: a small form asks for a token, folder or client ID. Tokens go straight into the secret
     store (Keychain on macOS, keyring on Linux, Windows key store); a folder or client ID isn't a secret and is
     stored in the connection entry.
   - **No key needed**: it connects straight away.
   - **Docs** opens the service's own MCP documentation.
5. The service appears in the connected list below, where you can switch it off, sign in again or remove it
   (removing also deletes the keys and sign-in Jarvis saved for it). A connection saved before it needed a client
   ID shows *Needs a key (OAuth client ID)*; press **Reconnect** on its card. A new key or sign-in is tried first and
   replaces the saved one only once it works, so a mistake never costs you a working connection.

Local servers (`npx`, `uvx`) run a program on your computer, so they need **Allow File Edits & Commands** on the
General page. Remote servers only need an https address and work with that setting off.

### OAuth that refuses dynamic registration

Jarvis's MCP client can register an OAuth client automatically (DCR). Many providers do not allow that. For those,
the catalog accepts a **pre-registered OAuth client ID**: the client is created in the provider's console, and
Jarvis uses it with PKCE at this fixed redirect URI:

```
http://localhost:41999/oauth/callback
```

Every OAuth card has an optional client ID field. Fill it when sign-in fails with “Incompatible auth server:
does not support dynamic client registration”. Google Workspace entries require it.

**Google Drive / Gmail / Docs / Sheets / Calendar (official docs):**

1. Open the Google Cloud project that already holds your OAuth client.
2. Enable the relevant APIs and MCP services (`drivemcp.googleapis.com`, etc.).
3. Use your existing OAuth client of type **Web application** (a **Desktop app** client also works). Add
   `http://localhost:41999/oauth/callback` as an authorized redirect URI.
4. Tick **Use this client for an AI-powered agent** (Google rejects MCP calls from clients not marked agentic).
5. On the consent screen, enable the product's scopes. For Drive: `googleapis.com/auth/drive.readonly` and
   `googleapis.com/auth/drive.file`. For the other Workspace products, see their “Configure … MCP server” guides.
6. Copy the **Client ID** and, for a Web application client, the **Client secret** into the card, then press
   Connect and finish the browser sign-in.

**One client for the whole suite.** The same agentic client works for every card below: enable the MCP services
and APIs you need once, add all their scopes to the consent screen, then paste that one client ID and secret into
the first Google card. Once they worked, Jarvis remembers both and fills them in for every other Google card, and silently repairs
older Google connections (endpoint and client ID) at startup. The catalog uses Google's `/mcp/v1self` toolset for
the nine servers that support it, so calls don't depend on form elicitation; People and Classroom keep `/mcp/v1`.

| Card | Official endpoint | MCP service to enable |
|---|---|---|
| Google Drive | `https://drivemcp.googleapis.com/mcp/v1self` | `drivemcp.googleapis.com` |
| Gmail | `https://gmailmcp.googleapis.com/mcp/v1self` | `gmailmcp.googleapis.com` |
| Google Docs | `https://docsmcp.googleapis.com/mcp/v1self` | `docsmcp.googleapis.com` |
| Google Sheets | `https://sheetsmcp.googleapis.com/mcp/v1self` | `sheetsmcp.googleapis.com` |
| Google Slides | `https://slidesmcp.googleapis.com/mcp/v1self` | `slidesmcp.googleapis.com` |
| Google Calendar | `https://calendarmcp.googleapis.com/mcp/v1self` | `calendarmcp.googleapis.com` |
| Google Chat | `https://chatmcp.googleapis.com/mcp/v1self` | `chatmcp.googleapis.com` |
| Google Tasks | `https://tasksmcp.googleapis.com/mcp/v1self` | `tasksmcp.googleapis.com` |
| Google People | `https://people.googleapis.com/mcp/v1` | `people.googleapis.com` |
| Google Classroom | `https://classroommcp.googleapis.com/mcp/v1` | Developer Preview only |
| Google Universal Search | `https://workspacemcp.googleapis.com/mcp/v1` | Developer Preview only |

All nine generally available servers are listed in `developers.google.com/workspace/guides/mcp-server-tools`, which
also documents the scopes per product (for example Drive: `drive.readonly` + `drive.file`; Gmail: `gmail.readonly`,
`gmail.compose`, `gmail.modify`, plus `gmail.settings.basic` for `create_filter`; Calendar: `calendar.calendarlist.
readonly`, `calendar.events.freebusy`, `calendar.events.readonly`, `calendar.events`). Classroom and Universal Search
need enrollment in the Google Workspace Developer Preview Program; their cards say so.

Notes: Chat write actions (`send_message`) also need a configured Google Chat app in the Cloud project. Tasks only
needs `tasksmcp.googleapis.com`, not a separate Tasks API. People has no self-mode endpoint. If Jarvis is asked to do
a sensitive action, Google's approval flow (`/mcp/v1` form elicitation) may limit what can be confirmed from the
chat; read and search tools work normally.

Sources: `developers.google.com/workspace/guides/configure-mcp-servers`,
`developers.google.com/workspace/guides/mcp-server-tools`, and each product's “Configure … MCP server” guide linked
from the card's **Docs** button.

**Authorization options.** On a Google card, *Connect* opens a form with two methods: **Browser sign-in** (paste
the client ID and secret, then complete the flow in your browser — recommended) and **Access token** (paste a
temporary bearer token, e.g. from `gcloud auth print-access-token`; it expires after about an hour). The form also
has a **Create OAuth client** link that opens the project's Google Cloud credentials page.
Every connected library app has a **Reauthorize** button in the Connections list, so you can sign in again at any time
to refresh an expired token or grant new scopes; a server that needs sign-in shows **Sign in** instead. It is always a
fresh sign-in, so a stale token cannot silently skip the browser and leave a connection that looks fine but fails on
every call; the old sign-in stays in use until the new one is done. It sends an intentionally invalid bearer for the initial challenge: Google
answers 401 and the MCP SDK runs its normal authorization redirect, instead of short-circuiting because tools can be
listed anonymously. Once the code is exchanged, the real token replaces the challenge header. While the panel is open, the authorization URL is
shown as an **Open sign-in page** link at the bottom: if the browser doesn't open, use that link. The log only has its
address, without the one-time values. Google can list its tools without a token, so Jarvis now checks the token store
and shows **Needs sign-in** until the browser flow has actually completed — tool count alone is never reported as
"connected". A fresh OAuth connection from the panel or chat always opens the browser. Tokens are stored in
the OS key store, never in `mcp.json`, and repairs never overwrite a token-auth connection.

**Client secret (Web application clients).** Your existing **Web application** client is supported: paste its
**Client secret** in the card's *OAuth client secret* field. It is kept in the OS key store, sent only to the service's token
endpoint (as `client_secret_post`), and never written to `mcp.json` or shown in the panel state. If Google says
`invalid client secret missing`, this is the fix. The secret is remembered once per provider, so after entering it
on one Google card it is reused by all the others. A **Desktop app** client remains a valid alternative: it uses
PKCE and needs no secret. Only one sign-in per connection runs at a time: pressing *Sign in* twice while the browser
is open reuses the same flow instead of clearing its PKCE state.

**HTTP 403 on every call.** Google rejects the MCP request if either of two Cloud settings is missing, and the panel
now says so explicitly:
1. Enable the product's MCP service in the project (`sheetsmcp.googleapis.com`, `drivemcp.googleapis.com`,
   `docsmcp.googleapis.com`, …). The pre-filled page is
   `https://console.cloud.google.com/flows/enableapi?apiid=gmailmcp.googleapis.com,drivemcp.googleapis.com,docsmcp.googleapis.com,sheetsmcp.googleapis.com,slidesmcp.googleapis.com,calendarmcp.googleapis.com,chatmcp.googleapis.com,tasksmcp.googleapis.com,people.googleapis.com`.
2. In **Google Auth Platform → Clients**, open the OAuth client you are using and tick **Use this client for an
   AI-powered agent**. Clients not marked agentic are rejected by Google Workspace MCP servers (since 12 Nov 2026).

If the flag cannot be enabled on an existing client, create a new one with the flag and update both the Client ID
and secret in the connection's setup (**Reauthorize** or **Sign in** on its row). If Google answers `invalid_client: The provided client secret is
invalid`, the ID and secret came from different OAuth clients: open the
connection's setup and paste both from the same client in Google Auth Platform → Clients. The panel explains this
inline after the error.

**GitHub** does not support DCR either and each host must register its own OAuth App. Its catalog card therefore
asks for a **personal access token** instead: create a fine-grained token at `github.com/settings/personal-access-
tokens`, grant only the permissions you want, and paste it. It is stored in the OS key store and sent as
`Authorization: Bearer …`.

**Slack and Figma** only allow approved/registered MCP clients; a client ID may not be enough. Their cards say so,
and **Composio** below is the reliable route for them.

### Composio (managed OAuth)

The catalog has a **Composio** connection using the official generic endpoint `https://connect.composio.dev/mcp`
with an `x-consumer-api-key` header. One connection handles OAuth for 1500+ apps:

1. Get a consumer key from your Composio Connect settings and put it in the card.
2. Ask Jarvis to `COMPOSIO_MANAGE_CONNECTIONS` to connect the apps you want, then use `COMPOSIO_SEARCH_TOOLS` and
   `COMPOSIO_MULTI_EXECUTE_TOOL` (or just ask in plain language).

Docs: `docs.composio.dev/docs/composio-connect`.

### In conversation

- “what can you connect to?” → `connection_catalog` lists the library, with an `id` for each app.
- “connect my Linear”, “hook up Notion”, “add Context7” → `add_connection` with `app: linear` fills in the official
  server, asks before connecting, asks for keys in a hidden input (they never become part of the conversation), tests the server and opens a browser
  sign-in when needed. For Google and other DCR-less servers it asks for the OAuth client ID in the open, or you
  can pass `oauth_client_id` directly. No tool takes a key, token or client secret as an argument; a key inside a
  command's arguments or an address is written as `{{NAME}}`, and Jarvis asks you for it. If you type a key into the
  chat yourself, it is in the conversation: use the panel or the hidden input instead.
- `add_connection` still accepts a hand-written `url` / `command` + `args`, and
  `import_from: 'gg' | 'claude-desktop'` copies servers already saved in GG Coder or Claude Desktop.

Both routes end in `~/Jarvis/Data/mcp.json` (Claude Desktop's `{ "mcpServers": {} }` shape), with tokens replaced
by `@jarvis-secret` markers. Connected apps' tools are also published as **first-class tools** named
`mcp_<app>_<tool>` (for example `mcp_googledrive_search_files`), so Jarvis calls them directly instead of hunting
through local files or shell commands. `connection_tools` and `use_connection` remain available for dynamic use;
read-only tools run straight away, the rest ask first. The live state in each prompt names the tools that are ready.

## Where secrets are kept

- Keys, tokens, client secrets and OAuth sign-ins (access and refresh tokens) are in the OS key store. A long sign-in
  takes more than one item (`mcp-auth-…`). `mcp.json` only says that there is one: a `@jarvis-secret` marker, or
  `{{NAME}}` where a password or key sits inside a command's arguments or an address (`secretArgs`).
- gg's MCP client normally keeps sign-ins unencrypted in `~/.gg/mcp-auth.json`, which GG Coder also uses. Jarvis replaces
  that storage in its own process (`mcpauth.mjs`) and never reads, changes or deletes that file. A connection signed in
  to before this needs **one new sign-in**; what an older Jarvis wrote in that file stays there until you remove it.
- If the key store refuses to save a sign-in, it works until Jarvis quits, and the log says so (without the token).
- A local server gets its key when it starts, as an environment variable or an argument. An **argument** can be seen by
  other programs you run, in the list of processes, as long as the server runs: prefer servers that take an environment
  variable. What a server does with its key, and what it writes to disk itself, is up to that server.
- Recognising a key inside arguments or an address goes by how it looks (`--token …`, `--pat …`, `-p …`, `?api_key=`,
  `?sig=`, `scheme://user:password@host`, known token formats, a UUID or a long random string in an address's path). One
  that looks like ordinary words isn't noticed.
- Keys an older version left in `mcp.json` in plain text move to the key store the first time the connections start. Each
  is read back from there before it leaves the file, so if the key store fails, the file stays as it was and the next
  start tries again. The file's own copy (`mcp.json.bak`) is cleaned too; other backups you made are not.

## Safety

Nothing in the library bypasses the checks that already existed:

- `checkMcpServer` (`safety.mjs`) screens every entry before it is saved: https URLs only (plain http only on this
  computer), no passwords in addresses, no shells, inline code or shell symbols in commands.
- Every server is **probed** first; if it doesn't answer, nothing is written.
- OAuth still uses the browser flow, now with a pre-registered client ID where needed; a failed sign-in leaves a
  “Sign in” / “Reconnect” row so you can retry from the panel.
- Tool calls are screened by `checkMcpCall`; write-style tools ask for permission per call, and the question lists every
  argument, who it goes to first.
- A server that runs on this computer gets the file rules too: a path in a call that `read_file` wouldn't read (keys,
  passwords, other apps' private data, also through a link) is blocked, whatever the server says about its tools. The
  **Filesystem** app isn't connected to a whole home folder or drive; one saved that way before keeps working, with
  those paths blocked.
- **Always allow** is a switch on each connection's row, off by default. With it on, that connection doesn't ask before
  creating, editing or looking up everyday things: issues, tasks, cards, notes, pages, documents, labels and drafts
  (`create_issue`, `update_page`). It is a list of known names (`MCP_ROUTINE` in `safety.mjs`), so every other tool still
  asks, and so does a listed one whose server marks it destructive, or whose arguments name people (`to`, `attendees`,
  `assignees`, an email address, an @mention) or share, archive or delete something. Tools their server marks read-only
  never asked. This goes by the tool's name and what its server says about it, so a server that names its tools
  misleadingly can get past it: turn it on only for one you trust. Only the panel can switch it, never a chat tool, and
  it's off again after removing the connection or pointing it at another server. **Skip Allow prompts** is unchanged.
- The panel never receives tokens: the sidecar sends only names, addresses, categories, states and public config.

- Library servers that run on this computer (`npx`, `uvx`) are **pinned to an exact version**, so a new release never runs
  unseen. That covers the server's own package, not the packages it depends on, which npm and uv still pick when they
  install it. A connection you add by hand runs whatever you wrote.

## Add or change a catalog entry

Entries live in `showcase/tauri/sidecar/connectors.mjs` in `CATALOG`. Each one is plain data:

```js
{
  id: 'github', name: 'GitHub', mark: 'GH', category: 'Engineering',
  blurb: 'Repositories, issues…', auth: 'oauth',  // 'oauth' | 'key' | 'none'
  url: 'https://api.githubcopilot.com/mcp/', transport: 'http',
  // or: command: 'npx', args: ['-y', '@scope/server@1.2.3', '{{PATH}}'],  // always an exact version
  keys: [K('clientId', 'OAuth client ID', 'oauth', 'clientId', { required: true })],
  docs: 'https://github.com/github/github-mcp-server', tags: ['code'], popular: true,
  note: 'Shown on the card when there is a manual step.',
}
```

A key is `K(field, label, kind, into, extra)`:

- `kind: 'env'` → secret store, passed as an environment variable.
- `kind: 'header'` → secret store, sent as an HTTP header; `bearer: true` adds `Bearer `.
- `kind: 'arg'` → replaces `{{INTO}}` in `args` (a folder; an argument in `mcp.json`). With `secret: true` its value goes
  to the secret store and only `{{INTO}}` is in the file.
- `kind: 'oauth'` → a pre-registered client ID saved in the entry's `oauth` block (public, not a secret).
- `required: false` makes the field optional (Context7's anonymous tier; optional OAuth IDs for DCR-capable servers).

`OAUTH_REDIRECT` is the fixed callback URI the client uses; a provider's registered client must include it. Then run
`npm test` in `showcase/tauri/sidecar`. `test/connectors.test.mjs` checks ids, transports, placeholders, optional
keys, OAuth client IDs, reconnect, safety, sign-in and chat tools; `test/connectorpanel.test.mjs` drives the real
panel DOM. A new entry appears in the panel automatically: the sidecar sends the whole catalog in the panel state.

To raise a pinned version: check it exists and isn't deprecated or yanked (`npm view <package>@<version>`, or
`https://pypi.org/pypi/<package>/<version>/json`), read what changed, and change it in `CATALOG` (`package@1.2.3` for
`npx`, `package==1.2.3` for `uvx`). It has to be more than two days old. Connections already saved keep their version
until they're set up again. Servers from `modelcontextprotocol/servers-archived` are unmaintained and don't go in.

Prefer a service's own hosted server over a package you have to run, and link its own docs. Endpoints and auth
rules change: update the entry from the official docs rather than teaching the model a workaround.
