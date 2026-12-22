// GLSL for the orbital Earth. Units: Earth radius = 1, world space, sun fixed in the world.
// The planet is ray-traced in a single full-screen pass: surface, cloud deck and a
// single-scattering atmosphere are resolved analytically per pixel, so the limb is
// anti-aliased and stays correct from orbit all the way down into the cloud layer.

export const TONEMAP = /* glsl */ `
vec3 filmic(vec3 x) {
  // Narkowicz ACES fit, blended with its luminance-only version to hold saturation.
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  vec3 perChannel = clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
  float lt = clamp((l * (a * l + b)) / (l * (c * l + d) + e), 0.0, 1.0);
  vec3 byLuma = clamp(x * (lt / max(l, 1e-5)), 0.0, 1.0);
  return mix(perChannel, byLuma, 0.35);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}`;

export const FULLSCREEN_VERT = /* glsl */ `
precision highp float;
in vec3 position;
out vec2 vNdc;
void main() { vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export const PLANET_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vNdc;
out vec4 outColor;

uniform vec3 uCam, uRight, uUp, uFwd;   // right/up are pre-scaled by tan(fov/2)
uniform vec2 uShift;                    // lens shift: where the optical axis lands, ndc
uniform float uPixel;                   // world size of one pixel at distance 1
uniform vec3 uSun;
uniform mat3 uToEarth;                  // world -> earth-fixed
uniform sampler2D tDay, tNight, tClouds, tRelief, tNoise;
uniform float uDrift, uDetail, uExposure, uTime, uNight;
uniform vec3 uPlaceE, uPlaceEast, uPlaceNorth; // earth-fixed frame of the target place
// Regional imagery around the target: A = 12 deg, B = 3 / 0.9 / 0.27 deg stacked
uniform sampler2D tRegA, tRegB;
uniform vec4 uRegion;                   // place uv, 1/cos(lat), unused
uniform vec2 uRegionMix;                // presence of A, B
#ifdef DIVE
uniform float uDeck, uFrame;            // cloud sea 0..1
uniform vec2 uDeckAt;
#endif

const float PI = 3.14159265;
const float ATM = 1.020;
const float HR = 0.0033;
const float HM = 0.0011;
const float CLOUD_R = 1.0045;
const vec3 TAU_R = vec3(0.046, 0.108, 0.265);
const vec3 TAU_O = vec3(0.014, 0.026, 0.002);
const float TAU_M = 0.022;
const float SUN = 2.55;

${TONEMAP}

// Schueler's approximation of the Chapman function (relative air mass towards the sun).
float airmass(float X, float h, float c) {
  float r = X + h;
  float k = sqrt(r);
  if (c >= 0.0) return k / (k * c + 1.0) * exp(-h);
  float x0 = sqrt(max(1.0 - c * c, 0.0)) * r;
  return 2.0 * sqrt(x0) * exp(min(X - x0, 40.0)) - k / (1.0 - k * c) * exp(-h);
}

vec3 sunTransmittance(float r, float c) {
  float m = airmass(1.0 / HR, (r - 1.0) / HR, c);
  return exp(-min((TAU_R * 1.25 + TAU_O + TAU_M) * max(m, 0.0), vec3(60.0)));
}

vec2 earthUv(vec3 e) {
  return vec2(atan(-e.z, e.x) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(e.y, -1.0, 1.0)) / PI);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float curve(float d) { return smoothstep(0.07, 0.95, d); }

float cloudMap(vec2 uv, vec2 gx, vec2 gy) {
  float d = textureGrad(tClouds, uv, gx, gy).r;
  if (uDetail > 0.0) {
    float n = texture(tNoise, uv * vec2(46.0, 23.0)).r * 0.6 + texture(tNoise, uv * vec2(142.0, 71.0) + 0.37).r * 0.4;
    d = clamp(d + (n - 0.5) * 1.1 * uDetail * sqrt(d) * (1.0 - d * 0.6), 0.0, 1.0);
  }
  return d;
}

// Height of the snow: broad undulations, then sastrugi drawn out along the wind.
float drifts(vec2 q, float foot) {
  float lp = log2(max(foot, 1e-8) * 256.0);
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 w = turn * q;
  w += (textureLod(tNoise, w * 300.0, max(lp + 8.2, 0.0)).r - 0.5) * 0.00032;       // the wind veers
  return textureLod(tNoise, w * vec2(40.0, 95.0) + 0.3, max(lp + 6.0, 0.0)).r * 0.30
       + textureLod(tNoise, w * vec2(260.0, 900.0) + 0.6, max(lp + 9.0, 0.0)).r * 0.38
       + textureLod(tNoise, w * vec2(900.0, 3300.0) + 0.1, max(lp + 10.8, 0.0)).r * 0.32;
}
float box(vec2 p, vec2 h, float aa) { vec2 d = abs(p) - h; return smoothstep(aa, -aa, max(d.x, d.y)); }
vec3 polarSnow(vec2 q, vec2 sunH, float foot) {
  float step_ = max(foot * 1.6, 0.0000035);
  float h = drifts(q, foot), ahead = drifts(q + sunH * step_ * 2.0, foot);
  float grain = smoothstep(1.3e-5, 4.5e-6, foot);                                  // from orbit the tiles would show
  h = mix(0.5, h, grain); ahead = mix(0.5, ahead, grain);
  float rake = clamp(0.56 + (h - ahead) * 5.0 + (h - 0.5) * 0.55, 0.0, 1.0);        // low sun across the grain
  vec3 snow = mix(vec3(0.20, 0.30, 0.47), vec3(0.98, 0.955, 0.915), smoothstep(0.10, 0.90, rake));
  float lp = log2(max(foot, 1e-8) * 256.0);
  float broad = textureLod(tNoise, mat2(0.6, 0.8, -0.8, 0.6) * q * 5.3, max(lp + 2.4, 0.0)).r * 0.6 + textureLod(tNoise, q * vec2(23.0, 13.0) + 0.4, max(lp + 4.5, 0.0)).r * 0.4;
  snow = mix(mix(vec3(0.68, 0.73, 0.80), vec3(0.88, 0.87, 0.85), smoothstep(0.30, 0.62, broad)), snow, grain);
#ifdef DIVE
  // Amundsen-Scott station at true scale, in metres from the pole; positions approximate
  if (foot < 6e-6) {
    vec2 m = q * 6371000.0;
    float aa = max(foot * 6371000.0, 1.0);
    vec2 r = mat2(0.94, 0.34, -0.34, 0.94) * m;
    snow = mix(snow, vec3(0.80, 0.81, 0.82), 0.72 * smoothstep(1500.0, 250.0, length((r - vec2(-380.0, 0.0)) * vec2(1.0, 0.8))));   // worked flat around the buildings
    float way = box(r - vec2(-560.0, 300.0), vec2(34.0, 1850.0), aa);                // groomed skiway
    snow = mix(snow, vec3(0.50, 0.58, 0.70), way * 0.75);
    float dark = 0.0;
    vec2 along = -sunH;                                                               // long shadows, away from the sun
    for (int i = 0; i < 4; i++) {
      vec2 c = i == 0 ? vec2(150.0, 90.0) : i == 1 ? vec2(-1010.0, 60.0) : i == 2 ? vec2(-1130.0, -90.0) : vec2(60.0, -260.0);
      vec2 half_ = i == 0 ? vec2(16.0, 66.0) : i == 3 ? vec2(24.0, 40.0) : vec2(14.0, 14.0);
      vec2 k = m - c;
      float s = dot(k, along), side = abs(dot(k, vec2(-along.y, along.x)));
      dark = max(dark, box(r - mat2(0.94, 0.34, -0.34, 0.94) * c, half_, aa));
      dark = max(dark, 0.55 * smoothstep(half_.y * 0.8 + aa, half_.y * 0.8 - aa, side) * step(0.0, s) * smoothstep(420.0, 40.0, s));
    }
    snow = mix(snow, vec3(0.045, 0.055, 0.075), dark);
  }
#endif
  return snow;
}

vec3 regional(vec3 base, vec2 uv, vec2 gx, vec2 gy, float foot) {
  if (uRegionMix.x + uRegionMix.y <= 0.0) return base;
  vec2 deg = vec2((fract(uv.x - uRegion.x + 0.5) - 0.5) * 360.0 / uRegion.z, (uv.y - uRegion.y) * 180.0);
  float r = max(abs(deg.x), abs(deg.y));
  if (r > 6.0) return base;
  vec2 k = vec2(360.0 / uRegion.z, 180.0) / 12.0;
  vec3 a = textureGrad(tRegA, deg / 12.0 + 0.5, gx * k, gy * k).rgb;
  base = mix(base, a, uRegionMix.x * smoothstep(5.95, 4.6, r));
  if (uRegionMix.y > 0.0 && r < 1.5) {
    float texelDeg = foot * 57.2958;
    float span = 3.0;
    for (int i = 0; i < 3; i++) {
      float h = span * 0.5;
      if (r < h) {
        float lod = clamp(log2(texelDeg * 1024.0 / span) - 0.25, 0.0, 6.0);
        vec2 q = deg / span + 0.5;
        // stay clear of the neighbouring level in the stack when filtering
        float pad = 0.5 * exp2(ceil(lod)) / 1024.0;
        q.y = clamp(q.y, pad, 1.0 - pad);
        vec3 b = textureLod(tRegB, vec2(q.x, (q.y + float(i)) / 3.0), lod).rgb;
        base = mix(base, b, uRegionMix.y * smoothstep(h * 0.98, h * 0.52, r));
      }
      span *= 0.3;
    }
  }
  return base;
}

#ifdef DIVE
const float DECK0 = 1.0040;
const float DECK1 = 1.0062;

// Height (0..1 of the slab) of the cloud tops over the ground point q (radians from the
// place). A height field rather than a flat sheet: that is what gives the deck parallax.
float tops(vec2 q, float cover, float lodBase, float lift) {
  q += uDeckAt;                                                // slides the field so that a cloud hangs over the place
  // Octaves are turned against each other so the tile never shows, and the finer billows are
  // different ones at every height, or the deck would look extruded.
  vec2 m = mat2(0.799, 0.602, -0.602, 0.799) * q, f = mat2(0.326, 0.946, -0.946, 0.326) * q;
  float n = textureLod(tNoise, mat2(0.966, 0.259, -0.259, 0.966) * q * 14.0 + 0.41, max(lodBase + 3.8, 0.0)).r * 0.46
          + textureLod(tNoise, m * 74.0 + 0.77 + vec2(0.05, 0.035) * lift, max(lodBase + 6.2, 0.0)).r * 0.34
          + textureLod(tNoise, f * 410.0 + vec2(0.55, 0.37) * lift, max(lodBase + 8.7, 0.0)).r * 0.20;
  return (n - 1.0 + cover) * 3.4;
}

float coverAt(vec2 q, float realCloud) {
  float r = length(q);
  float c = 0.53 + 0.40 * realCloud;                          // broken, denser where real cloud sits
  c += (textureLod(tNoise, q.yx * 2.9 + 0.17, 1.0).r - 0.5) * 0.42;   // weather: whole regions clear, others banked up
  c = mix(c, 0.52, smoothstep(0.05, 0.02, r));                // fair weather over the place itself, whatever the map says
  return c * uDeck;
}

// Inside the deck a ray march converges on flat grey within a few steps. What the eye expects is
// billows rushing up out of the glow, so the interior is a stack of torn sheets fixed in the world:
// near ones sweep past faster than far ones, and below the last one the ground comes through.
const float SHEET = 0.00042;
vec4 within(vec3 rd, float camR, vec3 sunCol, vec3 sky) {
  vec3 axis = uCam / camR;
  float down = max(-dot(rd, axis), 0.12);
  vec3 side = uToEarth * (rd + axis * dot(rd, -axis)) / down;
  vec2 dir = vec2(dot(side, uPlaceEast), dot(side, uPlaceNorth));
  vec3 ce = uToEarth * uCam;
  vec2 at = vec2(dot(ce, uPlaceEast), dot(ce, uPlaceNorth));
  float towardSun = dot(rd, normalize(uSun - axis * dot(uSun, axis) + 1e-5));   // the glow has a side
  vec3 col = vec3(0.0);
  float tr = 1.0;
  float first = floor(camR / SHEET);
  for (int i = 0; i < 8; i++) {
    float id = first - float(i), r = id * SHEET;
    if (r > DECK1) continue;
    if (r < DECK0 - 0.0002) break;
    float z = camR - r;
    vec2 q = at + dir * z;
    vec2 o = fract(vec2(id * 0.7548777, id * 0.5698403));
    float lod = log2(max(z * uPixel / down, 1e-8) * 256.0);
    float a = textureLod(tNoise, q * 520.0 + o, max(lod + 9.0, 0.0)).r;
    float c = textureLod(tNoise, mat2(0.8, 0.6, -0.6, 0.8) * q * 1750.0 + o.yx, max(lod + 10.8, 0.0)).r;
    float n = a * 0.68 + c * 0.32;
    float close = smoothstep(SHEET * 1.4, SHEET * 0.3, z);            // at arm's length only the fine wisps have any shape
    if (close > 0.0) n = mix(n, 0.40 * n + 0.60 * textureLod(tNoise, mat2(0.6, -0.8, 0.8, 0.6) * q * 5200.0 + o, max(lod + 12.3, 0.0)).r, close);
    float near = smoothstep(0.00003, 0.00030, z);                     // melts as it reaches the lens
    float base = smoothstep(DECK0 - 0.0002, DECK0 + 0.0011, r);       // thinner towards the cloud base
    float k = smoothstep(mix(0.60, 0.34, base), mix(0.80, 0.62, base), n) * mix(0.66, 0.90, base) * near * (1.0 - 0.35 * close);
    float depth = min(z / (SHEET * 5.0), 1.0);
    float glow = clamp(0.76 + 0.60 * towardSun + (n - 0.5) * 2.7 - depth * 0.45, 0.10, 1.12);
    vec3 sheet = sunCol * glow * 0.98 + sky * mix(1.35, 1.0, glow);
    col += tr * k * sheet;
    tr *= 1.0 - k;
  }
  // whatever cloud is left unresolved further down: blue-grey, and gone at the base
  float murk = smoothstep(DECK0 + 0.0002, DECK0 + 0.0016, camR) * 0.96;
  col += tr * murk * (sunCol * (0.36 + 0.22 * towardSun) + sky * 1.5);
  return vec4(col, 1.0 - tr * (1.0 - murk));
}

// Returns premultiplied colour, a = opacity.
vec4 cloudSea(vec3 rd, float b, float d2, float realCloud, vec3 sunE, vec3 sunCol, vec3 sky, float limit) {
  float o1 = sqrt(max(DECK1 * DECK1 - d2, 0.0)), o0 = DECK0 * DECK0 - d2;
  float t0 = max(-b - o1, 0.0);
  float t1 = o0 > 0.0 ? -b - sqrt(o0) : -b;
  float camR = length(uCam);
  if (camR < DECK0) { t0 = o0 > 0.0 ? -b + sqrt(o0) : t0; t1 = -b + o1; if (limit < t0) return vec4(0.0); }
  t1 = min(t1, limit);
  if (t1 <= t0) return vec4(0.0);
  t1 = min(t1, t0 + 0.10);
  vec2 sunQ = vec2(dot(sunE, uPlaceEast), dot(sunE, uPlaceNorth));
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrame, vec2(0.06711056, 0.00583715))));
  float ds = (t1 - t0) / float(CLOUD_STEPS);
  vec3 col = vec3(0.0);
  float tr = 1.0;
  for (int i = 0; i < CLOUD_STEPS; i++) {
    float t = t0 + ds * (float(i) + jitter);
    vec3 w = uCam + rd * t;
    vec3 pe = uToEarth * w;
    float h = (length(w) - DECK0) / (DECK1 - DECK0);
    vec2 q = vec2(dot(pe, uPlaceEast), dot(pe, uPlaceNorth));
    float cov = coverAt(q, realCloud);
    float lod = log2(max(t * uPixel, 1e-7) * 256.0);
    float top = tops(q, cov, lod, h * 1.7);
    float dens = smoothstep(0.0, 0.22, top - h) * smoothstep(-0.02, 0.10, h);
    if (dens > 0.004) {
      // how much cloud stands between here and the sun
      float ahead = tops(q + sunQ * 0.0011, cov, lod + 1.0, h * 1.7);
      float lit = exp(-max(ahead - h, 0.0) * 2.6) * (0.55 + 0.45 * smoothstep(0.9, 0.1, top - h));
      float rim = mix(0.62, 1.0, smoothstep(0.0, 0.8, h));
      vec3 c = sunCol * (0.16 + 0.84 * lit) * rim + sky * (0.75 + 0.7 * h);
      float a = 1.0 - exp(-dens * ds * 5200.0);
      col += tr * a * c;
      tr *= 1.0 - a;
      if (tr < 0.02) break;
    }
  }
  return vec4(col, 1.0 - tr);
}
#endif

void main() {
  vec3 rd = normalize(uFwd + (vNdc.x - uShift.x) * uRight + (vNdc.y - uShift.y) * uUp);
  float b = dot(uCam, rd);
  float camR = length(uCam);
  vec3 pc = uCam - b * rd;                // closest approach to the centre
  float d = length(pc);
  if (d > ATM || (b > 0.0 && camR > ATM)) discard;

  float d2 = d * d;
  float px = uPixel * max(-b, 0.02);
  float cover = b < 0.0 ? clamp(0.5 + (1.0 - d) / px, 0.0, 1.0) : 0.0;
  bool hit = cover > 0.5;
  float tSurf = -b - sqrt(max(1.0 - d2, 0.0));
  float foot = uPixel * max(tSurf, 1e-5);   // size of a pixel on the ground

  vec3 color = vec3(0.0);
  float cloudCover = b < 0.0 ? clamp(0.5 + (CLOUD_R - d) / px, 0.0, 1.0) : 0.0;
  float bodyAlpha = 0.0;

  // ---- texture coordinates (computed for every pixel so derivatives stay continuous)
  vec3 p = normalize(d < 1.0 ? uCam + rd * tSurf : pc);
  vec3 e = uToEarth * p;
  vec2 uv = earthUv(e);
  float u2 = fract(uv.x + 0.5);
  vec2 gx = vec2(dFdx(uv.x), dFdx(uv.y)), gy = vec2(dFdy(uv.x), dFdy(uv.y));
  float ax = dFdx(u2), ay = dFdy(u2);
  if (abs(ax) < abs(gx.x)) gx.x = ax;
  if (abs(ay) < abs(gy.x)) gy.x = ay;

  if (cloudCover > 0.0) {
    vec3 sunE = uToEarth * uSun;
    vec3 east = normalize(vec3(e.z, 0.0, -e.x) + vec3(1e-6, 0.0, 0.0));
    vec3 north = cross(e, east);
    float cosLat = max(sqrt(max(1.0 - e.y * e.y, 0.0)), 0.04);
    vec2 sunUv = vec2(dot(sunE, east) / (2.0 * PI * cosLat), -dot(sunE, north) / PI);
    float mu0 = dot(p, uSun);
    vec3 Ts = sunTransmittance(1.0, mu0);
    float dayMask = smoothstep(-0.16, 0.28, mu0);
    vec3 skyLight = vec3(0.034, 0.056, 0.098) * dayMask * dayMask;
    float dusk = smoothstep(-0.10, 0.03, mu0) * smoothstep(0.34, 0.04, mu0);
    vec3 duskLight = vec3(0.115, 0.047, 0.018) * dusk;    // low sun raking through the haze
    vec3 moon = vec3(0.0020, 0.0030, 0.0060);
    vec2 drift = vec2(uDrift, 0.0);

    // ---- cloud deck
    vec3 pC = normalize(d < CLOUD_R ? uCam + rd * (-b - sqrt(CLOUD_R * CLOUD_R - d2)) : pc);
    vec3 eC = uToEarth * pC;
    vec2 uvC = earthUv(eC) + drift;
    float dens = cloudMap(uvC, gx, gy);
    // self-shadowing: cloud between this texel and the sun darkens it, further when the sun is low
    float raw = textureGrad(tClouds, uvC, gx, gy).r;
    float reachC = 0.0042 / max(mu0, 0.22);
    float s1 = textureGrad(tClouds, uvC + sunUv * reachC, gx, gy).r;
#ifdef RICH
    float s2 = textureGrad(tClouds, uvC + sunUv * reachC * 2.6, gx * 1.5, gy * 1.5).r;
    float ahead = s1 * 0.6 + s2 * 0.4;
#else
    float ahead = s1;
#endif
    float relief = clamp(1.04 + (raw - ahead) * 1.75 - 0.16 * ahead * smoothstep(0.6, 0.1, mu0), 0.30, 1.6);
    float cAlpha = curve(dens) * 0.97;

#ifdef DIVE
    vec2 qC = vec2(dot(eC, uPlaceEast), dot(eC, uPlaceNorth));
    float seaMask = smoothstep(0.42, 0.14, length(qC)) * step(0.0, dot(eC, uPlaceE)) * smoothstep(0.0, 0.35, uDeck);
    float tSea = -b - sqrt(max(DECK1 * DECK1 - d2, 0.0));
    float realCloud = curve(textureLod(tClouds, uvC, 3.0).r);
    // near us the deck is volumetric; far away it is the same field seen as a sheet
    float volume = seaMask * smoothstep(0.42, 0.20, tSea);
    if (seaMask > 0.0) {
      vec2 sq = vec2(dot(sunE, uPlaceEast), dot(sunE, uPlaceNorth));
      float cov = coverAt(qC, realCloud), lod = log2(max(tSea * uPixel, 1e-7) * 256.0);
      float k = tops(qC, cov, lod, 1.0), k2 = tops(qC + sq * 0.0022, cov, lod, 1.0);
      float a = smoothstep(0.0, 0.32, k);
      relief = mix(relief, clamp(0.94 + (k - k2) * 0.85 + (k - 0.5) * 0.10, 0.36, 1.4), seaMask);
      cAlpha = mix(cAlpha, a, seaMask);
      cAlpha *= 1.0 - volume;
    }
#endif

    float muC = dot(pC, uSun);
    vec3 TsC = sunTransmittance(CLOUD_R, muC);
    float wrap = max(muC, 0.0) * 0.78 + 0.22 * smoothstep(-0.06, 0.16, muC);
    vec3 cloudCol = vec3(0.90, 0.905, 0.92) * (TsC * SUN * wrap * relief * 0.62 + skyLight * 1.9 + duskLight * 1.7 + moon * 3.4);

    // ---- surface
    if (cover > 0.0) {
      vec3 day = regional(textureGrad(tDay, uv, gx, gy).rgb, uv, gx, gy, foot);
      vec3 rel = textureGrad(tRelief, uv, gx, gy).rgb;
      // a lon/lat map is pinched to nothing at the South Pole: lay wind-packed snow over it
      float cap = smoothstep(-0.9880, -0.9985, e.y);
      if (cap > 0.0) {
        vec2 sunH = normalize(sunE.xz + vec2(1e-5, 0.0));
        day = mix(day, polarSnow(e.xz, sunH, foot), cap);
        rel = mix(rel, vec3(0.502, 0.0, 0.502), cap);
      }
      float water = smoothstep(0.25, 0.75, rel.g);
      float land = 1.0 - water;
      vec2 slope = (rel.rb - 0.502) * 2.0 * land;
      vec3 nE = normalize(e - east * slope.x * 0.85 + north * slope.y * 0.85);
      float mu = max(dot(nE, sunE), 0.0) * smoothstep(-0.02, 0.10, mu0);
      if (uDetail > 0.0) {
        float g = texture(tNoise, uv * vec2(90.0, 45.0)).r * 0.55 + texture(tNoise, uv * vec2(310.0, 155.0)).r * 0.45;
        day *= 1.0 + (g - 0.5) * 0.55 * uDetail * land;
      }
      // soft cloud shadow, displaced away from the sun
      float reach = 0.0065 * min(1.0 / max(mu0, 0.18), 5.0);
      float sh = textureGrad(tClouds, uv + drift + sunUv * reach, gx * 2.5, gy * 2.5).r;
      float shade = curve(sh);
#ifdef DIVE
      if (seaMask > 0.0) {
        vec2 qs = vec2(dot(e, uPlaceEast), dot(e, uPlaceNorth)) + vec2(dot(sunE, uPlaceEast), dot(sunE, uPlaceNorth)) * 0.0055 / max(mu0, 0.25);
        shade = mix(shade, smoothstep(0.0, 0.5, tops(qs, coverAt(qs, realCloud), log2(max(foot, 1e-8) * 256.0) + 1.0, 1.0)), seaMask);
      }
#endif
      float shadow = 1.0 - 0.68 * shade;
      vec3 light = Ts * SUN * mu * shadow + skyLight + duskLight + moon;
#ifdef DIVE
      // Under the deck the eye adapts, and cloud shadow is filled by the bright cloud overhead.
      float under = uDeck * smoothstep(DECK1, DECK0, camR);
      shadow = mix(shadow, 1.0 - 0.26 * shade, under);
      light = mix(light, (Ts * SUN * mix(mu, max(mu0, 0.75), 0.55) * shadow + vec3(0.17, 0.185, 0.20))
        * mix(mix(1.18, 0.58, smoothstep(0.22, 0.85, dot(day, vec3(0.2126, 0.7152, 0.0722)))), 0.50, cap), under);   // snow and sand keep their detail
#endif
      vec3 col = day * light;

      // Ocean sun-glitter: Cox-Munk slope statistics, i.e. millions of wavelets each
      // mirroring the sun. Slicks and currents roughen it unevenly, as seen from the ISS.
      if (water > 0.0 && mu0 > -0.05) {
        vec3 v = -rd;
        vec3 h = normalize(v + uSun);
        float nh = max(dot(p, h), 0.05);
        float tan2 = (1.0 - nh * nh) / (nh * nh);
        vec2 wuv = uv * vec2(70.0, 35.0);
        float wind = texture(tNoise, wuv * 0.22 + uTime * 0.0003).r * 0.35 + texture(tNoise, wuv * vec2(0.8, 1.5) + 0.31).r * 0.35
                   + texture(tNoise, wuv * vec2(2.3, 4.6) + 0.7).r * 0.30;
        // a tight mirror core over a broad skirt of steeper wavelets, streaked by the wind
        float n4 = 1.0 / (nh * nh * nh * nh);
        float core = exp(-tan2 / 0.0030) * mix(0.62, 0.38, wind);
        float skirt = exp(-tan2 / 0.0230) * n4 * mix(0.34, 0.09, smoothstep(0.30, 0.70, wind));
        float F = 1.0 + 6.0 * pow(1.0 - max(dot(v, h), 0.0), 4.0);
        float glint = (core + skirt) * F * 0.42;
        float skyF = 0.02 + 0.55 * pow(1.0 - max(dot(p, v), 0.0), 5.0);
#ifdef DIVE
        glint *= 1.0 - under;                                          // no sun to mirror beneath the deck
#endif
        col += (Ts * SUN * min(glint, 1.2) * shadow * shadow * vec3(1.0, 0.975, 0.93) + skyLight * skyF * 2.0) * water;
      }

      // city lights live only past the terminator
      float night = smoothstep(0.05, -0.11, mu0);
      if (night > 0.0) {
        float n = textureGrad(tNight, uv, gx * 0.8, gy * 0.8).r;
        vec3 tint = mix(vec3(1.0, 0.50, 0.17), vec3(1.0, 0.83, 0.58), smoothstep(0.15, 0.9, n));
        col += tint * (n * 0.55 + n * n * 1.9) * night * uNight;
      }
      color = col * cover;
      bodyAlpha = cover;
    }

    float ca = cAlpha * cloudCover;
    color = mix(color, cloudCol, ca);
    bodyAlpha = mix(bodyAlpha, 1.0, ca);
  }

#ifdef DIVE
  if (uDeck > 0.0 && b < 0.0) {
    vec3 pS = uToEarth * normalize(uCam + rd * max(-b - sqrt(max(DECK1 * DECK1 - d2, 0.0)), 0.0));
    vec2 qS = vec2(dot(pS, uPlaceEast), dot(pS, uPlaceNorth));
    float tS = max(-b - sqrt(max(DECK1 * DECK1 - d2, 0.0)), 0.0);
    float vol = smoothstep(0.42, 0.14, length(qS)) * smoothstep(0.0, 0.35, uDeck) * smoothstep(0.42, 0.20, tS);
    if (vol > 0.0 && d < DECK1) {
      float mu = dot(normalize(pS), uToEarth * uSun);
      vec3 sunCol = sunTransmittance(CLOUD_R, mu) * SUN * (0.30 + 0.70 * max(mu, 0.0)) * 0.60;
      float inside = smoothstep(DECK1 + 0.0013, DECK1 + 0.0002, camR);
      vec4 sea = vec4(0.0);
      if (inside < 1.0) sea = cloudSea(rd, b, d2, curve(textureLod(tClouds, earthUv(pS) + vec2(uDrift, 0.0), 3.0).r),
        uToEarth * uSun, sunCol, vec3(0.085, 0.125, 0.190), hit ? tSurf : 1e3);
      if (inside > 0.0) sea = mix(sea, within(rd, camR, sunCol, vec3(0.085, 0.125, 0.190)), inside);
      color = color * (1.0 - sea.a * vol) + sea.rgb * vol;
      bodyAlpha = mix(bodyAlpha, 1.0, sea.a * vol);
    }
  }
#endif

  // ---- atmosphere: single scattering, samples packed where the air is densest
  float half_ = sqrt(max(ATM * ATM - d2, 0.0));
  float tA = max(-b - half_, 0.0);
  float tB = hit ? tSurf : -b + half_;
  float tMid = hit ? tSurf : max(-b, 0.0);
  float cosT = dot(rd, uSun);
  float phR = 3.0 / (16.0 * PI) * (1.0 + cosT * cosT);
  const float g = 0.76;
  float phM = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * cosT, 1.5));
  vec3 scatter = vec3(0.0);
  float odR = 0.0, odM = 0.0;
  float jitter = hash12(gl_FragCoord.xy) - 0.5;
  float x0 = -1.0, span = hit ? 1.0 : 2.0;
  float prev = tA;
  for (int i = 0; i < STEPS; i++) {
    float x = x0 + span * float(i + 1) / float(STEPS);
    float next = tMid + (x < 0.0 ? -(x * x) * (tMid - tA) : (x * x) * (tB - tMid));
    float ds = next - prev;
    float t = prev + ds * (0.5 + jitter * 0.35);
    prev = next;
    vec3 q = uCam + rd * t;
    float r = length(q);
    float hh = max(r - 1.0, 0.0);
    float dR = exp(-hh / HR) * ds / HR;
    float dM = exp(-hh / HM) * ds / HM;
    odR += dR * 0.5; odM += dM * 0.5;
    vec3 tr = exp(-(TAU_R + TAU_O * 0.5) * odR - TAU_M * 1.1 * odM);
    vec3 s = sunTransmittance(r, dot(q, uSun) / r);
    scatter += tr * s * (TAU_R * phR * dR + TAU_M * phM * dM);
    odR += dR * 0.5; odM += dM * 0.5;
  }
  scatter *= 1.0 + 2.4 * exp(-(1.0 - cosT) * 55.0);             // forward glare round a rising sun
  vec3 Tv = exp(-(TAU_R + TAU_O * 0.5) * odR - TAU_M * 1.1 * odM);
  // slightly thinner veil over the disc than at the limb keeps continents vivid
  float veil = mix(1.0, 0.52, smoothstep(1.0, 0.80, d));
  color = color * mix(vec3(1.0), Tv, veil) + scatter * SUN * PI * veil;

  // airglow: the faint green line the ISS crew sees above the night limb
  float glowBand = exp(-abs(d - 1.0125) / 0.0013) + 0.35 * exp(-abs(d - 1.006) / 0.005);
  color += vec3(0.005, 0.011, 0.008) * glowBand * smoothstep(0.12, -0.25, dot(p, uSun)) * (1.0 - cover);

  float alpha = max(bodyAlpha, 1.0 - dot(Tv, vec3(0.3333)));
  vec3 mapped = toSRGB(filmic(color * uExposure));
  mapped += (hash12(gl_FragCoord.xy + 17.3) - 0.5) / 255.0;
  outColor = vec4(max(mapped, 0.0) * 1.0, alpha);
}`;

