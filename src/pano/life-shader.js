// The living view: the same projection as shaders.js, with only the effects a recipe asks for compiled in.
//
// Two ideas carry most of it.
// 1. Everything is anchored in the world (a direction, a point on the water plane, a point at the photo's depth),
//    never on the screen, so it holds under rotation and zoom.
// 2. Moving photographed texture is split into "what stays" (local mean: the standing shape of the rapid, the glow
//    of the cloud) and "what travels" (detail). Detail is carried by two overlapping phases whose blend preserves
//    contrast, restarted each time from a different spot, so there is neither a pulse nor a repeat to notice.

export const LIFE_HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
precision mediump sampler3D;
`;

export const LIFE_FS = `
in vec2 vP;
in vec2 vN;
flat in float vGlowGain;
uniform mat3 uView;
uniform float uScale, uD;
uniform sampler2D uTexA, uTexB, uGlow, uSeg, uAux, uHintA, uHintB, uWaves;
uniform sampler3D uNoise;
uniform float uMix, uHeightA, uHeightB, uAniso;
uniform float uExposure, uGlowAmt, uSharp, uHaze, uHazeZoom, uSeed, uGrain;
uniform vec2 uAspect;
uniform float uLife, uTime, uEye;                      // uEye: camera height, the unit of the depth map
uniform int uOverlay;            // authoring: 1 water 2 sky 3 vegetation 4 depth 5 lights 6 foam/snow 7 flow 8 marks
uniform vec4 uWind;              // xz towards (unit), speed, gust
uniform vec4 uSun;               // direction, strength
uniform float uSunHold;
out vec4 outColor;

const float PI = 3.14159265;
vec2 gDx, gDy;                   // uv footprint of this pixel
float gPix;                      // its size in radians
float gBlend;                    // tier cross-fade

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec2 hash2(float k) { return fract(sin(vec2(k * 12.9898 + 4.1, k * 78.233 + 1.7)) * 43758.5453); }
vec3 toSRGB(vec3 c) {
  c = clamp(c, 0., 1.);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
}
float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
vec4 noise(vec3 p) { return texture(uNoise, p / 6.) * 2. - 1.; }       // ~1 feature per unit
vec4 noiseL(vec3 p, float lod) { return textureLod(uNoise, p / 6., lod) * 2. - 1.; }

vec2 uvOf(vec3 d) { return vec2(atan(d.x, -d.z) / (2. * PI), .5 - asin(clamp(d.y, -1., 1.)) / PI); }
vec3 dirOf(vec2 uv) { float a = uv.x * 2. * PI, h = (.5 - uv.y) * PI; return vec3(sin(a) * cos(h), sin(h), -cos(a) * cos(h)); }
float lodOf(float rad, float height) { return max(0., log2(rad / PI * height)); }

vec3 photoUV(vec2 uv, float widen) {
  vec2 dx = gDx * widen, dy = gDy * widen;
  vec3 c = textureGrad(uTexA, uv, dx, dy).rgb;
  if (gBlend > 0.) c = mix(c, textureGrad(uTexB, uv, dx, dy).rgb, gBlend);
  return c;
}
/** Local mean over about \`rad\` radians. */
vec3 meanUV(vec2 uv, float rad) {
  vec3 c = textureLod(uTexA, uv, lodOf(max(rad, gPix), uHeightA)).rgb;
  if (gBlend > 0.) c = mix(c, textureLod(uTexB, uv, lodOf(max(rad, gPix), uHeightB)).rgb, gBlend);
  return c;
}
/** The same, without the box pattern of a magnified mip level. */
vec3 meanSoft(vec2 uv, float rad, float cosLat) {
  vec2 o = vec2(rad / (2. * PI) / max(cosLat, .05), rad / PI) * .5;
  return .25 * (meanUV(uv + o * vec2(1., .4), rad) + meanUV(uv + o * vec2(-.4, 1.), rad)
              + meanUV(uv + o * vec2(-1., -.4), rad) + meanUV(uv + o * vec2(.4, -1.), rad));
}
vec3 sharpPhoto(vec2 uv) {
  vec3 c = photoUV(uv, 1.);
  vec3 soft = meanUV(uv, gPix * 2.3);
  return clamp(c + (c - soft) * uSharp, c * .6, c * 1.5 + .004);
}
vec4 seg(vec2 uv) { return textureLod(uSeg, uv, lodOf(gPix, 1024.)); }

#ifdef WATER
uniform vec4 uWaterA;            // height, chop, swell, scale
uniform vec4 uWaterB;            // calm, patches, reflect, glitter
uniform vec4 uWaterC;            // carry, lap, mirror, -
uniform vec2 uWaveDir;
uniform vec4 uScroll[5];         // xy offset (tiles), 1/tile, amplitude
uniform vec4 uRing[3];           // xz (metres), age (s), strength
vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
/** Slope of the surface at P (metres). Mip levels average distant waves away; .z returns the variance that was lost. */
vec3 waveSlope(vec2 P, float foot) {
  vec2 q = vec2(dot(P, uWaveDir), dot(P, vec2(-uWaveDir.y, uWaveDir.x)));
  vec2 s = vec2(0.); float lost = 0.;
  for (int i = 0; i < WAVE_LAYERS; i++) {
    float a = float(i) * 1.7 - .6 * float(i * i);
    a = sin(a) * .55;
    vec4 w = uScroll[i];
    float lod = max(0., log2(foot * w.z * 256.) + .4);
    vec2 t = (textureLod(uWaves, rot(q, a) * w.z - w.xy, lod).rg - .5) * 7.08;
    s += rot(t, -a) * w.w;
    lost += w.w * w.w * smoothstep(.5, 5., lod);
  }
  return vec3(uWaveDir * s.x + vec2(-uWaveDir.y, uWaveDir.x) * s.y, lost);
}
#endif

#ifdef CLOUDS
uniform vec2 uCloudsB;           // brightness of rock, share of the sky that drifts
/** How far inside the sky a point is: 0 at a skyline and in the photo's bright rim along it, 1 about three degrees away. */
float openSky(vec2 uv, float cosLat) {
  vec2 o = vec2(1. / 128. / cosLat, 1. / 64.) * .4;
  float a = textureLod(uSeg, uv + o * vec2(1., .4), 4.5).g + textureLod(uSeg, uv + o * vec2(-.4, 1.), 4.5).g
          + textureLod(uSeg, uv + o * vec2(-1., -.4), 4.5).g + textureLod(uSeg, uv + o * vec2(.4, -1.), 4.5).g;
  return smoothstep(.62, .98, a * .25) * smoothstep(.90, .995, textureLod(uSeg, uv, 3.).g); // second term: a lone branch or mast clears its own soft hole
}
/** The same for cloud below you: 0 where rock is near. */
float openCloud(vec2 uv, float cosLat) {
  float o = 1.;
  for (int i = 0; i < 5; i++) {
    vec2 q = uv + (i == 4 ? vec2(0.) : vec2(i < 2 ? (i == 0 ? 1. : -1.) / (2. * PI) / cosLat : 0., i > 1 ? (i == 2 ? 1. : -1.) / PI : 0.) * .03);
    o *= smoothstep(uCloudsB.x, uCloudsB.x * 2.1, luma(meanUV(q, .02)));
  }
  return o;
}
#endif

#ifdef CARRY2
/** Two overlapping phases. Returns weights; k = cycle numbers, p = progress 0..1. */
void phases(float t, out vec2 p, out vec2 k, out vec2 w) {
  vec2 x = vec2(t, t + .5);
  k = floor(x); p = x - k;
  w = vec2(.5 - .5 * cos(2. * PI * p.x), .5 - .5 * cos(2. * PI * p.y));
}
#endif

