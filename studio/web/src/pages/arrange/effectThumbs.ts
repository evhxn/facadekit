import { newId, type Project } from "../../api/types";
import { defaultGenerator, type GeneratorType } from "../../gl/generators";
import { PreviewCompositor } from "../../gl/compositor";

/** The thumbnail still is taken 1 s into the effect (T-216). */
export const THUMB_TIME_MS = 1000;
/** Offscreen thumbnail buffer: one shared 320 x 180 projector, never one WebGL context per
    tile (browsers allow about 16, and the preview pane holds one). */
export const THUMB_W = 320;
export const THUMB_H = 180;

let canvas: HTMLCanvasElement | null = null;
let comp: PreviewCompositor | null = null;
const stills = new Map<GeneratorType, string>();

/** The tiny synthetic project every thumbnail is rendered from. */
function miniProject(type: GeneratorType): Project {
  return {
    schema_version: 1,
    id: "fx-thumb",
    name: "fx",
    revision: 1,
    projector: { width: THUMB_W, height: THUMB_H, fps: 30 },
    calibration_id: null,
    surfaces: [],
    assets: [],
    timeline: {
      duration_ms: 60000,
      audio_asset_id: null,
      tracks: [
        {
          id: newId("trk"),
          name: "fx",
          clips: [
            {
              id: newId("clp"),
              asset_id: null,
              generator: defaultGenerator(type),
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
            },
          ],
        },
      ],
    },
    markers: [],
    fpp: { host: null, playlist_name: null },
  };
}

function ensure(): { comp: PreviewCompositor; canvas: HTMLCanvasElement } | null {
  if (canvas && comp) return { comp, canvas };
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    // The drawing buffer must survive until we read the still (or a frame) back.
    comp = new PreviewCompositor(canvas, { assetUrl: () => "", preserveDrawingBuffer: true });
  }
  return { comp: comp as PreviewCompositor, canvas };
}

/**
 * A still of an effect at `tMs` (default THUMB_TIME_MS), as a data URL, cached per type.
 * Returns "" where there is no canvas or WebGL (the tile then shows a plain placeholder).
 */
export function renderThumb(type: GeneratorType, tMs: number = THUMB_TIME_MS): string {
  const hit = stills.get(type);
  if (hit !== undefined) return hit; // "" (no canvas) is a legitimate cached result too
  const got = ensure();
  if (!got) return "";
  got.comp.setProject(miniProject(type));
  got.comp.render(tMs, false);
  const url =
    typeof got.canvas.toDataURL === "function"
      ? (got.canvas.toDataURL("image/png") ?? "")
      : "";
  stills.set(type, url);
  return url;
}

/**
 * Render a frame of an effect into the shared offscreen buffer (the hover preview) and
 * return it, so the caller can blit it into the tile's own 2D canvas.
 */
export function renderThumbFrame(
  type: GeneratorType,
  tMs: number,
): HTMLCanvasElement | null {
  const got = ensure();
  if (!got) return null;
  got.comp.setProject(miniProject(type));
  got.comp.render(tMs, false);
  return got.canvas;
}

/** Test hook: forget the cached stills so the cache behaviour can be re-measured. */
export function resetThumbCache(): void {
  stills.clear();
}
