import { describe, expect, it } from "vitest";
import { ImageSource, VideoSource, shouldUpload } from "./sources";

/** Recording WebGL2 stand-in (textures are sentinel objects). */
function mockGl() {
  const calls: Array<[string, ...unknown[]]> = [];
  const gl = new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === "symbol") return undefined;
        if (prop === "createTexture") return () => ({ __tex: true });
        return (...args: unknown[]) => {
          calls.push([prop, ...args]);
        };
      },
    },
  ) as unknown as WebGL2RenderingContext;
  return { gl, calls };
}

/**
 * jsdom video element with controllable media state (jsdom never decodes media).
 */
function stubVideo(props: {
  readyState?: number;
  seeking?: boolean;
  paused?: boolean;
  currentTime?: number;
} = {}): HTMLVideoElement {
  const v = document.createElement("video");
  const def = (name: string, value: unknown) =>
    Object.defineProperty(v, name, { configurable: true, writable: true, value });
  def("readyState", props.readyState ?? 0);
  def("seeking", props.seeking ?? false);
  def("paused", props.paused ?? true);
  def("currentTime", props.currentTime ?? 0);
  def("videoWidth", 100);
  def("videoHeight", 50);
  v.play = (() => Promise.resolve()) as HTMLVideoElement["play"];
  v.pause = (() => {}) as HTMLVideoElement["pause"];
  v.load = (() => {}) as HTMLVideoElement["load"];
  return v;
}

describe("shouldUpload", () => {
  it("truth table", () => {
    expect(shouldUpload(0, false)).toBe(false);
    expect(shouldUpload(1, false)).toBe(false);
    expect(shouldUpload(2, false)).toBe(true);
    expect(shouldUpload(3, false)).toBe(true);
    expect(shouldUpload(4, false)).toBe(true);
    expect(shouldUpload(0, true)).toBe(false);
    expect(shouldUpload(2, true)).toBe(false);
    expect(shouldUpload(4, true)).toBe(false);
  });
});

describe("VideoSource.onFrame", () => {
  it("fires once per seeked event, not after unsubscribe", () => {
    const v = stubVideo();
    const src = new VideoSource("http://example.invalid/a.mp4", 2000, v);
    let n = 0;
    const off = src.onFrame(() => n++);
    v.dispatchEvent(new Event("seeked"));
    expect(n).toBe(1);
    off();
    v.dispatchEvent(new Event("seeked"));
    expect(n).toBe(1);
  });
  it("dispose removes the event listeners", () => {
    const v = stubVideo();
    const src = new VideoSource("http://example.invalid/a.mp4", 2000, v);
    let n = 0;
    src.onFrame(() => n++);
    src.dispose(mockGl().gl);
    v.dispatchEvent(new Event("seeked"));
    expect(n).toBe(0);
  });
});

describe("VideoSource.texture", () => {
  it("uploads a decoded frame, returns null before the first frame", () => {
    const { gl, calls } = mockGl();
    const src = new VideoSource("http://example.invalid/a.mp4", 2000, stubVideo());
    expect(src.texture(gl, 100)).toBeNull();
    expect(calls.filter(([n]) => n === "texImage2D")).toHaveLength(0);
  });
  it("holds the last uploaded frame while seeking", () => {
    const { gl, calls } = mockGl();
    const v = stubVideo({ readyState: 4, paused: true, currentTime: 0 });
    const src = new VideoSource("http://example.invalid/a.mp4", 2000, v);
    const t1 = src.texture(gl, 0);
    expect(t1).not.toBeNull();
    const uploads = calls.filter(([n]) => n === "texImage2D").length;
    (v as unknown as { seeking: boolean }).seeking = true;
    const t2 = src.texture(gl, 500);
    expect(t2).toBe(t1);
    expect(calls.filter(([n]) => n === "texImage2D")).toHaveLength(uploads);
  });
});

describe("ImageSource.onFrame", () => {
  it("fires when the image loads, not after unsubscribe", () => {
    const src = new ImageSource("http://example.invalid/a.png");
    const img = (src as unknown as { img: HTMLImageElement }).img;
    let n = 0;
    const off = src.onFrame(() => n++);
    img.onload?.(new Event("load"));
    expect(n).toBe(1);
    off();
    img.onload?.(new Event("load"));
    expect(n).toBe(1);
  });
});