#ifdef STREAM
uniform vec4 uStreamA;           // speed, detail, churn, surge
uniform vec4 uStreamB;           // clear, glint, -, -
vec3 stream(vec3 dir, vec3 E, vec3 N, vec2 uv, vec3 still, float mask, float dist, vec2 f, out float white) {
  float sp = length(f);
  vec2 fd = f / max(sp, 1e-4);
  // Real white water changes completely in under a second, so carry each patch only a short way.
  const float T = .85;
  float REACH = clamp(.30 / max(dist, 1.), .013, .06);   // about 30 cm of travel, whatever the distance
  float carry = REACH * (1. - exp(-sp * T / REACH));
  float cosLat = max(.08, length(dir.xz));
  vec2 toUV = vec2(1. / (2. * PI) / cosLat, -1. / PI);
  vec3 at = dir * min(dist, 60.);
  float stagger = noiseL(at * .35, 1.).x * .8;          // gentle: a steep stagger would bend the texture into curls
  vec2 p, k, w;
  phases(uTime / T + stagger, p, k, w);
  w = smoothstep(.12, .88, w);                          // each phase reigns alone most of the time: crisp, not averaged
  const float R = .013;
  vec3 here = meanUV(uv, R);
  float lum = luma(here), sat = (max(here.r, max(here.g, here.b)) - min(here.r, min(here.g, here.b))) / (max(here.r, max(here.g, here.b)) + .02);
  white = max(smoothstep(.16, .5, lum) * (1. - smoothstep(.3, .6, sat)), texture(uAux, uv).b * .9);
  vec3 acc = vec3(0.); float churn = 0., wet = 0., got = 0.;
  for (int i = 0; i < 2; i++) {
    float ki = i == 0 ? k.x : k.y, pi = i == 0 ? p.x : p.y, wi = i == 0 ? w.x : w.y;
    vec2 h = hash2(ki + float(i) * 4096.5) - .5;
    // The restart offset is the same for the whole view: tied to the local direction it would shear the texture.
    vec2 off = fd * carry * (pi - .5) + h * REACH * 1.3;
    vec2 su = uv - off * toUV;
    float ok = smoothstep(.55, .95, seg(su).r);
    acc += (photoUV(su, 1.) - meanUV(su, R)) * wi * ok;
    wet += wi * wi * ok * ok; got += wi * ok;
    // New turbulence each cycle, smeared along the current into streaks.
    vec3 q = at - (E * fd.x + N * fd.y) * carry * (pi - .5) * min(dist, 60.);
    vec3 along = (E * fd.x + N * fd.y) * .035 * min(dist, 60.);
#ifdef LIGHT
    float nz = noise(q * 9. + h.xyx * 40.).x * 1.3;
#else
    float nz = noise(q * 7. + h.xyx * 40.).x + noise((q - along) * 7. + h.xyx * 40.).x + noise((q + along) * 7. + h.xyx * 40.).x;
    nz = nz * .5 + noise(q * 19. + h.yxy * 40.).y * .7;
#endif
    churn += nz * wi;
  }
  float moved = smoothstep(.004, .02, carry);
  float own = 1. - min(got, 1.);
  float norm = mix(1., inversesqrt(max(wet + own * own, .5)), moved);
  churn *= norm * uStreamA.z * moved;
  float pulse = noiseL(at * .7 - (E * fd.x + N * fd.y) * uTime * min(sp * dist, 1.6) * .7, 0.).z
              + .6 * noiseL(at * 1.9 + vec3(0., uTime * .9, 0.), 0.).w;
  acc += (photoUV(uv, 1.) - here) * own; // nothing to borrow in a narrow trickle: keep its own detail
  vec3 run = here + acc * norm * uStreamA.y;
  run *= 1. + (churn * .34 + pulse * uStreamA.w * .3) * (.25 + .75 * white);
  // Clear water: the bed stays, light slides over it and the surface bends it a hair.
  vec2 bend = vec2(churn, pulse) * .0011;
  vec3 bed = photoUV(uv + (seg(uv + bend * toUV * 2.).r > .5 ? bend * toUV : vec2(0.)), 1.);
  bed *= 1. + churn * .16;
  vec3 c = mix(run, bed, uStreamB.x * (1. - smoothstep(.05, .45, white)));
  float spark = smoothstep(.55, 1.5, churn + pulse * .5);
  c += spark * uStreamB.y * (.10 + .30 * white) * meanUV(vec2(uv.x, .28), .5);
  return mix(still, max(c, vec3(0.)), mask);
}
#endif

#ifdef MIST
uniform vec4 uMistA;             // strength, scale, near, far
uniform vec3 uMistCol; uniform vec3 uMistMove;
#endif
#ifdef DRIFT
uniform vec4 uDriftA;            // strength, scale, stretch, distance
uniform vec4 uDriftB;            // ground, speed offset, -, -
uniform vec3 uDriftCol;
float ropes(vec3 x, float foot) {
  vec3 W = vec3(uWind.x, 0., uWind.y);
  float a = dot(x, W);
  vec3 q = x - W * a * (1. - 1. / uDriftA.z) - W * uDriftB.y;
  q /= uDriftA.y;
  float l = max(0., log2(foot / uDriftA.y * 8.));
  float n = noiseL(q * .9 + vec3(0., uTime * .11, 0.), l).x + .6 * noiseL(q * 2.3 + vec3(0., uTime * .23, 0.), l + 1.2).y
          + .35 * noiseL(q * 5.7 + vec3(0., uTime * .4, 0.), l + 2.5).z;
  return n;
}
#endif

