// Keeps exactly one background photo, at display resolution, in the temp dir.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { getJson } = require('./http');

const FILE = path.join(os.tmpdir(), `smartdisplay-photo-${process.env.PORT || 3000}.jpg`);
const ROTATE_MS = 110 * 1000; // just under the display's 2 minute timer
const LIST_MS = 6 * 60 * 60 * 1000;

function createPhotos({ accessKey }) {
  let list = { query: null, expires: 0, items: [], next: 0 };
  let current = null;
  let queue = Promise.resolve();

  async function choose({ query, width, height }) {
    if (!accessKey) return { url: `https://picsum.photos/${width}/${height}?random=${Date.now()}` };
    if (list.query !== query || Date.now() > list.expires) {
      const params = new URLSearchParams({ query, per_page: 20, orientation: 'landscape' });
      const data = await getJson(`https://api.unsplash.com/search/photos?${params}`, {
        headers: { Authorization: `Client-ID ${accessKey}` },
      });
      const items = data.results.map((p) => ({ raw: p.urls.raw, credit: p.user.name }));
      list = { query, expires: Date.now() + LIST_MS, items, next: 0 };
    }
    if (!list.items.length) throw new Error(`No photos found for "${query}"`);
    const photo = list.items[list.next++ % list.items.length];
    const url = new URL(photo.raw);
    for (const [k, v] of Object.entries({ w: width, h: height, fit: 'crop', fm: 'jpg', q: 75 })) url.searchParams.set(k, v);
    return { url, credit: photo.credit };
  }

  async function load(wanted) {
    const key = JSON.stringify(wanted);
    if (current?.key === key && Date.now() - current.at < ROTATE_MS) return current;
    try {
      const { url, credit = '' } = await choose(wanted);
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await fs.promises.rm(`${FILE}.part`, { force: true });
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(`${FILE}.part`, { flags: 'wx' }));
      await fs.promises.rename(`${FILE}.part`, FILE);
      current = { key, file: FILE, credit, at: Date.now() };
    } catch (error) {
      if (!current) throw error;
      console.error('Photo refresh failed, keeping the current one:', error.message);
    }
    return current;
  }

  // One download at a time, since they all share one file.
  return (wanted) => {
    const result = queue.then(() => load(wanted));
    queue = result.catch(() => {});
    return result;
  };
}

module.exports = { createPhotos };
