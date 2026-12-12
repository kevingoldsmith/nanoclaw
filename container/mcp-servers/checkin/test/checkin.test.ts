// Run from the repo root: npx vitest run --root container/mcp-servers/checkin
import { describe, expect, it, vi } from 'vitest';

import { CheckinClient, CheckinConfigError, SCOPES, buildQuery } from '../src/api.js';
import {
  NEARBY_TRUNCATED_NOTE,
  formatList,
  formatPlaceDetail,
  formatWishlistAdd,
} from '../src/format.js';

const config = {
  tokenEndpoint: 'https://auth.example.test/oauth2/token',
  clientId: 'cid',
  clientSecret: 'secret',
  api: 'https://api.example.test',
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const tokenOk = () => jsonResponse(200, { access_token: 'tok', expires_in: 3600 });

describe('buildQuery', () => {
  it('omits unset parameters and UTF-8 encodes Japanese', () => {
    expect(buildQuery({ q: '一蘭', lat: 35.66, limit: undefined })).toBe(
      '?q=%E4%B8%80%E8%98%AD&lat=35.66',
    );
  });

  it('returns an empty string with no parameters', () => {
    expect(buildQuery({ a: undefined })).toBe('');
  });
});

describe('CheckinClient', () => {
  it('requests all three scopes by name', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockResolvedValueOnce(jsonResponse(200, { items: [] }));
    await new CheckinClient(config, fetchMock).request('GET', '/agent/wishlist');

    const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(body.get('scope')).toBe(SCOPES.join(' '));
    expect(SCOPES).toContain('checkin-api/history.read');
    expect(SCOPES).toContain('checkin-api/wishlist.add');
  });

  it('caches the token across calls', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockImplementation(async () => jsonResponse(200, { items: [] }));
    const client = new CheckinClient(config, fetchMock);
    await client.request('GET', '/agent/wishlist');
    await client.request('GET', '/agent/wishlist');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('sends JSON bodies with a content type', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockResolvedValueOnce(jsonResponse(201, { created: true }));
    await new CheckinClient(config, fetchMock).request('POST', '/agent/wishlist', {
      body: { place_id: 'abc' },
    });
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('https://api.example.test/agent/wishlist');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"place_id":"abc"}');
  });

  it('retries once with a fresh token on 401', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockResolvedValueOnce(jsonResponse(401, { message: 'Unauthorized' }))
      .mockResolvedValueOnce(tokenOk())
      .mockResolvedValueOnce(jsonResponse(200, { places: [], truncated: false }));
    const res = await new CheckinClient(config, fetchMock).request('GET', '/agent/places', {
      query: { q: 'x' },
    });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('explains invalid_scope as an undeployed app', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_scope' }));
    await expect(
      new CheckinClient(config, fetchMock).request('GET', '/agent/wishlist'),
    ).rejects.toThrow(/not been deployed with the new scopes/);
  });

  it('throws a config error on a scope 403', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockResolvedValueOnce(
        jsonResponse(403, { detail: 'this credential lacks the scope this route requires' }),
      );
    await expect(
      new CheckinClient(config, fetchMock).request('GET', '/agent/wishlist'),
    ).rejects.toBeInstanceOf(CheckinConfigError);
  });

  it('treats a gateway 404 as a wrong URL but returns an app 404', async () => {
    const gateway = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockResolvedValueOnce(jsonResponse(404, { message: 'Not Found' }));
    await expect(
      new CheckinClient(config, gateway).request('GET', '/agent/nope'),
    ).rejects.toThrow(/no route/);

    const app = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockResolvedValueOnce(jsonResponse(404, { detail: 'place not visited' }));
    const res = await new CheckinClient(config, app).request('GET', '/agent/places/abc');
    expect(res).toEqual({ status: 404, body: { detail: 'place not visited' } });
  });
});

describe('formatting', () => {
  it('flags truncated history results as incomplete', () => {
    const r = formatList({ status: 200, body: { places: [], truncated: true } });
    expect(r.content[0].text).toMatch(/^truncated=true: MORE places matched/);
    const n = formatList({ status: 200, body: { places: [], truncated: true } }, NEARBY_TRUNCATED_NOTE);
    expect(n.content[0].text).toMatch(/reached max_distance_m/);
    const ok = formatList({ status: 200, body: { places: [], truncated: false } });
    expect(ok.content[0].text).not.toMatch(/truncated=true/);
  });

  it('reports a 422 with its detail as an error', () => {
    const r = formatList({
      status: 422,
      body: { detail: 'supply at least one filter: since/until, lat+lon+radius_m, or q' },
    });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/supply at least one filter/);
  });

  it('does not treat a place 404 as "never been"', () => {
    const r = formatPlaceDetail({ status: 404, body: { detail: 'place not visited' } }, 'abc');
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toMatch(/does not prove/);
  });

  it('distinguishes every wishlist add outcome', () => {
    const added = formatWishlistAdd(
      {
        status: 201,
        body: { created: true, status: 'open', item: { name: 'Narisawa', locality: 'Tokyo', country: 'JP' } },
      },
      'b',
    );
    expect(added.content[0].text).toMatch(/^Added to Kevin's wishlist: Narisawa, Tokyo, JP/);

    const open = formatWishlistAdd({ status: 200, body: { created: false, status: 'open', item: null } }, 'b');
    expect(open.content[0].text).toMatch(/^Already on Kevin's wishlist/);

    const removed = formatWishlistAdd(
      { status: 200, body: { created: false, status: 'removed', item: null } },
      'b',
    );
    expect(removed.content[0].text).toMatch(/REMOVED .* on purpose/);

    const bad = formatWishlistAdd({ status: 422, body: { detail: 'place not found' } }, 'usr_x');
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/fsq_search_places/);
  });
});
