// Projection: the sphere is viewed from a point D behind its centre. D = 1 is stereographic
// ("little planet"), D = 0 is ordinary perspective, and everything between is a smooth blend,
// so the intro can slide from one to the other without a cut.

export const VIEW_VS = `#version 300 es
precision highp float;
uniform vec2 uAspect;            // half-size of the viewport, in units of half its height
uniform sampler2D uGlow;
out vec2 vP;
out vec2 vN;
flat out float vGlowGain;
void main() {
  vec2 q = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  vN = q;
  vP = q * uAspect;
  // Scenes with large bright areas (snow, overcast) need far less glow than a lone sun.
  float mean = dot(textureLod(uGlow, vec2(.5), 12.).rgb, vec3(.2126, .7152, .0722));
  vGlowGain = 1. / (1. + 14. * mean);
  gl_Position = vec4(q, 0., 1.);
}`;

export const VIEW_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vP;
in vec2 vN;
flat in float vGlowGain;
uniform mat3 uView;
uniform float uScale;            // tangent-plane half-height at the current zoom
uniform float uD;
uniform sampler2D uTexA, uTexB, uGlow;
uniform float uMix;              // A -> B
uniform float uHeightA, uHeightB;
uniform float uAniso;
uniform float uExposure;
uniform float uGlowAmt;
uniform float uSharp;
uniform float uHaze, uHazeZoom, uHazeDark; // uHazeDark 1: no air, so the picture comes out of night ink #04070d, the shell's veil
uniform float uSeed, uGrain, uShiftB; // uShiftB: B is another place during a hop, turned to meet A
uniform vec2 uAspect;
out vec4 outColor;

const float PI = 3.14159265;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0., a = .5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= .5; }
  return s / .9375;
}
vec3 toSRGB(vec3 c) {
  c = clamp(c, 0., 1.);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
}
vec3 samplePano(sampler2D tex, vec2 uv, vec2 dx, vec2 dy, float pix, float height) {
  vec3 c = textureGrad(tex, uv, dx, dy).rgb;
  // One-tap unsharp mask against the next mip: restores bite lost to resampling.
  float lod = max(log2(pix / PI * height), 0.) + 1.2;
  vec3 soft = textureLod(tex, uv, lod).rgb;
  vec3 s = c + (c - soft) * uSharp;
  return clamp(s, c * .6, c * 1.5 + .004);
}

void main() {
  float k2 = dot(vP, vP) * uScale * uScale;
  float t = (uD + sqrt(max(0., 1. + k2 * (1. - uD * uD)))) / (1. + k2);
  vec3 dir = uView * vec3(vP * uScale * t, uD - t);

  // Analytic UV gradients from the (smooth) direction: no seam at +-180 deg, no spike at the poles.
  vec3 gx = dFdx(dir), gy = dFdy(dir);
  float pix = max(length(gx), length(gy));
  float flat2 = max(dir.x * dir.x + dir.z * dir.z, 1e-9);
  vec2 uv = vec2(atan(dir.x, -dir.z) / (2. * PI), .5 - asin(clamp(dir.y, -1., 1.)) / PI);
  float cosLat = sqrt(flat2);
  vec2 dx = vec2((dir.x * gx.z - dir.z * gx.x) / flat2 / (2. * PI), -gx.y / cosLat / PI);
  vec2 dy = vec2((dir.x * gy.z - dir.z * gy.x) / flat2 / (2. * PI), -gy.y / cosLat / PI);
  // Near a pole the image is hugely oversampled in u: keep the footprint inside what the
  // anisotropic filter can cover, otherwise the pole turns into a blurry disc.
  float lim = uAniso * .5 * pix / PI;
  dx = vec2(clamp(dx.x, -lim, lim), clamp(dx.y, -pix, pix));
  dy = vec2(clamp(dy.x, -lim, lim), clamp(dy.y, -pix, pix));

  vec3 col = uMix < 1. ? samplePano(uTexA, uv, dx, dy, pix, uHeightA) : vec3(0.);
  if (uMix > 0.) col = mix(col, samplePano(uTexB, uv + vec2(uShiftB, 0.), dx, dy, pix, uHeightB), uMix);

  vec3 glow = textureLod(uGlow, uv, 0.).rgb;
  glow *= glow * vGlowGain * uGlowAmt;
  col = (col + glow * (1. - .6 * col)) * uExposure;

  float r = length(vN * vec2(.72, .8));
  col *= 1. - .34 * uGrain * smoothstep(.45, 1.5, r);
  vec3 c = toSRGB(col);

  // Film grain: strongest in the mid-shadows; also dithers away sky banding.
  float g = hash(gl_FragCoord.xy + uSeed) + hash(gl_FragCoord.yx + uSeed * 1.7 + 41.) - 1.;
  float luma = dot(c, vec3(.299, .587, .114));
  c += g * uGrain * mix(.016, .007, smoothstep(.15, .9, luma));

  if (uHaze > 0.) {
    float d = length(vN * vec2(1., .9) + vec2(0., .1)) / 1.38;
    vec3 white = d < .55 ? mix(vec3(1.), vec3(.933, .957, .984), d / .55)
                         : mix(vec3(.933, .957, .984), vec3(.812, .863, .925), clamp((d - .55) / .45, 0., 1.));
    vec2 q = vP * uHazeZoom;
    float n = fbm(q * 1.7 + fbm(q * 1.1 + 3.) * 1.4);
    float edge = clamp(length(vP) / length(uAspect), 0., 1.);
    float cloud = clamp(n * .75 + (1. - edge) * .25, 0., 1.);
    float a = smoothstep(0., 1., uHaze * 2. - cloud);
    white -= vec3(.10, .07, .04) * (1. - n) * (1. - a);
    c = mix(c, mix(white, vec3(.0157, .0275, .051), uHazeDark), mix(a, smoothstep(0., 1., uHaze), uHazeDark));
  }
  outColor = vec4(c, 1.);
}`;

// Highlight glow map: bright pass, then a two-pass blur that is roughly uniform on the sphere.
export const GLOW_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uStep;              // (0,0) = bright pass
in vec2 vN;
out vec4 outColor;
void main() {
  vec2 uv = vN * .5 + .5;
  if (uStep == vec2(0.)) {
    vec3 c = textureLod(uSrc, uv, 1.5).rgb;
    float l = max(c.r, max(c.g, c.b));
    outColor = vec4(sqrt(c * smoothstep(.55, .98, l)), 1.);
    return;
  }
  float stretch = uStep.x > 0. ? 1. / max(sin(uv.y * 3.14159265), .06) : 1.;
  vec3 s = vec3(0.); float w = 0.;
  for (int i = -20; i <= 20; i++) {
    float x = float(i) / 20.;
    float g = exp(-x * x * 40.) + .28 * exp(-x * x * 5.);
    vec3 c = textureLod(uSrc, uv + uStep * x * stretch, 0.).rgb;
    s += c * c * g; w += g;
  }
  outColor = vec4(sqrt(s / w), 1.);
}`;
