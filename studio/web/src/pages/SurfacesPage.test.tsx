import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeProject } from "../api/client.test";
import type { Project } from "../api/types";
import { useProjectStore } from "../state/projectStore";
import SurfacesPage from "./SurfacesPage";

const { projectorShow, projectorStatus, getVerification, remoteInfo } = vi.hoisted(() => ({
  projectorShow: vi.fn(),
  projectorStatus: vi.fn(),
  getVerification: vi.fn(),
  remoteInfo: vi.fn(),
}));

vi.mock("../api/client", async (orig) => ({
  ...(await orig<typeof import("../api/client")>()),
  projectorShow,
  projectorStatus,
  getVerification,
  remoteInfo,
}));

import { ApiError } from "../api/client";

function projectWithSurface(): Project {
  return makeProject({
    calibration_id: "cal_1",
    surfaces: [
      {
        id: "srf_a",
        name: "Door",
        quad: [
          [100, 100],
          [300, 100],
          [300, 200],
          [100, 200],
        ],
        mask: null,
        feather_px: 0,
        aspect: 2,
        mesh: null,
      },
    ],
    timeline: {
      duration_ms: 1000,
      audio_asset_id: null,
      tracks: [
        {
          id: "trk_1",
          name: "T",
          clips: [
            {
              id: "clp_1",
              asset_id: null,
              generator: null,
              surface_id: "srf_a",
              start_ms: 0,
              duration_ms: 1000,
              in_offset_ms: 0,
              loop: false,
              fit: "fill",
              opacity: 1,
              fade_in_ms: 0,
              fade_out_ms: 0,
            },
          ],
        },
      ],
    } as unknown as Project["timeline"],
  });
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/p/prj_1/surfaces"]}>
      <Routes>
        <Route path="/p/:projectId/surfaces" element={<SurfacesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Opens the header's Display menu (once) and returns the two toggles it holds. */
async function openDisplay() {
  const button = await screen.findByRole("button", { name: /Display/ });
  if (button.getAttribute("aria-expanded") !== "true") fireEvent.click(button);
  return button;
}
async function outlinesToggle() {
  await openDisplay();
  return screen.getByLabelText(/Show outlines on projector/) as HTMLInputElement;
}

const quad = () => useProjectStore.getState().project!.surfaces[0]!.quad;

async function selectDoorCorner0() {
  fireEvent.click(await screen.findByText("Door"));
  const canvas = screen.getByLabelText("Surface canvas");
  fireEvent.keyDown(canvas, { key: "Tab" });
  return canvas;
}

describe("SurfacesPage", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    projectorShow.mockReset().mockResolvedValue({});
    projectorStatus.mockReset().mockResolvedValue({ connected: false });
    getVerification.mockReset().mockRejectedValue(new ApiError("NOT_FOUND", "none", 404));
    useProjectStore.setState({
      project: projectWithSurface(),
      dirty: false,
      saving: false,
      error: null,
      saveNow: vi.fn().mockResolvedValue(undefined),
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("moves the selected corner with arrow keys", async () => {
    renderPage();
    const canvas = await selectDoorCorner0();
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(quad()[0]).toEqual([101, 100]);
    fireEvent.keyDown(canvas, { key: "ArrowDown", shiftKey: true });
    expect(quad()[0]).toEqual([101, 110]);
  });

  it("applies the fix suggested by the house check", async () => {
    const suggested = [
      [104, 100],
      [300, 100],
      [300, 200],
      [104, 200],
    ];
    getVerification.mockResolvedValue({
      id: "vrf_1",
      surface_quad: quad(),
      surface_mask: null,
      overlay: false,
      rig: { verdict: "stable", message: "", recommendation: "" },
      surface: {
        verdict: "fail",
        message: "The light misses the object by up to 4 px (left edge).",
        edges: [{ side: "left", advice: "Left edge spills 4 px past the object: pull it in." }],
        leakage: 0.02,
        uncovered: 0,
        max_edge_px: 4,
        suggested_quad: suggested,
        suggested_mask: null,
        suggestion_note: "",
      },
    });
    renderPage();
    fireEvent.click(await screen.findByText("Door"));
    fireEvent.click(await screen.findByRole("button", { name: "Apply suggested fix" }));
    expect(quad()).toEqual(suggested);
  });

  it("flips horizontally", async () => {
    renderPage();
    fireEvent.click(await screen.findByText("Door"));
    fireEvent.click(screen.getByText("Flip horizontally"));
    expect(quad()[0]).toEqual([300, 100]);
    expect(quad()[1]).toEqual([100, 100]);
  });

  it("deletes a used surface and its clips after confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();
    fireEvent.click(await screen.findByLabelText("Delete Door"));
    expect(confirm).toHaveBeenCalled();
    const p = useProjectStore.getState().project!;
    expect(p.surfaces).toHaveLength(0);
    expect(p.timeline.tracks[0]!.clips).toHaveLength(0);
  });

  it("keeps the surface when confirmation is declined", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    fireEvent.click(await screen.findByLabelText("Delete Door"));
    expect(useProjectStore.getState().project!.surfaces).toHaveLength(1);
  });

  it("sends outlines to the projector after an edit", async () => {
    projectorStatus.mockResolvedValue({ connected: true });
    renderPage();
    const canvas = await selectDoorCorner0();
    await waitFor(() => expect(projectorShow).toHaveBeenCalled());
    projectorShow.mockClear();
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    await waitFor(() =>
      expect(projectorShow).toHaveBeenCalledWith({
        mode: "outlines",
        project_id: "prj_1",
        selected_id: "srf_a",
      }),
    );
  });

  it("keeps the display options behind one Display menu (T-225)", async () => {
    projectorStatus.mockResolvedValue({ connected: false });
    renderPage();
    // Closed by default: no stray checkboxes or remote button in the header.
    await screen.findByRole("button", { name: /Display/ });
    expect(screen.queryByLabelText(/Show outlines on projector/)).toBeNull();
    expect(screen.queryByLabelText(/Check on the house after Magic select/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Use phone as remote" })).toBeNull();

    const outlines = await outlinesToggle();
    const group = screen.getByRole("group", { name: "Display options" });
    expect(group).toBeTruthy();
    expect(outlines.checked).toBe(false);
    fireEvent.click(outlines);
    expect(outlines.checked).toBe(true);
    fireEvent.click(outlines);
    expect(outlines.checked).toBe(false);

    const autoCheck = screen.getByLabelText(
      /Check on the house after Magic select/,
    ) as HTMLInputElement;
    expect(autoCheck.checked).toBe(true);
    fireEvent.click(autoCheck);
    expect(autoCheck.checked).toBe(false);
  });

  it("Esc closes the Display menu; the phone remote opens from it (T-225)", async () => {
    projectorStatus.mockResolvedValue({ connected: false });
    remoteInfo.mockResolvedValue({ enabled: false, urls: [] });
    renderPage();
    const button = await openDisplay();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("group", { name: "Display options" })).toBeNull();

    await openDisplay();
    fireEvent.click(screen.getByRole("button", { name: "Use phone as remote" }));
    expect(await screen.findByRole("dialog", { name: "Use phone as remote" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Display options" })).toBeNull();
    await act(async () => {});
  });

  it("turns the toggle off when the projector is not connected", async () => {
    projectorStatus.mockResolvedValue({ connected: true });
    projectorShow.mockRejectedValue(new ApiError("PROJECTOR_NOT_CONNECTED", "no", 409));
    renderPage();
    const toggle = await outlinesToggle();
    await waitFor(() => expect(toggle.checked).toBe(true));
    await waitFor(() => expect(toggle.checked).toBe(false));
    expect(screen.getByText(/Projector window is not open/)).toBeTruthy();
    await act(async () => {});
  });

  it("turning the mesh on stores a zero mesh, reset zeroes it, and outlines carry grids", async () => {
    projectorStatus.mockResolvedValue({ connected: true });
    renderPage();
    fireEvent.click(await screen.findByText("Door"));
    const surf = () => useProjectStore.getState().project!.surfaces[0]!;
    expect(surf().mesh).toBeNull();
    fireEvent.change(screen.getByLabelText(/Grid size/), { target: { value: "2" } });
    expect(surf().mesh!.cols).toBe(2);
    expect(surf().mesh!.offsets).toHaveLength(9);
    expect(surf().mesh!.offsets.every((o) => o[0] === 0 && o[1] === 0)).toBe(true);
    await waitFor(() =>
      expect(projectorShow).toHaveBeenLastCalledWith(
        expect.objectContaining({ mode: "outlines", grids: { srf_a: expect.any(Array) } }),
      ),
    );

    // Nudge centre point with the arrow keys, then reset.
    const canvas = screen.getByLabelText("Surface canvas");
    act(() => {
      useProjectStore.getState().update((d) => {
        d.surfaces[0]!.mesh!.offsets[4] = [5, -7];
      });
    });
    expect(surf().mesh!.offsets[4]).toEqual([5, -7]);
    fireEvent.click(screen.getByText("Reset bend"));
    expect(surf().mesh!.offsets.every((o) => o[0] === 0 && o[1] === 0)).toBe(true);
    expect(canvas).toBeTruthy();

    // Resize keeps the bend (resample); Off removes the mesh.
    act(() => {
      useProjectStore.getState().update((d) => {
        d.surfaces[0]!.mesh!.offsets[4] = [8, 8];
      });
    });
    fireEvent.change(screen.getByLabelText(/Grid size/), { target: { value: "4" } });
    expect(surf().mesh!.cols).toBe(4);
    expect(surf().mesh!.offsets[12]).toEqual([8, 8]);
    fireEvent.change(screen.getByLabelText(/Grid size/), { target: { value: "0" } });
    expect(surf().mesh).toBeNull();
  });
});