// The sky is seen through a wider virtual lens than the Earth: at a true 30 degrees the
// Milky Way would be a featureless smear.
export const SKY_LENS = '2.3';

export const SKY_FRAG = /* glsl */ `
#define SKY_LENS ${SKY_LENS}
precision highp float;
in vec2 vNdc;
out vec4 outColor;
uniform vec3 uRight, uUp, uFwd;
uniform mat3 uToSky;
uniform sampler2D tMilky;
uniform float uFade, uSky;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 s = uToSky * normalize(uFwd + (vNdc.x * uRight + vNdc.y * uUp) * SKY_LENS);
  vec2 uv = vec2(atan(s.z, s.x) / 6.2831853 + 0.5, 0.5 - asin(clamp(s.y, -1.0, 1.0)) / 3.14159265);
  vec3 m = textureLod(tMilky, uv, 0.0).rgb;      // stored with gamma 2.2
  m = pow(max(m - 0.13, 0.0) * 1.15, vec3(1.5)) * vec3(0.82, 0.90, 1.08) * 0.50 * uSky;
  vec3 ink = vec3(0.0100, 0.0155, 0.0300);
  outColor = vec4((ink + m) * uFade + (hash12(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;

export const STAR_VERT = /* glsl */ `
#define SKY_LENS ${SKY_LENS}
precision highp float;
in vec3 position;
in vec4 color;      // rgb tint, a = log flux 0..1
uniform mat4 uViewProj;
uniform mat3 uFromSky;
uniform float uDpr;
out vec3 vCol;
out float vSoft;
void main() {
  vec4 c = uViewProj * vec4(uFromSky * position, 0.0);
  float flux = exp2(color.a * 16.0);
  float size = 1.15 + 0.62 * pow(flux, 0.36);
  float px = size * uDpr;
  vSoft = size;
  vCol = mix(vec3(1.0), color.rgb, 0.65) * clamp(0.22 + 0.19 * pow(flux, 0.62), 0.0, 1.4);
  gl_PointSize = max(px, 1.6);
  gl_Position = vec4(c.xy, 0.0, c.w * SKY_LENS);
}`;

export const STAR_FRAG = /* glsl */ `
precision highp float;
in vec3 vCol;
in float vSoft;
out vec4 outColor;
uniform float uFade;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = exp(-r * r * 4.5) * smoothstep(1.0, 0.7, r);
  outColor = vec4(vCol * a * uFade, 0.0);
}`;

// The Moon: an airless, ray-traced ball. Lommel-Seeliger reflection keeps the full disc flat, as
// the real one is; slopes measured by LRO's laser altimeter carve the terminator.
export const MOON_VERT = /* glsl */ `
precision highp float;
in vec3 position;
uniform vec4 uBox;                      // centre, half size, ndc
out vec2 vNdc;
void main() { vNdc = uBox.xy + position.xy * uBox.zw; gl_Position = vec4(vNdc, 0.0, 1.0); }`;

export const MOON_FRAG = /* glsl */ `
precision highp float;
in vec2 vNdc;
out vec4 outColor;
uniform vec3 uRight, uUp, uFwd, uSun, uCentre, uSite;
uniform vec2 uShift;
uniform mat3 uToMoon;                   // rows: lon 0, north, east
uniform float uPixel, uDpr, uFade, uTime, uSiteMix;
uniform vec3 uEmber;                    // light, hot, seen
uniform vec3 uSiteMap;                  // lon, lat, span
uniform sampler2D tMoon, tMoonRelief, tSite, tSiteRelief;
const float PI = 3.14159265;
${TONEMAP}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 slopes(sampler2D t, vec2 uv) {     // two halves: east | north
  float x = clamp(uv.x, 0.004, 0.996) * 0.5;
  return vec2(texture(t, vec2(x, uv.y)).r, texture(t, vec2(x + 0.5, uv.y)).r) - 0.5;
}
void main() {
  vec3 rd = normalize(uFwd + (vNdc.x - uShift.x) * uRight + (vNdc.y - uShift.y) * uUp);
  float b = dot(uCentre, rd);
  vec3 pc = b * rd - uCentre;           // closest approach, from the centre
  float d = length(pc);
  float cover = b > 0.0 ? clamp(0.5 + (1.0 - d) / (uPixel * b), 0.0, 1.0) : 0.0;
  vec3 n = normalize(pc - rd * sqrt(max(1.0 - d * d, 0.0)));
  vec3 m = uToMoon * n;
  float lon = atan(m.z, max(m.x, 1e-4)), lat = asin(clamp(m.y, -1.0, 1.0));
  vec2 uv = vec2(lon / PI + 0.5, 0.5 - lat / PI);
  vec3 albedo = texture(tMoon, uv).rgb;
  vec2 slope = slopes(tMoonRelief, uv);
  vec2 q = vec2(lon - uSiteMap.x, uSiteMap.y - lat) / uSiteMap.z;
  vec3 a2 = texture(tSite, q + 0.5).rgb;
  vec2 s2 = slopes(tSiteRelief, q + 0.5);
  float near = smoothstep(0.5, 0.40, max(abs(q.x), abs(q.y))) * uSiteMix;
  albedo = mix(albedo, a2, near); slope = mix(slope, s2, near);
  albedo = pow(albedo, vec3(2.4));

  vec3 north3 = vec3(uToMoon[0].y, uToMoon[1].y, uToMoon[2].y);
  vec3 east = normalize(cross(north3, n)), north = cross(n, east);
  vec3 nn = normalize(n - (east * slope.x + north * slope.y) * 1.7);
  float mu0 = max(dot(nn, uSun), 0.0) * smoothstep(-0.035, 0.03, dot(n, uSun));
  float mu = max(dot(nn, -rd), 0.06);
  float lit = 2.0 * mu0 / (mu0 + mu);
  vec3 col = albedo * (vec3(1.0, 0.975, 0.94) * min(lit, 1.5) * 0.98 + vec3(0.0035, 0.0050, 0.0075));   // sun, earthshine
  vec3 mapped = toSRGB(filmic(col));
  mapped += (hash12(gl_FragCoord.xy + 9.1) - 0.5) / 255.0;
  vec4 o = vec4(max(mapped, 0.0) * uFade, 1.0) * cover;

  // the ember in the valley
  if (uEmber.x > 0.0) {
    float r = length(rd - normalize(uSite)) / (uPixel * uDpr);     // css px
    float hot = uEmber.y, seen = uEmber.z;
    float breath = 0.80 + 0.20 * sin(uTime * 0.9);
    float core = smoothstep(1.5 + 1.6 * hot, 0.4, r);
    float bloom = exp(-r * r / (3.0 + 22.0 * hot));
    float halo = exp(-r / (1.6 + 3.6 * hot)) * smoothstep(24.0, 9.0, r);
    vec3 glow = mix(vec3(1.0, 0.70, 0.34), vec3(0.72, 0.84, 1.0), seen);
    float a = clamp(core + bloom * 0.7 + halo * 0.4, 0.0, 1.0) * uEmber.x * breath;
    vec3 c = (vec3(1.0, 0.96, 0.88) * core + glow * (bloom * 0.8 + halo * 0.5)) * uEmber.x * breath;
    o = vec4(c + o.rgb * (1.0 - a), max(o.a, a * 0.8));
  }
  outColor = o;
}`;

// Places. Premultiplied output: alpha gently dims what lies beneath the halo so a warm
// light still reads as a light on top of bright desert or cloud.
export const PLACE_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aState;     // phase, highlight 0..1, birth 0..1, visited 0..1
uniform mat4 uViewProj;
uniform mat3 uFromEarth;
uniform vec3 uCam;
uniform float uTime, uDpr, uScale, uFade, uFocusAny;
out float vLight, vHot, vSize, vSeen;
void main() {
  vec3 w = uFromEarth * position;
  vec3 v = normalize(uCam - w);
  float facing = dot(normalize(w), v);
  // an ember, not a blinker: two incommensurate slow waves
  float ph = aState.x * 6.2831853;
  float breath = 0.5 + 0.32 * sin(uTime * (0.62 + 0.25 * fract(aState.x * 7.31)) + ph) + 0.18 * sin(uTime * 1.71 + ph * 2.7);
  float hot = aState.y;
  float vis = smoothstep(0.03, 0.26, facing) * aState.z * uFade;
  vHot = hot; vSeen = aState.w * (1.0 - hot);
  vLight = vis * mix(0.62 + 0.38 * breath * (1.0 - vSeen), 1.12, hot) * mix(1.0, 0.70, uFocusAny * (1.0 - hot));
  float size = uScale * (22.0 + 4.0 * breath + 24.0 * hot) * mix(0.74, 1.0, facing) * (1.7 - 0.7 * aState.z);
  vSize = size;
  gl_PointSize = size * uDpr;
  gl_Position = vis <= 0.001 ? vec4(2.0, 2.0, 2.0, 1.0) : uViewProj * vec4(w, 1.0);
  gl_Position.z = 0.0;
}`;

