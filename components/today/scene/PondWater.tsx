"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { BOX, CLOUDS, HORIZON, KEY, PERSPECTIVE, RAINBOW, groundFromBox, type Band } from "@/components/today/scene/scene-geometry";
import { runFrames } from "@/components/today/frame-loop";
import { subscribeTilt } from "@/components/today/useWaterTilt";
import styles from "@/components/today/scene/PondScene.module.css";

export type PondApi = { splash: (x: number, y: number, strength: number) => void };
export type KeyRow = { band: Band; value: string; label: string };

const COLS = 128, ROWS = 72, WAVE2 = 900, DAMPING = 1.5, STEP = 1 / 60;
const GAIN = 0.55, FRAME_MS = 1000 / 30, MIRROR = 0.55, QUIET_S = 6, STILL = 0.02;
const TOKEN: Record<Band, string> = {
  kcal: "--color-gauge-calories", protein: "--color-gauge-protein", carbs: "--color-gauge-carbs", fat: "--color-gauge-fat",
};
const VERTEX = `attribute vec2 aPos;varying vec2 vUv;void main(){vUv=vec2(aPos.x*.5+.5,.5-aPos.y*.5);gl_Position=vec4(aPos,0,1);}`;
const FRAGMENT = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;uniform sampler2D uBase,uReflect,uNormal;uniform float uTime,uLean,uHorizon,uD0,uZCap,uZMin;
void main(){
  float d=(vUv.y-uHorizon)/(1.-uHorizon);if(d<=0.){gl_FragColor=vec4(0.);return;}
  float z=1./(d+uD0),gz=(z-uZMin)/(uZCap-uZMin),gx=.5+(vUv.x-.5)*(z/uZCap);
  vec2 rp=(gz>=0.&&gz<=1.&&gx>=0.&&gx<=1.)?(texture2D(uNormal,vec2(gx,gz)).xy-.5)*2.:vec2(0.);
  rp*=smoothstep(.02,.3,d);
  float wx=gx*uZCap*5.,wz=min(z,2.6)*4.,calm=clamp(1.6-z*.25,.2,1.)*smoothstep(0.,.35,d);
  vec2 br=vec2(sin(wx*1.1+uTime*.7)*.6+sin(wx*1.7-uTime*.5+wz)*.3,cos(wz*1.3-uTime*.6)*.6+sin(wz*1.9+wx*.4+uTime*.8)*.25)*.025*calm;
  vec2 n=rp+br;n.x+=uLean*.22;vec2 off=vec2(n.x,n.y*.6)*.013*clamp(d*1.6,.18,1.);
  vec3 bed=texture2D(uBase,vUv+off).rgb;vec4 rf=texture2D(uReflect,vUv+off*1.8+vec2(uLean*.004,0.));
  float gl=pow(max(0.,-rp.y*.9+rp.x*.25),2.)*(1.-d*.7);
  gl_FragColor=vec4(bed+rf.rgb*rf.a*mix(.85,.3,clamp(d,0.,1.))+vec3(1.,.82,.62)*gl*.3,1.);
}`;

type PondGl = {
  setReflection: (s: HTMLCanvasElement) => void;
  draw: (n: Uint8Array, c: number, r: number, t: number, l: number) => void;
  dispose: () => void;
};

function createPondGl(canvas: HTMLCanvasElement, bed: HTMLImageElement): PondGl | null {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false }) as WebGLRenderingContext | null;
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  const mkTex = (unit: number) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  };
  const bedTex = mkTex(0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bed);
  const reflTex = mkTex(1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  const normTex = mkTex(2);
  let size = "";
  const loc = (n: string) => gl.getUniformLocation(prog, n);
  (["uBase", "uReflect", "uNormal"] as const).forEach((n, i) => gl.uniform1i(loc(n), i));
  const floats = { uHorizon: HORIZON / BOX.h, uD0: PERSPECTIVE.d0, uZCap: PERSPECTIVE.zCap, uZMin: 1 / (1 + PERSPECTIVE.d0) };
  for (const [n, v] of Object.entries(floats)) gl.uniform1f(loc(n), v);
  const uTime = loc("uTime"), uLean = loc("uLean");
  return {
    setReflection(src) {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, reflTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    },
    draw(normals, cols, rows, time, lean) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, normTex);
      const next = `${cols}x${rows}`;
      if (size !== next) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, normals); size = next; }
      else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, normals);
      gl.uniform1f(uTime, time % (20 * Math.PI)); gl.uniform1f(uLean, lean);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      for (const tex of [bedTex, reflTex, normTex]) gl.deleteTexture(tex);
      gl.deleteBuffer(quad); gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs);
    },
  };
}

function paintReflection(target: HTMLCanvasElement, shares: Record<Band, number>, bands: readonly Band[],
  clouds: HTMLImageElement[], keyRows: KeyRow[] | null) {
  const ctx = target.getContext("2d");
  if (!ctx) return;
  const k = target.width / BOX.w, css = getComputedStyle(document.documentElement);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, target.width, target.height);
  ctx.setTransform(k, 0, 0, -k * MIRROR, 0, k * HORIZON * (1 + MIRROR)); ctx.lineCap = "round";
  bands.forEach((b, i) => {
    if (shares[b] <= 0) return;
    ctx.strokeStyle = css.getPropertyValue(TOKEN[b]).trim() || "white"; ctx.globalAlpha = 0.32; ctx.lineWidth = RAINBOW.band;
    ctx.beginPath(); ctx.arc(RAINBOW.cx, RAINBOW.cy, RAINBOW.radii[i], Math.PI, Math.PI + Math.PI * shares[b]); ctx.stroke();
  });
  ctx.globalAlpha = 0.3;
  CLOUDS.forEach((c, i) => {
    const img = clouds[i];
    if (img?.complete && img.naturalWidth) ctx.drawImage(img, c.x, c.y, c.w, c.w * img.naturalHeight / img.naturalWidth);
  });
  if (keyRows) {
    ctx.setTransform(k, 0, 0, -k, 0, k * (KEY.y + 20 + keyRows.length * 18) * 2);
    ctx.globalAlpha = 0.28; ctx.font = "600 12px system-ui, sans-serif";
    ctx.fillStyle = css.getPropertyValue("--color-on-olive").trim() || "white";
    ctx.fillText("remaining", KEY.x + 10, KEY.y + 16);
    keyRows.forEach((r, i) => {
      ctx.fillStyle = css.getPropertyValue(TOKEN[r.band]).trim() || "white";
      ctx.fillText(`${r.value} ${r.label}`, KEY.x + 10, KEY.y + 34 + i * 18);
    });
  }
  ctx.globalAlpha = 1;
}

/** Damped wave simulation over the pond backdrop rendered via WebGL at 30 fps. */
export default function PondWater({ shares, bands, keyRows, animate, tilt, controlRef }: {
  shares: Record<Band, number>; bands: readonly Band[]; keyRows: KeyRow[] | null; animate: boolean;
  tilt: RefObject<number>; controlRef: RefObject<PondApi | null>;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null), gl = useRef<PondGl | null>(null);
  const mirror = useRef<HTMLCanvasElement | null>(null), clouds = useRef<HTMLImageElement[]>([]);
  const wake = useRef<() => void>(() => {}), drawOnce = useRef<() => void>(() => {});
  const stirring = useRef(false), latest = useRef({ shares, bands, keyRows });
  const sim = useRef({ h: new Float32Array(COLS * ROWS), v: new Float32Array(COLS * ROWS),
    normals: new Uint8Array(COLS * ROWS * 4).fill(128), lean: 0 });
  const [ready, setReady] = useState(false), [attempt, setAttempt] = useState(0);
  const paint = useRef(() => {
    if (!mirror.current || !gl.current) return;
    paintReflection(mirror.current, latest.current.shares, latest.current.bands, clouds.current, latest.current.keyRows);
    gl.current.setReflection(mirror.current); drawOnce.current();
  });

  useEffect(() => {
    const el = canvas.current;
    if (!el || typeof window === "undefined") return;
    let disposed = false, density: MediaQueryList | null = null;
    const bed = Object.assign(new Image(), { decoding: "async" });
    clouds.current = CLOUDS.map((c) => Object.assign(new Image(), { src: c.src }));
    const fit = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1), width = el.clientWidth || BOX.w;
      const w = Math.round(width * dpr), h = Math.round(width * (BOX.h / BOX.w) * dpr);
      if (el.width === w && el.height === h && mirror.current?.width === w) return false;
      el.width = w; el.height = h;
      if (mirror.current) { mirror.current.width = w; mirror.current.height = h; }
      return true;
    };
    const onLost = (e: Event) => { e.preventDefault(); gl.current = null; setReady(false); };
    const onRestored = () => setAttempt((n) => n + 1);
    const onDensity = () => {
      density?.removeEventListener("change", onDensity);
      if (gl.current && fit()) paint.current();
      density = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`) ?? null;
      density?.addEventListener("change", onDensity);
    };
    el.addEventListener("webglcontextlost", onLost); el.addEventListener("webglcontextrestored", onRestored);
    bed.onload = () => {
      if (disposed) return;
      mirror.current = document.createElement("canvas"); fit();
      gl.current = createPondGl(el, bed); setReady(Boolean(gl.current));
    };
    bed.src = "/pet/scene/pond-sky.webp";
    const obs = typeof ResizeObserver === "undefined" ? null
      : new ResizeObserver(() => { if (gl.current && fit()) paint.current(); });
    obs?.observe(el); onDensity();
    return () => {
      disposed = true; density?.removeEventListener("change", onDensity); bed.onload = null; obs?.disconnect();
      el.removeEventListener("webglcontextlost", onLost); el.removeEventListener("webglcontextrestored", onRestored);
      try { gl.current?.dispose(); } catch { /* context already lost */ }
      gl.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    latest.current = { shares, bands, keyRows };
    if (!ready) return;
    paint.current();
    const late = setTimeout(() => paint.current(), 600);
    return () => clearTimeout(late);
  }, [ready, shares, bands, keyRows]);

  useEffect(() => {
    controlRef.current = {
      splash(x, y, strength) {
        const at = groundFromBox(x, y);
        if (!at) return;
        if (!stirring.current) wake.current();
        const i0 = Math.round(at.gx * (COLS - 1)), j0 = Math.round(at.gz * (ROWS - 1));
        for (let dj = -2; dj <= 2; dj += 1) for (let di = -2; di <= 2; di += 1) {
          const i = i0 + di, j = j0 + dj;
          if (i >= 1 && j >= 1 && i < COLS - 1 && j < ROWS - 1) {
            sim.current.v[j * COLS + i] -= strength * Math.exp(-(di * di + dj * dj) / 2);
          }
        }
      },
    };
    return () => { controlRef.current = null; };
  }, [controlRef]);

  useEffect(() => {
    if (!ready) return;
    const s = sim.current;
    const render = (time: number) => gl.current?.draw(s.normals, COLS, ROWS, time, s.lean);
    drawOnce.current = () => render(performance.now() / 1000);
    if (!animate) { render(0); return; }
    let last = performance.now(), stir = 0, quiet = 0;
    const loop = runFrames((now) => {
      if (now - last < FRAME_MS) return true;
      const dt = Math.min(0.06, (now - last) / 1000); last = now;
      s.lean += ((tilt.current ?? 0) / 15 - s.lean) * (1 - Math.exp(-dt / 0.55));
      quiet += dt;
      if (quiet < QUIET_S && (stir += dt) > 3.2) {
        stir = 0; stirring.current = true;
        controlRef.current?.splash(40 + Math.random() * 280, HORIZON + 50 + Math.random() * 130, 2 + Math.random() * 2);
        stirring.current = false;
      }
      const { h, v } = s;
      for (let left = dt; left > 0;) {
        const t = Math.min(STEP, left); left -= t;
        for (let j = 1; j < ROWS - 1; j += 1) for (let i = 1; i < COLS - 1; i += 1) {
          const k = j * COLS + i;
          v[k] += (WAVE2 * (h[k - 1] + h[k + 1] + h[k - COLS] + h[k + COLS] - 4 * h[k]) - DAMPING * v[k]) * t;
        }
        for (let k = 0; k < h.length; k += 1) h[k] += v[k] * t;
      }
      for (let j = 1; j < ROWS - 1; j += 1) for (let i = 1; i < COLS - 1; i += 1) {
        const k = j * COLS + i;
        s.normals[k * 4] = Math.max(-1, Math.min(1, (h[k - 1] - h[k + 1]) * GAIN)) * 127.5 + 127.5;
        s.normals[k * 4 + 1] = Math.max(-1, Math.min(1, (h[k - COLS] - h[k + COLS]) * GAIN)) * 127.5 + 127.5;
      }
      render(now / 1000);
      if (quiet < QUIET_S) return true;
      let fastest = 0;
      for (let k = 0; k < s.v.length; k += 1) fastest = Math.max(fastest, Math.abs(s.v[k]));
      return fastest > STILL || Math.abs((tilt.current ?? 0) / 15 - s.lean) > 0.005;
    });
    wake.current = () => { quiet = 0; loop.wake(); };
    const unsub = subscribeTilt(() => wake.current());
    return () => { unsub(); wake.current = () => {}; loop.stop(); };
  }, [ready, animate, tilt, controlRef]);

  return <canvas ref={canvas} aria-hidden="true" className={styles.water} data-ready={ready || undefined} />;
}
