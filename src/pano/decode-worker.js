// Decodes a panorama off the main thread and hands it back as horizontal strips, so the
// main thread can upload it to the GPU a few milliseconds at a time.
self.onmessage = async ({ data: { id, blob, stripBytes, thumb } }) => {
  try {
    const full = await createImageBitmap(blob);
    const { width, height } = full;
    const rows = Math.max(16, Math.floor(stripBytes / (width * 4)));
    const strips = [];
    for (let y = 0; y < height; y += rows) {
      strips.push(await createImageBitmap(full, 0, y, width, Math.min(rows, height - y)));
    }
    let red = null;
    if (thumb) { // a small copy of the red channel for CPU use (water mask for the flow solver)
      const c = new OffscreenCanvas(...thumb).getContext('2d', { willReadFrequently: true });
      c.drawImage(full, 0, 0, ...thumb);
      const { data } = c.getImageData(0, 0, ...thumb);
      red = new Uint8Array(thumb[0] * thumb[1]);
      for (let i = 0; i < red.length; i++) red[i] = data[i * 4];
    }
    full.close();
    self.postMessage({ id, width, height, rows, strips, red }, strips);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
