import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Project } from "../api/types";
import ProjectorPage from "./ProjectorPage";
import type { ServerMessage } from "./projectorSocket";

/** The one mock of the API client: project loads resolve after 500 ms of (fake) time. */
const getProjectMock = vi.hoisted(() => vi.fn());
const assetUrlMock = vi.hoisted(() =>
  vi.fn((pid: string, aid: string) => `/api/v1/projects/${pid}/assets/${aid}/file`),
);
vi.mock("../api/client", () => ({ getProject: getProjectMock, assetUrl: assetUrlMock }));

/** The socket: capture the handlers so the test can feed server messages; open at once. */
const socketHandlers = vi.hoisted(
  () => [] as Array<{ onOpen?: () => void; onMessage?: (m: unknown) => unknown }>,
);
vi.mock("./projectorSocket", () => ({
  connectProjector: (h: { onOpen?: () => void; onMessage?: (m: unknown) => unknown }) => {
    socketHandlers.push(h);
    h.onOpen?.();
    return { close: () => undefined, sendHello: () => undefined, ack: () => undefined };
  },
}));

/** A recording WebGL2 stand-in: compiles and links happily, records every draw-ish call. */
interface FakeGL {
  calls: string[];
  [key: string]: unknown;
}
const NO_OPS = [
  "shaderSource",
  "compileShader",
  "attachShader",
  "bindAttribLocation",
  "linkProgram",
  "enable",
  "disable",
  "bindTexture",
  "pixelStorei",
  "texImage2D",
  "texParameteri",
  "bindBuffer",
  "bufferData",
  "vertexAttribPointer",
  "vertexAttrib3f",
  "uniform2f",
  "uniform1i",
  "uniform1f",
  "uniform3f",
  "uniform4f",
  "uniformMatrix3fv",
  "activeTexture",
  "useProgram",
  "drawArrays",
  "drawElements",
  "blendFunc",
  "viewport",
  "clearColor",
  "clear",
  "deleteTexture",
  "deleteProgram",
  "deleteBuffer",
  "enableVertexAttribArray",
  "disableVertexAttribArray",
];
function makeFakeGl(): FakeGL {
  const gl = { calls: [] as string[] } as FakeGL;
  gl.getShaderParameter = () => true;
  gl.getProgramParameter = () => true;
  gl.getShaderInfoLog = () => "";
  gl.getProgramInfoLog = () => "";
  gl.getUniformLocation = () => ({ location: true });
  gl.createShader = () => ({ shader: true });
  gl.createProgram = () => ({ program: true });
  gl.createBuffer = () => ({ buffer: true });
  gl.createTexture = () => ({ texture: true });
  for (const name of NO_OPS) gl[name] = () => gl.calls.push(name);
  return gl;
}
/** A no-op 2D context: property sets are kept, every method call is a no-op. */
function makeFake2d(): CanvasRenderingContext2D {
  const target: Record<PropertyKey, unknown> = {};
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      return () => undefined;
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}
const FAKE_2D = makeFake2d();

const glByCanvas = new Map<HTMLCanvasElement, FakeGL>();
function fakeGlFor(canvas: HTMLCanvasElement): FakeGL {
  let gl = glByCanvas.get(canvas);
  if (!gl) {
    gl = makeFakeGl();
    glByCanvas.set(canvas, gl);
  }
  return gl;
}

/** A project whose only clip is a generator, so no asset loading or GL textures are needed. */
function makeProject(id: string): Project {
  return {
    schema_version: 1,
    id,
    name: id,
    revision: 1,
    projector: { width: 1920, height: 1080, fps: 30 },
    calibration_id: null,
    surfaces: [],
    assets: [],
    timeline: {
      duration_ms: 30000,
      audio_asset_id: null,
      tracks: [
        {
          id: "trk_1",
          name: "A",
          clips: [
            {
              id: "clip_1",
              asset_id: null,
              generator: { type: "solid", params: { color: "#ff0000" } },
              surface_id: "canvas",
              start_ms: 0,
              duration_ms: 30000,
              in_offset_ms: 0,
              loop: false,
              fit: "stretch",
              opacity: 1,
              fade_in_ms: 0,
              fade_out_ms: 0,
              blend: "normal",
            },
          ],
        },
      ],
    },
    markers: [],
    fpp: { host: null, playlist_name: null },
  };
}
const PROJECTS: Record<string, Project> = { A: makeProject("A"), B: makeProject("B") };

/** The 2D page canvas and the live canvas the renderer appends into the same root. */
function baseCanvas(): HTMLCanvasElement {
  const canvases = document.querySelectorAll("canvas");
  expect(canvases.length).toBe(2);
  return canvases[0]!;
}
function liveCanvas(): HTMLCanvasElement {
  const canvases = baseCanvas().parentElement!.querySelectorAll("canvas");
  expect(canvases.length).toBe(2);
  return canvases[1]!;
}
function fire(msg: ServerMessage): void {
  const h = socketHandlers[0];
  expect(h).toBeDefined();
  act(() => {
    void (h!.onMessage as (m: ServerMessage) => unknown)?.(msg);
  });
}
const compositor = (seq: number, project_id: string): ServerMessage => ({
  type: "compositor",
  seq,
  project_id,
});

