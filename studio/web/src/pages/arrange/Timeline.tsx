import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { assetThumbUrl, assetUrl } from "../../api/client";
import type { Clip, Project } from "../../api/types";
import { newId } from "../../api/types";
import { useProjectStore } from "../../state/projectStore";
import { CANVAS_ID } from "./ClipForm";
import { clipLabel } from "./ClipList";
import { alternateSurfaces, splitClipOnBeats } from "./beatOps";
import {
  addClip,
  assetAspect,
  defaultFit,
  duplicateClips,
  findClip,
  moveClips,
  removeClip,
  surfaceAspect,
  trimClip,
} from "./clipOps";
import Markers, { BeatMenu } from "./Markers";
import { ASSET_DRAG_TYPE, EFFECT_DRAG_TYPE } from "./MediaLibrary";
import { defaultGenerator, GENERATOR_TYPES, type GeneratorType } from "../../gl/generators";
import Waveform, { WAVE_H } from "./Waveform";
import {
  fitPpm,
  MAX_PX_PER_SEC,
  MIN_PX_PER_SEC,
  msToX,
  rulerTicks,
  snap,
  xToMs,
} from "./timelineMath";
import { useTransportTime, type Transport } from "./transport";
import InfoTip from "../../components/InfoTip";
import styles from "./Timeline.module.css";

const ROW_H = 40;
const RULER_H = 22;
const SNAP_PX = 8;
const DEFAULT_PX_PER_SEC = 50;
const DEFAULT_IMAGE_MS = 5000;
const DEFAULT_EFFECT_MS = 5000;
const DRAG_THRESHOLD_PX = 3;
/** Room kept after the end of the show (the content is this much wider than the show). */
const END_PAD_PX = 80;

interface Ghost {
  start_ms: number;
  duration_ms: number;
  row: number;
}

type Session =
  | {
      mode: "move";
      primary: string;
      ids: string[];
      x0: number;
      y0: number;
      startRow: number;
      moved: boolean;
      shift: boolean;
      wasMulti: boolean;
      result: { dms: number; dtracks: number; valid: boolean } | null;
    }
  | {
      mode: "trim";
      id: string;
      edge: "start" | "end";
      x0: number;
      origMs: number;
      moved: boolean;
      newMs: number;
    }
  | { mode: "box"; x0: number; y0: number; moved: boolean; shift: boolean; ids: string[] }
  | { mode: "scrub" };

interface Props {
  project: Project;
  transport: Transport;
  selectedIds: string[];
  onSelect: (ids: string[]) => void;
  /** Double-click on a clip: open it in the clip form. */
  onOpen: (id: string) => void;
  /** Clips were removed with the Delete key (for an "Undo" note). */
  onRemoved?: (count: number) => void;
}

