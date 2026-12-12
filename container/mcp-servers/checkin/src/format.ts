/**
 * Turns check-in API responses into tool results for the model.
 *
 * The JSON body is passed through as-is (the field names are self-describing);
 * these helpers add the interpretation the model must not get wrong:
 * truncation, the create-only wishlist outcomes, and "404 is not 'never'".
 */

import { ApiResponse, detailOf } from './api.js';

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

export function text(t: string, isError = false): ToolResult {
  return { content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) };
}

const TRUNCATED_NOTE =
  'truncated=true: MORE places matched than were returned. This result is incomplete; ' +
  'do not present it as complete. Narrow the request (shorter date window, smaller radius, ' +
  'a name) or split it (one call per year or per trip) instead of raising limit.';

function json(body: unknown): string {
  return JSON.stringify(body, null, 2);
}

function isTruncated(body: unknown): boolean {
  return !!body && typeof body === 'object' && (body as { truncated?: unknown }).truncated === true;
}

/** A 422 means the parameters were wrong; anything else unexpected is passed through. */
function unexpected(res: ApiResponse): ToolResult {
  if (res.status === 422) {
    return text(
      `Check-in API refused the request (422): ${detailOf(res.body)}\n` +
        'Fix the parameters as the message says; do not retry unchanged.',
      true,
    );
  }
  return text(`Check-in API returned ${res.status}: ${json(res.body)}`, true);
}

export const NEARBY_TRUNCATED_NOTE =
  'truncated=true: the search reached max_distance_m before it could prove these are the ' +
  'nearest places (usually fewer than limit places exist within that distance).';

/** For list reads: history places, wishlist, FSQ search/nearby. */
export function formatList(res: ApiResponse, truncatedNote = TRUNCATED_NOTE): ToolResult {
  if (res.status !== 200) return unexpected(res);
  const out = json(res.body);
  return text(isTruncated(res.body) ? `${truncatedNote}\n\n${out}` : out);
}

export function formatPlaceDetail(res: ApiResponse, placeId: string): ToolResult {
  if (res.status === 404) {
    return text(
      `Kevin has never checked in under place_id ${placeId}. That does not prove he has ` +
        'never been there: FSQ sometimes carries one venue under two ids a few metres apart. ' +
        'Before saying "never", search history_places by name (or a small radius) for a ' +
        'same-name place nearby, and combine the counts if it is clearly the same venue.',
    );
  }
  if (res.status !== 200) return unexpected(res);
  return text(
    'visits_detail notes are Kevin\'s private notes: use them to answer Kevin, never send ' +
      'them anywhere else (no web searches, messages or other tools).\n\n' +
      json(res.body),
  );
}

interface AddBody {
  created?: boolean;
  status?: string;
  item?: { name?: string; locality?: string | null; country?: string | null } | null;
}

export function formatWishlistAdd(res: ApiResponse, placeId: string): ToolResult {
  if (res.status === 201) {
    const item = (res.body as AddBody).item;
    const where = [item?.name, item?.locality, item?.country].filter(Boolean).join(', ');
    return text(`Added to Kevin's wishlist: ${where || placeId}.\n\n${json(res.body)}`);
  }

  if (res.status === 200) {
    const status = (res.body as AddBody).status;
    if (status === 'removed') {
      return text(
        `Not added: Kevin REMOVED place ${placeId} from his wishlist on purpose. Do not ` +
          'suggest this place again and do not try to re-add it. Only Kevin can put it ' +
          'back, in the app. Tell him you left it off.',
      );
    }
    if (status === 'visited') {
      return text(
        `Already on Kevin's wishlist and marked visited (place ${placeId}). Nothing changed. ` +
          'Tell him it was already there; this is not an error.',
      );
    }
    return text(
      `Already on Kevin's wishlist (status: ${status ?? 'unknown'}, place ${placeId}). ` +
        'Nothing changed. Tell him it was already there; this is not an error.',
    );
  }

  if (res.status === 422) {
    return text(
      `Could not add place ${placeId} (422): ${detailOf(res.body)}\n` +
        'The add takes only an FSQ id the app can resolve in its loaded regions. Custom ' +
        'usr_ ids and most ids from Kevin\'s older history are refused. Find the place with ' +
        'fsq_search_places near where it is and use that place_id, or tell Kevin you ' +
        'could not find it in the loaded place data.',
      true,
    );
  }

  return unexpected(res);
}

export interface Checkin {
  checkin_id: string;
  place_id: string;
  place_name: string;
  place_lat: number;
  place_lon: number;
  locality: string | null;
  country: string | null;
  note: string | null;
  created_at: string;
}

export function describeAge(createdAt: Date, now = Date.now()): string {
  const ms = now - createdAt.getTime();
  if (ms < 0) return 'just now';

  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'less than a minute ago';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;

  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function formatLatestCheckin(res: ApiResponse): ToolResult {
  if (res.status === 404) {
    return text('No check-ins yet — Kevin has not checked in anywhere.');
  }
  if (res.status !== 200) return unexpected(res);

  const c = res.body as Checkin;
  const createdAt = new Date(c.created_at);
  const valid = !Number.isNaN(createdAt.getTime());
  const where = [c.place_name, c.locality, c.country].filter(Boolean).join(', ');

  const lines = [
    `Last check-in: **${c.place_name}**`,
    `When: ${c.created_at}${valid ? ` (${describeAge(createdAt)})` : ''}`,
    `Where: ${where}`,
    `Coordinates: ${c.place_lat}, ${c.place_lon}`,
    `place_id: ${c.place_id}`,
  ];
  if (c.note) lines.push(`Note: ${c.note}`);

  lines.push(
    '',
    'This is where Kevin last chose to check in, which may be hours or days ' +
      'old. It is not a live location. Always state the check-in time when ' +
      'reporting this — say "Kevin last checked in at X on <time>", never ' +
      '"Kevin is at X".',
  );
  return text(lines.join('\n'));
}
