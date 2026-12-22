// Texture and star-catalogue loading for the globe. No dependencies beyond three.
import * as THREE from '../../vendor/three/three.module.min.js';

async function decode(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const blob = await res.blob();
  if (typeof createImageBitmap === 'function') {
    try {   // decodes off the main thread
      return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch { /* older Safari rejects the options bag */ }
  }
  const img = new Image();
  img.src = URL.createObjectURL(blob);
  try { await img.decode(); } finally { URL.revokeObjectURL(img.src); }
  return img;
}

/** Row 0 of the image is the north pole: textures are uploaded unflipped. */
export async function loadTexture(url, { srgb = false, grey = false, anisotropy = 1, clamp = false, signal } = {}) {
  const image = await decode(url, signal);
  const t = new THREE.Texture(image);
  t.flipY = false;
  t.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  if (grey) t.format = THREE.RedFormat;       // one byte per texel on the GPU
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  t.userData.url = url;
  t.userData.release = () => image.close?.();
  return t;
}

export function solidTexture(r, g, b) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

/** Tileable value-noise fbm, 256², stretched to the full 0..1 range. */
export function noiseTexture() {
  const N = 256, out = new Float32Array(N * N);
  let seed = 20407;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let cells = 4, amp = 1; cells <= 128; cells *= 2, amp *= 0.56) {
    const grid = Float32Array.from({ length: cells * cells }, rnd);
    const ox = rnd() * cells, oy = rnd() * cells;
    for (let y = 0; y < N; y++) {
      const fy = y / N * cells + oy, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
      const r0 = (iy % cells) * cells, r1 = ((iy + 1) % cells) * cells;
      for (let x = 0; x < N; x++) {
        const fx = x / N * cells + ox, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
        const a = ix % cells, b = (ix + 1) % cells;
        const top = grid[r0 + a] + (grid[r0 + b] - grid[r0 + a]) * sx;
        const bot = grid[r1 + a] + (grid[r1 + b] - grid[r1 + a]) * sx;
        out[y * N + x] += amp * (top + (bot - top) * sy);
      }
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const data = new Uint8Array(N * N);
  for (let i = 0; i < data.length; i++) data[i] = Math.round((out[i] - lo) / (hi - lo) * 255);
  const t = new THREE.DataTexture(data, N, N, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.userData.sample = (u, v) => {              // bilinear, repeating: same answer the shader gets at lod 0
    const x = (u - Math.floor(u)) * N - 0.5, y = (v - Math.floor(v)) * N - 0.5;
    const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, at = (p, q) => data[((q + N) % N) * N + ((p + N) % N)];
    return ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b) / 255;
  };
  return t;
}

/** stars.bin: 10-byte records — u16 u, u16 v, u16 log2-flux/16, u8 r, g, b, pad. */
export async function loadStars(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const buf = new DataView(await res.arrayBuffer());
  const n = Math.floor(buf.byteLength / 10);
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 10;
    // celestial map is drawn as seen from inside the sphere, hence the mirrored longitude
    const lon = -(buf.getUint16(o, true) / 65535 - 0.5) * 2 * Math.PI;
    const lat = (0.5 - buf.getUint16(o + 2, true) / 65535) * Math.PI;
    pos[i * 3] = Math.cos(lat) * Math.cos(lon);
    pos[i * 3 + 1] = Math.sin(lat);
    pos[i * 3 + 2] = -Math.cos(lat) * Math.sin(lon);
    for (let k = 0; k < 3; k++) col[i * 4 + k] = buf.getUint8(o + 6 + k) / 255;
    col[i * 4 + 3] = buf.getUint16(o + 4, true) / 65535;
  }
  return { position: new THREE.BufferAttribute(pos, 3), color: new THREE.BufferAttribute(col, 4) };
}

const nextFrame = () => new Promise((r) => { requestAnimationFrame(r); setTimeout(r, 60); });

/**
 * Upload a large texture in horizontal strips, one per frame, so a 4k/8k map never stalls
 * the render loop. Three has no API for this, so the GL texture is built here and adopted.
 */
export async function uploadInStrips(renderer, texture, { anisotropy = 1, rows = 256, gate, alive = () => true } = {}) {
  const gl = renderer.getContext(), image = texture.image, w = image.width, h = image.height;
  const grey = texture.format === THREE.RedFormat, srgb = texture.colorSpace === THREE.SRGBColorSpace;
  const internal = grey ? gl.R8 : srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, format = grey ? gl.RED : gl.RGBA;
  const handle = gl.createTexture();
  const bind = () => {
    renderer.state.bindTexture(gl.TEXTURE_2D, handle);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  };
  bind();
  gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, internal, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, texture.wrapS === THREE.RepeatWrapping ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const ext = gl.getExtension('EXT_texture_filter_anisotropic');
  if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, anisotropy);
  const giveUp = () => { gl.deleteTexture(handle); throw new Error('superseded'); };
  for (let y = 0; y < h; y += rows) {
    await gate?.();                          // streaming may be paused between any two strips
    if (!alive()) giveUp();
    const n = Math.min(rows, h - y);
    const strip = await createImageBitmap(image, 0, y, w, n, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    await nextFrame();
    if (!alive()) { strip.close(); giveUp(); }
    bind();
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, n, format, gl.UNSIGNED_BYTE, strip);
    strip.close();
  }
  await gate?.();
  await nextFrame();
  if (!alive()) giveUp();
  bind();
  gl.generateMipmap(gl.TEXTURE_2D);
  await nextFrame();
  texture.version = 0;                       // nothing left for three to upload
  const props = renderer.properties.get(texture);
  props.__webglTexture = handle;
  props.__webglInit = true;
  texture.addEventListener('dispose', () => { gl.deleteTexture(handle); renderer.properties.remove(texture); });
}