#ifdef STARS
uniform vec3 uPole; uniform vec4 uStarsA;   // twinkle, angle turned (-half..half), blend of the restart, angle of the next turn
uniform vec3 uMeteorA, uMeteorB; uniform vec2 uMeteor; // progress, brightness
vec3 spin(vec3 d, vec3 ax, float a) { return d * cos(a) + cross(ax, d) * sin(a) + ax * dot(ax, d) * (1. - cos(a)); }
/** The sky without its stars: the darkest of six small means around a point. A plain mean would hold the star itself, and leave a glow behind when it moves. */
vec3 nightFloor(vec2 uv, float cosLat) {
  vec3 mid = meanUV(uv, .006), lo = mid;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472 + .3;
    vec2 q = uv + vec2(cos(a) / (2. * PI) / cosLat, sin(a) / PI) * .015;
    lo = min(lo, mix(mid, meanUV(q, .006), smoothstep(.92, .995, textureLod(uSeg, q, 2.5).g))); // never the dark of a hill
  }
  return lo;
}
vec3 starSky(vec3 d, float clip, out float pointy) {
  vec2 uv = uvOf(d);
  float ok = smoothstep(.75, .98, seg(uv).g);
  vec3 c = sharpPhoto(uv), m = nightFloor(uv, max(length(d.xz), .05));
  pointy = smoothstep(.015, .14, luma(c - m));
  return ok * (c - m) * clip;
}
#endif
#ifdef AURORA
uniform vec3 uAuroraA;           // ray strength, fold (rad), time
/** The soft light of the sky with its curtains swung sideways and rays running along them. */
vec3 auroraField(vec3 dir, vec2 uv, vec2 toUV, float w, vec3 field) {
  float t = uAuroraA.z, up = clamp(dir.y, 0., 1.);
  vec2 p = normalize(dir.xz + 1e-5);                      // place along the horizon: a curtain is one column at a time
  // Folds: a slow swing, a quicker ripple running along it, and the hem moving a little ahead of the top.
  float fold = noiseL(vec3(p * 2.1 + t * vec2(.013, .017), t * .045), 0.).x
    + .45 * noiseL(vec3(p * 5.3 - t * vec2(.031, .012), t * .09 + 2.), 0.).y
    + .35 * noiseL(vec3(p * 3.1 + t * .02, up * 1.6 - t * .06), 0.).z;
  float lift = noiseL(vec3(p * 2.7 - t * .021, t * .05 + 4.), 0.).w;
  vec2 q = uv - vec2(fold, lift * .3) * uAuroraA.y * w * toUV;
  // Moved as a ratio of two wide means: they hold no single star, so every star keeps its own surroundings (no dark rims).
  float cosLat = max(sqrt(1. - dir.y * dir.y), .05);
  vec3 here = meanSoft(uv, .02, cosLat) + .002, there = meanSoft(q, .02, cosLat) + .002;
  float clear = smoothstep(.8, .99, min(textureLod(uSeg, q, 4.).g, textureLod(uSeg, uv, 4.).g)); // neither mean may hold the station
  vec3 c = field * mix(vec3(1.), clamp(there / here, .4, 2.5), clear);
  // Only light that is aurora takes rays: green and red over blue. The night between the curtains stays as it is.
  float glow = smoothstep(.08, .5, (max(c.r, c.g) - c.b) / max(max(c.r, c.g), 1e-3)) * w;
  float a = t * .010, b = -t * .016;
  vec2 pa = vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a)), pb = vec2(p.x * cos(b) - p.y * sin(b), p.x * sin(b) + p.y * cos(b));
  float rays = noiseL(vec3(pa * 24., t * .11 + up * .5), 0.).x + .6 * noiseL(vec3(pb * 58., t * .19 + up * .8), 0.).y;
  rays = rays > 0. ? rays : rays * .4;                    // aurora adds light; it cannot cast a shadow
  float sheet = noiseL(vec3(p * 1.6 + t * .011, t * .06 + 7.), 0.).z; // whole stretches swell and fade
  return c * max(1. + glow * uAuroraA.x * (rays * .55 * (.4 + .6 * smoothstep(-.5, .5, sheet)) + sheet * .5), .3);
}
#endif
#ifdef CLOUDS
uniform vec4 uCloudsA;           // xz velocity (rad/s overhead), evolve, cycle seconds
#endif
#ifdef SHADE
uniform vec4 uShadeA;            // strength, 1/scale, offset, warmth
#endif
#ifdef LIGHTS
uniform vec2 uLightsA;           // shimmer, drift
uniform vec4 uFacade[8]; uniform vec4 uFacadeB[8];
uniform vec4 uBeacon[8]; uniform vec4 uBeaconCol[8];
#endif
#ifdef FOLIAGE
uniform vec3 uFoliageA;          // sway, flutter, 1/scale
#endif
#ifdef HEAT
uniform vec3 uHeatA;             // strength, band, pitch
#endif
#ifdef CAUSTICS
uniform vec4 uCausticsA;         // strength, 1/tile, speed, reach
uniform float uCausticsTop;      // sine of the pitch it stays below
#endif
#ifdef SURFACE
uniform vec3 uSurfaceA;          // strength, 1/tile, speed
#endif
#ifdef SHAFTS
uniform vec4 uShaftsA; uniform vec3 uShaftsCol; // strength, 1/width, speed, reach
#endif

