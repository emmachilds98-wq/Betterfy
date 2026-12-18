// Your Spotify data download (core/measure/streams.mjs): both file shapes, merging, zips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { streamRowsOf, streamsMerge, streamsSince, streamsSummary, streamsEmpty, zipJsonFiles } from '../core/measure/streams.mjs';

const account = [
  { endTime: '2026-03-01 10:00', artistName: 'Roller One', trackName: 'Deep', msPlayed: 200000 },
  { endTime: '2026-03-01 10:04', artistName: 'Roller One', trackName: 'Deep', msPlayed: 0 },
];
const podcast = [{ endTime: '2026-03-02 08:00', podcastName: 'Talk Show', episodeName: 'Ep 1', msPlayed: 1800000 }];
const extended = [
  { ts: '2026-03-01T10:00:41Z', ms_played: 200000, master_metadata_track_name: 'Deep', master_metadata_album_artist_name: 'Roller One',
    spotify_track_uri: 'spotify:track:t1', ip_addr: '1.2.3.4', episode_name: null, episode_show_name: null },
  { ts: '2026-03-05T09:00:00Z', ms_played: 600000, master_metadata_track_name: null, episode_name: 'Ep 2',
    episode_show_name: 'Talk Show', spotify_episode_uri: 'spotify:episode:e2' },
];

test('both downloads read into the same rows, keeping nothing extra', () => {
  const a = streamRowsOf(account);
  assert.equal(a.length, 1);
  assert.deepEqual(a[0], { at: Date.UTC(2026, 2, 1, 10, 0), ms: 200000, k: 't', id: null, name: 'Deep', by: 'Roller One' });
  assert.deepEqual(streamRowsOf(podcast)[0].k, 'e');
  const x = streamRowsOf(extended);
  assert.equal(x[0].id, 't1');
  assert.equal(x[1].id, 'e2');
  assert.equal(x[1].by, 'Talk Show');
  assert.ok(!('ip_addr' in x[0]));
  assert.deepEqual(streamRowsOf({ not: 'history' }), []);
});

test('the same play from both downloads counts once, the extended one wins', () => {
  let { store, added } = streamsMerge(streamsEmpty(), streamRowsOf(account));
  assert.equal(added, 1);
  ({ store, added } = streamsMerge(store, [...streamRowsOf(extended), ...streamRowsOf(podcast)]));
  assert.equal(added, 2);
  assert.equal(store.rows.length, 3);
  assert.equal(store.rows[0].id, 't1');
  assert.deepEqual(streamsSummary(store), { songs: 1, episodes: 2, newest: Date.UTC(2026, 2, 5, 9), oldest: store.rows[0].at });
  assert.equal(streamsSince(store, Date.UTC(2026, 2, 2), 'e').length, 2);
  assert.equal(streamsSince(store, null, 't').length, 1);
});

test('plays far older than the newest are dropped', () => {
  const { store } = streamsMerge(streamsEmpty(), [{ at: 0, ms: 1, k: 't', id: null, name: 'a', by: 'b' },
    { at: 900 * 864e5, ms: 1, k: 't', id: null, name: 'c', by: 'd' }]);
  assert.equal(store.rows.length, 1);
});

/** A zip with one stored and one deflated entry, built by hand. */
function zip(entries) {
  const parts = [], central = [];
  let off = 0;
  for (const { name, data, deflate } of entries) {
    const raw = Buffer.from(data), body = deflate ? deflateRawSync(raw) : raw, nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(deflate ? 8 : 0, 8);
    h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, body); central.push(c, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}

test('the .json files come out of a zip, stored or deflated', async () => {
  const buf = zip([
    { name: 'Spotify Account Data/StreamingHistory_music_0.json', data: JSON.stringify(account), deflate: true },
    { name: 'Spotify Account Data/ReadMe.pdf', data: 'x' },
    { name: 'Spotify Account Data/StreamingHistory_podcast_0.json', data: JSON.stringify(podcast) },
  ]);
  const { inflateRawSync } = await import('node:zlib');
  const files = await zipJsonFiles(buf, b => inflateRawSync(b));
  assert.deepEqual(files.map(f => f.name.split('/').pop()), ['StreamingHistory_music_0.json', 'StreamingHistory_podcast_0.json']);
  assert.deepEqual(JSON.parse(files[0].text), account);
  await assert.rejects(zipJsonFiles(Buffer.from('nope'), () => null), /Not a zip/);
});
