// Resumable ranged downloads, shared by the page and the service worker (sw.js).
//
// Free tunnels cut long responses (Serveo drops any response after ~10 s and throttles each
// connection), so over the internet a big file is fetched as many short Range requests,
// several in parallel. A request that breaks is resumed from the exact byte it stopped at.
// The pieces are emitted in order as a single ReadableStream.

/* exported RANGED, rangedProbe, rangedStream */
const RANGED = {
  chunk: 4 * 1024 * 1024,
  parallel: 4,
  maxAttempts: 40
};

function rangedFatal(message) {
  const err = new Error(message);
  err.fatal = true;
  return err;
}

const rangedSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Returns { total, validator, type, disposition } or null when the server cannot do ranges
// (empty file, old server) - the caller then falls back to a plain download.
async function rangedProbe(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, credentials: 'same-origin', cache: 'no-store' });
      if (res.status === 401 || res.status === 403 || res.status === 404) throw rangedFatal(`HTTP ${res.status}`);
      if (res.status !== 206) {
        res.body && res.body.cancel();
        return null;
      }
      await res.arrayBuffer();
      const total = parseInt((res.headers.get('Content-Range') || '').split('/')[1], 10);
      if (!Number.isFinite(total)) return null;
      return {
        total,
        validator: res.headers.get('ETag') || res.headers.get('Last-Modified'),
        type: res.headers.get('Content-Type') || 'application/octet-stream',
        disposition: res.headers.get('Content-Disposition')
      };
    } catch (e) {
      if (e.fatal || attempt >= 8) throw e;
      await rangedSleep(Math.min(10000, 500 * 2 ** attempt));
    }
  }
}

async function rangedFetchChunk(url, start, end, validator, onBytes) {
  const want = end - start + 1;
  const parts = [];
  let got = 0;
  let attempt = 0;
  while (got < want) {
    try {
      const headers = { Range: `bytes=${start + got}-${end}` };
      if (validator) headers['If-Range'] = validator;
      const res = await fetch(url, { headers, credentials: 'same-origin', cache: 'no-store' });
      if (res.status === 200) {
        res.body && res.body.cancel();
        throw rangedFatal('The file was changed on the server');
      }
      if ([401, 403, 404, 416].includes(res.status)) throw rangedFatal(`HTTP ${res.status}`);
      if (res.status !== 206) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const take = Math.min(value.length, want - got);
        parts.push(take === value.length ? value : value.subarray(0, take));
        got += take;
        attempt = 0;
        if (onBytes) onBytes(take);
        if (got >= want) {
          reader.cancel().catch(() => {});
          break;
        }
      }
      if (got < want) throw new Error('Connection closed early');
    } catch (e) {
      if (e.fatal || ++attempt > RANGED.maxAttempts) throw e;
      await rangedSleep(Math.min(15000, 400 * 2 ** Math.min(attempt, 6)));
    }
  }
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(want);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function rangedStream(url, meta, onBytes) {
  const count = Math.ceil(meta.total / RANGED.chunk);
  const pending = new Map();
  let next = 0;
  let current = 0;

  const schedule = () => {
    while (next < count && pending.size < RANGED.parallel) {
      const i = next++;
      const start = i * RANGED.chunk;
      const end = Math.min(meta.total, start + RANGED.chunk) - 1;
      const p = rangedFetchChunk(url, start, end, meta.validator, onBytes);
      p.catch(() => {}); // handled when it is awaited in order
      pending.set(i, p);
    }
  };

  return new ReadableStream({
    async pull(controller) {
      if (current >= count) {
        controller.close();
        return;
      }
      schedule();
      try {
        const data = await pending.get(current);
        pending.delete(current);
        current++;
        controller.enqueue(data);
        schedule();
        if (current >= count) controller.close();
      } catch (e) {
        controller.error(e);
      }
    },
    cancel() {
      next = count;
    }
  }, { highWaterMark: 0 });
}