void main() {
  float k2 = dot(vP, vP) * uScale * uScale;
  float t = (uD + sqrt(max(0., 1. + k2 * (1. - uD * uD)))) / (1. + k2);
  vec3 dir = normalize(uView * vec3(vP * uScale * t, uD - t));
  gBlend = uMix;

  // Analytic UV gradients (see shaders.js): no seam, no spike at the poles.
  vec3 gx = dFdx(dir), gy = dFdy(dir);
  gPix = max(length(gx), length(gy));
  float flat2 = max(dir.x * dir.x + dir.z * dir.z, 1e-9), cosLat = sqrt(flat2);
  vec2 uv = uvOf(dir);
  gDx = vec2((dir.x * gx.z - dir.z * gx.x) / flat2 / (2. * PI), -gx.y / cosLat / PI);
  gDy = vec2((dir.x * gy.z - dir.z * gy.x) / flat2 / (2. * PI), -gy.y / cosLat / PI);
  float lim = uAniso * .5 * gPix / PI;
  gDx = vec2(clamp(gDx.x, -lim, lim), clamp(gDx.y, -gPix, gPix));
  gDy = vec2(clamp(gDy.x, -lim, lim), clamp(gDy.y, -gPix, gPix));

  vec3 E = vec3(-dir.z, 0., dir.x) / max(cosLat, 1e-4);   // towards larger yaw
  vec3 N = cross(E, dir);                                 // up
  if (N.y < 0.) N = -N;
  vec2 toUV = vec2(1. / (2. * PI) / max(cosLat, .05), -1. / PI);

  vec4 M = seg(uv);
  vec4 A = textureLod(uAux, uv, lodOf(gPix, 1024.));
  vec4 H = texture(uHintA, uv);
  vec3 HB = texture(uHintB, uv).rgb; float still = HB.r;
#ifdef SURFACE
  M.g = max(M.g, M.r); M.r = 0.;                          // underwater the open water plays the part of the sky
#endif
  M.rgb *= 1. - still;
  float dist = A.r > .01 ? min(uEye / (A.r * A.r), 1000.) : 1000.; // metres
  float life = uLife;
  vec3 W = vec3(uWind.x, 0., uWind.y);
  float sunNear = 1. - smoothstep(uSunHold * .5, uSunHold, acos(clamp(dot(dir, uSun.xyz), -1., 1.)));
  float open = 0.;                                        // how much of this pixel is moving water

  // ── 1. Where to look in the photograph ──
  vec2 look = vec2(0.);                                   // radians east, north
#ifdef FOLIAGE
  {
    float veg = smoothstep(.35, .9, M.b);
    if (veg > 0.) {
      vec3 at = dir * min(dist, 25.);
      // Gusts roll over the canopy; the leaves answer them.
      float gust = .35 + .65 * smoothstep(-.35, .6, noiseL(at * .16 - W * uTime * (.5 + 1.4 * uWind.z), 0.).x * (.4 + uWind.w));
      float f = uFoliageA.z;
      vec4 a = noiseL(dir * 26. * f + vec3(0., uTime * .55, 0.) - W * uTime * .8, 0.), b = noiseL(dir * 90. * f + vec3(uTime * 1.3, 0., uTime * .9), 0.);
      float near = clamp(6. / (dist + 1.), .25, 1.4);
      look += (a.xy * vec2(1., .45) * .0016 + b.xy * .0007) * uFoliageA.x * gust * near * veg * life;
    }
  }
#endif
#ifdef HEAT
  {
    float band = exp(-pow((asin(dir.y) * 57.3 - uHeatA.z) / uHeatA.y, 2.));
    vec2 h = noise(vec3(dir.x, dir.y * .35 , dir.z) * 150. - vec3(0., uTime * 1.6, 0.)).xy + .6 * noise(dir * 320. - vec3(0., uTime * 2.6, 0.)).zw;
    look += h * vec2(.35, 1.) * .0011 * uHeatA.x * band * smoothstep(8., 40., dist) * life;
  }
#endif

  vec2 luv = uv + look * toUV;
  vec3 col = sharpPhoto(luv);

  // ── 2. Sky ──
#ifdef CLOUDS
  float sky1 = smoothstep(.6, 1., M.g);                   // pixels shared with a branch or a ridge stay put
  float sea = HB.g * (1. - still) * smoothstep(uCloudsB.x, uCloudsB.x * 2.1, luma(meanUV(uv, .012))); // cloud below you, never the rock in it
  sky1 = max(sky1 * uCloudsB.y, sea) * (1. - sunNear) * (1. - smoothstep(0., .6, still)); // sun, moon, flag: the photo stays, the flow fades out around it
  if (sky1 > 0.) {
    float ph = uTime / uCloudsA.w + noiseL(dir * 1.7, 0.).y * .25;
    vec2 p, k, w; phases(ph, p, k, w);
    vec3 V = vec3(uCloudsA.x, 0., uCloudsA.y);
    V = (V - dir * dot(dir, V)) * mix(max(dir.y, .035), max(-dir.y, .1), smoothstep(.02, -.06, dir.y)); // full speed up to whatever is held: braking would squeeze the cloud into rings around it
    vec2 v2 = vec2(dot(V, E), dot(V, N));
    vec3 acc = vec3(0.), base = vec3(0.); float w2 = 0., w1 = 0.;
    const float R = .05;
    for (int i = 0; i < 2; i++) {
      float ki = i == 0 ? k.x : k.y, pi = i == 0 ? p.x : p.y, wi = i == 0 ? w.x : w.y;
      vec2 wob = noiseL(dir * 9. + vec3(ki * 1.7, uTime * .035, 0.), 0.).xy * .006 * uCloudsA.z * clamp(abs(dir.y) * 4., .15, 1.);
      vec2 su = uv - (v2 * (pi - .5 + (hash2(ki + float(i) * 4096.5).x - .5) * 1.8) * uCloudsA.w + wob) * toUV * life;
      float ok = smoothstep(.8, .99, seg(su).g) * openSky(su, max(length(dir.xz), .05)); // fades out before a skyline: a hard stop would draw the ridge in the sky
      vec3 sd = dirOf(su);
      float held = max(smoothstep(0., .5, texture(uHintB, su).r), 1. - smoothstep(uSunHold * .5, uSunHold, acos(clamp(dot(sd, uSun.xyz), -1., 1.))));
      vec3 m = meanUV(su, R);
      if (HB.g > .004) ok = max(ok, smoothstep(0., .3, texture(uHintB, su).g) * openCloud(su, max(length(dir.xz), .05)));
      ok *= 1. - held;                                      // and never a second sun
      acc += (sharpPhoto(su) - m) * wi * ok; base += m * wi * ok;
      w2 += wi * wi * ok * ok; w1 += wi * ok;
    }
    // Restore contrast lost to averaging two different clouds, but only part-way: over-correcting looks crunchy.
    float gain = mix(1., w1 / sqrt(max(w2, 1e-3)), .6 * smoothstep(.0, .02, length(v2) * uCloudsA.w));
    vec3 sky = (base + acc * gain) / max(w1, 1e-3);
    col = mix(col, sky, sky1 * smoothstep(.05, .5, w1) * smoothstep(0., .02, life));
  }
#endif
#ifdef STARS
  if (M.g > .02) {
    vec3 field = nightFloor(uv, max(length(dir.xz), .05));
#ifdef AURORA
    if (HB.b > .004) field = mix(field, auroraField(dir, uv, toUV, HB.b * (1. - still), field), life);
#endif
    float pt; vec3 s = starSky(spin(dir, uPole, uStarsA.y * life), 1., pt) * (1. - uStarsA.z);
    if (uStarsA.z > 0.) { float p2; s += starSky(spin(dir, uPole, uStarsA.w * life), 1., p2) * uStarsA.z; pt = max(pt, p2); }
    // Scintillation: log-normal, faster and deeper through more air, a little coloured near the horizon.
    float air = 1. / max(dir.y + .12, .12);
    float sig = uStarsA.x * life * clamp(.15 * pow(air, 1.1), .12, .8);
    vec3 at = dir * 95.;
    vec4 n1 = noiseL(at + vec3(0., uTime * 3.1, 0.), 0.), n2 = noiseL(at * 1.13 + vec3(uTime * 7.3, 0., uTime * 2.), 0.);
    float x = (n1.x + n2.y * .8) * 1.9;
    vec3 tint = exp(sig * (x + vec3(n2.z, 0., -n2.z) * .9 * smoothstep(2., 6., air)) - sig * sig * .5);
    vec3 sky = max(field + s * mix(vec3(1.), tint, pt), 0.);
    // Only the bright, point-like ones flicker visibly; the dust of the Milky Way does not.
    col = mix(col, sky, smoothstep(.75, .98, M.g));          // a pixel shared with a pole or a ridge keeps the photo
    if (uMeteor.y > 0.) {
      vec3 ax = normalize(cross(uMeteorA, uMeteorB));
      float len = acos(dot(uMeteorA, uMeteorB));
      float a = atan(dot(cross(uMeteorA, dir), ax), dot(uMeteorA, dir)) / len;
      float off = abs(dot(dir, ax)), head = uMeteor.x * 1.25, tail = head - a;
      float body = step(0., tail) * exp(-max(tail, 0.) * 5.5) * smoothstep(0., .08, a) * (1. - smoothstep(.8, 1., a));
      float wd = max(.0006, gPix * .8);
      col += vec3(.86, .95, 1.) * body * (exp(-off * off / (wd * wd)) + .10 * exp(-off / (wd * 5.))) * uMeteor.y * smoothstep(.6, 1., M.g);
    }
  }
#endif
#ifdef SURFACE
  if (M.g > .02 && dir.y > .04) {
    vec2 P = dir.xz / dir.y;
    float far = smoothstep(.06, .35, dir.y), foot = gPix / (dir.y * dir.y) * uSurfaceA.y * 256.;
    float l = max(0., log2(foot));
    vec2 s = (textureLod(uWaves, P * uSurfaceA.y + uTime * uSurfaceA.z * vec2(.021, .013), l).rg + textureLod(uWaves, P.yx * uSurfaceA.y * .61 - uTime * uSurfaceA.z * vec2(.011, .017), l).gr - 1.) * 5.;
    // Keep clear of fish and rock: bend only where the whole neighbourhood is open water.
    vec4 wide = textureLod(uSeg, uv, 3.);
    float clear = smoothstep(.9, 1., max(wide.r, wide.g)) * smoothstep(.12, .45, dir.y);
    vec3 d2 = normalize(dir + vec3(s.x, 0., s.y) * .016 * uSurfaceA.x * clear * life);
    vec2 su = uvOf(d2);
    vec4 ms = seg(su);
    float ok = smoothstep(.8, .99, max(ms.r, ms.g));
    vec3 c = sharpPhoto(su);
    c *= 1. + (s.x * .5 + s.y * .35) * .16 * uSurfaceA.x * far * life;
    col = mix(col, c, M.g * ok);
  }
#endif

  // ── 3. Water ──
#ifdef STREAM
  float runs = M.r * smoothstep(.002, .02, length(H.xy));   // only where strokes were drawn
  if (runs > .02) { float white; col = mix(col, stream(dir, E, N, uv, col, runs, dist, H.xy * uStreamA.x, white), life); open = runs; }
  M.r *= 1. - smoothstep(.0, .3, runs);                      // what is left is level water
#endif
#ifdef WATER
  if (M.r > .02 && dir.y < -.002) {
    float h = uWaterA.x, r = h / -dir.y;                  // metres to the surface
    vec2 P = dir.xz * r;
    float foot = gPix * r * pow(-dir.y, -.95);            // the footprint is long and thin: lean towards its long axis
    vec3 s3 = waveSlope(P, foot);
    float ruffle = 1.;
    if (uWaterB.y > 0.) {
      float pn = noiseL(vec3(P * .035 / uWaterA.w - uWind.xy * uTime * .02 * (1. + uWind.z), uTime * .021), 0.).x * 1.3
               + noiseL(vec3(P * .16 / uWaterA.w - uWind.xy * uTime * .06, uTime * .05 + 9.), 0.).y * .5;
      ruffle = mix(1., smoothstep(-.75, .85, pn) * 1.5, uWaterB.y);
    }
    vec2 s = s3.xy * ruffle;
#ifdef RINGS
    for (int i = 0; i < 3; i++) {
      vec4 q = uRing[i];
      if (q.w <= 0.) continue;
      vec2 D = P - q.xy; float d = length(D), front = q.z * .42;
      float x = d - front, width = .10 + .07 * q.z;
      float pack = sin(x * 6.2832 / (.09 + .022 * q.z)) * exp(-x * x / (width * width)) * smoothstep(0., .1, front);
      s += D / max(d, .02) * pack * q.w * inversesqrt(1. + front * 5.) * smoothstep(.09, .02, foot);
    }
#endif
    s *= life;
    vec3 n = normalize(vec3(-s.x, 1., -s.y));
    vec3 R = reflect(dir, n);
    vec3 d2 = normalize(vec3(R.x, min(-abs(R.y), -.0015), R.z));
    // At a grazing angle a small tilt swings the reflection a long way: keep it inside the water it came from.
    float reach = min(1., (.001 + .5 * -dir.y) / max(length(d2 - dir), 1e-5));
    // Only a mirror image swings with the full tilt. Foam lies on the surface, the bed shows through it: both just tremble.
    float foam = smoothstep(.02, .35, textureLod(uAux, uv, 3.).b);
    float near = min(1., 14. / r); // the same tremble in metres is a smaller angle further out
    // Looking steeply down you see into the water, not a mirror: leaves and stones there tremble too.
    float down = smoothstep(.26, .62, -dir.y);
    reach *= mix(.045 * near, 1., uWaterC.z * (1. - foam) * (1. - .93 * down));
    d2 = normalize(mix(dir, d2, reach));
    {
      // The nearer the shore, a rock or a hull, the shorter the swing: the sample must stay in the water it came from.
      // (Pulling it back only once it has landed on something would squeeze everything in between into a dark outline.)
      float lim = .0012 + .010 * smoothstep(.72, 1., textureLod(uSeg, uv, 2.5).r) + .024 * smoothstep(.70, 1., textureLod(uSeg, uv, 4.).r) + .11 * smoothstep(.65, 1., textureLod(uSeg, uv, 5.5).r);
      float want = length(d2 - dir);
      d2 = normalize(mix(dir, d2, lim * (1. - exp(-want / lim)) / max(want, 1e-5)));
    }
    float ok = smoothstep(.80, .99, textureLod(uSeg, uvOf(d2), max(lodOf(gPix, 1024.), 1.5)).r);
    vec2 su = uvOf(d2);
#ifdef LAP
    {
      float ph = uTime * .62 + noiseL(vec3(P * .22, uTime * .05), 0.).x * 3.;
      float wash = sin(ph) * .6 + sin(ph * .618 + 1.3) * .4;
      float edge = 1. - smoothstep(.55, 1., textureLod(uSeg, uv, 5.).r);
      vec2 sv = su + vec2(noiseL(vec3(P, 3.), 0.).x * .4, 1.) * toUV * wash * .011 * near * uWaterC.y * edge * life;
      if (seg(sv).r > .6) su = sv;
    }
#endif
    float widen = 1. + uWaterB.x * 10. * smoothstep(0., .02, length(d2 - dir)) * life;
    vec3 c = widen > 1.3 ? mix(photoUV(su, widen), meanSoft(su, gPix * widen, cosLat), .5) : photoUV(su, 1.);
    c = mix(photoUV(uv, 1.), c, ok);
#ifdef CARRY
    {
      // Open sea: the photographed wavelets themselves travel, on the water plane, at the speed of such waves.
      vec2 p, k, w; phases(uTime / 2.6 + noiseL(vec3(P * .05, 1.), 0.).x * .8, p, k, w);
      vec3 Vw = vec3(uWaveDir.x, 0., uWaveDir.y) * 1.5 * uWaterA.w / r;
      Vw -= dir * dot(dir, Vw);
      vec2 v2 = vec2(dot(Vw, E), dot(Vw, N)) * 2.6;
      float lenv = length(v2), cap = .03; v2 *= cap * (1. - exp(-lenv / cap)) / max(lenv, 1e-5);
      vec3 acc = vec3(0.); float w2 = 0.;
      for (int i = 0; i < 2; i++) {
        float ki = i == 0 ? k.x : k.y, pi = i == 0 ? p.x : p.y, wi = i == 0 ? w.x : w.y;
        vec2 q = su - v2 * ((pi - .5) + (hash2(ki + float(i) * 4096.5).x - .5) * .8) * toUV * life;
        float okc = smoothstep(.6, .98, seg(q).r) * smoothstep(.75, .97, textureLod(uSeg, q, 3.).r); // the mean must hold no rock
        acc += (photoUV(q, 1.) - meanUV(q, .012)) * wi * okc; w2 += wi * wi * mix(1., okc, .8);
      }
      vec3 carried = meanUV(su, .012) + acc * mix(1., inversesqrt(max(w2, .2)), smoothstep(.001, .008, length(v2)));
      c = mix(c, max(carried, 0.), uWaterC.x * life * smoothstep(.75, .97, textureLod(uSeg, su, 3.).r) * (1. - .9 * max(foam, down))); // foam at your feet would double
    }
#endif
    // Fresnel: a facet tipped towards you shows the water, tipped away it mirrors the sky.
    vec3 Rs = normalize(vec3(R.x, max(R.y, .02), R.z));
    float c0 = -dir.y, c1 = clamp(-dot(dir, n), .02, 1.);
    float rough = s3.z * ruffle * ruffle;
    float F0 = .02 + .98 * pow(1. - c0, 5.), F1 = .02 + .98 * pow(1. - c1, 5.);
    float dF = clamp((F1 - F0) / (1. + 9. * rough), -.45, .45) * uWaterB.z;
    vec3 skyR = meanUV(uvOf(Rs), .02);
    c += (skyR - c) * dF * (1. - .75 * foam);
    if (h > 10.) {
      // From high up single waves are gone; what is left are breezes, darkening the surface as they wander across it.
      float air2 = noiseL(vec3(P * .11 / uWaterA.w - uWind.xy * uTime * .22, uTime * .05 + 4.), foot * .11 / uWaterA.w).x;
      c *= 1. - (ruffle - .75 + air2) * .26 * uWaterB.y * uWaterB.z * smoothstep(10., 50., h) * smoothstep(.0, .1, -dir.y) * life;
    }
    if (uWaterB.w > 0. && uSun.w > 0.) {
      float a = max(dot(normalize(R), uSun.xyz), 0.);
      float sig = .0016 + rough * .35;
      float g = exp((a - 1.) / sig) * (.0016 / sig + .02);
      // Sub-pixel facets: each cell of the surface flashes on its own clock.
      vec2 cell = P / max(foot * 2.2, .012);
      float fl = hash(floor(cell) + floor(uTime * 7. + hash(floor(cell)) * 9.) * 17.);
      g += exp((a - 1.) / (.035 + rough)) * smoothstep(.985, 1., fl) * .8 * min(1., 90. / r) * smoothstep(30., 6., h); // from afar no single facet can be seen, only their sum
      if (h > 6.) {
        // From high up the photo already holds the road of light: let its own brightness shimmer instead of adding sparks.
        float gs = 70. / h;
        float sh = noiseL(vec3(P * gs, uTime * 1.6), foot * gs).x + .6 * noiseL(vec3(P.yx * gs * 2.3, uTime * 2.7 + 3.), foot * gs * 2.3).y;
        c *= 1. + sh * .55 * uWaterB.w * uSun.w * smoothstep(6., 30., h) * smoothstep(.35, .8, luma(c)) * exp((a - 1.) / .12) * life;
      }
      c += vec3(1., .96, .88) * g * 5. * uWaterB.w * uSun.w * life * smoothstep(-.002, -.02, dir.y);
    }
    float m = M.r * smoothstep(-.002, -.012, dir.y);
    if (r > 60.) m *= smoothstep(12., 30., dist);         // water far below must not claim a puddle at your feet
    col = mix(col, max(c, vec3(0.)), m * smoothstep(0., .02, life));
    open = m;
  }
#endif

  // ── 4. Light ──
#ifdef SHADE
  {
    vec3 at = dir * min(dist, 300.);
    vec2 g = at.xz * uShadeA.y - uWind.xy * uShadeA.z;
    float s = noiseL(vec3(g * .02, uTime * .01), 0.).x + .5 * noiseL(vec3(g * .055, uTime * .017 + 4.), 0.).y;
    s = smoothstep(-.15, .75, s) * uShadeA.x * life * (1. - M.g) * (1. - A.g);
    // Shadow takes light from what the sun was lighting and leaves the rest nearly alone.
    float lit = smoothstep(.03, .45, luma(col));
    col *= mix(vec3(1.), mix(vec3(1. - s), vec3(1. - s) * vec3(.93, .99, 1.09), uShadeA.w), .35 + .65 * lit);
  }
#endif
#ifdef FOLIAGE
  {
    float veg = smoothstep(.4, .95, M.b);
    if (veg > 0.) {
      vec3 m = meanUV(luv, .012);
      float fl = noiseL(dir * 150. * uFoliageA.z + vec3(uTime * 1.1, uTime * .7, 0.), 0.).x;
      float gust = smoothstep(-.4, .6, noiseL(dir * min(dist, 25.) * .16 - W * uTime * (.5 + 1.4 * uWind.z), 0.).x);
      col = max(m + (col - m) * (1. + fl * .55 * uFoliageA.y * (.3 + .7 * gust) * veg * life), 0.);
      col *= 1. + (gust - .5) * .07 * uFoliageA.y * veg * life;
    }
  }
#endif
#ifdef CAUSTICS
  {
    float solid = (1. - M.g) * (1. - smoothstep(uCausticsA.w * .2, uCausticsA.w, dist)) * smoothstep(.35, -.15, dir.y) * smoothstep(uCausticsTop, uCausticsTop - .05, dir.y);
    if (solid > .01) {
      vec3 at = dir * dist;
      vec2 q = (at.xz + at.y * uSun.xz / max(uSun.y, .35)) * uCausticsA.y;
      float l = max(0., log2(gPix * dist * uCausticsA.y * 256. / clamp(abs(dir.y) * 1.6, .12, 1.)) - .3), tt = uTime * uCausticsA.z;
      vec2 wv = (textureLod(uWaves, q * .37 + tt * .009, 2.).rg - .5) * .06;
      float a = textureLod(uWaves, q + wv + tt * vec2(.019, .011), l).a, b = textureLod(uWaves, q.yx * .83 - wv - tt * vec2(.013, .021), l).a;
      float c = min(a, b) * 2.32; c *= c;                  // stored as sqrt
      float lit = smoothstep(.015, .30, luma(col));
      col *= 1. + (clamp(c, 0., 3.2) - mix(.62, .3, smoothstep(.35, .85, luma(col)))) * uCausticsA.x * solid * lit * life * vec3(.92, 1., 1.02);
    }
  }
#endif
#ifdef LIGHTS
  {
    if (A.g > .01) {
      float far = smoothstep(15., 120., dist);
      float shim = noiseL(dir * 210. + vec3(0., uTime * 2.4, 0.), 0.).x + .7 * noiseL(dir * 300. + vec3(uTime * 5.1, 0., 0.), 0.).y;
      float slow = noiseL(dir * 24. + vec3(uTime * .06), 0.).z;
      col *= 1. + A.g * life * (shim * .55 * uLightsA.x * mix(.3, 1., far) + slow * .7 * uLightsA.y);
    }
    for (int i = 0; i < 8; i++) {
      vec4 f = uFacade[i];
      if (f.w <= 0.) break;
      float d = acos(clamp(dot(dir, f.xyz), -1., 1.));
      float m = smoothstep(f.w, f.w * .55, d) * (1. - M.g);
      if (m <= 0.) continue;
      // Turn the hue of saturated light only; stone and glass keep theirs. A wave climbs the tower.
      float sat = smoothstep(.25, .7, (max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b))) / (max(col.r, max(col.g, col.b)) + .02));
      float ph = uTime / uFacadeB[i].y * 6.2832 - asin(abs(dir.y)) * 28. + uFacadeB[i].z;
      float ang = (sin(ph) * .6 + sin(ph * .37 + 1.) * .4) * 1.9 * uFacadeB[i].x * life;
      vec3 ax = vec3(.57735); float ca = cos(ang), sa = sin(ang), L = luma(col);
      vec3 hc = max(col * ca + cross(ax, col) * sa + ax * dot(ax, col) * (1. - ca), 0.);
      hc *= clamp(L / max(luma(hc), 1e-3), .4, 1.8);
      col = mix(col, hc * (1. + .18 * sin(ph * 1.7) * life), m * sat);
    }
    for (int i = 0; i < 8; i++) {
      vec4 b = uBeacon[i];
      if (b.w <= 0.) break;
      float d = acos(clamp(dot(dir, b.xyz), -1., 1.)), z = max(b.w, gPix * 1.2);
      col += uBeaconCol[i].rgb * uBeaconCol[i].a * life * (exp(-d * d / (z * z * .06)) + .12 * exp(-d / (z * .5)));
    }
  }
