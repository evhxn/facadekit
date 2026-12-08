import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Asset, Project } from "../api/types";
import { useToasts } from "../components/toast";
import { useProjectStore } from "../state/projectStore";
import { EFFECT_DRAG_TYPE } from "./arrange/MediaLibrary";
import ArrangePage from "./ArrangePage";

const mocks = vi.hoisted(() => ({
  deleteAsset: vi.fn(),
  uploadAsset: vi.fn(),
  projectorShow: vi.fn(),
  projectorTransport: vi.fn(),
  analyzeAsset: vi.fn(),
}));

const events = vi.hoisted(() => ({ waitForJob: vi.fn() }));
vi.mock("../api/events", async (orig) => ({
  ...(await orig<typeof import("../api/events")>()),
  ...events,
}));

vi.mock("../api/client", async (orig) => ({
  ...(await orig<typeof import("../api/client")>()),
  ...mocks,
}));

vi.mock("../gl/compositor", () => ({
  PreviewCompositor: class {
    setProject() {}
    render() {}
    dispose() {}
  },
}));

import { ApiError } from "../api/client";

const video: Asset = {
  id: "ast_v",
  kind: "video",
  filename: "v.mp4",
  original_name: "clip.mp4",
  width: 640,
  height: 360,
  duration_ms: 8000,
  fps: 30,
  has_audio: false,
  has_alpha: false,
};
const audio: Asset = {
  id: "ast_a",
  kind: "audio",
  filename: "a.mp3",
  original_name: "song.mp3",
  width: null,
  height: null,
  duration_ms: 90000,
  fps: null,
  has_audio: true,
  has_alpha: false,
};

