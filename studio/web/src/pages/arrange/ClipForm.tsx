import { useEffect, useRef, useState } from "react";
import type { Asset, Clip, Generator, Surface, Track } from "../../api/types";
import {
  GENERATOR_LABELS,
  GENERATOR_PARAMS,
  GENERATOR_TYPES,
  defaultGenerator,
  flashWarning,
  type GeneratorType,
  type ParamSpec,
} from "../../gl/generators";
import InfoTip from "../../components/InfoTip";
import { assetAspect, cropNote, croppedFraction, draftFit, surfaceAspect } from "./clipOps";
import styles from "./ClipForm.module.css";

const FIT_HELP: Record<Clip["fit"], string> = {
  fill: "Fill: cover the whole surface and crop the overflow.",
  fit: "Fit: show the whole picture with empty bars if the shape differs.",
  stretch: "Stretch: squeeze the picture to match the surface shape.",
};

export const CANVAS_ID = "canvas";

/** Seconds field with one decimal; stores integer milliseconds via onCommit. */
export function SecondsInput({
  label,
  valueMs,
  onCommit,
  min = 0,
  minExclusive = false,
}: {
  label: string;
  valueMs: number;
  onCommit: (ms: number) => void;
  min?: number;
  minExclusive?: boolean;
}) {
  const [text, setText] = useState((valueMs / 1000).toFixed(1));
  useEffect(() => {
    setText((prev) =>
      Math.round(parseFloat(prev) * 1000) === valueMs ? prev : (valueMs / 1000).toFixed(1),
    );
  }, [valueMs]);
  return (
    <label>
      {label}
      <input
        type="number"
        step={0.1}
        min={min}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const s = parseFloat(e.target.value);
          if (!Number.isFinite(s)) return;
          const ms = Math.round(s * 1000);
          if (ms < min * 1000 || (minExclusive && ms <= min * 1000)) return;
          onCommit(ms);
        }}
      />
    </label>
  );
}

function NumberParam({
  spec,
  value,
  onCommit,
}: {
  spec: ParamSpec;
  value: number;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((prev) => (parseFloat(prev) === value ? prev : String(value)));
  }, [value]);
  return (
    <div className={styles.param}>
      <label>
        {spec.label}
        <input
          type="number"
          step={spec.step}
          min={spec.min}
          max={spec.max}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseFloat(e.target.value);
            if (
              Number.isFinite(v) &&
              (spec.min === undefined || v >= spec.min) &&
              (spec.max === undefined || v <= spec.max)
            ) {
              onCommit(v);
            }
          }}
        />
      </label>
      <InfoTip term={spec.label}>{spec.help}</InfoTip>
    </div>
  );
}