export const PLACE_FRAG = /* glsl */ `
precision highp float;
in float vLight, vHot, vSize, vSeen;
out vec4 outColor;
void main() {
  float r = length(gl_PointCoord - 0.5) * vSize;      // css px from centre
  float edge = smoothstep(vSize * 0.5, vSize * 0.2, r);
  float core = smoothstep(2.25 + vHot * 1.3, 0.75, r) * mix(1.0, 0.86, vSeen);
  float bloom = exp(-r * r / (11.0 + 20.0 * vHot));
  float halo = exp(-r / (3.6 + 3.0 * vHot)) * edge;
  vec3 warm = mix(vec3(1.0, 0.66, 0.30), vec3(0.62, 0.78, 1.0), vSeen);
  vec3 col = vec3(1.0, 0.98, 0.93) * core + mix(vec3(1.0, 0.77, 0.44), vec3(0.78, 0.88, 1.0), vSeen) * bloom * mix(0.85, 0.40, vSeen)
           + warm * halo * mix(0.60, 0.22, vSeen);
  float a = clamp(core + bloom * mix(0.80, 0.55, vSeen) + halo * 0.60, 0.0, 1.0);
  // been there: the ember has cooled to starlight inside a hair-thin ring
  float ring = exp(-pow((r - 6.2) / 0.62, 2.0)) * vSeen;
  col += vec3(0.86, 0.92, 1.0) * ring * 0.62;
  a = max(a, ring * 0.45);
  outColor = vec4(col, a) * vLight;
}`;