export default function Timeline({
  project,
  transport,
  selectedIds,
  onSelect,
  onOpen,
  onRemoved,
}: Props) {
  const update = useProjectStore((s) => s.update);
  const t = useTransportTime(transport);
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_PX_PER_SEC);
  const [ghosts, setGhosts] = useState<Map<string, Ghost> | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [showOnsets, setShowOnsets] = useState(false);
  const [markerSel, setMarkerSel] = useState<number | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    clipId: string;
    stage: string[] | null;
    message: string | null;
  } | null>(null);
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const session = useRef<Session | null>(null);
  const zoomAnchor = useRef<{ ms: number; x: number } | null>(null);
  /** Set by any explicit zoom (buttons, Ctrl/Cmd-wheel, Fit): auto-fit then stays out of the way. */
  const userZoomed = useRef(false);

  const projectRef = useRef(project);
  projectRef.current = project;
  const tRef = useRef(t);
  tRef.current = t;
  const markerSelRef = useRef<number | null>(null);
  markerSelRef.current = markerSel;
  const ppm = pxPerSec / 1000;
  const ppmRef = useRef(ppm);
  ppmRef.current = ppm;

  const tracks = project.timeline.tracks;
  const nTracks = tracks.length;
  const duration = project.timeline.duration_ms;
  const width = Math.max(msToX(duration, ppm) + END_PAD_PX, 200);
  const waveTop = RULER_H + (nTracks + 1) * ROW_H;
  const audioId = project.timeline.audio_asset_id;
  const height = waveTop + (audioId ? WAVE_H : 0);
  // Display row 0 is the "new layer" row; rows 1..n are the tracks, top layer first.
  const rowOfTrack = (i: number) => nTracks - i;

  // Ctrl/Cmd + wheel zoom, centred on the cursor. Needs a non-passive listener.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const x = e.clientX - el.getBoundingClientRect().left;
      zoomAnchor.current = { ms: xToMs(x + el.scrollLeft, ppmRef.current), x };
      userZoomed.current = true;
      const factor = Math.exp(-e.deltaY * 0.0015);
      setPxPerSec((p) => Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, p * factor)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // A short show opens zoomed to fill the panel instead of leaving it half empty. Only the
  // initial default: it applies on mount and when another project is loaded, only while the
  // content is narrower than the panel at the current zoom (a long show keeps the default and
  // scrolls), and never after the user zoomed on purpose.
  const projectId = project.id;
  useLayoutEffect(() => {
    if (userZoomed.current) return;
    const el = scrollerRef.current;
    const dur = projectRef.current.timeline.duration_ms;
    if (!el || dur <= 0) return;
    const panelPx = el.clientWidth - END_PAD_PX;
    if (panelPx <= 0) return;
    if (dur * ppmRef.current < panelPx) setPxPerSec(fitPpm(dur, panelPx));
  }, [projectId]);

  // M adds a user marker at the playhead; Delete removes the selected user marker.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        const ms = Math.max(0, Math.round(tRef.current));
        update((d) => {
          if (d.markers.some((m) => m.kind === "user" && m.t_ms === ms)) return;
          d.markers.push({ t_ms: ms, kind: "user" });
          d.markers.sort((a, b) => a.t_ms - b.t_ms);
        });
      } else if (e.key === "Delete" || e.key === "Backspace") {
        const ms = markerSelRef.current;
        if (ms === null) return;
        e.preventDefault();
        update((d) => {
          d.markers = d.markers.filter((m) => !(m.kind === "user" && m.t_ms === ms));
        });
        setMarkerSel(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [update]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  useLayoutEffect(() => {
    const a = zoomAnchor.current;
    const el = scrollerRef.current;
    if (a && el) {
      el.scrollLeft = msToX(a.ms, ppm) - a.x;
      zoomAnchor.current = null;
    }
  }, [ppm]);

  function local(e: { clientX: number; clientY: number }) {
    const r = contentRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  }
  const rowAt = (y: number) => Math.min(nTracks, Math.max(0, Math.floor((y - RULER_H) / ROW_H)));

  function assetDuration(clip: Clip): number | null {
    const a = projectRef.current.assets.find((x) => x.id === clip.asset_id);
    return a && a.kind === "video" ? a.duration_ms : null;
  }

  function candidates(exclude: Set<string>): number[] {
    const p = projectRef.current;
    const c = [0, p.timeline.duration_ms, tRef.current];
    for (const tr of p.timeline.tracks) {
      for (const cl of tr.clips) {
        if (!exclude.has(cl.id)) c.push(cl.start_ms, cl.start_ms + cl.duration_ms);
      }
    }
    for (const m of p.markers) c.push(m.t_ms);
    return c;
  }

  function seekTo(clientX: number) {
    const ms = Math.max(0, xToMs(local({ clientX, clientY: 0 }).x, ppmRef.current));
    transport.seek(Math.min(ms, projectRef.current.timeline.duration_ms));
  }

  function capture(e: React.PointerEvent, el: Element) {
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      // not capturable (synthetic event): dragging still works while the pointer stays over us
    }
  }

  function onClipPointerDown(e: React.PointerEvent<HTMLDivElement>, clip: Clip) {
    if (e.button !== 0) return;
    e.stopPropagation();
    setMarkerSel(null);
    rootRef.current?.focus();
    const edge = (e.target as HTMLElement).dataset.edge as "start" | "end" | undefined;
    const wasSelected = selectedIds.includes(clip.id);
    let sel = selectedIds;
    if (e.shiftKey) {
      if (!wasSelected) sel = [...selectedIds, clip.id];
    } else if (!wasSelected) {
      sel = [clip.id];
    }
    if (sel !== selectedIds) onSelect(sel);
    capture(e, e.currentTarget);
    if (edge) {
      session.current = {
        mode: "trim",
        id: clip.id,
        edge,
        x0: e.clientX,
        origMs: edge === "start" ? clip.start_ms : clip.start_ms + clip.duration_ms,
        moved: false,
        newMs: 0,
      };
      return;
    }
    const found = findClip(projectRef.current, clip.id);
    const ti = found ? tracks.indexOf(found.track) : 0;
    session.current = {
      mode: "move",
      primary: clip.id,
      ids: sel,
      x0: e.clientX,
      y0: e.clientY,
      startRow: rowOfTrack(ti),
      moved: false,
      shift: e.shiftKey,
      wasMulti: wasSelected && sel.length > 1,
      result: null,
    };
  }

  function onContentPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    setMarkerSel(null);
    rootRef.current?.focus();
    capture(e, e.currentTarget);
    const { x, y } = local(e);
    if (y < RULER_H) {
      session.current = { mode: "scrub" };
      seekTo(e.clientX);
      return;
    }
    session.current = { mode: "box", x0: x, y0: y, moved: false, shift: e.shiftKey, ids: [] };
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const s = session.current;
    if (!s) return;
    const p = projectRef.current;
    if (s.mode === "scrub") {
      seekTo(e.clientX);
    } else if (s.mode === "box") {
      const { x, y } = local(e);
      if (!s.moved && Math.hypot(x - s.x0, y - s.y0) < DRAG_THRESHOLD_PX) return;
      s.moved = true;
      const r = {
        x: Math.min(x, s.x0),
        y: Math.min(y, s.y0),
        w: Math.abs(x - s.x0),
        h: Math.abs(y - s.y0),
      };
      setBox(r);
      s.ids = [];
      p.timeline.tracks.forEach((tr, i) => {
        const top = RULER_H + rowOfTrack(i) * ROW_H;
        for (const c of tr.clips) {
          const left = msToX(c.start_ms, ppmRef.current);
          const right = msToX(c.start_ms + c.duration_ms, ppmRef.current);
          if (left < r.x + r.w && right > r.x && top < r.y + r.h && top + ROW_H > r.y)
            s.ids.push(c.id);
        }
      });
    } else if (s.mode === "trim") {
      const dx = e.clientX - s.x0;
      if (!s.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      s.moved = true;
      let ms = s.origMs + xToMs(dx, ppmRef.current);
      if (!e.altKey) ms = snap(ms, candidates(new Set([s.id])), SNAP_PX, ppmRef.current);
      s.newMs = ms;
      const clone = structuredClone(p);
      const orig = findClip(p, s.id);
      if (!orig) return;
      trimClip(clone, s.id, s.edge, ms, assetDuration(orig.clip));
      const f = findClip(clone, s.id);
      if (!f) return;
      setInvalid(false);
      setGhosts(
        new Map([
          [
            s.id,
            {
              start_ms: f.clip.start_ms,
              duration_ms: f.clip.duration_ms,
              row: rowOfTrack(tracks.indexOf(orig.track)),
            },
          ],
        ]),
      );
    } else {
      const dx = e.clientX - s.x0;
      const dy = e.clientY - s.y0;
      if (!s.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      s.moved = true;
      const origins = s.ids
        .map((id) => findClip(p, id))
        .filter((f): f is NonNullable<typeof f> => f !== null);
      const primary = origins.find((f) => f.clip.id === s.primary);
      if (!primary || origins.length === 0) return;
      let dms = xToMs(dx, ppmRef.current);
      dms = Math.max(dms, -Math.min(...origins.map((f) => f.clip.start_ms)));
      if (!e.altKey) {
        const cands = candidates(new Set(s.ids));
        const start = primary.clip.start_ms + dms;
        const end = start + primary.clip.duration_ms;
        const a = snap(start, cands, SNAP_PX, ppmRef.current) - start;
        const b = snap(end, cands, SNAP_PX, ppmRef.current) - end;
        const adj = a !== 0 && (b === 0 || Math.abs(a) <= Math.abs(b)) ? a : b;
        dms = Math.max(dms + adj, -Math.min(...origins.map((f) => f.clip.start_ms)));
      }
      dms = Math.round(dms);
      const dtracks = s.startRow - rowAt(local(e).y);
      const valid = moveClips(structuredClone(p), s.ids, dms, dtracks);
      s.result = { dms, dtracks, valid };
      const map = new Map<string, Ghost>();
      for (const f of origins) {
        const idx = tracks.indexOf(f.track) + dtracks;
        const row = idx >= nTracks ? 0 : idx < 0 ? nTracks : rowOfTrack(idx);
        map.set(f.clip.id, {
          start_ms: f.clip.start_ms + dms,
          duration_ms: f.clip.duration_ms,
          row,
        });
      }
      setInvalid(!valid);
      setGhosts(map);
    }
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const s = session.current;
    session.current = null;
    setGhosts(null);
    setInvalid(false);
    setBox(null);
    if (!s || s.mode === "scrub") return;
    const p = projectRef.current;
    if (s.mode === "box") {
      if (!s.moved) {
        if (!s.shift) onSelect([]);
        seekTo(e.clientX);
      } else {
        onSelect(s.shift ? [...new Set([...selectedIds, ...s.ids])] : s.ids);
      }
    } else if (s.mode === "trim") {
      if (!s.moved) return;
      const orig = findClip(p, s.id);
      if (!orig) return;
      const { id, edge, newMs } = s;
      const dur = assetDuration(orig.clip);
      update((d) => trimClip(d, id, edge, newMs, dur));
    } else if (!s.moved) {
      if (s.wasMulti && !s.shift) onSelect([s.primary]);
    } else if (s.result?.valid && (s.result.dms !== 0 || s.result.dtracks !== 0)) {
      const { dms, dtracks } = s.result;
      const ids = s.ids;
      update((d) => {
        moveClips(d, ids, dms, dtracks);
      });
    }
  }

  /** Zoom by a factor, keeping the play line where it is on screen. */
  function zoomBy(factor: number) {
    userZoomed.current = true;
    const el = scrollerRef.current;
    if (el) {
      const x = msToX(tRef.current, ppmRef.current) - el.scrollLeft;
      const inView = x >= 0 && x <= el.clientWidth;
      const anchorX = inView ? x : el.clientWidth / 2;
      zoomAnchor.current = { ms: xToMs(anchorX + el.scrollLeft, ppmRef.current), x: anchorX };
    }
    setPxPerSec((p) => Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, p * factor)));
  }

  /** Zoom so the whole show fits the visible width. */
  function zoomToFit() {
    userZoomed.current = true;
    const el = scrollerRef.current;
    const dur = projectRef.current.timeline.duration_ms;
    if (!el || dur <= 0) return;
    setPxPerSec(fitPpm(dur, el.clientWidth - END_PAD_PX));
    el.scrollLeft = 0;
  }

  /**
   * Arrow keys move the keyboard focus between clips: Left/Right to the previous/next clip on
   * the same layer (by start time), Up/Down to the clip nearest in time on the layer above or
   * below. Stays put when the neighbouring layer is empty or the focus is on the top layer's
   * only row above it (row 0 is the "new layer" drop row, which holds no clips).
   */
  function moveFocus(clipId: string, key: string) {
    const found = findClip(projectRef.current, clipId);
    if (!found) return;
    const row = rowOfTrack(tracks.indexOf(found.track));
    const clipsAt = (r: number): Clip[] => {
      const t = tracks[nTracks - r];
      return t ? [...t.clips].sort((a, b) => a.start_ms - b.start_ms) : [];
    };
    let target: Clip | null = null;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      const list = clipsAt(row);
      const i = list.findIndex((c) => c.id === clipId);
      if (i >= 0) target = list[i + (key === "ArrowRight" ? 1 : -1)] ?? null;
    } else {
      const nextRow = row + (key === "ArrowDown" ? 1 : -1);
      if (nextRow < 1 || nextRow > nTracks) return;
      const list = clipsAt(nextRow);
      if (list.length === 0) return;
      const from = found.clip;
      target = list.reduce((best, c) =>
        Math.abs(c.start_ms - from.start_ms) < Math.abs(best.start_ms - from.start_ms) ? c : best,
      );
    }
    if (target)
      (
        contentRef.current?.querySelector(`[data-clip-id="${target.id}"]`) as HTMLElement | null
      )?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomBy(1.25);
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        zoomBy(1 / 1.25);
        return;
      }
    }
    const clipId = (e.target as HTMLElement).dataset?.clipId;
    // Enter or Space on a focused clip selects it; again on an already selected clip it opens
    // its settings (like a double-click).
    if ((e.key === "Enter" || e.key === " ") && clipId) {
      e.preventDefault();
      if (selectedIds.includes(clipId)) onOpen(clipId);
      else onSelect([clipId]);
      return;
    }
    if (clipId && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      moveFocus(clipId, e.key);
      return;
    }
    // With nothing selected, keys act on the clip that has the keyboard focus.
    const targets = selectedIds.length > 0 ? selectedIds : clipId ? [clipId] : [];
    if (targets.length === 0) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      const ids = targets;
      update((d) => {
        for (const id of ids) removeClip(d, id);
      });
      onSelect([]);
      onRemoved?.(ids.length);
    } else if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      const ids = targets;
      let created: string[] = [];
      update((d) => {
        created = duplicateClips(d, ids);
      });
      onSelect(created);
    }
  }

  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE);
    const effectType = e.dataTransfer.getData(EFFECT_DRAG_TYPE) as GeneratorType;
    if (!assetId && !effectType) return;
    e.preventDefault();
    const p = projectRef.current;
    const { x, y } = local(e);
    const row = rowAt(y);
    let clip: Clip | null = null;
    if (assetId) {
      const asset = p.assets.find((a) => a.id === assetId);
      if (!asset || asset.kind === "audio") return;
      const surface = p.surfaces[0] ?? null;
      clip = {
        id: newId("clp"),
        asset_id: asset.id,
        generator: null,
        surface_id: surface?.id ?? CANVAS_ID,
        start_ms: Math.max(0, Math.round(xToMs(x, ppmRef.current))),
        duration_ms:
          asset.duration_ms && asset.duration_ms > 0 ? asset.duration_ms : DEFAULT_IMAGE_MS,
        in_offset_ms: 0,
        loop: true,
        // The same smart default as the Add clip form: crop only when the shapes nearly match.
        fit: defaultFit(
          assetAspect(asset),
          surface ? surfaceAspect(surface) : p.projector.width / p.projector.height,
        ),
        opacity: 1,
        fade_in_ms: 0,
        fade_out_ms: 0,
        blend: "normal",
      };
    } else if (GENERATOR_TYPES.includes(effectType)) {
      // An effect tile from the library (T-216): like the draft form, it covers the first
      // surface (or the whole frame) for 5 s, or the show length when that is set.
      const surface = p.surfaces[0] ?? null;
      clip = {
        id: newId("clp"),
        asset_id: null,
        generator: defaultGenerator(effectType),
        surface_id: surface?.id ?? CANVAS_ID,
        start_ms: Math.max(0, Math.round(xToMs(x, ppmRef.current))),
        duration_ms: p.timeline.duration_ms > 0 ? p.timeline.duration_ms : DEFAULT_EFFECT_MS,
        in_offset_ms: 0,
        loop: true,
        fit: defaultFit(
          null,
          surface ? surfaceAspect(surface) : p.projector.width / p.projector.height,
        ),
        opacity: 1,
        fade_in_ms: 0,
        fade_out_ms: 0,
        blend: "normal",
      };
    }
    if (!clip) return;
    update((d) => addClip(d, clip, row === 0 ? "new" : nTracks - row));
    onSelect([clip.id]);
  }

  function split(everyN: number) {
    if (!menu) return;
    const clipId = menu.clipId;
    let ids: string[] = [clipId];
    update((d) => {
      ids = splitClipOnBeats(d, clipId, everyN);
    });
    if (ids.length < 2) {
      setMenu({ ...menu, message: "No beats to cut on inside this clip." });
      return;
    }
    onSelect(ids);
    if (projectRef.current.surfaces.length >= 2) setMenu({ ...menu, stage: ids, message: null });
    else setMenu(null);
  }

  const ticks = rulerTicks(0, duration, ppm);

  return (
    <div
      ref={rootRef}
      className={styles.root}
      tabIndex={0}
      aria-label="Timeline"
      aria-describedby="timeline-hint"
      onKeyDown={onKeyDown}
    >
      <div className={styles.toolbar}>
        <span className={styles.toolHint} id="timeline-hint">
          Drag a clip to move it, drag its edge to shorten it, double-click (or Enter) for its
          settings; arrow keys move between clips. Click the ruler to move the play line.
        </span>
        <label className={styles.toolCheck}>
          <input
            type="checkbox"
            checked={showOnsets}
            onChange={(e) => setShowOnsets(e.target.checked)}
          />{" "}
          Show onsets
        </label>
        <InfoTip term="Onsets">
          Every drum hit or note start found in the song, drawn as thin lines. Beats (the stronger
          marks) appear after Find beats; clips snap to both.
        </InfoTip>
        <span className={styles.zoom} role="group" aria-label="Timeline zoom">
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.25)}
            disabled={pxPerSec <= MIN_PX_PER_SEC}
            aria-label="Zoom out the timeline"
            title="Zoom out (−)"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1.25)}
            disabled={pxPerSec >= MAX_PX_PER_SEC}
            aria-label="Zoom in the timeline"
            title="Zoom in (+)"
          >
            +
          </button>
          <button type="button" onClick={zoomToFit} title="Show the whole show">
            Fit
          </button>
        </span>
      </div>
      <div ref={scrollerRef} className={styles.scroller}>
        <div
          ref={contentRef}
          className={styles.content}
          data-testid="timeline-content"
          style={{ width, height }}
          onPointerDown={onContentPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes(ASSET_DRAG_TYPE) ||
              e.dataTransfer.types.includes(EFFECT_DRAG_TYPE)
            )
              e.preventDefault();
          }}
          onDrop={onDrop}
        >
          <div className={styles.ruler} style={{ height: RULER_H }}>
            {ticks.map((tk) => (
              <span key={tk.ms} className={styles.tick} style={{ left: msToX(tk.ms, ppm) }}>
                {tk.label}
              </span>
            ))}
          </div>
          <div
            className={`${styles.row} ${styles.newRow}`}
            style={{ top: RULER_H, height: ROW_H }}
            data-testid="new-layer-row"
          >
            Drop here for a new layer
          </div>
          {[...tracks].reverse().map((track, k) => (
            <div
              key={track.id}
              className={styles.row}
              style={{ top: RULER_H + (k + 1) * ROW_H, height: ROW_H }}
              title={track.name}
            />
          ))}
          {tracks.flatMap((track, ti) =>
            track.clips.map((clip) => {
              const g = ghosts?.get(clip.id);
              const start = g ? g.start_ms : clip.start_ms;
              const dur = g ? g.duration_ms : clip.duration_ms;
              const row = g ? g.row : rowOfTrack(ti);
              const asset = project.assets.find((a) => a.id === clip.asset_id);
              // Roving tabindex: one Tab stop per layer row — the row's first clip by start
              // time, or the selected one when the row has a selection.
              const selectedInRow = track.clips.find((c) => selectedIds.includes(c.id));
              const tabStopId =
                (selectedInRow ?? [...track.clips].sort((a, b) => a.start_ms - b.start_ms)[0])
                  ?.id ?? null;
              return (
                <div
                  key={clip.id}
                  role="button"
                  tabIndex={tabStopId === clip.id ? 0 : -1}
                  aria-label={`Clip ${clipLabel(project, clip)}`}
                  aria-pressed={selectedIds.includes(clip.id)}
                  data-clip-id={clip.id}

                  className={[
                    styles.bar,
                    selectedIds.includes(clip.id) ? styles.selected : "",
                    g ? styles.ghost : "",
                    g && invalid ? styles.invalid : "",
                  ].join(" ")}
                  style={{
                    left: msToX(start, ppm),
                    width: Math.max(2, msToX(dur, ppm)),
                    top: RULER_H + row * ROW_H + 3,
                    height: ROW_H - 6,
                  }}
                  onPointerDown={(e) => onClipPointerDown(e, clip)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!selectedIds.includes(clip.id)) onSelect([clip.id]);
                    setMenu({
                      x: e.clientX,
                      y: e.clientY,
                      clipId: clip.id,
                      stage: null,
                      message: null,
                    });
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onOpen(clip.id);
                  }}
                >
                  <span className={`${styles.handle} ${styles.handleStart}`} data-edge="start" />
                  {asset && asset.kind !== "audio" ? (
                    <img src={assetThumbUrl(project.id, asset.id)} alt="" draggable={false} />
                  ) : null}
                  <span className={styles.label}>{clipLabel(project, clip)}</span>
                  <span className={`${styles.handle} ${styles.handleEnd}`} data-edge="end" />
                </div>
              );
            }),
          )}
          {box ? (
            <div
              className={styles.box}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            />
          ) : null}
          {audioId ? (
            <Waveform
              url={assetUrl(project.id, audioId)}
              pxPerMs={ppm}
              contentWidth={width}
              top={waveTop}
              scrollerRef={scrollerRef}
            />
          ) : null}
          <Markers
            markers={project.markers}
            ppm={ppm}
            showOnsets={showOnsets}
            rulerH={RULER_H}
            wave={audioId ? { top: waveTop, height: WAVE_H } : null}
            selectedUserMs={markerSel}
            onSelectUser={(ms) => {
              onSelect([]);
              setMarkerSel(ms);
              rootRef.current?.focus();
            }}
          />
          <div className={styles.playhead} style={{ left: msToX(t, ppm) }} data-testid="playhead" />
        </div>
      </div>
      {menu ? (
        <BeatMenu
          project={project}
          x={menu.x}
          y={menu.y}
          stage={menu.stage}
          message={menu.message}
          onSplit={split}
          onAlternate={(surfaceIds) => {
            const ids = menu.stage ?? [];
            update((d) => alternateSurfaces(d, ids, surfaceIds));
            setMenu(null);
          }}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </div>
  );
}
