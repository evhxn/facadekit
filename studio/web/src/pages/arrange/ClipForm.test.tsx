import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset, Clip, Surface } from "../../api/types";
import { GENERATOR_PARAMS, GENERATOR_TYPES } from "../../gl/generators";
import ClipForm, { CANVAS_ID } from "./ClipForm";

const asset: Asset = {
  id: "ast_v",
  kind: "image",
  filename: "a.png",
  original_name: "a.png",
  width: 10,
  height: 10,
  duration_ms: null,
  fps: null,
  has_audio: false,
  has_alpha: false,
};

const clip: Clip = {
  id: "clp_1",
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
};

function renderForm(c: Clip, onPatch: (patch: Partial<Clip>) => void = vi.fn()) {
  render(
    <ClipForm
      clip={c}
      assets={[asset]}
      surfaces={[]}
      tracks={[]}
      layer={0}
      isNew
      message={null}
      onPatch={onPatch}
      onLayer={vi.fn()}
    />,
  );
  return onPatch;
}

function showTab(id: "clip" | "look" | "timing") {
  const label = id === "clip" ? "Clip" : id === "look" ? "Look" : "Timing";
  fireEvent.click(screen.getByRole("tab", { name: label }));
}

/**
 * The form element. (Not getByLabelText("Clip"): the active tab panel is labelled by the
 * active tab button, whose text is "Clip", so that query would match twice.)
 */
function form() {
  return screen.getByRole("form", { name: "Clip" });
}

/**
 * The clip tab's selects (media or effect type, surface, layer). The returned elements are live
 * only while the clip tab is active: switching tabs unmounts them.
 */
function clipTabSelects() {
  showTab("clip");
  const selects = Array.from(form().querySelectorAll<HTMLSelectElement>("select"));
  return { media: selects[0]!, surface: selects[1]!, layer: selects[2]! };
}

/** The fit select in the look tab (null for effect clips, which have no fit). */
function fitSelect() {
  showTab("look");
  return form().querySelector<HTMLSelectElement>("select");
}

