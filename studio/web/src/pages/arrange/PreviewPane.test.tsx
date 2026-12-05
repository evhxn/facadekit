import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PreviewPane, { anyClipAt } from "./PreviewPane";
import { frameUrl } from "../../api/client";
import { newId, type Clip, type Project } from "../../api/types";
import { Transport } from "./transport";

vi.mock("../../api/events", () => ({
  connectEvents: vi.fn(() => () => {}),
}));

vi.mock("../../api/client", () => ({
  ApiError: class ApiError extends Error {
    code: string;
    status: number;
    constructor(code: string, message: string, status = 500) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
  projectorStatus: vi.fn().mockResolvedValue({
    connected: false,
    width: null,
    height: null,
    dpr: null,
    mode: "blank",
  }),
  assetUrl: vi.fn((pid: string, aid: string) => `/api/v1/projects/${pid}/assets/${aid}/file`),
  frameUrl: vi.fn((pid: string, tMs: number, scale: number) =>
    `/api/v1/projects/${pid}/frame?t_ms=${tMs}&scale=${scale}`,
  ),
  projectorShow: vi.fn().mockResolvedValue({}),
  projectorTransport: vi.fn().mockResolvedValue({}),
  assetThumbUrl: vi.fn((pid: string, aid: string) => `/api/v1/projects/${pid}/assets/${aid}/thumb`),
  deleteAsset: vi.fn().mockResolvedValue({}),
  uploadAsset: vi.fn().mockResolvedValue({}),
  getProject: vi.fn(),
  putProject: vi.fn(),
}));

const clip = (id: string, start_ms: number, duration_ms: number): Clip => ({
  id,
  asset_id: null,
  generator: { type: "solid", params: { color: "#ffffff" } },
  surface_id: "canvas",
  start_ms,
  duration_ms,
  in_offset_ms: 0,
  loop: true,
  fit: "fill",
  opacity: 1,
  fade_in_ms: 0,
  fade_out_ms: 0,
  blend: "normal",
});

function makeProject(clips: Clip[]): Project {
  return {
    schema_version: 1,
    id: "prj_1",
    name: "Test",
    revision: 1,
    projector: { width: 1920, height: 1080, fps: 30 },
    calibration_id: null,
    surfaces: [],
    assets: [],
    timeline: { duration_ms: 60000, audio_asset_id: null, tracks: [{ id: newId("trk"), name: "Track 1", clips }] },
    markers: [],
    fpp: { host: null, playlist_name: null },
  };
}

function still() {
  return screen.queryByAltText("Exact rendered frame") as HTMLImageElement | null;
}

describe("PreviewPane exact still (T-211)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(frameUrl).mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders no house control of any kind (D-1: fully automatic)", () => {
    const project = makeProject([clip("a", 0, 10000)]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(/house/i)).toBeNull();
  });

  it("anyClipAt reports the half-open clip window", () => {
    const p = makeProject([clip("a", 5000, 1000)]);
    expect(anyClipAt(p, 4999)).toBe(false);
    expect(anyClipAt(p, 5000)).toBe(true);
    expect(anyClipAt(p, 5999)).toBe(true);
    expect(anyClipAt(p, 6000)).toBe(false);
    expect(anyClipAt(makeProject([]), 1000)).toBe(false);
  });

  it("a failing still shows the badge and retries exactly once after 2 s", async () => {
    const project = makeProject([clip("a", 0, 10000)]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);

    // Paused at t=0 with a clip in view: the still is requested half a second later.
    await actAsync(() => vi.advanceTimersByTime(500));
    expect(vi.mocked(frameUrl)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(frameUrl)).toHaveBeenCalledWith("prj_1", 0, 0.5);
    const img = still()!;
    const firstSrc = img.getAttribute("src");
    expect(firstSrc).toContain("rev=");
    expect(screen.queryByText("Exact frame unavailable")).toBeNull();

    fireEvent.error(img);
    expect(screen.getByText("Exact frame unavailable")).toBeTruthy();

    // The single automatic retry, two seconds later (a fresh request for the same frame);
    // the badge stays up while it is in flight.
    await actAsync(() => vi.advanceTimersByTime(2000));
    const retriedSrc = still()!.getAttribute("src");
    expect(retriedSrc).not.toBeNull();
    expect(retriedSrc!).not.toEqual(firstSrc);
    expect(retriedSrc).toContain("retry=1");
    expect(screen.getByText("Exact frame unavailable")).toBeTruthy();

    // A second failure keeps the badge but does not retry again.
    fireEvent.error(still()!);
    expect(screen.getByText("Exact frame unavailable")).toBeTruthy();
    await actAsync(() => vi.advanceTimersByTime(10000));
    expect(still()!.getAttribute("src")).toBe(retriedSrc);
    expect(screen.getByText("Exact frame unavailable")).toBeTruthy();
  });

  it("does not request a still when no clip is active at t", async () => {
    const project = makeProject([clip("a", 5000, 1000)]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);

    // t=0 is before the clip: no request, no img, the live picture stays.
    await actAsync(() => vi.advanceTimersByTime(1000));
    expect(vi.mocked(frameUrl)).not.toHaveBeenCalled();
    expect(still()).toBeNull();

    // Seeking into the clip changes that.
    await actAsync(() => transport.seek(5500));
    await actAsync(() => vi.advanceTimersByTime(500));
    expect(vi.mocked(frameUrl)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(frameUrl)).toHaveBeenCalledWith("prj_1", 5500, 0.5);
  });

  it("fades the still in over 150 ms by default", async () => {
    const project = makeProject([clip("a", 0, 10000)]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);
    await actAsync(() => vi.advanceTimersByTime(500));
    const img = still()!;
    expect(img.style.opacity).toBe("0");
    expect(img.style.transition).toBe("opacity 150ms ease");
    fireEvent.load(img);
    expect(img.style.opacity).toBe("1");
    expect(screen.getByText("Final quality")).toBeTruthy();
  });

  it("omits the transition when prefers-reduced-motion is set", async () => {
    const mq = {
      matches: true,
      media: "(prefers-reduced-motion: reduce)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      onchange: null,
    } as unknown as MediaQueryList;
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue(mq));

    const project = makeProject([clip("a", 0, 10000)]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);
    await actAsync(() => vi.advanceTimersByTime(500));
    const img = still()!;
    expect(img.style.transition).toBe("none");
    fireEvent.load(img);
    expect(img.style.transition).toBe("none");
    expect(img.style.opacity).toBe("1");
  });
});

