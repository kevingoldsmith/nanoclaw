/**
 * Client for Kevin's check-in app API.
 *
 * Auth is OAuth2 client-credentials against Cognito. The agent credential
 * requests three scopes:
 *
 *   checkin-api/latest.read   GET /checkins/latest
 *   checkin-api/history.read  GET /agent/places, /agent/places/{id},
 *                             /agent/wishlist, /agent/fsq/search, /agent/fsq/nearby
 *   checkin-api/wishlist.add  POST /agent/wishlist (create-only)
 *
 * No scope reaches any owner route (timeline, export, editing): a 403
 * "may not use this route" there is the design working, not a bug.
 *
 * Access tokens are short-lived and held in memory only. They are never
 * written to disk.
 */

export const SCOPES = [
  'checkin-api/latest.read',
  'checkin-api/history.read',
  'checkin-api/wishlist.add',
] as const;

/** Refresh this many ms before actual expiry, so a token can't die mid-flight. */
const EXPIRY_MARGIN_MS = 5 * 60_000;

/** The server's own limit is 30s; a whole-archive history scan can use most of it. */
const REQUEST_TIMEOUT_MS = 35_000;

export interface Config {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string;
  api: string;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const vars = {
    CHECKIN_APP_TOKEN_ENDPOINT: env.CHECKIN_APP_TOKEN_ENDPOINT,
    CHECKIN_APP_AGENT_CLIENT_ID: env.CHECKIN_APP_AGENT_CLIENT_ID,
    CHECKIN_APP_SECRET: env.CHECKIN_APP_SECRET,
    CHECKIN_APP_API: env.CHECKIN_APP_API,
  };
  const missing = Object.entries(vars)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length > 0) {
    throw new Error(`Check-in app not configured: ${missing.join(', ')} not set`);
  }
  return {
    tokenEndpoint: vars.CHECKIN_APP_TOKEN_ENDPOINT!,
    clientId: vars.CHECKIN_APP_AGENT_CLIENT_ID!,
    clientSecret: vars.CHECKIN_APP_SECRET!,
    api: vars.CHECKIN_APP_API!.replace(/\/+$/, ''),
  };
}

export type QueryValue = string | number | undefined;

/** Unset optional parameters are omitted, never sent empty. Values are UTF-8 URL-encoded. */
export function buildQuery(params: Record<string, QueryValue>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    qs.append(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

/** Thrown for failures the agent cannot fix by changing its parameters. */
export class CheckinConfigError extends Error {}

export class CheckinClient {
  private cachedToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: Config,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.value;
    }

    const { tokenEndpoint, clientId, clientSecret } = this.config;
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await this.fetchImpl(tokenEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      // Request every scope by name: a missing grant then fails loudly here
      // (invalid_scope) instead of later as a 403 on some route.
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: SCOPES.join(' '),
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = await res.text();
      if (text.includes('invalid_scope')) {
        throw new CheckinConfigError(
          'Check-in token request refused with invalid_scope: the app client is not ' +
            `allowed one of ${SCOPES.join(', ')}. The check-in app has probably not been ` +
            'deployed with the new scopes yet. Tell Kevin; retrying will not help.',
        );
      }
      throw new CheckinConfigError(`Check-in token request failed (${res.status}): ${text}`);
    }

    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new CheckinConfigError('Check-in token response contained no access_token');
    }

    const lifetimeMs = (data.expires_in ?? 3600) * 1000;
    this.cachedToken = {
      value: data.access_token,
      expiresAt: Date.now() + Math.max(lifetimeMs - EXPIRY_MARGIN_MS, 0),
    };
    return this.cachedToken.value;
  }

  /**
   * Make one API call. Returns every app-level status (200/201/404/422) for the
   * caller to interpret; throws CheckinConfigError for auth and wiring failures.
   */
  async request(
    method: 'GET' | 'POST',
    path: string,
    opts: { query?: Record<string, QueryValue>; body?: unknown } = {},
  ): Promise<ApiResponse> {
    const url = `${this.config.api}${path}${buildQuery(opts.query ?? {})}`;

    const send = async (token: string) =>
      this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

    let res = await send(await this.getAccessToken());

    // A cached token can be rejected if it expired or was revoked server-side.
    // Retry exactly once with a freshly minted token before giving up.
    if (res.status === 401) {
      this.cachedToken = null;
      res = await send(await this.getAccessToken(true));
    }

    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body: keep the text */
    }

    if (res.status === 401) {
      throw new CheckinConfigError(
        'Check-in API returned 401 even with a fresh token. The agent client may have ' +
          'been revoked or rotated in Cognito. Tell Kevin.',
      );
    }

    if (res.status === 403) {
      const detail = detailOf(body);
      if (detail.includes('lacks the scope')) {
        throw new CheckinConfigError(
          `Check-in API returned 403 on ${method} ${path}: the token lacks the scope this ` +
            'route needs. Kevin may have revoked that scope for the agent client. Tell Kevin; ' +
            'do not retry.',
        );
      }
      throw new CheckinConfigError(
        `Check-in API returned 403 on ${method} ${path}: ${detail || 'forbidden'}. ` +
          'The agent credential cannot reach this route by design.',
      );
    }

    // The gateway's 404 ({"message": "Not Found"}) means a wrong URL, not a
    // missing resource. App-level 404s carry {"detail": ...} instead.
    if (res.status === 404 && isGatewayNotFound(body)) {
      throw new CheckinConfigError(
        `Check-in API has no route ${method} ${path}. Check CHECKIN_APP_API, or the app ` +
          'has not been deployed with the /agent routes yet. Tell Kevin.',
      );
    }

    if (res.status >= 500) {
      throw new Error(`Check-in API error ${res.status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    }

    return { status: res.status, body };
  }
}

export function detailOf(body: unknown): string {
  if (body && typeof body === 'object' && 'detail' in body) {
    const d = (body as { detail: unknown }).detail;
    return typeof d === 'string' ? d : JSON.stringify(d);
  }
  return typeof body === 'string' ? body : '';
}

function isGatewayNotFound(body: unknown): boolean {
  return (
    !!body &&
    typeof body === 'object' &&
    'message' in body &&
    !('detail' in body)
  );
}
