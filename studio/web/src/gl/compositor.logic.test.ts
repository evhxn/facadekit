import { afterEach, describe, expect, it } from "vitest";
import type { Asset, Clip, Project } from "../api/types";
import {
  PreviewCompositor,
  activeClips,
  clipUniforms,
  fadeFactor,
  mapViewport,
  sourceTimeMs,
} from "./compositor";
import { applyH } from "./homography";

const clip = (o: Partial<Clip>): Clip => ({
  id: "c",
  asset_id: "a",
  generator: null,
  surface_id: "canvas",
  start_ms: 0,
  duration_ms: 1000,
  in_offset_ms: 0,
  loop: false,
  fit: "stretch",
  opacity: 1,
  fade_in_ms: 0,
  fade_out_ms: 0,
  blend: "normal",
  ...o,
});
const asset = (o: Partial<Asset>): Asset => ({
  id: "a",
  kind: "video",
  filename: "a.mp4",
  original_name: "a.mp4",
  width: 100,
  height: 100,
  duration_ms: 2000,
  fps: 30,
  has_audio: false,
  has_alpha: false,
  ...o,
});
const project = (clips: Clip[][]): Project =>
  ({
    schema_version: 1,
    id: "p",
    name: "p",
    revision: 1,
    projector: { width: 1920, height: 1080, fps: 30 },
    calibration_id: null,
    surfaces: [],
    assets: [asset({})],
    timeline: {
      duration_ms: 10000,
      audio_asset_id: null,
      tracks: clips.map((cs, i) => ({ id: `t${i}`, name: `t${i}`, clips: cs })),
    },
    markers: [],
    fpp: { host: null, playlist_name: null },
  }) as Project;

describe("activeClips", () => {
  it("returns track order, excludes out-of-range, includes generators", () => {
    const p = project([
      [clip({ id: "a" }), clip({ id: "late", start_ms: 500 })],
      [clip({ id: "gen", asset_id: null, generator: { type: "solid", params: {} } })],
      [clip({ id: "b" })],
    ]);
    expect(activeClips(p, 100).map((c) => c.id)).toEqual(["a", "gen", "b"]);
    expect(activeClips(p, 600).map((c) => c.id)).toEqual(["a", "late", "gen", "b"]);
    expect(activeClips(p, 1600)).toEqual([]);
  });
});

describe("sourceTimeMs", () => {
  it("loops, holds, and ignores for images", () => {
    expect(sourceTimeMs(clip({ loop: true }), asset({}), 2500)).toBe(500);
    expect(sourceTimeMs(clip({ loop: false }), asset({}), 2500)).toBe(2500);
    expect(sourceTimeMs(clip({}), asset({ kind: "image", duration_ms: null }), 2500)).toBe(0);
  });
});

describe("fadeFactor", () => {
  it("ramps", () => {
    expect(fadeFactor(clip({ fade_in_ms: 1000, duration_ms: 5000 }), 500)).toBeCloseTo(0.5);
    expect(fadeFactor(clip({}), 500)).toBe(1);
    expect(
      fadeFactor(clip({ duration_ms: 400, fade_in_ms: 400, fade_out_ms: 400 }), 200),
    ).toBeCloseTo(0.25);
  });
});

describe("clipUniforms", () => {
  it("stretch on canvas", () => {
    const u = clipUniforms(project([[clip({})]]), clip({}), asset({}), 640, 360)!;
    expect(u.dst).toEqual([0, 0, 1, 1]);
    expect(u.src).toEqual([0, 0, 1, 1]);
    const p = applyH(u.invH, [1920, 1080]);
    expect(p[0]).toBeCloseTo(1, 6);
    expect(p[1]).toBeCloseTo(1, 6);
  });
  it("missing surface gives null", () => {
    expect(clipUniforms(project([]), clip({ surface_id: "nope" }), asset({}), 10, 10)).toBeNull();
  });
});

describe("mapViewport", () => {
  it("fills a buffer that is a uniform scale of the project", () => {
    expect(mapViewport(1920, 1080, 1920, 1080)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(mapViewport(960, 540, 1920, 1080)).toEqual({ x: 0, y: 0, w: 960, h: 540 });
    expect(mapViewport(480, 270, 480, 270)).toEqual({ x: 0, y: 0, w: 480, h: 270 });
  });
  it("letterboxes a buffer with a different aspect, centred", () => {
    expect(mapViewport(1280, 1024, 1920, 1080)).toEqual({ x: 0, y: 152, w: 1280, h: 720 });
    expect(mapViewport(810, 1440, 1920, 1080)).toEqual({ x: 0, y: 492, w: 810, h: 456 });
  });
  it("clamps to at least 1 px on a degenerate buffer", () => {
    expect(mapViewport(1, 1, 1920, 1080)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});

/**
 * Recording WebGL2 stand-in: returns ready values for state queries and records every call.
 */
function mockGl() {
  const calls: Array<[string, ...unknown[]]> = [];
  const gl = new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === "symbol") return undefined;
        if (prop === "getShaderParameter" || prop === "getProgramParameter") {
          return () => true;
        }
        if (prop === "getShaderInfoLog" || prop === "getProgramInfoLog") {
          return () => "";
        }
        if (prop === "getUniformLocation") {
          return (_p: unknown, name: string) => ({ __u: name });
        }
        if (prop === "createShader" || prop === "createProgram") {
          return () => `mock-${String(prop)}`;
        }
        return (...args: unknown[]) => {
          calls.push([prop, ...args]);
        };
      },
    },
  ) as unknown as WebGL2RenderingContext;
  return { gl, calls };
}