#endif

  // ── 5. Air ──
  vec3 haze = vec3(0.);
#if defined(MIST) || defined(DRIFT)
  haze = meanSoft(vec2(uv.x, min(uv.y, .47)), .35, 1.);    // mist takes the colour of the sky behind it
  haze = mix(vec3(luma(haze)), haze, .6);
#endif
#ifdef MIST
  if (H.z > .004) {
    float a = 0.;
    for (int i = 0; i < MIST_LAYERS; i++) {
      float D = uMistA.z * pow(uMistA.w / uMistA.z, float(i) / float(MIST_LAYERS - 1));
      vec3 x = dir * D, q = x / (uMistA.y * (.5 + .22 * D)) - uMistMove * (1. + .4 * float(i)) + float(i) * 11.3;
      q = mat3(.36, .48, -.8, -.8, .6, 0., .48, .64, .6) * q;   // off the noise grid, or its boxes line up with the trunks
      vec3 bend = noiseL(q * .7, 0.).yzw * .55;
      float f = noiseL(q + bend, 0.).x + .5 * noiseL(q * 2.3 + bend * 1.6 + vec3(0., uTime * .06, 0.), 0.).y + .25 * noiseL(q * 5.1 + vec3(0., uTime * .13, 0.), 0.).z;
      a = 1. - (1. - a) * (1. - smoothstep(-.15, 1.15, f) * .75 * smoothstep(D * .55, D * 1.15, dist));
    }
    a *= H.z * uMistA.x * life;
    col = mix(col, uMistCol * (haze * 1.05 + .03), clamp(a, 0., .92));
  }
