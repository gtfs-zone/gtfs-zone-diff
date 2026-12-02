/**
 * The B side of the screenshot comparison: web-common's MBTA demo feed with
 * a few edits, so every kind of change the app shows has an example.
 *
 * - route 66 removed, with its directions, patterns, trips, stop times,
 *   trip transfers and the shapes only it used
 * - every route 1 trip three minutes later
 * - three route 1 stops on Massachusetts Ave moved about 150 m
 * - one route 1 stop renamed
 * - a new feed_version
 */

import { readFileSync } from 'node:fs';
import { strToU8, unzipSync, zipSync } from 'fflate';
import Papa from 'papaparse';
import { FEEDS, fixturePath } from 'gtfs-zone-web-common/testing/helpers.js';

type Row = Record<string, string>;

export const REMOVED_ROUTE = '66';
export const SHIFTED_ROUTE = '1';
/** Massachusetts Ave @ St Botolph St, @ Clearway St and @ Newbury St. */
export const MOVED_STOPS = ['89', '91', '93'];
/** Massachusetts Ave @ Beacon St. */
export const RENAMED_STOP = '95';

const SHIFT_SECONDS = 180;
/** Degrees added to a moved stop's latitude and longitude. */
const MOVE_DEGREES = 0.001;

function table(files: Record<string, Uint8Array>, name: string): Row[] {
  const text = new TextDecoder().decode(files[name]);
  const parsed = Papa.parse<Row>(text, { header: true, skipEmptyLines: true });
  if (parsed.errors.length > 0) {
    throw new Error(`[next-feed] ${name}: ${parsed.errors[0].message}`);
  }
  return parsed.data;
}

function csv(rows: Row[], fields: string[]): Uint8Array {
  return strToU8(Papa.unparse(rows, { columns: fields, newline: '\n' }) + '\n');
}

function header(files: Record<string, Uint8Array>, name: string): string[] {
  const text = new TextDecoder().decode(files[name]);
  return text.slice(0, text.indexOf('\n')).trim().split(',');
}

/** `HH:MM:SS` plus `seconds`; hours may pass 24, as GTFS allows. */
function later(time: string, seconds: number): string {
  if (!time) {
    return time;
  }
  const [h, m, s] = time.split(':').map(Number);
  const total = h * 3600 + m * 60 + s + seconds;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

/** The edited feed as zip bytes, for `setInputFiles`. */
export function nextFeedZip(): Buffer {
  const files: Record<string, Uint8Array> = unzipSync(
    readFileSync(fixturePath(FEEDS.mbtaDemo))
  );
  const edit = (name: string, change: (rows: Row[]) => Row[]): void => {
    files[name] = csv(change(table(files, name)), header(files, name));
  };

  const trips = table(files, 'trips.txt');
  const removedTrips = new Set(
    trips.filter((t) => t.route_id === REMOVED_ROUTE).map((t) => t.trip_id)
  );
  const shiftedTrips = new Set(
    trips.filter((t) => t.route_id === SHIFTED_ROUTE).map((t) => t.trip_id)
  );
  const keptShapes = new Set(
    trips.filter((t) => t.route_id !== REMOVED_ROUTE).map((t) => t.shape_id)
  );

  for (const name of ['routes.txt', 'directions.txt', 'route_patterns.txt']) {
    edit(name, (rows) => rows.filter((r) => r.route_id !== REMOVED_ROUTE));
  }
  edit('trips.txt', (rows) => rows.filter((r) => !removedTrips.has(r.trip_id)));
  edit('transfers.txt', (rows) =>
    rows.filter(
      (r) =>
        !removedTrips.has(r.from_trip_id) && !removedTrips.has(r.to_trip_id)
    )
  );
  edit('shapes.txt', (rows) => rows.filter((r) => keptShapes.has(r.shape_id)));
  edit('stop_times.txt', (rows) =>
    rows
      .filter((r) => !removedTrips.has(r.trip_id))
      .map((r) =>
        shiftedTrips.has(r.trip_id)
          ? {
              ...r,
              arrival_time: later(r.arrival_time, SHIFT_SECONDS),
              departure_time: later(r.departure_time, SHIFT_SECONDS),
            }
          : r
      )
  );
  edit('stops.txt', (rows) =>
    rows.map((r) => {
      if (MOVED_STOPS.includes(r.stop_id)) {
        return {
          ...r,
          stop_lat: (Number(r.stop_lat) + MOVE_DEGREES).toFixed(6),
          stop_lon: (Number(r.stop_lon) - MOVE_DEGREES).toFixed(6),
        };
      }
      if (r.stop_id === RENAMED_STOP) {
        return { ...r, stop_name: `${r.stop_name} (Harvard Bridge)` };
      }
      return r;
    })
  );
  edit('feed_info.txt', (rows) =>
    rows.map((r) => ({ ...r, feed_version: `${r.feed_version}, next` }))
  );

  // Fixed mtimes, so the same edits always give the same bytes.
  const mtime = new Date('2026-10-01T00:00:00Z');
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([name, data]) => [name, [data, { mtime }]])
      )
    )
  );
}