function renderOnce(bufW: number, bufH: number) {
  const { gl, calls } = mockGl();
  const canvas = {
    width: bufW,
    height: bufH,
    getContext: () => gl,
  } as unknown as HTMLCanvasElement;
  const comp = new PreviewCompositor(canvas, { assetUrl: () => "unused" });
  const gen = clip({ id: "gen", asset_id: null, generator: { type: "solid", params: {} } });
  comp.setProject(project([[gen]]));
  comp.render(1000, false);
  return calls;
}

const realRaf = globalThis.requestAnimationFrame;

/** Replace the global rAF with a manual queue so coalescing is deterministic. */
function queueRaf(): { flush: () => void; restore: () => void } {
  const queue: Array<() => void> = [];
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    configurable: true,
    writable: true,
    value: (cb: () => void) => {
      queue.push(cb);
      return queue.length;
    },
  });
  return {
    flush: () => {
      const batch = [...queue];
      queue.length = 0;
      for (const cb of batch) cb();
    },
    restore: () =>
      Object.defineProperty(globalThis, "requestAnimationFrame", {
        configurable: true,
        writable: true,
        value: realRaf,
      }),
  };
}

/** A compositor over two video clips whose underlying video elements we can drive. */
function twoSourceCompositor(onInvalidate: () => void) {
  const { gl } = mockGl();
  const canvas = { width: 100, height: 100, getContext: () => gl } as unknown as HTMLCanvasElement;
  const comp = new PreviewCompositor(canvas, { assetUrl: () => "unused", onInvalidate });
  const p = project([
    [clip({ id: "a", asset_id: "a1" })],
    [clip({ id: "b", asset_id: "a2" })],
  ]);
  p.assets = [asset({ id: "a1" }), asset({ id: "a2" })];
  comp.setProject(p);
  const entries = (comp as unknown as { sources: Map<string, { source: { video: HTMLVideoElement } }> }).sources;
  const videos = [...entries.values()].map((e) => e.source.video);
  return { comp, videos };
}

describe("onInvalidate (T-210)", () => {
  afterEach(() => {
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      configurable: true,
      writable: true,
      value: realRaf,
    });
  });

  it("coalesces same-frame events from two sources into one onInvalidate", () => {
    const raf = queueRaf();
    let n = 0;
    const { videos } = twoSourceCompositor(() => n++);
    expect(videos).toHaveLength(2);
    for (const v of videos) v.dispatchEvent(new Event("seeked"));
    expect(n).toBe(0); // queued for the next frame, not yet delivered
    raf.flush();
    expect(n).toBe(1);
  });

  it("does not call onInvalidate after dispose", () => {
    const raf = queueRaf();
    let n = 0;
    const { comp, videos } = twoSourceCompositor(() => n++);
    comp.dispose();
    for (const v of videos) v.dispatchEvent(new Event("seeked"));
    raf.flush();
    expect(n).toBe(0);
  });
});

describe("render framing (T-218)", () => {
  it("normalises by the project resolution, not the buffer", () => {
    const calls = renderOnce(960, 540);
    const viewports = calls.filter(([n]) => n === "viewport");
    // 16:9 buffer at half scale: the clear pass and the content pass both fill the buffer.
    expect(viewports).toEqual([
      ["viewport", 0, 0, 960, 540],
      ["viewport", 0, 0, 960, 540],
    ]);
    const size = calls.find(
      ([n, ...a]) => n === "uniform2f" && (a[0] as { __u?: string })?.__u === "u_size",
    );
    expect(size).toEqual(["uniform2f", { __u: "u_size" }, 1920, 1080]);
  });
  it("letterboxes a buffer whose aspect differs from the project", () => {
    const calls = renderOnce(1280, 1024);
    const viewports = calls.filter(([n]) => n === "viewport");
    expect(viewports).toEqual([
      ["viewport", 0, 0, 1280, 1024],
      ["viewport", 0, 152, 1280, 720],
    ]);
  });
});
