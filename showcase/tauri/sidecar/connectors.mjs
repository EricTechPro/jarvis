// A small app directory, in the spirit of Composio's connector library: a curated list of services with their
// official MCP servers, so connecting one is a click in the panel (or "connect my <app>" in chat) instead of
// hunting for a URL, command and key names. Nothing here runs on its own: every server is checked by safety.mjs
// (checkMcpServer), probed, then saved by mcp.mjs with its keys in the secret store, never in mcp.json.
//
// Entries are plain data. To add one, append to CATALOG below; see docs/MCP_CONNECTORS.md.
import { BLOCK, checkMcpServer } from './safety.mjs';

// kind: 'env' (environment variable), 'header' (HTTP header), 'arg' (a {{PLACEHOLDER}} in args; with
// secret: true its value is kept in the secret store) or 'oauth'
// (a pre-registered OAuth client id, saved in the connection's `oauth` block, NOT a secret).
// `into` is the actual env name / header name / placeholder; `field` is the form field id sent by the panel.
const K = (field, label, kind, into = field, extra = {}) => ({ field, label, kind, into, ...extra });
// gg's MCP client registers OAuth clients dynamically by default. Servers whose auth server refuses DCR
// (Google Workspace, Slack, Figma, …) work when a client id is supplied: its redirect URI is fixed at
// http://localhost:41999/oauth/callback, so that exact URI must be registered with the provider.
export const OAUTH_REDIRECT = 'http://localhost:41999/oauth/callback';
export const isGoogleUrl = (url) => { try { return /(^|\.)googleapis\.com$/.test(new URL(url).hostname); } catch { return false; } };
/** What to say when a server turned down a finished sign-in (403): { note } for the panel, { say } for the bubble.
 *  body: its own words, if it gave any. Only Google's servers get Google's advice. */
export function refusedCall(name, url, body = '') {
  const google = isGoogleUrl(url), why = String(body ?? '').replace(/\s+/g, ' ').trim().slice(0, 220);
  return {
    note: `${name}: ${google ? 'Google' : 'its server'} refused the call (403)${why ? `: ${why}` : google
      ? '. Enable the product MCP service and tick “Use this client for an AI-powered agent” on the OAuth client.' : ". Check that your account there may use it, then sign in again."}`,
    say: `${name} ${google ? 'is blocked by Google' : 'turned down the sign-in'}. ${why || google ? 'The exact reason is in the panel.' : 'There are details in the panel.'}`,
  };
}
// Google's OAuth clients page. The existing Web-application client works: add the redirect below, tick
// "Use this client for an AI-powered agent", and paste both its id and secret into the card.
const GOOGLE_SETUP = 'https://console.cloud.google.com/apis/credentials';
const OAUTH_ID = (required = false, hint = '') => K('clientId', 'OAuth client ID', 'oauth', 'clientId', {
  required,
  placeholder: hint || `Client ID registered with redirect ${OAUTH_REDIRECT}`,
});
// A Web-application OAuth client is confidential: its token exchange needs the secret. Google's is optional
// (a Desktop-app client uses PKCE alone); Slack, Asana, Box and Figma issue one with the app.
const secretKey = (e) => (e.auth === 'oauth' && (isGoogleUrl(e.url) || e.confidential))
  ? { field: 'clientSecret', label: 'OAuth client secret', kind: 'oauthsecret', required: false,
      placeholder: isGoogleUrl(e.url) ? 'Web application clients only; leave empty for a Desktop app client' : 'From the same app as the client ID' }
  : null;
/** The fields the panel draws and the form must fill: the entry's own, plus the client secret when it has one. */
const keysOf = (e) => {
  const keys = [...(e.keys ?? [])];
  const secret = secretKey(e);
  if (secret && !keys.some((k) => k.field === secret.field)) keys.push(secret);
  return keys;
};
// Failures that mean "this server needs an OAuth app registered, or a sign-in", not "the address is wrong".
// A server whose auth flow is misreported by the SDK (Figma answers the probe with an SSE 405) would otherwise
// never reach the browser step that gives the real error.
const authFlowError = (message) => /dynamic client registration|incompatible auth server|invalid_client|invalid client|missing_authorization|unauthori[sz]ed|requires login|\b401\b|sse error[^\n]*\b405\b/i.test(String(message ?? ''));

export const CATEGORIES = ['Engineering', 'Planning', 'Communication', 'Productivity', 'Design', 'Data', 'Dev tools', 'AI', 'Business', 'Local'];