function baseProject(): Project {
  return {
    schema_version: 1,
    id: "prj_1",
    name: "Test",
    revision: 1,
    projector: { width: 1920, height: 1080, fps: 30 },
    calibration_id: null,
    surfaces: [],
    assets: [video, audio],
    timeline: { duration_ms: 60000, audio_asset_id: null, tracks: [] },
    markers: [],
    fpp: { host: null, playlist_name: null },
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/p/prj_1/arrange"]}>
      <Routes>
        <Route path="/p/:projectId/arrange" element={<ArrangePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const project = () => useProjectStore.getState().project!;
const clips = () => project().timeline.tracks.flatMap((t) => t.clips);

describe("ArrangePage", () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset().mockResolvedValue(undefined));
    useProjectStore.setState({
      project: baseProject(),
      dirty: false,
      saving: false,
      error: null,
      saveNow: vi.fn().mockResolvedValue(undefined),
    });
  });
  afterEach(cleanup);

  it("adds a clip with the default values", () => {
    renderPage();
    fireEvent.click(screen.getByText("Add clip"));
    fireEvent.click(screen.getByText("Add to timeline"));
    const tracks = project().timeline.tracks;
    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.clips).toHaveLength(1);
    expect(tracks[0]!.clips[0]).toMatchObject({
      asset_id: "ast_v",
      generator: null,
      surface_id: "canvas",
      start_ms: 0,
      duration_ms: 60000,
      in_offset_ms: 0,
      loop: true,
      fit: "fill",
      opacity: 1,
      fade_in_ms: 0,
      fade_out_ms: 0,
      blend: "normal",
    });
  });

  it("stores seconds as integer milliseconds", () => {
    renderPage();
    fireEvent.click(screen.getByText("Add clip"));
    // The duration field lives in the inspector's Timing tab (T-215).
    fireEvent.click(screen.getByRole("tab", { name: "Timing" }));
    fireEvent.change(screen.getByLabelText("Duration (s)"), { target: { value: "12.5" } });
    fireEvent.click(screen.getByText("Add to timeline"));
    expect(project().timeline.tracks[0]!.clips[0]!.duration_ms).toBe(12500);
    fireEvent.change(screen.getByLabelText("Timeline duration (s)"), {
      target: { value: "12.5" },
    });
    expect(project().timeline.duration_ms).toBe(12500);
  });

  it("uses an audio asset as show audio and adopts its duration", () => {
    renderPage();
    fireEvent.click(screen.getByText("Use as show audio"));
    expect(project().timeline.audio_asset_id).toBe("ast_a");
    expect(project().timeline.duration_ms).toBe(90000);
  });

  it("shows the specified message when the asset is in use", async () => {
    mocks.deleteAsset.mockRejectedValue(new ApiError("ASSET_IN_USE", "in use", 409));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();
    fireEvent.click(screen.getByLabelText("Delete clip.mp4"));
    await waitFor(() =>
      expect(screen.getByText("Remove the clips that use this file first.")).toBeTruthy(),
    );
    expect(project().assets).toHaveLength(2);
    confirm.mockRestore();
  });

  it("asks before deleting a media file, and keeps it when declined", () => {
    mocks.deleteAsset.mockClear();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    fireEvent.click(screen.getByLabelText("Delete clip.mp4"));
    expect(confirm).toHaveBeenCalled();
    expect(mocks.deleteAsset).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("removing a clip offers Undo, which brings it back", () => {
    useToasts.setState({ toasts: [] });
    renderPage();
    fireEvent.click(screen.getByText("Add clip"));
    fireEvent.click(screen.getByText("Add to timeline"));
    expect(clips()).toHaveLength(1);
    fireEvent.click(screen.getByText("Remove clip"));
    expect(clips()).toHaveLength(0);
    const t = useToasts.getState().toasts.find((x) => x.message === "Clip removed.");
    expect(t?.action?.label).toBe("Undo");
    t?.action?.run();
    expect(clips()).toHaveLength(1);
  });

  it("a timeline clip is reachable by keyboard: Enter selects, Enter again opens, Delete removes it", () => {
    useToasts.setState({ toasts: [] });
    renderPage();
    fireEvent.click(screen.getByText("Add clip"));
    fireEvent.click(screen.getByText("Add to timeline"));
    fireEvent.click(screen.getByText("Close"));
    const bar = screen.getByRole("button", { name: "Clip clip.mp4" });
    expect(bar.tabIndex).toBe(0);
    expect(bar.getAttribute("aria-pressed")).toBe("false");
    // Enter on an unselected clip selects it; the inspector follows the selection.
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(bar.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("form", { name: "Clip" })).toBeTruthy();
    // Enter on the already selected clip opens it (the double-click path).
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(screen.getByRole("form", { name: "Clip" })).toBeTruthy();
    fireEvent.click(screen.getByText("Close"));
    fireEvent.keyDown(screen.getByRole("button", { name: "Clip clip.mp4" }), { key: "Delete" });
    expect(clips()).toHaveLength(0);
    expect(useToasts.getState().toasts.some((x) => x.message === "Clip removed.")).toBe(true);
  });

  it("arrow keys move the timeline focus between clips on a layer, and Enter picks the new focus", () => {
    useProjectStore.setState({
      project: {
        ...baseProject(),
        timeline: {
          duration_ms: 60000,
          audio_asset_id: null,
          tracks: [
            {
              id: "trk_1",
              name: "Layer 1",
              clips: [
                {
                  id: "clp_a",
                  asset_id: "ast_v",
                  generator: null,
                  surface_id: "canvas",
                  start_ms: 0,
                  duration_ms: 5000,
                  in_offset_ms: 0,
                  loop: true,
                  fit: "fill",
                  opacity: 1,
                  fade_in_ms: 0,
                  fade_out_ms: 0,
                  blend: "normal",
                },
                {
                  id: "clp_b",
                  asset_id: "ast_v",
                  generator: null,
                  surface_id: "canvas",
                  start_ms: 10000,
                  duration_ms: 5000,
                  in_offset_ms: 0,
                  loop: true,
                  fit: "fill",
                  opacity: 1,
                  fade_in_ms: 0,
                  fade_out_ms: 0,
                  blend: "normal",
                },
              ],
            },
          ],
        },
      },
    });
    renderPage();
    const [first, second] = screen.getAllByRole("button", { name: "Clip clip.mp4" });
    // Roving tabindex: one Tab stop per layer row, the first clip by start time.
    expect(first!.tabIndex).toBe(0);
    expect(second!.tabIndex).toBe(-1);
    first!.focus();
    fireEvent.keyDown(first!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second!, { key: "Enter" });
    expect(second!.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("form", { name: "Clip" })).toBeTruthy();
  });

  it("the timeline has visible zoom buttons", () => {
    renderPage();
    const zoomIn = screen.getByRole("button", { name: "Zoom in the timeline" });
    const before = screen.getAllByText(/^\d+s$/).length;
    fireEvent.click(zoomIn);
    fireEvent.click(zoomIn);
    fireEvent.click(zoomIn);
    expect(screen.getAllByText(/^\d+s$/).length).not.toBe(before);
  });

  it("drops a media-library asset on the timeline to create a clip", () => {
    renderPage();
    const content = screen.getByTestId("new-layer-row").parentElement!;
    fireEvent.drop(content, {
      dataTransfer: { types: ["application/x-facadekit-asset"], getData: () => "ast_v" },
    });
    const clips = project().timeline.tracks[0]!.clips;
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({ asset_id: "ast_v", duration_ms: 8000, surface_id: "canvas" });
  });

  it("a dropped asset gets the smart fit, not always fill (T-226)", () => {
    const fitOf = () => project().timeline.tracks[0]!.clips[0]!.fit;
    const drop = () => {
      const content = screen.getByTestId("new-layer-row").parentElement!;
      fireEvent.drop(content, {
        dataTransfer: { types: ["application/x-facadekit-asset"], getData: () => "ast_v" },
      });
    };
    // A 16:9 video on the 16:9 whole frame: shapes match, so it fills.
    renderPage();
    drop();
    expect(fitOf()).toBe("fill");
    cleanup();

    // The same video on a tall 9:16 door would lose two thirds of itself: it fits instead.
    const tall = baseProject();
    tall.surfaces = [
      {
        id: "srf_door",
        name: "Door",
        quad: [
          [0, 0],
          [90, 0],
          [90, 160],
          [0, 160],
        ],
        aspect: 0.5625,
        feather_px: 0,
        mask: null,
        mesh: null,
      } as Project["surfaces"][number],
    ];
    useProjectStore.setState({ project: tall });
    renderPage();
    drop();
    expect(fitOf()).toBe("fit");
  });

  it("deletes the selected timeline clip with Delete and undoes it with Ctrl+Z", () => {
    renderPage();
    fireEvent.click(screen.getByText("Add clip"));
    fireEvent.click(screen.getByText("Add to timeline"));
    const bar = screen.getByRole("button", { name: "Clip clip.mp4" });
    fireEvent.keyDown(bar.closest("[aria-label='Timeline']")!, { key: "Delete" });
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toHaveLength(0);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(project().timeline.tracks.flatMap((t) => t.clips)).toHaveLength(1);
  });

  it("makes library cards draggable with the asset id", () => {
    renderPage();
    const card = screen.getByLabelText("Delete clip.mp4").closest("li")!;
    expect(card.getAttribute("draggable")).toBe("true");
    const setData = vi.fn();
    fireEvent.dragStart(card, { dataTransfer: { setData } });
    expect(setData).toHaveBeenCalledWith("application/x-facadekit-asset", "ast_v");
  });

  it("adds a solid effect clip when there are no media assets", () => {
    useProjectStore.setState({ project: { ...baseProject(), assets: [] } });
    renderPage();
    fireEvent.click(screen.getByText("Add clip"));
    fireEvent.click(screen.getByText("Add to timeline"));
    const clip = project().timeline.tracks[0]!.clips[0]!;
    expect(clip.asset_id).toBeNull();
    expect(clip.generator?.type).toBe("solid");
    expect(screen.getByRole("button", { name: "Clip Effect: Solid colour" })).toBeTruthy();
    expect(screen.queryByText("Missing file")).toBeNull();
    // The clip table that used to repeat the label is gone (T-215): only the bar shows it.
    expect(screen.getAllByText("Effect: Solid colour")).toHaveLength(1);
  });

  it("adds a user marker at the playhead when M is pressed", () => {
    renderPage();
    const content = screen.getByTestId("new-layer-row").parentElement!;
    // jsdom has no PointerEvent: a MouseEvent of the same type carries the coordinates.
    const ptr = (type: string) =>
      fireEvent(content, new MouseEvent(type, { clientX: 100, clientY: 5, bubbles: true }));
    ptr("pointerdown");
    ptr("pointerup");
    fireEvent.keyDown(window, { key: "m" });
    expect(project().markers).toEqual([{ t_ms: 2000, kind: "user" }]);
    fireEvent(
      screen.getByLabelText("User marker at 2.00 s"),
      new MouseEvent("pointerdown", { button: 0, bubbles: true }),
    );
    fireEvent.keyDown(window, { key: "Delete" });
    expect(project().markers).toEqual([]);
  });

  it("Find beats analyses the show audio and reloads the project", async () => {
    const load = vi.fn().mockResolvedValue(undefined);
    useProjectStore.setState({
      project: {
        ...baseProject(),
        timeline: { duration_ms: 60000, audio_asset_id: "ast_a", tracks: [] },
      },
      load,
    });
    mocks.analyzeAsset.mockResolvedValue({ job_id: "job_1" });
    events.waitForJob.mockResolvedValue({
      id: "job_1",
      state: "succeeded",
      progress: 1,
      error: null,
    });
    renderPage();
    fireEvent.click(screen.getByText("Find beats"));
    await waitFor(() => expect(load).toHaveBeenCalledWith("prj_1"));
    expect(mocks.analyzeAsset).toHaveBeenCalledWith("prj_1", "ast_a");
  });

  it("explains when beat detection is not installed", async () => {
    useProjectStore.setState({
      project: {
        ...baseProject(),
        timeline: { duration_ms: 60000, audio_asset_id: "ast_a", tracks: [] },
      },
    });
    mocks.analyzeAsset.mockResolvedValue({ job_id: "job_1" });
    events.waitForJob.mockResolvedValue({
      id: "job_1",
      state: "failed",
      progress: 0,
      error: { code: "AI_UNAVAILABLE", message: "x" },
    });
    renderPage();
    fireEvent.click(screen.getByText("Find beats"));
    await waitFor(() =>
      expect(
        screen.getByText("Beat detection is not installed. See the docs to add it."),
      ).toBeTruthy(),
    );
  });

  it("drops an effect from the library on the timeline to create a generator clip", () => {
    renderPage();
    const content = screen.getByTestId("timeline-content");
    // jsdom has no DragEvent with coordinates: a MouseEvent plus a dataTransfer.
    const drop = new MouseEvent("drop", { bubbles: true, clientX: 100, clientY: 0 });
    Object.defineProperty(drop, "dataTransfer", {
      value: {
        types: [EFFECT_DRAG_TYPE],
        getData: (t: string) => (t === EFFECT_DRAG_TYPE ? "plasma" : ""),
      },
    });
    fireEvent(content, drop);
    const clips = project().timeline.tracks[0]!.clips;
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({
      asset_id: null,
      generator: { type: "plasma" },
      start_ms: 2000, // 100 px at the default 50 px/s
      duration_ms: 60000, // the show length, since it is set
      surface_id: "canvas",
    });
  });

  it("opens a draft of the chosen generator from the Effects tab, which can be added", () => {
    renderPage();
    fireEvent.click(screen.getByRole("tab", { name: "Effects" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Plasma waves effect" }));
    expect(screen.getByRole("form", { name: "Clip" })).toBeTruthy();
    fireEvent.click(screen.getByText("Add to timeline"));
    const clip = project().timeline.tracks[0]!.clips[0]!;
    expect(clip.asset_id).toBeNull();
    expect(clip.generator?.type).toBe("plasma");
    expect(clip.duration_ms).toBe(60000);
  });
});