describe("PreviewPane empty-frame hint (T-220)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("an empty project, paused, says to add a clip (aria-hidden)", () => {
    const project = makeProject([]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);
    const hint = screen.getByText("Add a clip to preview it here.");
    expect(hint.getAttribute("aria-hidden")).toBe("true");
  });

  it("a clip covering t shows no hint", () => {
    const project = makeProject([clip("a", 0, 10000)]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);
    expect(screen.queryByText(/Nothing plays/)).toBeNull();
    expect(screen.queryByText(/Add a clip/)).toBeNull();
  });

  it("a clip that starts later names the quiet moment with the transport's time format", () => {
    const project = makeProject([clip("a", 5000, 1000)]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    render(<PreviewPane project={project} transport={transport} />);
    expect(screen.getByText("Nothing plays at 0:00.0.")).toBeTruthy();
  });

  it("never shows while playing, even on an empty timeline", () => {
    const project = makeProject([]);
    const transport = new Transport({ duration: () => project.timeline.duration_ms });
    transport.play();
    render(<PreviewPane project={project} transport={transport} />);
    expect(screen.queryByText(/Nothing plays/)).toBeNull();
    expect(screen.queryByText(/Add a clip/)).toBeNull();
  });
});

/** Advance fake timers inside an act() so microtasks (saveNow) flush. */
function actAsync(fn: () => void): Promise<void> {
  return act(async () => {
    fn();
    await Promise.resolve();
  });
}
