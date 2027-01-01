// fetch() with a timeout and errors that carry the HTTP status.
async function getJson(url, { timeout = 10000, ...options } = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200).replace(/\s+/g, ' ');
    const error = new Error(`HTTP ${res.status} from ${new URL(url).host}: ${detail}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

module.exports = { getJson };
