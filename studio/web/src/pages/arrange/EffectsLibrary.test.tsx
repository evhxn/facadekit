import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EffectsLibrary from "./EffectsLibrary";

const state = vi.hoisted(() => ({ renders: [] as number[] }));

vi.mock("../../gl/compositor", () => ({
  PreviewCompositor: class {
    setProject() {}
    render(tMs: number) {
      state.renders.push(tMs);
    }
    dispose() {}
  },
}));

function reducedMotionQuery(matches: boolean) {
  const mq = {
    matches,
    media: "(prefers-reduced-motion: reduce)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  } as unknown as MediaQueryList;
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue(mq));
}

describe("EffectsLibrary (T-216)", () => {
  const onAdd = vi.fn();

  beforeEach(() => {
    onAdd.mockReset();
    state.renders.length = 0;
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("has no visible heading of its own: the tab already says Effects (T-224)", () => {
    render(<EffectsLibrary onAdd={onAdd} />);
    const section = screen.getByRole("region", { name: "Effects library" });
    expect(within(section).queryAllByRole("heading")).toHaveLength(0);
  });

  it("produces a labelled tile for all 12 generator types", () => {
    render(<EffectsLibrary onAdd={onAdd} />);
    const tiles = screen.getAllByRole("button");
    expect(tiles).toHaveLength(12);
    expect(screen.getByRole("button", { name: "Add Plasma waves effect" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Solid colour effect" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Gentle flicker effect" })).toBeTruthy();
  });

  it("hovering Plasma starts the animation timer; leaving stops it", () => {
    render(<EffectsLibrary onAdd={onAdd} />);
    state.renders.length = 0; // ignore the 12 mount stills
    const plasma = screen.getByRole("button", { name: "Add Plasma waves effect" });
    fireEvent.mouseEnter(plasma);
    act(() => vi.advanceTimersByTime(66));
    expect(state.renders.length).toBe(1);
    act(() => vi.advanceTimersByTime(66));
    expect(state.renders.length).toBe(2);
    const soFar = state.renders.length;
    fireEvent.mouseLeave(plasma);
    act(() => vi.advanceTimersByTime(66 * 5));
    expect(state.renders.length).toBe(soFar); // no more frames after leave
  });

  it("hovering or focusing Strobe and Flicker never starts a timer", () => {
    render(<EffectsLibrary onAdd={onAdd} />);
    state.renders.length = 0;
    for (const name of ["Add Strobe effect", "Add Gentle flicker effect"]) {
      const tile = screen.getByRole("button", { name });
      fireEvent.mouseEnter(tile);
      fireEvent.focus(tile);
    }
    act(() => vi.advanceTimersByTime(66 * 10));
    expect(state.renders).toHaveLength(0);
  });

  it("clicking a tile adds an effect clip of that generator type", () => {
    render(<EffectsLibrary onAdd={onAdd} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Plasma waves effect" }));
    expect(onAdd).toHaveBeenCalledWith("plasma");
    fireEvent.click(screen.getByRole("button", { name: "Add Starfield effect" }));
    expect(onAdd).toHaveBeenLastCalledWith("stars");
  });

  it("a tile is draggable with the effect drag type", () => {
    render(<EffectsLibrary onAdd={onAdd} />);
    const plasma = screen
      .getByRole("button", { name: "Add Plasma waves effect" })
      .closest("button")!;
    expect(plasma.draggable).toBe(true);
    const dt = {
      types: [],
      setData: vi.fn(),
      getData: vi.fn(() => ""),
      effectAllowed: "",
    } as unknown as DataTransfer;
    fireEvent.dragStart(plasma, { dataTransfer: dt });
    expect(dt.setData).toHaveBeenCalledWith("application/x-facadekit-effect", "plasma");
  });

  it("does not animate on hover under prefers-reduced-motion", () => {
    reducedMotionQuery(true);
    render(<EffectsLibrary onAdd={onAdd} />);
    state.renders.length = 0;
    const plasma = screen.getByRole("button", { name: "Add Plasma waves effect" });
    fireEvent.mouseEnter(plasma);
    fireEvent.focus(plasma);
    act(() => vi.advanceTimersByTime(66 * 10));
    expect(state.renders).toHaveLength(0);
  });
});
