# NanoClaw Integrations

This document describes the currently configured MCP integrations and how to add new ones.

## Active Integrations

### Todoist
**Package:** `@greirson/mcp-todoist`
**Type:** Stdio MCP (API token-based)
**Configuration:** `.env` file → `TODOIST_API_TOKEN`

**Tools available:**
- Task management (add, update, complete, search by date/criteria)
- Project management (create, update, archive)
- Section management
- Comments and collaboration
- Activity logging
- Bulk assignment operations

**Usage examples:**
- "What's on my Todoist today?"
- "Add a task to review the PR tomorrow"
- "Show me completed tasks from this week"

### Gmail (3 accounts)
**Package:** Local fork at `container/mcp-servers/gmail/` (built into container image)
**Type:** Stdio MCP (OAuth-based)
**Mode:** Tool mode (read/send when asked via WhatsApp)

**Key improvement over upstream:** Auto-persists refreshed OAuth tokens, so re-authentication is rarely needed.

**Accounts configured:**
1. **Account 1** (`gmail_account1`) - kevin@nimbleautonomy.com (Nimble Autonomy)
2. **Account 2** (`gmail_account2`) - kevin.goldsmith@gmail.com (Gmail)
3. **Account 3** (`gmail_account3`) - kevin@distrokid.com (DistroKid)

**Tools available per account:**
- `search_emails` - Search with Gmail query syntax
- `get_email` - Fetch full email content
- `send_email` - Send emails
- `draft_email` - Create drafts
- `list_labels` - List Gmail labels
- `create_label`, `modify_labels` - Label management
- `get_profile` - Get account info

**Usage examples:**
- "Check my recent emails on the DistroKid account"
- "Search for unread emails from john@example.com in my personal Gmail"
- "Send an email from my Nimble Autonomy account to..."

**Directory structure:**
```
~/.gmail-mcp-account1/
├── .gmail-mcp/
│   ├── credentials.json
│   └── gcp-oauth.keys.json
└── .npm/
```

**OAuth setup:**
- GCP project: `intense-hour-488316-n6`
- OAuth app: NanoClaw (Desktop app)
- Test users: all 3 email addresses added
- Credentials downloaded and placed in each account directory

**Authorization:**
```bash
GMAIL_OAUTH_PATH="$HOME/.gmail-mcp-account1/.gmail-mcp/gcp-oauth.keys.json" \
  GMAIL_CREDENTIALS_PATH="$HOME/.gmail-mcp-account1/.gmail-mcp/credentials.json" \
  npx tsx container/mcp-servers/gmail/src/index.ts auth
```

See [GMAIL-SETUP.md](GMAIL-SETUP.md) for full setup details.

### Google Calendar (3 accounts)
**Package:** `@cocal/google-calendar-mcp@2.6.1`
**Type:** Stdio MCP (OAuth-based)
**Configuration:** OAuth credentials via env vars (file path, not JSON content)

**Accounts configured:**
1. **Account 1** (`calendar_account1`) - kevin@nimbleautonomy.com (Nimble Autonomy)
2. **Account 2** (`calendar_account2`) - kevin.goldsmith@gmail.com (Gmail)
3. **Account 3** (`calendar_account3`) - kevin@distrokid.com (DistroKid)

**Container env vars per account:**
- `GOOGLE_OAUTH_CREDENTIALS` = `/home/node/.calendar-creds-accountN/gcp-oauth.keys.json`
- `GOOGLE_CALENDAR_MCP_TOKEN_PATH` = `/home/node/.config/google-calendar-mcp-accountN/tokens.json`

**Token storage (host):**
```
~/.config/google-calendar-mcp/tokens.json           # Account 1
~/.config/google-calendar-mcp-account2/tokens.json  # Account 2
~/.config/google-calendar-mcp-account3/tokens.json  # Account 3
```

**Authorization:**
```bash
# Account 1
GOOGLE_OAUTH_CREDENTIALS="/Users/kevin/.gmail-mcp-account1/.gmail-mcp/gcp-oauth.keys.json" \
  npx @cocal/google-calendar-mcp auth

# Account 2
GOOGLE_OAUTH_CREDENTIALS="/Users/kevin/.gmail-mcp-account2/.gmail-mcp/gcp-oauth.keys.json" \
  GOOGLE_CALENDAR_MCP_TOKEN_PATH="/Users/kevin/.config/google-calendar-mcp-account2/tokens.json" \
  npx @cocal/google-calendar-mcp auth
```

