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
uniform float uPixel;                   // world size of one pixel at distance 1
uniform vec3 uSun;
uniform mat3 uToEarth;                  // world -> earth-fixed
uniform sampler2D tDay, tNight, tClouds, tRelief, tNoise;
uniform float uDrift, uDetail, uExposure, uDeck, uTime;
uniform vec3 uPlaceE, uPlaceEast, uPlaceNorth; // earth-fixed frame of the dive target

const float PI = 3.14159265;
const float ATM = 1.026;
const float HR = 0.0042;
const float HM = 0.0014;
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

// Procedural cloud sea around the dive target; crisp at any altitude. Returns raw height.
float deckHeight(vec2 q) {
  return texture(tNoise, q * 1.7 + 0.13).r * 0.40
       + texture(tNoise, q * 5.3 + 0.41).r * 0.27
       + texture(tNoise, q * 17.0 + 0.77).r * 0.19
       + texture(tNoise, q * 61.0 + 0.29).r * 0.14;
}

void main() {
  vec3 rd = normalize(uFwd + vNdc.x * uRight + vNdc.y * uUp);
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
    // self-shadowing: denser cloud towards the sun darkens this texel
    float toSun = textureGrad(tClouds, uvC + sunUv * 0.011, gx, gy).r;
    float relief = clamp(1.0 + (textureGrad(tClouds, uvC, gx, gy).r - toSun) * 1.35, 0.34, 1.6);
    float cAlpha = curve(dens) * 0.97;

    if (uDeck > 0.0) {
      vec2 q = vec2(dot(eC, uPlaceEast), dot(eC, uPlaceNorth));
      float near = smoothstep(0.55, 0.05, length(q)) * step(0.0, dot(eC, uPlaceE)) * min(uDeck * 1.6, 1.0);
      if (near > 0.0) {
        vec2 sq = vec2(dot(sunE, uPlaceEast), dot(sunE, uPlaceNorth));
        float k = deckHeight(q);
        float k2 = deckHeight(q + sq * 0.007);
        float lo = mix(0.70, 0.18, uDeck);
        float a = smoothstep(lo, lo + 0.13, k) * near;
        // billows: lit flanks facing the sun, blue-grey hollows between them
        relief = mix(relief, mix(0.46, 1.36, smoothstep(-0.42, 0.40, (k - k2) * 4.2 + (k - 0.5) * 1.5)), a);
        cAlpha = max(cAlpha, a);
      }
    }

    float muC = dot(pC, uSun);
    vec3 TsC = sunTransmittance(CLOUD_R, muC);
    float wrap = max(muC, 0.0) * 0.78 + 0.22 * smoothstep(-0.06, 0.16, muC);
    vec3 cloudCol = vec3(0.90, 0.905, 0.92) * (TsC * SUN * wrap * relief * 0.62 + skyLight * 1.9 + duskLight * 1.7 + moon * 3.4);

    // ---- surface
    if (cover > 0.0) {
      vec3 day = textureGrad(tDay, uv, gx, gy).rgb;
      vec3 rel = textureGrad(tRelief, uv, gx, gy).rgb;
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
      float shadow = 1.0 - 0.68 * curve(sh);

      vec3 light = Ts * SUN * mu * shadow + skyLight + duskLight + moon;
      vec3 col = day * light;

      // ocean: wind-roughened glint
      if (water > 0.0 && mu0 > -0.05) {
        vec3 v = -rd;
        vec3 h = normalize(v + uSun);
        float nh = max(dot(p, h), 0.0);
        float wind = texture(tNoise, uv * vec2(9.0, 4.5) + uTime * 0.0004).r;
        float rough = mix(0.050, 0.105, wind);
        float k = nh * nh * (rough - 1.0) + 1.0;
        float D = rough / (PI * k * k);
        float F = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
        float glint = D * F * 0.25 / max(dot(p, v), 0.12) * PI * max(mu0, 0.0);
        col += Ts * SUN * min(glint, 1.6) * shadow * water * vec3(1.0, 0.95, 0.86);
      }

      // city lights live only past the terminator
      float night = smoothstep(0.05, -0.11, mu0) * (1.0 - min(uDeck * 2.0, 1.0));
      if (night > 0.0) {
        float n = textureGrad(tNight, uv, gx * 0.8, gy * 0.8).r;
        vec3 tint = mix(vec3(1.0, 0.50, 0.17), vec3(1.0, 0.83, 0.58), smoothstep(0.15, 0.9, n));
        col += tint * (n * 0.9 + n * n * 3.2) * night;
      }
      color = col * cover;
      bodyAlpha = cover;
    }

    float ca = cAlpha * cloudCover;
    color = mix(color, cloudCol, ca);
    bodyAlpha = mix(bodyAlpha, 1.0, ca);
  }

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
  vec3 Tv = exp(-(TAU_R + TAU_O * 0.5) * odR - TAU_M * 1.1 * odM);
  // slightly thinner veil over the disc than at the limb keeps continents vivid
  float veil = mix(1.0, 0.52, smoothstep(1.0, 0.80, d));
  color = color * mix(vec3(1.0), Tv, veil) + scatter * SUN * PI * veil;

  // airglow: the faint green line the ISS crew sees above the night limb
  float glowBand = exp(-abs(d - 1.0155) / 0.0017) + 0.35 * exp(-abs(d - 1.008) / 0.006);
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