// Beacon for the focused place: a hair-thin pillar of light and one expanding ring.
export const BEACON_VERT = /* glsl */ `
precision highp float;
in vec3 position;   // xy in quad space, z: 0 = ring, 1 = pillar
uniform mat4 uViewProj;
uniform vec3 uPos, uEastW, uNorthW, uCam;
uniform float uRing, uHeight, uPxWorld;
out vec2 vQ;
flat out float vKind;
void main() {
  vKind = position.z;
  vec3 n = normalize(uPos);
  vec3 w;
  if (position.z < 0.5) {
    vQ = position.xy;
    w = n * 1.0015 + (uEastW * position.x + uNorthW * position.y) * uRing;
  } else {
    float along = position.y * 0.5 + 0.5;
    vQ = vec2(position.x, along);
    vec3 base = n * (1.0 + along * uHeight);
    vec3 side = normalize(cross(n, uCam - base));
    w = base + side * position.x * uPxWorld * 7.0;
  }
  gl_Position = uViewProj * vec4(w, 1.0);
  gl_Position.z = 0.0;
}`;

export const BEACON_FRAG = /* glsl */ `
precision highp float;
in vec2 vQ;
flat in float vKind;
out vec4 outColor;
uniform float uAlpha, uTime, uPulse;
void main() {
  if (vKind < 0.5) {
    float r = length(vQ);
    float aa = fwidth(r) * 1.2;
    float sum = 0.0;
    for (int i = 0; i < 2; i++) {
      float ph = fract(uPulse + float(i) * 0.5);
      float rad = mix(0.10, 0.92, 1.0 - (1.0 - ph) * (1.0 - ph));
      float w = max(aa, 0.022);
      float line = exp(-pow((r - rad) / w, 2.0));
      float wake = smoothstep(rad - 0.35, rad, r) * step(r, rad) * 0.10;
      sum += (line * 0.70 + wake * 1.4) * (1.0 - ph) * (1.0 - ph) * smoothstep(0.0, 0.12, ph);
    }
    outColor = vec4(vec3(1.0, 0.86, 0.62) * sum, sum * 0.35) * uAlpha;
  } else {
    float x = abs(vQ.x);
    float fall = pow(1.0 - vQ.y, 1.7) * smoothstep(0.0, 0.03, vQ.y);
    float line = exp(-x * x * 90.0);
    float glow = exp(-x * 5.0) * smoothstep(1.0, 0.5, x) * 0.30;
    float s = (line + glow) * fall;
    outColor = vec4(mix(vec3(1.0, 0.76, 0.44), vec3(1.0, 0.97, 0.90), line) * s, s * 0.4) * uAlpha;
  }
}`;