/** The active tab's labelled controls, as the text of their labels. */
function controlNames() {
  const formEl = form();
  return Array.from(formEl.querySelectorAll("label"))
    .map((l) => (l.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter((t) => t !== "");
}

describe("ClipForm source switch", () => {
  afterEach(cleanup);

  it("switching to Effect clears the asset and stores a default generator", () => {
    const onPatch = renderForm(clip);
    fireEvent.click(screen.getByLabelText("Effect", { selector: "input" }));
    expect(onPatch).toHaveBeenCalledWith({
      asset_id: null,
      generator: { type: "solid", params: { color: "#ffffff" } },
    });
  });

  it("switching back to Media restores an asset and drops the generator", () => {
    const onPatch = renderForm({
      ...clip,
      asset_id: null,
      generator: { type: "strobe", params: {} },
    });
    fireEvent.click(screen.getByLabelText("Media", { selector: "input" }));
    expect(onPatch).toHaveBeenCalledWith({ asset_id: "ast_v", generator: null });
  });

  it("shows parameter inputs for the chosen effect and patches a change", () => {
    const onPatch = renderForm({
      ...clip,
      asset_id: null,
      generator: { type: "strobe", params: { color: "#ffffff", rate_hz: 8, duty: 0.5 } },
    });
    fireEvent.change(screen.getByLabelText("Rate (Hz)"), { target: { value: "4" } });
    expect(onPatch).toHaveBeenCalledWith({
      generator: { type: "strobe", params: { color: "#ffffff", rate_hz: 4, duty: 0.5 } },
    });
    fireEvent.change(screen.getByLabelText("Effect", { selector: "select" }), {
      target: { value: "wash" },
    });
    expect(onPatch).toHaveBeenLastCalledWith({
      generator: {
        type: "wash",
        params: {
          color_a: "#ff0000",
          color_b: "#0000ff",
          period_s: 4,
          angle_deg: 0,
        },
      },
    });
  });

  it("lists the new effects and keeps a number inside its range", () => {
    const onPatch = renderForm({
      ...clip,
      asset_id: null,
      generator: { type: "stars", params: { color: "#ffffff", density: 12, seed: 1 } },
    });
    const select = screen.getByLabelText("Effect", { selector: "select" });
    const labels = [...select.querySelectorAll("option")].map((o) => o.textContent);
    expect(labels).toEqual(
      expect.arrayContaining(["Starfield", "Snowfall", "Marching border", "Gentle flicker"]),
    );
    fireEvent.change(screen.getByLabelText("Density"), { target: { value: "500" } });
    expect(onPatch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Seed"), { target: { value: "7" } });
    expect(onPatch).toHaveBeenCalledWith({
      generator: { type: "stars", params: { color: "#ffffff", density: 12, seed: 7 } },
    });
  });

  it("explains every effect setting in plain words (T-222)", () => {
    renderForm({
      ...clip,
      asset_id: null,
      generator: { type: "stars", params: { color: "#ffffff", density: 12, seed: 1 } },
    });
    for (const spec of GENERATOR_PARAMS.stars) {
      expect(screen.getByRole("button", { name: `What is ${spec.label}?` })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: "What is Seed?" }));
    expect(screen.getByRole("note").textContent).toContain(
      "Shuffles where the pattern starts. The same seed always gives the same picture; change it for a fresh look.",
    );
    // The label still names its input, so clicking the caption keeps focusing the field.
    expect(screen.getByLabelText("Seed")).toBeTruthy();
    expect(screen.getByLabelText("Colour")).toBeTruthy();
  });

  it("has a real help sentence for every parameter of every effect (T-222)", () => {
    for (const type of GENERATOR_TYPES) {
      for (const spec of GENERATOR_PARAMS[type]) {
        expect(spec.help.trim().length, `${type}.${spec.key}`).toBeGreaterThan(20);
        expect(spec.help, `${type}.${spec.key}`).not.toMatch(/…|\.\.\.|TODO|TBD|lorem/i);
        expect(spec.help, `${type}.${spec.key}`).not.toMatch(/shader|\bUV\b|noise/i);
        expect(spec.help.endsWith("."), `${type}.${spec.key}`).toBe(true);
      }
    }
  });

  it("warns about a fast strobe (photosensitivity)", () => {
    renderForm({
      ...clip,
      asset_id: null,
      generator: { type: "strobe", params: { color: "#ffffff", rate_hz: 8, duty: 0.5 } },
    });
    expect(screen.getByRole("alert").textContent).toMatch(/photosensitive epilepsy/);
  });
});

describe("ClipForm fit (T-212)", () => {
  const wideAsset: Asset = {
    id: "ast_w",
    kind: "video",
    filename: "w.mp4",
    original_name: "w.mp4",
    width: 1920,
    height: 1080,
    duration_ms: 10000,
    fps: 25,
    has_audio: true,
    has_alpha: false,
  };
  const squareAsset: Asset = { ...asset, id: "ast_sq" };

  const wideSurface: Surface = {
    id: "sur_wide",
    name: "Wide wall",
    quad: [
      [0, 0],
      [100, 0],
      [100, 56],
      [0, 56],
    ],
    mask: null,
    feather_px: 0,
    aspect: 16 / 9,
    mesh: null,
  };
  const tallSurface: Surface = {
    id: "sur_tall",
    name: "Tall facade",
    quad: [
      [0, 0],
      [100, 0],
      [100, 200],
      [0, 200],
    ],
    mask: null,
    feather_px: 0,
    aspect: 0.5,
    mesh: null,
  };
  const fourThree: Surface = {
    id: "sur_43",
    name: "4:3 wall",
    quad: [
      [0, 0],
      [100, 0],
      [100, 75],
      [0, 75],
    ],
    mask: null,
    feather_px: 0,
    aspect: 4 / 3,
    mesh: null,
  };

  function renderFitForm(
    c: Clip,
    opts: { isNew?: boolean; surfaces?: Surface[]; assets?: Asset[] } = {},
  ) {
    const onPatch = vi.fn();
    render(
      <ClipForm
        clip={c}
        assets={opts.assets ?? [asset, wideAsset, squareAsset]}
        surfaces={opts.surfaces ?? []}
        tracks={[]}
        layer={0}
        isNew={opts.isNew ?? true}
        message={null}
        onPatch={onPatch}
        onLayer={vi.fn()}
      />,
    );
    return onPatch;
  }

  afterEach(cleanup);

  it("tells the user when a fill cuts the picture off on a real surface", () => {
    renderFitForm(
      { ...clip, asset_id: "ast_w", surface_id: "sur_tall", fit: "fill" },
      { surfaces: [wideSurface, tallSurface] },
    );
    showTab("look");
    expect(screen.getByText(/Cuts off about/).textContent).toMatch(/70%/);
  });

  it("hides the note for fit and stretch", () => {
    renderFitForm(
      { ...clip, asset_id: "ast_w", surface_id: "sur_tall", fit: "fit" },
      { surfaces: [wideSurface, tallSurface] },
    );
    showTab("look");
    expect(screen.queryByText(/Cuts off/i)).toBeNull();
    const fit = fitSelect();
    expect(fit).not.toBeNull();
    fireEvent.change(fit!, { target: { value: "stretch" } });
    expect(screen.queryByText(/Cuts off/i)).toBeNull();
  });

  it("hides the note for effect clips and on the whole-frame canvas", () => {
    renderFitForm(
      {
        ...clip,
        asset_id: null,
        surface_id: "sur_tall",
        generator: { type: "solid", params: { color: "#ffffff" } },
      },
      { surfaces: [wideSurface, tallSurface] },
    );
    expect(screen.queryByText(/Cuts off/i)).toBeNull();
    cleanup();
    renderFitForm(
      { ...clip, asset_id: "ast_w", surface_id: CANVAS_ID, fit: "fill" },
      { surfaces: [wideSurface, tallSurface] },
    );
    expect(screen.queryByText(/Cuts off/i)).toBeNull();
  });

  it("keeps a hand-picked fit when the draft surface changes", () => {
    const onPatch = vi.fn();
    const shared = {
      assets: [asset, wideAsset],
      surfaces: [wideSurface, tallSurface],
      tracks: [],
      layer: 0,
      isNew: true,
      message: null,
      onPatch,
      onLayer: vi.fn(),
    };
    const { rerender } = render(
      <ClipForm
        clip={{ ...clip, asset_id: "ast_w", surface_id: "sur_wide", fit: "fit" }}
        {...shared}
      />,
    );
    const fit = fitSelect();
    expect(fit).not.toBeNull();
    fireEvent.change(fit!, { target: { value: "stretch" } });
    // The app applies the patch to the draft clip before the next change.
    rerender(
      <ClipForm
        clip={{ ...clip, asset_id: "ast_w", surface_id: "sur_wide", fit: "stretch" }}
        {...shared}
      />,
    );
    const { surface } = clipTabSelects();
    fireEvent.change(surface, { target: { value: "sur_tall" } });
    expect(onPatch).toHaveBeenLastCalledWith({ surface_id: "sur_tall", fit: "stretch" });
  });

  it("re-derives the fit when the draft surface changes and Fit is untouched", () => {
    const onPatch = renderFitForm(
      { ...clip, asset_id: "ast_w", surface_id: "sur_43", fit: "fit" },
      { surfaces: [fourThree, wideSurface, tallSurface] },
    );
    const { surface } = clipTabSelects();
    fireEvent.change(surface, { target: { value: "sur_wide" } });
    expect(onPatch).toHaveBeenLastCalledWith({ surface_id: "sur_wide", fit: "fill" });
  });

  it("re-derives the fit when the draft media changes", () => {
    const onPatch = renderFitForm(
      { ...clip, asset_id: "ast_w", surface_id: "sur_wide", fit: "fit" },
      { surfaces: [wideSurface] },
    );
    const { media } = clipTabSelects();
    fireEvent.change(media, { target: { value: "ast_sq" } });
    expect(onPatch).toHaveBeenLastCalledWith({ asset_id: "ast_sq", fit: "fit" });
  });

  it("an existing clip's surface change does not touch its fit", () => {
    const onPatch = renderFitForm(
      { ...clip, asset_id: "ast_w", surface_id: "sur_wide" },
      { isNew: false, surfaces: [wideSurface, tallSurface] },
    );
    const { surface } = clipTabSelects();
    fireEvent.change(surface, { target: { value: "sur_tall" } });
    expect(onPatch).toHaveBeenLastCalledWith({ surface_id: "sur_tall" });
    expect(onPatch).not.toHaveBeenCalledWith(expect.objectContaining({ fit: expect.any(String) }));
  });

  it("resets the fit-touched flag when a different clip is selected", () => {
    const onPatch = vi.fn();
    const shared = {
      assets: [asset, wideAsset],
      surfaces: [fourThree, tallSurface],
      tracks: [],
      layer: 0,
      isNew: true,
      message: null,
      onPatch,
      onLayer: vi.fn(),
    };
    const { rerender } = render(
      <ClipForm
        clip={{ ...clip, asset_id: "ast_w", surface_id: "sur_43", fit: "fit" }}
        {...shared}
      />,
    );
    const fit = fitSelect();
    expect(fit).not.toBeNull();
    fireEvent.change(fit!, { target: { value: "stretch" } });
    // A different clip now: its (untouched) fit must be re-derived, not inherit the touch.
    rerender(
      <ClipForm
        clip={{ ...clip, id: "clp_2", asset_id: "ast_w", surface_id: "sur_43", fit: "fill" }}
        {...shared}
      />,
    );
    const { surface } = clipTabSelects();
    fireEvent.change(surface, { target: { value: "sur_tall" } });
    expect(onPatch).toHaveBeenLastCalledWith({ surface_id: "sur_tall", fit: "fit" });
  });
});

describe("ClipForm tabs (T-215)", () => {
  afterEach(cleanup);

  it("a new draft opens on the Clip tab", () => {
    renderForm(clip);
    const clipTab = screen.getByRole("tab", { name: "Clip" });
    expect(clipTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Look" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.getByRole("tab", { name: "Timing" }).getAttribute("aria-selected")).toBe("false");
  });

  it("switches to the clip chosen by arrow keys, keeping focus", () => {
    renderForm(clip);
    const clipTab = screen.getByRole("tab", { name: "Clip" });
    const lookTab = screen.getByRole("tab", { name: "Look" });
    const timingTab = screen.getByRole("tab", { name: "Timing" });
    clipTab.focus();
    fireEvent.keyDown(clipTab, { key: "ArrowRight" });
    expect(document.activeElement).toBe(lookTab);
    expect(lookTab.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(lookTab, { key: "ArrowDown" });
    expect(document.activeElement).toBe(timingTab);
    expect(timingTab.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(timingTab, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(lookTab);
    expect(lookTab.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(lookTab, { key: "ArrowUp" });
    expect(document.activeElement).toBe(clipTab);
    expect(clipTab.getAttribute("aria-selected")).toBe("true");
  });

  it("renders every field of a media clip in exactly one tab", () => {
    renderForm(clip);
    const expected: Record<"clip" | "look" | "timing", string[]> = {
      clip: ["Media", "Surface", "Layer"],
      look: ["Fit", "Opacity", "Blend", "Fade in", "Fade out"],
      timing: ["Start (s)", "Duration (s)", "Skip first (s)", "Loop"],
    };
    (Object.keys(expected) as (keyof typeof expected)[]).forEach((id) => {
      showTab(id);
      const names = controlNames();
      const has = (prefix: string) => names.some((n) => n.startsWith(prefix));
      for (const prefix of expected[id]!) expect(has(prefix), `${id}: ${prefix}`).toBe(true);
      for (const other of Object.keys(expected) as (keyof typeof expected)[]) {
        if (other === id) continue;
        for (const prefix of expected[other]!)
          expect(has(prefix), `${id} must not contain ${other}'s ${prefix}`).toBe(false);
      }
    });
  });

  it("hides fit, skip-first and loop on an effect clip in every tab", () => {
    renderForm({
      ...clip,
      asset_id: null,
      generator: { type: "solid", params: { color: "#ffffff" } },
    });
    (["clip", "look", "timing"] as const).forEach((id) => {
      showTab(id);
      const names = controlNames();
      expect(names.some((n) => n.startsWith("Fit"))).toBe(false);
      expect(names.some((n) => n.startsWith("Skip first"))).toBe(false);
      expect(names.some((n) => n.startsWith("Loop"))).toBe(false);
    });
  });

  it("keeps the submit, cancel and remove buttons below the tabs in all tabs", () => {
    const onCancel = vi.fn();
    const onRemove = vi.fn();
    render(
      <ClipForm
        clip={clip}
        assets={[asset]}
        surfaces={[]}
        tracks={[]}
        layer={0}
        isNew={false}
        message={null}
        onPatch={vi.fn()}
        onLayer={vi.fn()}
        onCancel={onCancel}
        onRemove={onRemove}
      />,
    );
    for (const id of ["clip", "look", "timing"] as const) {
      showTab(id);
      expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Remove clip" })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: "Remove clip" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("reopens on the Clip tab when a different clip is selected", () => {
    const shared = {
      assets: [asset],
      surfaces: [],
      tracks: [],
      layer: 0,
      isNew: true,
      message: null,
      onPatch: vi.fn(),
      onLayer: vi.fn(),
    };
    const { rerender } = render(<ClipForm clip={clip} {...shared} />);
    showTab("timing");
    expect(screen.getByRole("tab", { name: "Timing" }).getAttribute("aria-selected")).toBe("true");
    rerender(<ClipForm clip={{ ...clip, id: "clp_2" }} {...shared} />);
    expect(screen.getByRole("tab", { name: "Clip" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Timing" }).getAttribute("aria-selected")).toBe("false");
  });
});
