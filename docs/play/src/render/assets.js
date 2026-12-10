// Image preloading with explicit failure reporting.
export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (img.decode) img.decode().then(() => resolve(img), () => resolve(img));
      else resolve(img);
    };
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

export async function loadAssets(base, entries, onProgress) {
  const out = {};
  const errors = [];
  let done = 0;
  await Promise.all(
    entries.map(async ([id, rel]) => {
      try {
        out[id] = await loadImage(base + rel);
      } catch (e) {
        errors.push(String(e.message || e));
      }
      done++;
      if (onProgress) onProgress(done / entries.length);
    }),
  );
  if (errors.length) {
    const err = new Error(`Missing assets:\n${errors.join('\n')}`);
    err.missing = errors;
    throw err;
  }
  return out;
}