/** Advance the fake clock inside act, letting promise callbacks and React flush. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** Count assignments to a canvas's width/height (any assignment resets its buffer). */
function trapSizeAssignments(canvas: HTMLCanvasElement): { width: number; height: number } {
  const counts = { width: 0, height: 0 };
  for (const prop of ["width", "height"] as const) {
    const proto = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop)!;
    Object.defineProperty(canvas, prop, {
      configurable: true,
      enumerable: proto.enumerable,
      get: () => proto.get!.call(canvas),
      set: (v: number) => {
        counts[prop]++;
        proto.set!.call(canvas, v);
      },
    });
  }
  return counts;
}

beforeEach(() => {
  glByCanvas.clear();
  socketHandlers.length = 0;
  getProjectMock
    .mockReset()
    .mockImplementation(
      // A 500 ms "network" round trip for every project load.
      (id: string) =>
        new Promise<Project>((resolve) =>
          setTimeout(() => resolve(PROJECTS[id] ?? PROJECTS["A"]!), 500),
        ),
    );
  assetUrlMock.mockClear();
  // Timers only (not queueMicrotask or rAF): React's own scheduling stays real.
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  // 16 ms frames, driven by the fake clock.
  vi.stubGlobal(
    "requestAnimationFrame",
    (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16),
  );
  vi.stubGlobal(
    "cancelAnimationFrame",
    (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
  );
  // A stub canvas: one GL context per element, a no-op 2D context.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    type?: string | null,
  ) {
    if (type === "webgl2") return fakeGlFor(this) as unknown as WebGL2RenderingContext;
    return FAKE_2D;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("live renderer", () => {
  test("re-asserted shows reuse one canvas and one GL context, without re-fetching", async () => {
    render(<ProjectorPage />);
    fire(compositor(1, "A"));
    await advance(500); // A resolves and loads
    const live = liveCanvas();
    const gl = glByCanvas.get(live);
    expect(gl).toBeDefined();
    expect(getProjectMock).toHaveBeenCalledTimes(1);

    // The window reconnects (or the hub re-asserts): same parent, same show.
    fire(compositor(2, "A"));
    await advance(100);
    expect(liveCanvas()).toBe(live);
    expect(glByCanvas.get(liveCanvas())).toBe(gl);
    expect(getProjectMock).toHaveBeenCalledTimes(1); // no re-fetch
  });

  test("keeps the last frame across a project re-fetch: no buffer clear or resize", async () => {
    render(<ProjectorPage />);
    fire(compositor(1, "A"));
    await advance(500); // A resolves and loads
    await advance(16); // first frame of A
    const live = liveCanvas();
    const gl = glByCanvas.get(live)!;
    expect(live.style.visibility).toBe("visible");

    // A is being drawn every frame.
    const before = gl.calls.length;
    await advance(16);
    expect(gl.calls.slice(before)).toContain("clear");
    expect(gl.calls.slice(before)).toContain("drawArrays");

    // B is requested while A's frame is on screen; the fetch takes 500 ms.
    const sizeAssignments = trapSizeAssignments(live);
    const width = live.width;
    const height = live.height;
    fire(compositor(3, "B"));
    expect(live.style.visibility).toBe("visible"); // not reset to hidden
    expect(getProjectMock).toHaveBeenLastCalledWith("B");

    // Every frame while B is in flight keeps drawing (the last frame of A persists);
    // the buffer is never resized or reset (a width assignment would clear it black).
    for (let i = 0; i < 12; i++) {
      const beforeFrame = gl.calls.length;
      await advance(16);
      const added = gl.calls.slice(beforeFrame);
      expect(added).toContain("clear");
      expect(added).toContain("drawArrays");
      expect(live.style.visibility).toBe("visible");
    }
    expect(sizeAssignments).toEqual({ width: 0, height: 0 });
    expect(live.width).toBe(width);
    expect(live.height).toBe(height);

    // B lands and frames continue with it.
    await advance(500);
    const beforeB = gl.calls.length;
    await advance(16);
    expect(gl.calls.slice(beforeB)).toContain("drawArrays");
  });
});

describe("mismatch indicator", () => {
  test("appears on a non-exact window, updates on resize, hides after 5 s", async () => {
    render(<ProjectorPage />); // jsdom window: 1024 x 768 at dpr 1
    fire(compositor(1, "A"));
    expect(screen.queryByRole("status")).toBeNull(); // nothing loaded yet
    await advance(500); // the project resolves
    let note = screen.getByRole("status");
    expect(note.textContent).toContain("Window 1024×768 — projector 1920×1080");
    expect(note.textContent).toContain("Go fullscreen on the projector");

    // It hides itself after 5 s.
    await advance(5000);
    expect(screen.queryByRole("status")).toBeNull();

    // A resize re-arms it with the new numbers.
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1512 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 838 });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    note = screen.getByRole("status");
    expect(note.textContent).toContain("Window 1512×838 — projector 1920×1080");
    await advance(5000);
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("is absent when the window is exactly the projector resolution", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1920 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 1080 });
    render(<ProjectorPage />);
    fire(compositor(1, "A"));
    await advance(500);
    expect(screen.queryByRole("status")).toBeNull();
    await advance(5000);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