// The hand-off: we are under the cloud base, the ground is rushing up, and daylight blooms
// from the centre until the frame is the bright haze the panorama opens from.
export const VEIL_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vNdc;
out vec4 outColor;
uniform sampler2D tNoise;
uniform float uCover, uFall, uAspect, uPlain, uInk;
void main() {
  if (uInk > 0.5) { outColor = vec4(vec3(4.0, 7.0, 13.0) / 255.0 * uCover, uCover); return; }   // #04070d: airless arrival
  vec2 q = vNdc * vec2(max(uAspect, 1.0), 1.0 / min(uAspect, 1.0)) * 0.5;
  float rr = length(q);
  float ph = fract(uFall), a0 = 1.0 - abs(2.0 * ph - 1.0);
  float n = texture(tNoise, q * exp2(-1.5 * ph) * 0.7).r * a0
          + texture(tNoise, q * exp2(-1.5 * fract(ph + 0.5)) * 0.7 + 0.37).r * (1.0 - a0);
  float a = smoothstep(0.0, 1.0, uCover * 1.9 - rr * 0.35 - n * 0.55 * (1.0 - uCover));
  a = mix(a, 1.0, smoothstep(0.75, 1.0, uCover));
  a = mix(a, uCover, uPlain);
  // the panorama's own haze, term for term, so the cross-fade has nothing to show
  float d = length(vNdc * vec2(1.0, 0.9) + vec2(0.0, 0.1)) / 1.38;
  vec3 haze = d < 0.55 ? mix(vec3(1.0), vec3(0.933, 0.957, 0.984), d / 0.55)
    : mix(vec3(0.933, 0.957, 0.984), vec3(0.812, 0.863, 0.925), clamp((d - 0.55) / 0.45, 0.0, 1.0));
  haze -= vec3(0.03, 0.018, 0.008) * (1.0 - n) * (1.0 - a);
  outColor = vec4(haze * a, a);
}`;

// The sun as a lens sees it: disc, veiling glare and faint diffraction, screen-blended.
export const SUN_FRAG = /* glsl */ `
precision highp float;
in vec2 vNdc;
out vec4 outColor;
uniform vec2 uSunNdc;
uniform float uAspect, uGlare, uDisc;
uniform vec3 uTint;
void main() {
  vec2 q = (vNdc - uSunNdc) * vec2(uAspect, 1.0);
  float r = length(q);
  float ang = atan(q.y, q.x);
  float disc = smoothstep(0.026, 0.018, r) * uDisc;
  float inner = 0.0030 / (r * r + 0.0024);
  float glow = exp(-r * 9.0) * 0.75 + exp(-r * 2.1) * 0.16;
  float spike = pow(abs(cos(ang * 3.0 + 0.35)), 420.0) * exp(-r * 9.0) * 0.30;
  vec3 c = vec3(disc) + mix(uTint, vec3(1.0), 0.55) * min(inner, 1.2) + uTint * (glow + spike);
  c *= uGlare;
  outColor = vec4(1.0 - exp(-c * 1.35), 1.0);
}`;

// Great-circle thread from the previous place to the focused one.
export const ARC_VERT = /* glsl */ `
precision highp float;
in vec2 position;          // x: 0..1 along, y: -1 / +1 side
uniform mat4 uViewProj;
uniform mat3 uFromEarth;
uniform vec3 uCam, uA, uB; // earth-fixed unit vectors
uniform float uAngle, uLift, uPxWorld;
out vec2 vQ;
out float vFacing;
vec3 at(float t) {
  vec3 p = (uA * sin((1.0 - t) * uAngle) + uB * sin(t * uAngle)) / sin(uAngle);
  return uFromEarth * (normalize(p) * (1.002 + uLift * 4.0 * t * (1.0 - t)));
}
void main() {
  float t = position.x;
  vec3 p = at(t), dir = at(min(t + 0.01, 1.0)) - at(max(t - 0.01, 0.0));
  vec3 v = uCam - p;
  vec3 side = normalize(cross(dir, v));
  vQ = position;
  // hidden once the ray to it passes through the planet
  float along = dot(p, normalize(v));
  float miss = length(p - normalize(v) * along);
  vFacing = along > 0.0 ? 1.0 : smoothstep(0.995, 1.01, miss);
  gl_Position = uViewProj * vec4(p + side * position.y * uPxWorld * 2.6, 1.0);
  gl_Position.z = 0.0;
}`;

export const ARC_FRAG = /* glsl */ `
precision highp float;
in vec2 vQ;
in float vFacing;
out vec4 outColor;
uniform float uHead, uAlpha;
void main() {
  float line = exp(-vQ.y * vQ.y * 5.0);
  float drawn = smoothstep(uHead, uHead - 0.02, vQ.x);
  float tail = mix(0.16, 1.0, smoothstep(uHead - 0.55, uHead, vQ.x));
  float spark = exp(-pow((vQ.x - uHead) * 42.0, 2.0)) * step(uHead, 0.995);
  float a = (line * drawn * tail * 0.62 + line * spark) * vFacing * uAlpha;
  outColor = vec4(vec3(1.0, 0.84, 0.60) * a, a * 0.35);
}`;