**Important:** `GOOGLE_OAUTH_CREDENTIALS` must be a file path, not JSON content.

### Google Drive (3 accounts)
**Package:** `@piotr-agier/google-drive-mcp@1.7.6`
**Type:** Stdio MCP (OAuth-based)
**Configuration:** Reuses same GCP OAuth credentials as Gmail/Calendar

**Accounts configured:**
1. **Account 1** (`drive_account1`) - kevin@nimbleautonomy.com
2. **Account 2** (`drive_account2`) - kevin.goldsmith@gmail.com
3. **Account 3** (`drive_account3`) - kevin@distrokid.com

**Token storage (host):**
```
~/.config/google-drive-mcp-account1/tokens.json
~/.config/google-drive-mcp-account2/tokens.json
~/.config/google-drive-mcp-account3/tokens.json
```

**Authorization:**
```bash
GOOGLE_DRIVE_OAUTH_CREDENTIALS="$HOME/.gmail-mcp-accountN/.gmail-mcp/gcp-oauth.keys.json" \
  GOOGLE_DRIVE_MCP_TOKEN_PATH="$HOME/.config/google-drive-mcp-accountN/tokens.json" \
  npx @piotr-agier/google-drive-mcp auth
```

### Check-in App
**Package:** Local MCP server at `container/mcp-servers/checkin/` (built into container image)
**Type:** Stdio MCP (OAuth2 client credentials)
**Configuration:** `.env` file → `CHECKIN_APP_TOKEN_ENDPOINT`, `CHECKIN_APP_AGENT_CLIENT_ID`, `CHECKIN_APP_SECRET`, `CHECKIN_APP_API`

**API:** Kevin's own check-in app (his private Swarm replacement, ~20,700
check-ins at ~6,500 places since 2010), plus lookups in the app's self-hosted
copy of the Foursquare Open Source places data. The server POSTs to the Cognito
token endpoint for a short-lived access token, caches it in memory until 5 min
before expiry, and never writes it to disk. A 401 gets one retry with a fresh
token.