#endif
#ifdef DRIFT
  {
    float a = 0.;
    if (H.w > .004) {
      float D = uDriftA.w, seen = smoothstep(D * .5, D * 1.1, dist);
      float n = ropes(dir * D, gPix * D), n2 = ropes(dir * D * 1.45 + 5., gPix * D * 1.45);
      float gust = smoothstep(-.7, .7, noiseL(vec3(uTime * .16, uTime * .05, 2.), 0.).x + noiseL(dir * 3. - W * uTime * .3, 0.).y);
      a = (smoothstep(-.1, 1.5, n) + .7 * smoothstep(0., 1.5, n2)) * H.w * seen * mix(.35, 1., gust);
    }
    if (uDriftB.x > 0. && dir.y < -.01 && M.r + M.b < .5) {
      vec3 at = dir * min(dist, 80.);
      float n = ropes(vec3(at.x, 0., at.z), gPix * min(dist, 80.) / max(-dir.y, .12));
      float gust = smoothstep(-.2, .7, noiseL(at * .05 - W * uTime * .5, 0.).x + .3 * noiseL(vec3(uTime * .2), 0.).y);
      a += smoothstep(.15, 1.5, n) * uDriftB.x * gust * .9 * smoothstep(1., 4., dist) * smoothstep(-.01, -.12, dir.y) * (1. - M.g);
    }
    col *= 1. - clamp(a * uDriftA.x * life, 0., 1.) * .28 * smoothstep(.12, .5, luma(col)); // on bright snow it is its shadow that shows
    col = mix(col, uDriftCol * mix(haze, vec3(luma(haze)), .2) * 1.15, clamp(a * uDriftA.x * life, 0., .85));
  }