/**
 * id is also the connection name, so keep it short (MCP_NAME: letters, digits, - and _).
 * url = a remote (Streamable HTTP) server. command + args = a server started on this computer.
 * auth: 'oauth' (browser sign-in), 'key' (paste a token), 'none' (open).
 */
export const CATALOG = Object.freeze([
  // ---------- remote, sign in with the service's own account ----------
  // GitHub's auth server has no dynamic client registration, so a Jarvis-style client can't do its browser
  // sign-in: GitHub's own docs require each host to register an OAuth App. A personal access token in the
  // Authorization header is the supported way for a general MCP client. See docs/MCP_CONNECTORS.md.
  { id: 'github', name: 'GitHub', mark: 'GH', category: 'Engineering', blurb: 'Repositories, issues, pull requests, code search and Actions.', auth: 'key', url: 'https://api.githubcopilot.com/mcp/', transport: 'http', docs: 'https://github.com/github/github-mcp-server#using-a-github-pat', tags: ['code', 'repos', 'prs'], popular: true,
    keys: [K('Authorization', 'Personal access token', 'header', 'Authorization', { bearer: true, placeholder: 'Fine-grained token from github.com/settings/personal-access-tokens' })] },
  { id: 'notion', name: 'Notion', mark: 'N', category: 'Productivity', blurb: 'Search your workspace; read, create and edit pages and databases.', auth: 'oauth', url: 'https://mcp.notion.com/mcp', transport: 'http', docs: 'https://developers.notion.com/docs/get-started-with-mcp', tags: ['notes', 'wiki', 'docs'], popular: true, keys: [OAUTH_ID()] },
  { id: 'linear', name: 'Linear', mark: 'L', category: 'Planning', blurb: 'Find and update issues, projects, cycles and comments.', auth: 'oauth', url: 'https://mcp.linear.app/mcp', transport: 'http', docs: 'https://linear.app/docs/mcp', tags: ['issues', 'projects'], popular: true, keys: [OAUTH_ID()] },
  { id: 'slack', name: 'Slack', mark: 'S', category: 'Communication', blurb: 'Search channels and messages, read canvases and work with files.', auth: 'oauth', url: 'https://mcp.slack.com/mcp', transport: 'http', docs: 'https://docs.slack.dev/mcp/', tags: ['chat', 'messages'], popular: true, keys: [OAUTH_ID(true)], confidential: true, authorizeUrl: 'https://api.slack.com/apps', note: 'Slack does not support automatic registration: create a Slack app, add the MCP redirect, and paste its client ID and secret. An admin may need to approve it.' },
  { id: 'sentry', name: 'Sentry', mark: 'SE', category: 'Engineering', blurb: 'Search errors, read performance data and triage issues.', auth: 'oauth', url: 'https://mcp.sentry.dev/mcp', transport: 'http', docs: 'https://docs.sentry.io/product/sentry-mcp/', tags: ['errors', 'monitoring'], popular: true, keys: [OAUTH_ID()] },
  { id: 'atlassian', name: 'Atlassian', mark: 'A', category: 'Planning', blurb: 'Jira, Confluence, Bitbucket and Compass in one connection.', auth: 'oauth', url: 'https://mcp.atlassian.com/v2/mcp', transport: 'http', docs: 'https://github.com/atlassian/atlassian-mcp-server', tags: ['jira', 'confluence'], keys: [OAUTH_ID()] },
  { id: 'asana', name: 'Asana', mark: 'AS', category: 'Planning', blurb: 'Work with tasks, projects and the Asana Work Graph.', auth: 'oauth', url: 'https://mcp.asana.com/v2/mcp', transport: 'http', docs: 'https://developers.asana.com/docs/asana-mcp', tags: ['tasks', 'projects'], keys: [OAUTH_ID(true)], confidential: true, authorizeUrl: 'https://app.asana.com/0/developer-console', note: 'Asana does not support automatic registration: create an app in the Asana developer console and paste its client ID and secret.' },
  { id: 'stripe', name: 'Stripe', mark: 'ST', category: 'Business', blurb: 'Payments, customers and subscriptions, plus Stripe docs.', auth: 'oauth', url: 'https://mcp.stripe.com', transport: 'http', docs: 'https://docs.stripe.com/mcp', tags: ['payments', 'billing'], keys: [OAUTH_ID()] },
  { id: 'supabase', name: 'Supabase', mark: 'SB', category: 'Data', blurb: 'Explore databases, run queries and manage a Supabase project.', auth: 'oauth', url: 'https://mcp.supabase.com/mcp', transport: 'http', docs: 'https://supabase.com/docs/guides/getting-started/mcp', tags: ['database', 'postgres'], keys: [OAUTH_ID()] },
  { id: 'figma', name: 'Figma', mark: 'F', category: 'Design', blurb: 'Read design context from files and turn UI into editable layers.', auth: 'oauth', url: 'https://mcp.figma.com/mcp', transport: 'http', docs: 'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/', tags: ['design', 'ui'], keys: [OAUTH_ID(true)], confidential: true, authorizeUrl: 'https://www.figma.com/developers/apps', note: 'Figma rejects automatic registration and only allows approved clients: create an app in Figma and paste its client ID and secret. If Figma still refuses, use Composio.' },
  { id: 'box', name: 'Box', mark: 'B', category: 'Productivity', blurb: 'Search and work with files stored in Box.', auth: 'oauth', url: 'https://mcp.box.com', transport: 'http', docs: 'https://developer.box.com/guides/mcp-server/', tags: ['files', 'storage'], keys: [OAUTH_ID(true)], confidential: true, authorizeUrl: 'https://app.box.com/developers/console', note: 'Box does not support automatic registration: create an app in the Box developer console and paste its client ID and secret.' },
  { id: 'cloudflare', name: 'Cloudflare', mark: 'CF', category: 'Dev tools', blurb: 'Workers, R2, DNS and the rest of the Cloudflare API.', auth: 'oauth', url: 'https://mcp.cloudflare.com/mcp', transport: 'http', docs: 'https://developers.cloudflare.com/ai-gateway/mcp-server/', tags: ['workers', 'dns'], keys: [OAUTH_ID()] },
  { id: 'huggingface', name: 'Hugging Face', mark: 'HF', category: 'AI', blurb: 'Models, datasets and spaces from your Hugging Face account.', auth: 'oauth', url: 'https://huggingface.co/mcp', transport: 'http', docs: 'https://huggingface.co/docs/mcp', tags: ['models', 'datasets'], keys: [OAUTH_ID()] },
  // Google Workspace MCP servers deliberately do not support dynamic registration. Google's own docs require an
  // OAuth client marked as an "AI-powered agent" with the redirect below and the product's scopes enabled. The
  // user's existing Web-application client works (id + secret); a Desktop-app client also works (PKCE, no secret).
  // See docs/MCP_CONNECTORS.md for the exact console steps.
  { id: 'googledrive', name: 'Google Drive', mark: 'GD', category: 'Productivity', blurb: 'Search Drive, read files and inspect metadata and permissions.', auth: 'oauth', url: 'https://drivemcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/drive/api/guides/configure-mcp-server', tags: ['files', 'google'], popular: true,
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')],
    note: 'Google needs an agentic OAuth client (the AI-powered agent flag) with drive.readonly and drive.file scopes. A Web application client also needs its secret below.' },
  { id: 'gmail', name: 'Gmail', mark: 'GM', category: 'Productivity', blurb: 'Read, search and send mail from your Gmail account.', auth: 'oauth', url: 'https://gmailmcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/guides/configure-mcp-servers', tags: ['mail', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')] },
  { id: 'gdocs', name: 'Google Docs', mark: 'DO', category: 'Productivity', blurb: 'Read and edit documents in Google Docs.', auth: 'oauth', url: 'https://docsmcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/docs/api/guides/configure-mcp-server', tags: ['docs', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')] },
  { id: 'gsheets', name: 'Google Sheets', mark: 'SH', category: 'Productivity', blurb: 'Read and work with spreadsheets in Google Sheets.', auth: 'oauth', url: 'https://sheetsmcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/guides/configure-mcp-servers', tags: ['sheets', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')] },
  { id: 'gcalendar', name: 'Google Calendar', mark: 'CA', category: 'Productivity', blurb: 'Read and manage events on your Google Calendar.', auth: 'oauth', url: 'https://calendarmcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server', tags: ['calendar', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')] },
  { id: 'gslides', name: 'Google Slides', mark: 'SL', category: 'Productivity', blurb: 'Read presentations and slides, and apply batch edits.', auth: 'oauth', url: 'https://slidesmcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/slides/api/guides/configure-mcp-server', tags: ['slides', 'presentations', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')] },
  { id: 'gchat', name: 'Google Chat', mark: 'GC', category: 'Communication', blurb: 'Search spaces and messages, list members and send messages.', auth: 'oauth', url: 'https://chatmcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/chat/api/guides/configure-mcp-server', tags: ['chat', 'messages', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')],
    note: 'Reading works with the OAuth client; sending needs a Google Chat app configured in the same Cloud project.' },
  { id: 'gtasks', name: 'Google Tasks', mark: 'TK', category: 'Productivity', blurb: 'List, create and update tasks and task lists.', auth: 'oauth', url: 'https://tasksmcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/tasks/guides/configure-mcp-server', tags: ['tasks', 'reminders', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')],
    note: 'Enable tasksmcp.googleapis.com in your Google Cloud project (no separate Tasks API needed).' },
  { id: 'gpeople', name: 'Google People', mark: 'P', category: 'Productivity', blurb: 'Your profile, personal contacts and the Workspace directory.', auth: 'oauth', url: 'https://people.googleapis.com/mcp/v1', transport: 'http', docs: 'https://developers.google.com/people/v1/configure-mcp-server', tags: ['contacts', 'directory', 'google'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')],
    note: 'People serves MCP directly on people.googleapis.com; directory search needs a Workspace account.' },
  // Developer Preview: they only work after enrolling in the Google Workspace Developer Preview Program.
  { id: 'gclassroom', name: 'Google Classroom', mark: 'CL', category: 'Productivity', blurb: 'Courses, coursework and students in Google Classroom.', auth: 'oauth', url: 'https://classroommcp.googleapis.com/mcp/v1', transport: 'http', docs: 'https://developers.google.com/workspace/classroom/guides/mcp/configure-mcp-server', tags: ['classroom', 'courses', 'google', 'preview'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')],
    note: 'Developer Preview: join the Google Workspace Developer Preview Program and enable the Classroom MCP service first.' },
  { id: 'guniversal', name: 'Google Universal Search', mark: 'US', category: 'Productivity', blurb: 'Search across Gmail, Drive and other Workspace data in one place.', auth: 'oauth', url: 'https://workspacemcp.googleapis.com/mcp/v1self', transport: 'http', docs: 'https://developers.google.com/workspace/guides/universal-search-mcp', tags: ['search', 'workspace', 'google', 'preview'],
    keys: [OAUTH_ID(true, 'Client ID from your Google OAuth client; redirect http://localhost:41999/oauth/callback')],
    note: 'Developer Preview: join the Google Workspace Developer Preview Program and enable the Universal Search MCP service first.' },
  // Composio runs OAuth itself for 1500+ apps, behind one consumer key: a way out for servers that only allow
  // allow-listed clients (Slack, Figma) or need a confidential OAuth client Jarvis can't hold.
  { id: 'composio', name: 'Composio', mark: 'CO', category: 'Dev tools', blurb: 'Managed OAuth for 1500+ apps through one connection; connect apps from chat.', auth: 'key', url: 'https://connect.composio.dev/mcp', transport: 'http', docs: 'https://docs.composio.dev/docs/composio-connect', tags: ['oauth', 'apps', 'managed'], popular: true,
    keys: [K('x-consumer-api-key', 'Composio consumer key', 'header', 'x-consumer-api-key', { placeholder: 'From your Composio Connect settings' })],
    note: 'Connect individual apps afterwards with the COMPOSIO_MANAGE_CONNECTIONS tool; Jarvis can search and call their tools.' },
  // ---------- remote, no key needed ----------
  { id: 'deepwiki', name: 'DeepWiki', mark: 'DW', category: 'AI', blurb: 'Ask questions about public code repositories.', auth: 'none', url: 'https://mcp.deepwiki.com/mcp', transport: 'http', docs: 'https://docs.devin.ai/work-with-devin/deepwiki-mcp', tags: ['code', 'docs'] },
  { id: 'context7', name: 'Context7', mark: 'C7', category: 'Dev tools', blurb: 'Up-to-date, version-specific documentation for libraries.', auth: 'key', url: 'https://mcp.context7.com/mcp', transport: 'http', docs: 'https://github.com/upstash/context7', tags: ['docs', 'libraries'], popular: true,
    keys: [K('Authorization', 'API key (optional)', 'header', 'Authorization', { bearer: true, required: false, placeholder: 'Leave empty for the free anonymous tier' })] },
  // ---------- local servers, started on this computer (need Allow File Edits & Commands) ----------
  // Always an exact version, so a new release (or a hijacked package) never runs here unseen: look at what changed before
  // raising one. gg refuses packages younger than two days. What a package itself depends on isn't pinned by this.
  { id: 'filesystem', name: 'Filesystem', mark: 'FS', category: 'Local', blurb: 'Read and write files in a folder you choose.', auth: 'key', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2.6.0', '{{PATH}}'], docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem', tags: ['files'], popular: true,
    keys: [K('PATH', 'Folder it may access', 'arg', 'PATH', { placeholder: 'C:\\Users\\you\\Documents' })] },
  { id: 'memory', name: 'Memory', mark: 'M', category: 'Local', blurb: 'A knowledge graph that persists between conversations.', auth: 'none', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory@2.2.4'], docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory', tags: ['memory', 'notes'] },
  { id: 'gitlocal', name: 'Git (local)', mark: 'G', category: 'Local', blurb: 'Read, search and work with a Git repository on this computer.', auth: 'key', command: 'uvx', args: ['mcp-server-git==2026.12.25', '--repository', '{{PATH}}'], docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/git', tags: ['git', 'code'],
    keys: [K('PATH', 'Path to the repository', 'arg', 'PATH', { placeholder: 'C:\\Users\\you\\Projects\\my-repo' })] },
  { id: 'sequentialthinking', name: 'Sequential thinking', mark: 'ST', category: 'Local', blurb: 'Structured, step-by-step reasoning for hard problems.', auth: 'none', command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking@2.2.2'], docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking', tags: ['reasoning'] },
  { id: 'fetch', name: 'Fetch', mark: 'W', category: 'Local', blurb: 'Fetch a web page and turn it into text that reads well.', auth: 'none', command: 'uvx', args: ['mcp-server-fetch==2026.12.25'], docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch', tags: ['web', 'reading'] },
  { id: 'time', name: 'Time', mark: 'T', category: 'Local', blurb: 'Current time and time-zone conversion.', auth: 'none', command: 'uvx', args: ['mcp-server-time==2026.12.25'], docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/time', tags: ['time'] },
  { id: 'everything', name: 'Everything', mark: 'E', category: 'Local', blurb: 'Reference server with tools, prompts and resources: good for testing.', auth: 'none', command: 'npx', args: ['-y', '@modelcontextprotocol/server-everything@2.5.1'], docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/everything', tags: ['test', 'reference'] },
  { id: 'playwright', name: 'Playwright', mark: 'PW', category: 'Dev tools', blurb: 'Browser automation: open pages, click, fill and screenshot.', auth: 'none', command: 'npx', args: ['-y', '@playwright/mcp@0.0.88'], docs: 'https://github.com/microsoft/playwright-mcp', tags: ['browser', 'testing'] },
  { id: 'bravesearch', name: 'Brave Search', mark: 'BR', category: 'Dev tools', blurb: 'Web and local search through Brave’s Search API.', auth: 'key', command: 'npx', args: ['-y', '@brave/brave-search-mcp-server@2.2.0'], docs: 'https://github.com/brave/brave-search-mcp-server', tags: ['search', 'web'],
    keys: [K('BRAVE_API_KEY', 'Brave Search API key', 'env', 'BRAVE_API_KEY', { placeholder: 'Get one at brave.com/search/api' })] },
]);

const publicKey = (k) => ({ field: k.field, label: k.label, kind: k.kind, required: k.required !== false, mask: k.kind === 'arg' ? !!k.secret : k.kind !== 'oauth', placeholder: k.placeholder ?? '', bearer: !!k.bearer });
/** The shape sent to the panel: no secrets, only what's needed to draw a card. */
export function publicEntry(e, s = {}) {
  return { id: e.id, name: e.name, mark: e.mark, category: e.category, blurb: e.blurb, auth: e.auth, local: !e.url,
    // The address/command are public metadata (no tokens); chat's add_connection uses them when given an app id.
    url: e.url, command: e.command, args: e.args ? [...e.args] : undefined, transport: e.transport,
    where: e.url ?? [e.command, ...(e.args ?? [])].join(' '), docs: e.docs,
    keys: keysOf(e).map(publicKey),
    popular: !!e.popular, note: e.note ?? null,
    sharedClient: isGoogleUrl(e.url),
    confidential: !!e.confidential,
    tokenAuth: isGoogleUrl(e.url), // an access token can be used instead of the browser flow
    authorizeUrl: isGoogleUrl(e.url) ? GOOGLE_SETUP : (e.authorizeUrl ?? null),
    redirectUrl: e.auth === 'oauth' ? OAUTH_REDIRECT : null,
    state: s.state ?? (s.installed ? 'idle' : 'new'), installed: !!s.installed, toolCount: s.toolCount ?? 0, error: s.error ?? null };
}

export function get(id) { return CATALOG.find((e) => e.id === id) ?? null; }
export function categories() { return [...CATEGORIES]; }

/** Search by name, id, category or tag. `popular: true` narrows to the shortlist. */
export function list({ q = '', category = '', popular = false, limit = 200 } = {}) {
  const words = String(q).toLowerCase().trim().split(/\s+/).filter(Boolean);
  return CATALOG.filter((e) => {
    if (popular && !e.popular) return false;
    if (category && category !== 'All' && category !== 'Popular' && e.category !== category) return false;
    if (category === 'Popular' && !e.popular) return false;
    if (!words.length) return true;
    const hay = `${e.name} ${e.id} ${e.category} ${e.blurb} ${(e.tags ?? []).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).slice(0, Math.max(1, Math.min(500, limit | 0 || 200)));
}

/** The values from a panel form, trimmed and bounded: secrets are still only put in mcp.add's secret fields. */
function cleanValues(values) {
  const out = {};
  for (const [k, v] of Object.entries(values ?? {})) {
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    const s = String(v).trim();
    if (s) out[k.slice(0, 60)] = s.slice(0, 2000);
  }
  return out;
}

/** Build mcp.add's argument object from a catalog entry, filling {PLACEHOLDER}s in args. */
export function configFor(entry, values = {}) {
  const e = typeof entry === 'string' ? get(entry) : entry;
  if (!e) throw new Error(`That app isn't in the catalog.`);
  const v = cleanValues(values);
  const cfg = { name: e.id };
  const secretArg = (f) => keysOf(e).some((k) => k.kind === 'arg' && k.into === f && k.secret);
  if (e.url) { cfg.url = e.url; if (e.transport) cfg.transport = e.transport; }
  else {
    cfg.command = e.command;
    cfg.args = (e.args ?? []).map((a) => String(a).replace(/\{\{([A-Z0-9_]+)\}\}/g, (all, f) => (secretArg(f) ? all : v[f] ?? '')));
  }
  const secretEnv = {}, secretHeaders = {}, secretArgs = {};
  let oauth = null, oauthSecret = null;
  for (const k of keysOf(e)) {
    const val = v[k.field] ?? '';
    if (!val) { if (k.required !== false) throw new Error(`${e.name} needs ${k.label}.`); continue; }
    if (k.kind === 'header') secretHeaders[k.into] = k.bearer && !/^bearer\s/i.test(val) ? `Bearer ${val}` : val;
    else if (k.kind === 'env') secretEnv[k.into] = val;
    // A pre-registered client id is public configuration, not a secret: gg's MCP client passes it to the OAuth
    // provider instead of trying dynamic client registration.
    else if (k.kind === 'oauth') oauth = { clientId: val };
    else if (k.kind === 'oauthsecret') oauthSecret = val;
    else if (k.kind === 'arg' && k.secret) secretArgs[k.into] = val;
    // Any other 'arg' was filled in above and isn't a secret (a folder's path).
  }
  return { ...cfg, ...(oauth ? { oauth } : {}), ...(oauthSecret ? { oauthSecret } : {}), secretEnv, secretHeaders, ...(Object.keys(secretArgs).length ? { secretArgs } : {}) };
}

/**
 * mcp: the existing connection manager. connect() probes first, saves only on success, then opens a browser
 * sign-in when the server asks for OAuth. A click in the panel is the consent; safety still blocks bad servers
 * and command servers are gated by Allow File Edits & Commands, just as they are in chat.
 */
export function createConnectors({ mcp, checkServer = checkMcpServer, allowActions = () => true, openUrl = () => {}, log = () => {},
  clientIdFor = () => '', rememberClientId = () => {} } = {}) {
  // Google Workspace servers all accept the same agentic Desktop-app client ID. Remembering it once means the
  // user pastes it on one card and every other Google card (and existing connections) just work.
  const providerOf = (e) => (isGoogleUrl(e?.url) ? 'google' : null);
  // A saved connection of the same name is only the library's when it's the same service: one they added themselves with
  // another address or command is left alone.
  const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };
  const pkgOf = (x) => String((x.args ?? []).find((a) => !String(a).startsWith('-')) ?? '').replace(/(?<=.)@[^/@]*$|==.*$/, '');
  const isApp = (e, x) => !!x && (e.url ? !!x.url && (hostOf(x.url) === hostOf(e.url) || (isGoogleUrl(e.url) && isGoogleUrl(x.url))) : !x.url && x.command === e.command && pkgOf(x) === pkgOf(e));
  const status = () => {
    const saved = new Map(mcp.status().map((s) => [s.name, s]));
    return CATALOG.map((e) => {
      const s = isApp(e, mcp.entry?.(e.id)) ? saved.get(e.id) : null;
      // A connection saved before its provider needed an OAuth client id can list tools but every call fails.
      // Show it as needing that id, so the panel offers Reconnect instead of silently failing on each tool.
      const entry = s ? mcp.entry?.(e.id) : null;
      const provider = providerOf(e);
      const haveId = !!(entry?.oauth?.clientId || entry?.headers?.Authorization || (provider && clientIdFor(provider)));
      const missingClient = !!entry && !haveId && (e.keys ?? []).some((k) => k.kind === 'oauth' && k.required !== false);
      return publicEntry(e, s ? {
        installed: true, state: missingClient ? 'needs-key' : s.state,
        toolCount: missingClient ? 0 : s.toolCount, error: missingClient ? 'needs OAuth client ID' : s.error,
      } : {});
    });
  };
  const connect = async (id, values = {}, opts = {}) => {
    if (mcp.has(String(id ?? ''))) throw new Error(`${get(id)?.name ?? id} is already connected. Use its row below to change it.`);
    return setUp(id, values, opts);
  };
  // replacing: a saved connection of this app is swapped for the new setup, and only once that works.
  const setUp = async (id, values, opts, replacing = false) => {
    const e = get(String(id ?? '').slice(0, 40));
    if (!e) throw new Error(`I don't know an app called ${String(id ?? '')}.`);
    const provider = providerOf(e);
    let cfg;
    if (opts.method === 'token' && provider === 'google') {
      // Temporary access token instead of the browser flow: handy for a one-off check, but it expires in ~1h.
      const token = String(values.accessToken ?? '').trim();
      if (!token) throw new Error(`${e.name} needs an access token for this option.`);
      cfg = { name: e.id, url: e.url, transport: e.transport, secretEnv: {},
        secretHeaders: { Authorization: /^bearer\s/i.test(token) ? token : `Bearer ${token}` } };
      log('connector_token_auth', { id: e.id });
    } else {
      const given = { ...values };
      if (provider && !given.clientId) {
        const stored = clientIdFor(provider);
        if (stored) given.clientId = stored;
      }
      cfg = configFor(e, given);
      if (provider && !cfg.oauthSecret) {
        // The remembered secret belongs to the remembered client: another client without one has none.
        if (given.clientId === clientIdFor(provider)) cfg.oauthSecret = await mcp.providerSecret?.(provider) ?? undefined;
        else if (clientIdFor(provider)) cfg.oauth.noSecret = true;
      }
    }
    // Once it works, the client is remembered for the provider's other apps.
    const remember = async () => {
      const clientId = cfg.oauth?.clientId;
      if (!provider || !clientId) return;
      if (cfg.oauthSecret || clientId !== clientIdFor(provider)) await mcp.setProviderSecret?.(provider, cfg.oauthSecret);
      if (clientId !== clientIdFor(provider)) { rememberClientId(provider, clientId); log('oauth_client_saved', { provider }); }
    };
    const kept = replacing ? ` Your ${e.name} connection is unchanged.` : '';
    const v = checkServer({ name: cfg.name, url: cfg.url, command: cfg.command, args: cfg.args });
    if (v.level === BLOCK) throw new Error(`Blocked for safety: ${v.reason}`);
    if (!cfg.url && !allowActions()) throw new Error(`${e.name} runs as a command on this computer. Turn on “Allow File Edits & Commands” on the General page, or connect a remote service instead.`);
    const probe = await mcp.probe({ name: cfg.name, command: cfg.command, args: cfg.args, url: cfg.url, transport: cfg.transport, oauth: cfg.oauth, env: cfg.secretEnv, headers: cfg.secretHeaders, secretArgs: cfg.secretArgs });
    if (!probe.ok && !probe.requiresAuth) {
      // An OAuth server whose SDK flow fails during the probe (Figma answers the fallback with an SSE 405) is
      // not unreachable: let it reach the browser step, which reports the real reason (client registration,
      // client secret, access denied). A plain 403 from an API that is not enabled stays fatal and is shown.
      const authFlow = e.auth === 'oauth' && opts.method !== 'token' && authFlowError(probe.error);
      if (!authFlow) {
        const dcr = /dynamic client registration|incompatible auth server|registration rejected/i.test(String(probe.error ?? ''));
        const wants = (e.keys ?? []).find((k) => k.kind === 'oauth');
        const hint = dcr ? (wants
          ? ` ${e.name} doesn't allow automatic app registration: create an OAuth app for it (see the Docs link and the field hint), then paste its client ID here.`
          : (e.keys?.length ? ` ${e.name} needs its own token for sign-in; the Docs link says how to create one.` : ` ${e.name} needs an OAuth app registered with the service; see its Docs link.`)) : ' Check its docs and try again.';
        throw new Error(`Couldn't reach ${e.name}: ${probe.error ?? 'no answer'}. ${replacing ? kept.trim() : 'Nothing was saved.'}${hint}`);
      }
      log('connector_probe_auth', { id: e.id, error: String(probe.error ?? '').slice(0, 140) });
    }
    const spec = { ...cfg, auth: opts.method === 'token' ? 'token' : e.auth };
    if (replacing) {
      const r = await mcp.replace(spec, { onUrl: e.auth === 'oauth' && opts.method !== 'token' ? (u) => openUrl(u) : null })
        .catch((err) => { throw new Error(`The new ${e.name} setup didn't work: ${String(err.message).replace(/\.$/, '')}.${kept}`); });
      await remember();
      log('connector_reconnect', { id: e.id, tools: r.tools?.length ?? 0 });
      return { ...r, entry: publicEntry(e, { installed: true, state: r.off ? 'off' : 'connected', toolCount: r.tools?.length ?? 0 }) };
    }
    let r = await mcp.add(spec);
    // A remote OAuth server can list tools without a token. Open the browser unless we're sure a valid token
    // is stored; force it so a stale gg record can't silently skip the flow and leave a broken "connected" app.
    const browser = e.auth === 'oauth' && opts.method !== 'token';
    if (browser && (r?.requiresAuth || !mcp.hasToken || !(await mcp.hasToken(e.id)))) {
      log('connector_login', { id: e.id, force: true });
      r = await mcp.login(e.id, (u) => openUrl(u), { force: true, signal: opts.signal }).catch((err) => {
        throw new Error(`${e.name} is saved, but the browser sign-in didn't finish (${err.message}). Use “Authorize” on its row in Connections.`);
      });
    }
    if (!r?.ok) throw new Error(`${e.name} is saved but not working yet: ${r?.error ?? 'unknown'}.`);
    await remember();
    log('connector_connect', { id: e.id, tools: r.tools?.length ?? 0 });
    return { ...r, entry: publicEntry(e, { installed: true, state: 'connected', toolCount: r.tools?.length ?? 0 }) };
  };
  /** Once a client id is known, silently repair old saved connections and point them at the current endpoint. */
  const repair = async () => {
    for (const e of CATALOG) {
      const provider = providerOf(e);
      if (!provider || !mcp.has(e.id)) continue;
      const id = clientIdFor(provider);
      if (!id) continue;
      const saved = mcp.entry?.(e.id);
      if (!isApp(e, saved) || saved.headers?.Authorization) continue; // their own, or token-auth: leave it alone
      const mine = saved.oauth?.clientId; // one set up with another client keeps it: its sign-in belongs to that
      if (mine && saved.url === e.url && saved.auth === e.auth) continue;
      await mcp.patch?.(e.id, { ...(e.url ? { url: e.url } : {}), oauth: mine ? saved.oauth : { clientId: id }, auth: e.auth });
      log('connector_repair', { id: e.id });
    }
  };
  /** Set a saved connection up again: a new key, another OAuth client, or a fresh sign-in. The saved one is only replaced
   *  once the new setup works. The public client id and its secret are reused, so the same OAuth app isn't asked for again. */
  const reconnect = async (id, values = {}, opts = {}) => {
    const name = String(id ?? ''), e = get(name), prev = mcp.entry?.(name) ?? null, next = { ...values };
    if (!prev) return connect(id, next, opts);
    if (e && !isApp(e, prev)) throw new Error(`Your ${name} connection isn't the library's ${e.name}, so I left it alone. Remove it first to connect ${e.name}.`);
    if (prev.oauth?.clientId && !next.clientId) next.clientId = prev.oauth.clientId;
    if (!next.clientSecret && next.clientId === prev.oauth?.clientId) {
      const stored = await mcp.clientSecret?.(name);
      if (stored) next.clientSecret = stored;
    }
    return setUp(id, next, opts, true);
  };
  return { list: (o) => list(o).map((e) => publicEntry(e)), get: (id) => publicEntry(get(id) ?? {}), categories, status, connect, reconnect, repair,
    // The already-remembered client id for an app's provider, so chat does not ask for it again.
    clientId: (id) => { const e = get(id); const provider = providerOf(e); return provider ? clientIdFor(provider) : ''; },
    // True when an app's OAuth secret is already in the key store (per connection, or once per provider for Google).
    knownSecret: async (id) => {
      const e = get(id); if (!e) return false;
      const provider = providerOf(e);
      if (provider && await mcp.providerSecret?.(provider)) return true;
      return !!(await mcp.clientSecret?.(e.id));
    },
    redirectUrl: OAUTH_REDIRECT, configFor: (id, v) => configFor(get(id), v) };
}