function EffectFields({
  generator,
  onChange,
}: {
  generator: Generator;
  onChange: (g: Generator) => void;
}) {
  const setParam = (key: string, v: number | string) =>
    onChange({ ...generator, params: { ...generator.params, [key]: v } });
  const warning = flashWarning(generator);
  return (
    <>
      <label>
        Effect
        <select
          value={generator.type}
          onChange={(e) => onChange(defaultGenerator(e.target.value as GeneratorType))}
        >
          {GENERATOR_TYPES.map((t) => (
            <option key={t} value={t}>
              {GENERATOR_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.row}>
        {GENERATOR_PARAMS[generator.type].map((spec) => {
          const raw = generator.params[spec.key] ?? spec.def;
          return spec.kind === "color" ? (
            <div key={spec.key} className={styles.param}>
              <label>
                {spec.label}
                <input
                  type="color"
                  value={typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : "#ffffff"}
                  onChange={(e) => setParam(spec.key, e.target.value)}
                />
              </label>
              <InfoTip term={spec.label}>{spec.help}</InfoTip>
            </div>
          ) : (
            <NumberParam
              key={spec.key}
              spec={spec}
              value={typeof raw === "number" ? raw : Number(raw) || 0}
              onCommit={(v) => setParam(spec.key, v)}
            />
          );
        })}
      </div>
      {warning ? (
        <p role="alert" className={styles.warning}>
          {warning}
        </p>
      ) : null}
    </>
  );
}

/** The three inspector tabs and what each holds (T-215). */
const TABS = [
  { id: "clip", label: "Clip" },
  { id: "look", label: "Look" },
  { id: "timing", label: "Timing" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default function ClipForm({
  clip,
  assets,
  surfaces,
  tracks,
  layer,
  isNew,
  message,
  onPatch,
  onLayer,
  onSubmit,
  onCancel,
  onRemove,
}: {
  clip: Clip;
  assets: Asset[];
  surfaces: Surface[];
  tracks: Track[];
  /** Index of the layer (track) the clip is on, or "new". */
  layer: number | "new";
  isNew: boolean;
  message: string | null;
  onPatch: (patch: Partial<Clip>) => void;
  onLayer: (layer: number | "new") => void;
  onSubmit?: () => void;
  onCancel?: () => void;
  onRemove?: () => void;
}) {
  const isEffect = clip.generator !== null;
  const visual = assets.filter((a) => a.kind !== "audio");
  const surfaceKnown =
    clip.surface_id === CANVAS_ID || surfaces.some((s) => s.id === clip.surface_id);

  // Once the user picks a Fit by hand, later asset/surface changes in the draft must not
  // override it (T-212). Reset when a different clip is selected.
  const [fitTouched, setFitTouched] = useState(false);

  // A new draft opens on the Clip tab; so does any switch to a different clip.
  const [tab, setTab] = useState<Tab>("clip");
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({
    clip: null,
    look: null,
    timing: null,
  });
  useEffect(() => {
    setFitTouched(false);
    setTab("clip");
  }, [clip.id]);

  /** Arrow keys (and Home/End) move between the tabs, keeping focus on the one entered. */
  function onTabKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const i = TABS.findIndex((t) => t.id === tab);
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
      next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const id = TABS[next]!.id;
    setTab(id);
    tabRefs.current[id]?.focus();
  }

  /** null where the shape cannot be resolved (whole-frame canvas, missing surface). */
  function surfaceAspectOf(id: string): number | null {
    if (id === CANVAS_ID) return null;
    const s = surfaces.find((x) => x.id === id);
    return s ? surfaceAspect(s) : null;
  }

  function assetAspectOf(id: string | null): number | null {
    if (!id) return null;
    const a = assets.find((x) => x.id === id);
    return a ? assetAspect(a) : null;
  }

  // "Cuts off about N% of the picture." under the Fit field for real surfaces only.
  const noteAsset = clip.asset_id ? (assets.find((a) => a.id === clip.asset_id) ?? null) : null;
  const noteSurface =
    clip.surface_id === CANVAS_ID ? null : (surfaces.find((s) => s.id === clip.surface_id) ?? null);
  const cropNoteText =
    !isEffect && noteAsset && noteSurface
      ? cropNote(
          croppedFraction(
            noteAsset.width ?? 0,
            noteAsset.height ?? 0,
            surfaceAspect(noteSurface),
            clip.fit,
          ),
        )
      : null;
  return (
    <form
      className={styles.form}
      aria-label="Clip"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <div
        role="tablist"
        aria-label="Clip settings"
        className={styles.tabs}
        onKeyDown={onTabKeyDown}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`clip-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`clip-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? styles.tabActive : styles.tab}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`clip-panel-${tab}`} aria-labelledby={`clip-tab-${tab}`}>
        {tab === "clip" ? (
          <div className={styles.panel}>
            <fieldset className={styles.source}>
              <legend>Source</legend>
              <label className={styles.check}>
                <input
                  type="radio"
                  name="clip-source"
                  checked={!isEffect}
                  onChange={() => onPatch({ asset_id: visual[0]?.id ?? null, generator: null })}
                />
                Media
              </label>
              <label className={styles.check}>
                <input
                  type="radio"
                  name="clip-source"
                  checked={isEffect}
                  onChange={() => onPatch({ asset_id: null, generator: defaultGenerator("solid") })}
                />
                Effect
              </label>
            </fieldset>
            {clip.generator ? (
              <EffectFields
                generator={clip.generator}
                onChange={(generator) => onPatch({ generator })}
              />
            ) : (
              <label>
                Media
                <select
                  value={clip.asset_id ?? ""}
                  onChange={(e) => {
                    const id = e.target.value || null;
                    const patchObj: Partial<Clip> = { asset_id: id };
                    // Draft only: keep the default fit in step with the picture's shape.
                    if (isNew) {
                      patchObj.fit = draftFit(
                        assetAspectOf(id),
                        surfaceAspectOf(clip.surface_id),
                        fitTouched,
                        clip.fit,
                      );
                    }
                    onPatch(patchObj);
                  }}
                >
                  {visual.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.original_name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Surface
              <select
                value={clip.surface_id}
                onChange={(e) => {
                  const patchObj: Partial<Clip> = { surface_id: e.target.value };
                  // Draft only: keep the default fit in step with the surface's shape.
                  if (isNew) {
                    patchObj.fit = draftFit(
                      assetAspectOf(clip.asset_id),
                      surfaceAspectOf(e.target.value),
                      fitTouched,
                      clip.fit,
                    );
                  }
                  onPatch(patchObj);
                }}
              >
                {surfaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                <option value={CANVAS_ID}>Whole frame (canvas)</option>
                {!surfaceKnown ? <option value={clip.surface_id}>Missing surface</option> : null}
              </select>
            </label>
            <div className={styles.withTip}>
              <label>
                Layer
                <select
                  value={String(layer)}
                  onChange={(e) =>
                    onLayer(e.target.value === "new" ? "new" : Number(e.target.value))
                  }
                >
                  {tracks.map((t, i) => (
                    <option key={t.id} value={i}>
                      {`Layer ${i + 1}${
                        tracks.length > 1 && i === 0
                          ? " (bottom)"
                          : tracks.length > 1 && i === tracks.length - 1
                            ? " (top)"
                            : ""
                      }`}
                    </option>
                  ))}
                  <option value="new">New layer on top</option>
                </select>
              </label>
              <InfoTip term="Layer">
                When two clips play on the same surface at the same time, the one on the higher
                layer is in front.
              </InfoTip>
            </div>
          </div>
        ) : null}
        {tab === "look" ? (
          <div className={styles.panel}>
            {isEffect ? null : (
              <label>
                Fit
                <select
                  value={clip.fit}
                  onChange={(e) => {
                    setFitTouched(true);
                    onPatch({ fit: e.target.value as Clip["fit"] });
                  }}
                >
                  <option value="fill">Fill</option>
                  <option value="fit">Fit</option>
                  <option value="stretch">Stretch</option>
                </select>
                <small>{FIT_HELP[clip.fit]}</small>
                {cropNoteText ? <small className={styles.cropNote}>{cropNoteText}</small> : null}
              </label>
            )}
            <label>
              Opacity ({Math.round(clip.opacity * 100)} %)
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={clip.opacity}
                onChange={(e) =>
                  onPatch({ opacity: Math.min(1, Math.max(0, Number(e.target.value))) })
                }
              />
            </label>
            <div className={styles.withTip}>
              <label>
                Blend
                <select
                  value={clip.blend}
                  onChange={(e) => onPatch({ blend: e.target.value as Clip["blend"] })}
                >
                  <option value="normal">Normal</option>
                  <option value="add">Add</option>
                  <option value="screen">Screen</option>
                </select>
                <small>Use Add or Screen for videos with a black background</small>
              </label>
              <InfoTip term="Blend">
                How this clip mixes with what is under it. Normal covers it. Add and Screen let the
                dark parts disappear, so a flame or snow video on a black background shows only the
                flames or flakes.
              </InfoTip>
            </div>
            <div className={styles.row}>
              <SecondsInput
                label="Fade in (s)"
                valueMs={clip.fade_in_ms}
                onCommit={(ms) => onPatch({ fade_in_ms: ms })}
              />
              <SecondsInput
                label="Fade out (s)"
                valueMs={clip.fade_out_ms}
                onCommit={(ms) => onPatch({ fade_out_ms: ms })}
              />
            </div>
          </div>
        ) : null}
        {tab === "timing" ? (
          <div className={styles.panel}>
            <div className={styles.row}>
              <SecondsInput
                label="Start (s)"
                valueMs={clip.start_ms}
                onCommit={(ms) => onPatch({ start_ms: ms })}
              />
              <SecondsInput
                label="Duration (s)"
                valueMs={clip.duration_ms}
                minExclusive
                onCommit={(ms) => onPatch({ duration_ms: ms })}
              />
              {isEffect ? null : (
                <SecondsInput
                  label="Skip first (s)"
                  valueMs={clip.in_offset_ms}
                  onCommit={(ms) => onPatch({ in_offset_ms: ms })}
                />
              )}
            </div>
            {isEffect ? null : (
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={clip.loop}
                  onChange={(e) => onPatch({ loop: e.target.checked })}
                />
                Loop
              </label>
            )}
          </div>
        ) : null}
      </div>
      {message ? (
        <p role="alert" className={styles.message}>
          {message}
        </p>
      ) : null}
      <div className={styles.row}>
        {isNew ? (
          <>
            <button type="submit" className="primary">
              Add to timeline
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onCancel}>
              Close
            </button>
            <button type="button" onClick={onRemove} className="danger">
              Remove clip
            </button>
          </>
        )}
      </div>
    </form>
  );
}