// Places. Premultiplied output: alpha gently dims what lies beneath the halo so a warm
// light still reads as a light on top of bright desert or cloud.
export const PLACE_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec3 aState;     // phase, highlight 0..1, birth 0..1
uniform mat4 uViewProj;
uniform mat3 uFromEarth;
uniform vec3 uCam;
uniform float uTime, uDpr, uScale, uFade, uFocusAny;
out float vLight;
out float vHot;
out float vSize;
void main() {
  vec3 w = uFromEarth * position;
  vec3 v = normalize(uCam - w);
  float facing = dot(normalize(w), v);
  float breath = 0.5 + 0.5 * sin(uTime * (1.05 + 0.35 * fract(aState.x * 7.31)) + aState.x * 6.2831853);
  breath = breath * breath * (3.0 - 2.0 * breath);
  float hot = aState.y;
  float vis = smoothstep(0.02, 0.24, facing) * aState.z * uFade;
  vHot = hot;
  vLight = vis * mix(0.66 + 0.34 * breath, 1.12, hot) * mix(1.0, 0.72, uFocusAny * (1.0 - hot));
  float size = uScale * (27.0 + 7.0 * breath + 21.0 * hot) * mix(0.72, 1.0, facing) * (1.6 - 0.6 * aState.z);
  vSize = size;
  gl_PointSize = size * uDpr;
  gl_Position = vis <= 0.001 ? vec4(2.0, 2.0, 2.0, 1.0) : uViewProj * vec4(w, 1.0);
  gl_Position.z = 0.0;
}`;

export const PLACE_FRAG = /* glsl */ `
precision highp float;
in float vLight;
in float vHot;
in float vSize;
out vec4 outColor;
void main() {
  float r = length(gl_PointCoord - 0.5) * vSize;      // css px from centre
  float edge = smoothstep(vSize * 0.5, vSize * 0.22, r);
  float core = smoothstep(3.0 + vHot * 0.8, 1.3, r);
  float bloom = exp(-r * r / (22.0 + 12.0 * vHot));
  float halo = exp(-r / (4.4 + 2.2 * vHot)) * edge;
  vec3 warm = vec3(1.0, 0.71, 0.36);
  vec3 col = vec3(1.0, 0.985, 0.94) * core + vec3(1.0, 0.80, 0.48) * bloom * 0.85 + warm * halo * 0.62;
  float a = clamp(core + bloom * 0.80 + halo * 0.62, 0.0, 1.0);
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

// The white-out. Three noise layers zoom towards the lens forever (each fades in small,
// rushes past, fades out), so the last second reads as falling through real cloud.
export const VEIL_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vNdc;
out vec4 outColor;
uniform sampler2D tNoise;
uniform float uCover;      // 0..1
uniform float uFall;       // log-zoom travelled
uniform float uAspect;
uniform float uPlain;      // 1 = reduced motion: flat fade
void main() {
  vec2 q = vNdc * vec2(max(uAspect, 1.0), 1.0 / min(uAspect, 1.0)) * 0.5;
  float rr = length(q);
  float n = 0.0, w = 0.0, n2 = 0.0;
  for (int i = 0; i < 4; i++) {
    float ph = fract(uFall + float(i) * 0.25);
    float cyc = floor(uFall + float(i) * 0.25);
    float s = exp2(1.6 - ph * 4.4);
    float a = sin(ph * 3.14159265); a *= a;
    vec2 o = vec2(float(i) * 0.37 + cyc * 0.61, float(i) * 0.71 + cyc * 0.23);
    vec2 uv = q * s + o;
    n += a * (texture(tNoise, uv * 0.6).r * 0.65 + texture(tNoise, uv * 1.9).r * 0.35);
    n2 += a * texture(tNoise, uv * 0.6 + vec2(0.02, 0.035) * s).r;
    w += a;
  }
  n /= w; n2 /= w;
  float edge = mix(1.05, -0.35, uCover);
  float a = smoothstep(edge - 0.02, edge + 0.36, n + (0.12 - rr * 0.16) * (1.0 - uCover));
  a = mix(a, 1.0, smoothstep(0.80, 1.0, uCover));
  a = mix(a, uCover, uPlain);
  float settle = smoothstep(0.62, 1.0, uCover);
  float lit = clamp(0.90 + (n - n2) * 1.5 + (n - 0.5) * 0.42, 0.0, 1.0);
  vec3 cloud = mix(vec3(0.60, 0.70, 0.83), vec3(1.0, 0.995, 0.98), lit);
  vec3 haze = mix(vec3(0.985, 0.985, 0.98), vec3(0.905, 0.935, 0.970), smoothstep(0.1, 1.1, rr));
  vec3 c = mix(cloud, haze, max(settle * 0.86, uPlain));
  outColor = vec4(c * a, a);
}`;
