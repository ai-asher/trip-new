// Decodes a panorama off the main thread and hands it back as horizontal strips, so the
// main thread can upload it to the GPU a few milliseconds at a time.
self.onmessage = async ({ data: { id, blob, stripBytes } }) => {
  try {
    const full = await createImageBitmap(blob);
    const { width, height } = full;
    const rows = Math.max(16, Math.floor(stripBytes / (width * 4)));
    const strips = [];
    for (let y = 0; y < height; y += rows) {
      strips.push(await createImageBitmap(full, 0, y, width, Math.min(rows, height - y)));
    }
    full.close();
    self.postMessage({ id, width, height, rows, strips }, strips);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