#endif
#ifdef SHAFTS
  {
    float c = dot(dir, uSun.xyz), ang = acos(clamp(c, -1., 1.));
    vec3 u0 = normalize(cross(uSun.xyz, vec3(.31, .9, .17))), v0 = cross(uSun.xyz, u0);
    vec2 q = vec2(dot(dir, u0), dot(dir, v0)) / max(sin(ang), .02);
    float tt = uTime * uShaftsA.z;
    float b = noiseL(vec3(q * 5.5 * uShaftsA.y, tt * .16 + ang * .4), 0.).x + .7 * noiseL(vec3(q * 13. * uShaftsA.y, tt * .27 + 5. + ang * .3), 0.).y;
    float body = smoothstep(-.1, 1.1, b) * exp(-ang / uShaftsA.w * 2.3) * smoothstep(.02, .2, ang);
    col += uShaftsCol * meanUV(uvOf(uSun.xyz), .3) * body * uShaftsA.x * .55 * life * mix(.12, 1., smoothstep(1.5, 10., dist));
  }
#endif

  // ── 6. The lens (as in shaders.js) ──
  vec3 glow = textureLod(uGlow, uv, 0.).rgb;
  glow *= glow * vGlowGain * uGlowAmt;
  col = (col + glow * (1. - .6 * clamp(col, 0., 1.))) * uExposure;
  float r0 = length(vN * vec2(.72, .8));
  col *= 1. - .34 * uGrain * smoothstep(.45, 1.5, r0);
  vec3 c = toSRGB(col);
  float gr = hash(gl_FragCoord.xy + uSeed) + hash(gl_FragCoord.yx + uSeed * 1.7 + 41.) - 1.;
  c += gr * uGrain * mix(.016, .007, smoothstep(.15, .9, dot(c, vec3(.299, .587, .114))));

  if (uOverlay > 0) {
    float v = uOverlay == 1 ? M.r : uOverlay == 2 ? M.g : uOverlay == 3 ? M.b : uOverlay == 4 ? A.r : uOverlay == 5 ? A.g : A.b;
    vec3 tint = uOverlay == 1 ? vec3(.2, .6, 1.) : uOverlay == 2 ? vec3(1., .8, .3) : uOverlay == 3 ? vec3(.3, 1., .4) : vec3(1.);
    if (uOverlay == 4) c = mix(c, vec3(sqrt(v)), .9);
    else if (uOverlay == 7) {
      float sp = length(H.xy); vec2 fd = H.xy / max(sp, 1e-4);
      float m = fract((dot(fd, vec2(atan(dir.x, -dir.z) * cosLat, asin(dir.y))) * 57.3) / 2.5 - uTime * 1.2);
      c = mix(c, .5 + .5 * cos(6.283 * (atan(fd.y, fd.x) / 6.283 + vec3(0., .33, .67))), .6 * M.r * step(.0005, sp) * smoothstep(0., 1., m));
    } else if (uOverlay == 8) c = mix(c, vec3(H.z, still, H.w), .55 * max(H.z, max(still, H.w)));
    else c = mix(c * .45, tint, v * .65);
  }
  outColor = vec4(c, 1.);
}`;

// ── Particles ─────────────────────────────────────────
// No buffers: every particle is a closed-form function of its number and the time, placed in real 3D around the
// visitor and drawn as a short streak along its own motion.

export const PARTICLE_VS = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform mat3 uView; uniform float uScale, uD; uniform vec2 uAspect; uniform float uPx; // half height in pixels
uniform float uTime, uLife, uSeedP, uEye;
uniform sampler2D uAux, uSeg, uTexA;
uniform vec4 uWind;
uniform vec3 uColor; uniform float uLit, uTop;
uniform int uKind;               // 0 dust 1 snow 2 sand 3 plankton 4 bubbles 5 leaves 6 spray 7 fireflies
uniform vec4 uPA;                // range, size (m), speed, opacity
uniform int uOrigins; uniform vec4 uOrigin[16]; // direction, spread
out vec2 vQ; out float vA; flat out float vSpin; flat out float vKindF; out float vLight; flat out vec3 vCol;
const float PI = 3.14159265;
float h1(float n) { return fract(sin(n * 127.1 + uSeedP * 3.7) * 43758.5453); }
vec3 h3(float n) { return vec3(h1(n), h1(n + 311.7), h1(n + 74.3)); }
vec3 place(float id, float t, out float fade) {
  vec3 s = h3(id), W = vec3(uWind.x, 0., uWind.y);
  float R = uPA.x; fade = 1.;
  float tw = uKind == 0 ? t * .16 : t;                            // motes hang in still air; quicker, they circle like gnats
  vec3 wob = vec3(sin(tw * (.6 + s.x) + s.y * 40.), sin(tw * (.5 + s.y) + s.z * 40.), sin(tw * (.7 + s.z) + s.x * 40.));
  if (uKind == 4 || uKind == 6 || (uKind == 5 && uOrigins > 0)) { // born at an origin, live once
    float life = uKind == 4 ? mix(5., 9., s.x) : uKind == 6 ? mix(.5, 1.1, s.x) : mix(7., 12., s.x);
    float c = t / life + s.y * 13.; float k = floor(c); c -= k;
    vec3 q = h3(id * 1.37 + mod(k, 977.) * 5.1) - .5;
    int o = uOrigins > 0 ? int(h1(id * 3.1 + mod(k, 977.)) * float(uOrigins)) % uOrigins : 0;
    vec4 O = uOrigins > 0 ? uOrigin[o] : vec4(normalize(q + vec3(0., -.5, 0.)), .5);
    vec2 uv = vec2(atan(O.x, -O.z) / (2. * PI), .5 - asin(O.y) / PI);
    float v = textureLod(uAux, uv, 0.).r, D = clamp(v > .01 ? uEye / (v * v) : R, .6, R) * .97;
    vec3 p = normalize(O.xyz + q * O.w) * D;
    float a = c * life;
    fade = smoothstep(0., .08, c) * smoothstep(1., .85, c);
    if (uKind == 4) return p + vec3(wob.x * .05, a * .32, wob.z * .05) * uPA.z + W * a * .02;
    if (uKind == 5) return p + W * a * (.15 + .5 * uWind.z) * uPA.z + vec3(wob.x * .22, -a * .42 * uPA.z, wob.z * .22);
    vec3 j = vec3(q.x * 1.1, 1.3 + s.z * 1.1, q.y * 1.1);
    return p + (j * a - vec3(0., 4.9 * a * a, 0.)) * .45 * uPA.z;
  }
  vec3 vel;
  if (uKind == 0) vel = W * (.02 + .12 * uWind.z) + vec3(0., -.006, 0.);
  else if (uKind == 1) vel = W * (.3 + 5. * uWind.z) + vec3(0., -.75 - .3 * s.x, 0.);
  else if (uKind == 2) vel = W * (1.5 + 7. * uWind.z) * (.7 + .6 * s.x);
  else if (uKind == 3) vel = W * .035 + vec3(0., -.008, 0.);
  else if (uKind == 5) vel = W * (.2 + .9 * uWind.z) + vec3(0., -.5, 0.);
  else vel = vec3(0.);
  float amp = uKind == 7 ? .5 : uKind == 1 ? .12 : uKind == 2 ? .05 : uKind == 3 ? .07 : uKind == 5 ? .3 : .09;
  vec3 box = vec3(2. * R, uKind == 2 ? R * .35 : 1.3 * R, 2. * R);
  vec3 p = mod(s * box + vel * uPA.z * t, box) - .5 * box + wob * amp;
  if (uKind == 2) p.y -= 1.;
  float e = length(p) / R;
  fade = smoothstep(1., .75, e) * smoothstep(.06, .16, e);
  return p;
}
vec2 project(vec3 p, out float th) {
  vec3 v = normalize(transpose(uView) * p);
  th = uD - v.z;
  return v.xy / max(th, .02) / uScale;
}
void main() {
  float id = float(gl_InstanceID) + 1., fade, f2, a, b;
  float shutter = uKind == 1 || uKind == 2 ? .012 : uKind == 6 ? .010 : .0;
  vec3 p = place(id, uTime, fade), p0 = shutter > 0. ? place(id, uTime - shutter, f2) : p;
  vec2 s = project(p, a), s0 = project(p0, b);
  float d = length(p), var = .55 + .9 * h1(id + 9.);
  float rad = uPA.y * var / d * (1. + uD) / uScale / max(a, .2);  // angular size -> units of half height
  float px = rad * uPx, minPx = .75;
  float dim = min(1., px * px / (minPx * minPx));                 // never smaller than a pixel: fade instead of flicker
  rad = max(px, minPx) / uPx;
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  vec2 along = s - s0; float L = length(along);
  if (L > .5) { L = 0.; along = vec2(0.); fade = 0.; }
  vec2 ax = L > 1e-5 ? along / L : vec2(1., 0.);
  vec2 pos = mix(s0, s, .5) + ax * c.x * (rad * 1.6 + L * .5) + vec2(-ax.y, ax.x) * c.y * rad * 1.6;
  vQ = c * vec2((rad * 1.6 + L * .5) / (rad * 1.6), 1.);
  vec2 uv = vec2(atan(p.x, -p.z) / (2. * PI), .5 - asin(p.y / d) / PI);
  float v = textureLod(uAux, uv, 0.).r, scene = v > .01 ? uEye / (v * v) : 1e4;
  float seen = smoothstep(d * .9, d * 1.05, scene);
  if (uKind == 7) fade *= pow(max(0., sin(uTime * (.5 + h1(id) * .5) + h1(id + 5.) * 40.)), 6.);
  if (uKind == 3 || uKind == 0) fade *= .35 + .65 * h1(id + 3.);
  if (uKind == 0) {                                               // seen only where light falls, and glinting as it turns
    float pool = sin(p.x * 1.3 + p.y * .9 + uSeedP) * sin(p.z * 1.1 - p.y * .7 + 2.) * .5 + .5;
    fade *= smoothstep(.3, .75, pool) * (.55 + .45 * sin(uTime * (.25 + .5 * h1(id + 6.)) + h1(id + 7.) * 40.));
  }
  fade *= smoothstep(uTop, uTop - .05, p.y / d);
  float stretch = L > 0. ? sqrt(rad / (rad + L * .35)) : 1.;     // blur thins it, though less than physics says: eyes follow a flake
  vA = fade * seen * dim * stretch * uPA.w * uLife * step(.05, a) * smoothstep(.05, .3, a);
  vSpin = uTime * (.8 + 1.6 * h1(id + 2.)) + id * 3.; vKindF = float(uKind); vLight = h1(id + 21.);
  // Lit by the scene: the sky above it and what is behind it.
  vec3 amb = textureLod(uTexA, vec2(uv.x, .36), 8.).rgb * .8 + textureLod(uTexA, uv, 6.).rgb * .5;
  if (uKind == 1 || uKind == 6) amb *= 2.4;                       // ice and droplets catch the light
  vCol = mix(uColor, uColor * pow(clamp(amb * 1.25, 0., 1.), vec3(.4545)), uLit);
  gl_Position = vA < .003 ? vec4(2., 2., 0., 1.) : vec4(pos / uAspect, 0., 1.);
}`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in vec2 vQ; in float vA; flat in float vSpin; flat in float vKindF; in float vLight; flat in vec3 vCol;
out vec4 outColor;
void main() {
  int k = int(vKindF + .5);
  vec2 q = vQ * 1.6; float a; vec3 c = vCol;
  if (k == 4) { // bubble: a soft, wobbling bead, lit from the surface above; never a closed ring, which reads as a drawn circle
    q *= vec2(.92 - .10 * sin(vSpin * 1.7), 1.22 + .12 * sin(vSpin * 2.3 + 1.));
    q.x += .10 * sin(q.y * 3. + vSpin * 2.);
    float r = length(q), body = smoothstep(1.05, .45, r), top = smoothstep(-.1, .9, q.y / max(r, .2));
    a = body * .16 + smoothstep(.35, .75, r) * smoothstep(1.08, .72, r) * top * .75;
  } else if (k == 5) { // leaf: a tumbling blade
    float s = sin(vSpin), t = cos(vSpin * .7);
    q = vec2(q.x * cos(vSpin * .5) - q.y * s * .3, q.y / max(.18, abs(t)) + q.x * .2 * s);
    a = smoothstep(1., .8, abs(q.x)) * smoothstep(1., .8, abs(q.y) / max(.02, .42 * (1. - q.x * q.x)));
    c *= mix(.45, 1.15, abs(t)) * mix(.8, 1.1, vLight);
  } else {
    a = exp(-dot(q, q) * 2.6) * 1.2;
  }
  a = min(a, 1.) * vA;
  outColor = vec4(c * a, k == 7 ? 0. : a);   // premultiplied; fireflies are pure light
}`;
