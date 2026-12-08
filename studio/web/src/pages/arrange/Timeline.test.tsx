import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../api/types";
import { useProjectStore } from "../../state/projectStore";
import Timeline from "./Timeline";
import { Transport } from "./transport";

vi.mock("../../api/client", async (orig) => ({
  ...(await orig<typeof import("../../api/client")>()),
  assetThumbUrl: () => "",
  assetUrl: () => "",
}));

/** The scroller is 950 px wide, so 870 px are usable (the timeline keeps 80 px after the show). */
const SCROLLER_PX = 950;

function projectOf(id: string, durationMs: number): Project {
  return {
    schema_version: 1,
    id,
    name: id,
    revision: 1,
    projector: { width: 1920, height: 1080, fps: 30 },
    calibration_id: null,
    surfaces: [],
    assets: [],
    timeline: { duration_ms: durationMs, audio_asset_id: null, tracks: [] },
    markers: [],
    fpp: { host: null, playlist_name: null },
  };
}

function mount(project: Project) {
  const transport = new Transport({ duration: () => project.timeline.duration_ms });
  const ui = (p: Project) => (
    <Timeline
      project={p}
      transport={transport}
      selectedIds={[]}
      onSelect={() => {}}
      onOpen={() => {}}
    />
  );
  const view = render(ui(project));
  return { rerender: (p: Project) => view.rerender(ui(p)) };
}

/** Width in px of the timeline content, minus the 80 px end padding, per second of show. */
function pxPerSec(durationMs: number): number {
  const w = parseFloat(screen.getByTestId("timeline-content").style.width);
  return ((w - 80) / durationMs) * 1000;
}

describe("Timeline auto-fit (T-224)", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(SCROLLER_PX);
    useProjectStore.setState({ project: null });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("a 12 s show opens zoomed to fill the panel", () => {
    mount(projectOf("a", 12000));
    expect(pxPerSec(12000)).toBeCloseTo(72.5, 1);
  });

  it("a 60 s show keeps the 50 px/s default and scrolls", () => {
    mount(projectOf("a", 60000));
    expect(pxPerSec(60000)).toBeCloseTo(50, 1);
  });

  it("after a manual zoom, another short project does not re-fit", () => {
    const { rerender } = mount(projectOf("a", 12000));
    expect(pxPerSec(12000)).toBeCloseTo(72.5, 1);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in the timeline" }));
    const zoomed = pxPerSec(12000);
    expect(zoomed).toBeCloseTo(72.5 * 1.25, 1);
    act(() => rerender(projectOf("b", 10000)));
    expect(pxPerSec(10000)).toBeCloseTo(zoomed, 1);
  });

  it("changing the show length inside one project does not re-fit", () => {
    const { rerender } = mount(projectOf("a", 12000));
    act(() => rerender(projectOf("a", 14000)));
    expect(pxPerSec(14000)).toBeCloseTo(72.5, 1);
  });

  it("the Fit button still fits the whole show and counts as a deliberate zoom", () => {
    const { rerender } = mount(projectOf("a", 60000));
    fireEvent.click(screen.getByRole("button", { name: "Fit" }));
    expect(pxPerSec(60000)).toBeCloseTo(14.5, 1);
    act(() => rerender(projectOf("b", 12000)));
    expect(pxPerSec(12000)).toBeCloseTo(14.5, 1);
  });
});
