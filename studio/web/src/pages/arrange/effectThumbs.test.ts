import { beforeEach, describe, expect, it, vi } from "vitest";
import { GENERATOR_TYPES, type GeneratorType } from "../../gl/generators";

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

import { resetThumbCache, renderThumb, THUMB_TIME_MS } from "./effectThumbs";

describe("effectThumbs (T-216)", () => {
  beforeEach(() => {
    state.renders.length = 0;
    resetThumbCache();
  });

  it("renders once when renderThumb is called twice for one type (cache hit)", () => {
    const first = renderThumb("plasma");
    expect(state.renders).toHaveLength(1);
    expect(state.renders[0]).toBe(THUMB_TIME_MS);
    const second = renderThumb("plasma");
    expect(state.renders).toHaveLength(1); // the cache hit: no second render
    expect(second).toBe(first);
  });

  it("all 12 generator types produce a still, each rendered once", () => {
    for (const t of GENERATOR_TYPES) {
      expect(typeof renderThumb(t as GeneratorType)).toBe("string");
    }
    expect(state.renders).toHaveLength(GENERATOR_TYPES.length);
  });

  it("renders the requested time, not the default, when given one", () => {
    renderThumb("wash", 4200);
    expect(state.renders).toEqual([4200]);
  });
});