**Scopes:** the token request names all three, so a missing grant fails at the
token request (`invalid_scope`, reported as "app not deployed with the new
scopes") rather than later as a 403:

| Scope | Routes |
|---|---|
| `checkin-api/latest.read` | `GET /checkins/latest` |
| `checkin-api/history.read` | `GET /agent/places`, `GET /agent/places/{id}`, `GET /agent/wishlist`, `GET /agent/fsq/search`, `GET /agent/fsq/nearby` |
| `checkin-api/wishlist.add` | `POST /agent/wishlist` (create-only) |

No scope reaches an owner route (timeline, export, editing check-ins or
wishlist entries, `POST /diagnostics`): a 403 there is the design working.
Kevin can revoke each scope independently in Cognito. The secret lives only in
`.env` on the host.

**Tools available:**
- `get_last_checkin` → `GET /checkins/latest`. Most recent check-in; not a live location.
- `checkin_history_places` → `GET /agent/places`. Places from his history, aggregated per place, filtered by local-date window, area and/or name (at least one required).
- `checkin_place_detail` → `GET /agent/places/{id}`. One place's lifetime visits, with up to 50 recent visits and his **private notes** (the only route that returns them).
- `checkin_wishlist` → `GET /agent/wishlist`. Open and visited wishlist entries.
- `checkin_wishlist_add` → `POST /agent/wishlist`. Adds an FSQ place; never edits, re-opens or removes. **Only registered outside scheduled tasks:** the agent-runner passes `CHECKIN_WISHLIST_ADD=1` to the server for conversations and `0` for scheduled-task containers (which never receive chat messages), so an add can only follow a request Kevin made in chat.
- `fsq_search_places` → `GET /agent/fsq/search`. FSQ places by name within a few km of a point.
- `fsq_nearby_places` → `GET /agent/fsq/nearby`. The FSQ places nearest a point.

**Interpretation lives in the server** (`src/format.ts`), so the model gets it
on every call: `truncated=true` is flagged as incomplete; a place-detail 404 is
reported as "never under this id" with the duplicate-id caveat, not as an
error; the add's 201 / 200 `open`/`visited` / 200 `removed` / 422 outcomes each
get their own message (`removed` = Kevin took it off on purpose, never re-suggest);
422s carry the server's `detail` and "don't retry unchanged".

**Semantics to remember:** all dates are Kevin's *local* date at the place;
FSQ data covers only loaded regions (a few North American metros,
Tokyo/Yokohama, Fukuoka), so empty FSQ results elsewhere are normal; Japanese
names match best searched in Japanese with spaces between words.

**Full API reference:** the check-in app's agent API document
(`checkinapp-agent-api.md`).

**Tests:** `npx vitest run --root container/mcp-servers/checkin` (from the repo root; uses the root vitest).

**Container path:** `/app/mcp-servers/checkin/dist/index.js`

**Usage examples:**
- "Where did Kevin last check in?" → "last checked in at X on <time>"
- "When was I last at Ichiran Shibuya?"
- "Profile the places I like on trips" / "Recommend ramen near Shibuya I haven't been to"
- "Add the second one to my wishlist"

### Joplin Notes
**Package:** `joplin-mcp-server@2.1.0`
**Type:** Stdio MCP (API token + HTTP to Joplin desktop)
**Configuration:** `.env` file → `JOPLIN_TOKEN`

**Container env vars:**
- `JOPLIN_TOKEN` — API token from Joplin desktop app
- `JOPLIN_HOST` — `host.docker.internal` (reaches macOS host from container)
- `JOPLIN_PORT` — `41184` (default Joplin API port)

**Requirements:** Joplin desktop must be running on the host with the Web Clipper / API enabled.

**Gotcha:** the package hardcodes its log directory to `<package>/logs` and creates it at startup. That path is root-owned in the image and the container runs as the host uid, so without the `logs → /tmp` symlink in `container/Dockerfile` the server exits with `EACCES` before registering any tools. This went unnoticed from March to November 2026; the agent only ever reported that Joplin tools "aren't available".

**Usage examples:**
- "Search my Joplin notes for..."
- "Create a note in Joplin"

### DistroKid Slack
**Package:** Binary at `container/bin/slack-mcp-server` (installed in container image)
**Type:** Stdio MCP (xoxc/xoxd tokens)
**Configuration:** `.env` file → `SLACK_MCP_XOXC_TOKEN`, `SLACK_MCP_XOXD_TOKEN`

**Usage examples:**
- "Check the #releases channel in Slack"
- "What's been posted in Slack today?"

### Open Brain (+ companion servers)
**Type:** HTTP MCP servers (all share the same `OPEN_BRAIN_KEY` and base URL)
**Configuration:** `.env` file → `OPEN_BRAIN_KEY`, `OPEN_BRAIN_URL`

**Servers configured** (URLs derived by replacing `open-brain-mcp` in `OPEN_BRAIN_URL`):
| MCP name | URL suffix | Purpose |
|---|---|---|
| `open_brain` | `open-brain-mcp` | Capture and search thoughts |
| `family_calendar` | `family-calendar-mcp` | Family schedule |
| `home_maintenance` | `home-maintenance-mcp` | Home maintenance tasks |
| `household_knowledge` | `household-knowledge-mcp` | Household items and vendors |
| `meal_planning` | `meal-planning-mcp` | Recipes and meal plans |
| `professional_crm` | `professional-crm-mcp` | Professional contacts and follow-ups |

All use `x-access-key` header except `open_brain` which uses `x-brain-key`.

## Adding New MCP Integrations

### 1. Install Package in Container
Edit `container/Dockerfile`:
```dockerfile
RUN npm install -g agent-browser @anthropic-ai/claude-code @greirson/mcp-todoist your-new-package
```

For local MCP servers, add a `COPY` + build step instead:
```dockerfile
COPY mcp-servers/your-server /app/mcp-servers/your-server
RUN cd /app/mcp-servers/your-server && npm install && npm run build
```

### 2. Configure MCP Server in Agent Runner
Edit `container/agent-runner/src/index.ts` in the `mcpServers` section:

**For token-based MCPs:**
```typescript
...(sdkEnv.YOUR_API_TOKEN ? {
  yourService: {
    command: 'npx',
    args: ['-y', 'your-mcp-package'],
    env: { YOUR_API_TOKEN: sdkEnv.YOUR_API_TOKEN },
  },
} : {}),
```

**For HTTP MCPs:**
```typescript
...(sdkEnv.YOUR_KEY ? {
  yourService: {
    type: 'http' as const,
    url: sdkEnv.YOUR_SERVICE_URL,
    headers: { 'x-api-key': sdkEnv.YOUR_KEY },
  },
} : {}),
```

### 3. Add to Allowed Tools
In the same file, add to `allowedTools`:
```typescript
'mcp__yourService__*',
```

### 4. Mount Credentials (if needed)
Edit `src/container-runner.ts` in `buildVolumeMounts()`:
```typescript
const credDir = path.join(homeDir, '.your-service');
if (fs.existsSync(credDir)) {
  mounts.push({
    hostPath: credDir,
    containerPath: '/home/node/.your-service',
    readonly: false,
  });
}
```

### 5. Pass Secrets (if needed)
Edit `src/container-runner.ts` in `buildContainerArgs()` — add the key to the `readEnvFile()` call:
```typescript
const mcpSecrets = readEnvFile([
  'TODOIST_API_TOKEN',
  'YOUR_API_TOKEN',   // <-- add here
  // ...
]);
```

Also add to `SECRET_ENV_VARS` in `container/agent-runner/src/index.ts` so the secret is stripped from Bash subprocess environments:
```typescript
const SECRET_ENV_VARS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'YOUR_API_TOKEN'];
```

### 6. Document in Group Memory
Edit `groups/main/CLAUDE.md` to add the new capabilities.

### 7. Rebuild and Restart
```bash
npm run build                                # Compile TypeScript
./container/build.sh                         # Rebuild container image
rm -rf data/sessions/*/agent-runner-src      # Clear cached agent code
launchctl kickstart -k gui/$(id -u)/com.nanoclaw  # Restart service (macOS)
# systemctl --user restart nanoclaw          # Restart service (Linux)
```

## Testing New Integrations

1. Send a WhatsApp message: `@Andy test the [service] integration`
2. Check container logs for errors: `groups/main/logs/container-*.log`
3. Verify tools are available: Ask Andy to list available tools or use a specific one

## Troubleshooting

**MCP server not loading:**
- A server that fails at session init is logged at error level (`MCP server failed to start`) and posts a one-time Slack warning; see `src/mcp-health.ts`. Each container log also has an `MCP servers: name=status, …` line: `grep -h "MCP servers:" groups/*/logs/container-*.log | tail`
- The SDK only reports the status, not why. Run the server by hand in the image, as the host uid, and send it an `initialize` request to see its stderr:
  ```bash
  printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' \
    | docker run --rm -i --user "$(id -u):$(id -g)" -e YOUR_ENV=... --entrypoint sh nanoclaw-agent:latest -c 'timeout 15 your-mcp-command'
  ```
- Verify credentials are mounted: `docker inspect [container-name]`

**Fix applied but the agent still can't see the tools:** a running container keeps the image it started with, and stays alive up to `IDLE_TIMEOUT` (30 min) after its last reply, with new messages piped into it. After `./container/build.sh`, restart the service (startup stops orphaned containers) or wait out the idle timeout. Check with `docker ps` that no container predates the image.

**Permission errors:**
- Ensure writable directories exist on host (e.g., `.npm/` for npm cache)
- Check mount is read-write: `readonly: false`

**Tools not appearing:**
- Verify package installed in container: check `container/Dockerfile`
- Verify allowedTools includes the pattern: check `container/agent-runner/src/index.ts`
- Clear agent-runner cache and restart

## Future Enhancements

### Gmail: Email Triggering (Allowlist Mode)
Not yet implemented. Would allow specific senders to trigger Andy via email instead of just tool access from WhatsApp.

**Requirements:**
- Email polling loop in `src/index.ts`
- Sender allowlist configuration
- Thread/sender-based context routing
