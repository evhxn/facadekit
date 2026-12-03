import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { analyzeAsset, ApiError } from "../api/client";
import { waitForJob } from "../api/events";
import { defaultGenerator, GENERATOR_TYPES, type GeneratorType } from "../gl/generators";
import type { Asset, Clip } from "../api/types";
import { newId } from "../api/types";
import EditorHeader from "../components/EditorHeader";
import { toast } from "../components/toast";
import UndoButtons, { useUndoShortcuts } from "../components/UndoButtons";
import PageState from "../components/PageState";
import { useProjectStore } from "../state/projectStore";
import ClipForm, { CANVAS_ID } from "./arrange/ClipForm";
import ShowBar, { clipLabel } from "./arrange/ClipList";
import {
  addClip,
  assetAspect,
  defaultFit,
  findClip,
  moveClipToTrack,
  removeClip,
  setShowAudio,
  surfaceAspect,
  updateClip,
} from "./arrange/clipOps";
import EffectsLibrary from "./arrange/EffectsLibrary";
import MediaLibrary from "./arrange/MediaLibrary";
import PreviewPane from "./arrange/PreviewPane";
import Timeline from "./arrange/Timeline";
import { Transport } from "./arrange/transport";
import styles from "./ArrangePage.module.css";

interface Draft {
  clip: Clip;
  layer: number | "new";
}

function beatError(code: string, message?: string): string {
  if (code === "AI_UNAVAILABLE") return "Beat detection is not installed. See the docs to add it.";
  return message || "Finding beats failed.";
}

export default function ArrangePage() {
  const { projectId } = useParams();
  const project = useProjectStore((s) => s.project);
  const load = useProjectStore((s) => s.load);
  const update = useProjectStore((s) => s.update);
  const [selection, setSelection] = useState<string[]>([]);
  const selectedId = selection.length === 1 ? (selection[0] ?? null) : null;
  const setSelectedId = (id: string | null) => setSelection(id ? [id] : []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [beats, setBeats] = useState({ busy: false, progress: 0, error: null as string | null });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [libraryTab, setLibraryTab] = useState<"media" | "effects">("media");

  const durationRef = useRef(0);
  durationRef.current = project?.timeline.duration_ms ?? 0;
  const transport = useMemo(() => new Transport({ duration: () => durationRef.current }), []);

  useEffect(() => {
    if (projectId && useProjectStore.getState().project?.id !== projectId) {
      load(projectId).catch(() =>
        setLoadError("Could not load the project. Go back to Projects and open it again."),
      );
    }
  }, [projectId, load]);

  useEffect(() => () => transport.pause(), [transport]);

  // Undo / redo, everywhere on the page except while typing in a field.
  useUndoShortcuts();

  if (loadError) {
    return (
      <PageState
        kind="error"
        title="Could not open this project"
        action={
          <Link to="/" className="button primary">
            All projects
          </Link>
        }
      >
        <p>{loadError}</p>
      </PageState>
    );
  }
  if (!project) return <PageState kind="loading" title="Loading the project" />;

  const firstVisual = project.assets.find((a) => a.kind !== "audio");
  const found = selectedId ? findClip(project, selectedId) : null;
  const formClip = draft?.clip ?? found?.clip ?? null;

  /** "Removed. Undo", taking back the removal only if nothing else changed since. */
  function undoToast(message: string) {
    const after = useProjectStore.getState().project;
    toast(message, {
      action: {
        label: "Undo",
        run: () => {
          if (useProjectStore.getState().project === after) useProjectStore.getState().undo();
          else
            toast("Other changes came after this. Use Undo at the top of the page.", {
              kind: "info",
            });
        },
      },
    });
  }

  /**
   * Open the draft form. "Add clip" picks the first imported picture (or a solid effect
   * when nothing is imported); the Effects library opens a draft of the given generator.
   */
  function startDraft(effectType?: GeneratorType) {
    if (!project) return;
    // A click event or other stray value is not a generator type: treat it as "Add clip".
    if (effectType !== undefined && !GENERATOR_TYPES.includes(effectType)) {
      effectType = undefined;
    }
    const draftSurface = project.surfaces[0] ?? null;
    const media = effectType === undefined ? firstVisual : null;
    setSelectedId(null);
    setMessage(null);
    setDraft({
      layer: 0,
      clip: {
        id: newId("clp"),
        // No media yet: start from a solid effect so a project can be built without imports.
        asset_id: media ? media.id : null,
        generator: media ? null : defaultGenerator(effectType ?? "solid"),
        surface_id: draftSurface?.id ?? CANVAS_ID,
        start_ms: 0,
        duration_ms: project.timeline.duration_ms > 0 ? project.timeline.duration_ms : 5000,
        in_offset_ms: 0,
        loop: true,
        // T-212 (D-2): fill only when the picture and the surface are close in shape, so a new
        // clip does not arrive pre-zoomed; a generator has no picture of its own, so on a
        // surface take the surface's shape, and on the whole frame the projector's own.
        fit: defaultFit(
          media ? assetAspect(media) : null,
          draftSurface
            ? surfaceAspect(draftSurface)
            : project.projector.width / project.projector.height,
        ),
        opacity: 1,
        fade_in_ms: 0,
        fade_out_ms: 0,
        blend: "normal",
      },
    });
  }

  function submitDraft() {
    if (!draft) return;
    const { clip, layer } = draft;
    update((p) => addClip(p, clip, layer));
    setDraft(null);
    setSelectedId(clip.id);
    toast("Clip added to the timeline. Press Play to watch it.");
  }

  function patch(p: Partial<Clip>) {
    setMessage(null);
    if (draft) {
      setDraft({ ...draft, clip: { ...draft.clip, ...p } });
    } else if (selectedId) {
      const id = selectedId;
      update((proj) => updateClip(proj, id, p));
    }
  }

  function setLayer(layer: number | "new") {
    setMessage(null);
    if (draft) {
      setDraft({ ...draft, layer });
    } else if (selectedId) {
      const id = selectedId;
      let ok = true;
      update((proj) => {
        ok = moveClipToTrack(proj, id, layer);
      });
      if (!ok)
        setMessage(
          "That layer already has a clip at this time. Drop it on another layer or pick a different time.",
        );
    }
  }

  async function findBeats() {
    const pid = project?.id;
    const aid = project?.timeline.audio_asset_id;
    if (!pid || !aid || beats.busy) return;
    setBeats({ busy: true, progress: 0, error: null });
    try {
      await useProjectStore.getState().saveNow();
      const { job_id } = await analyzeAsset(pid, aid);
      const job = await waitForJob(job_id, (j) =>
        setBeats((b) => ({ ...b, progress: j.progress })),
      );
      if (job.state === "succeeded") {
        await load(pid);
        setBeats({ busy: false, progress: 1, error: null });
      } else {
        const code = job.error?.code ?? "";
        setBeats({ busy: false, progress: 0, error: beatError(code, job.error?.message) });
      }
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setBeats({
        busy: false,
        progress: 0,
        error: beatError(code, e instanceof Error ? e.message : undefined),
      });
    }
  }

  function useAudio(asset: Asset | null) {
    update((p) => setShowAudio(p, asset));
  }

  const layer: number | "new" = draft
    ? draft.layer
    : found
      ? project.timeline.tracks.indexOf(found.track)
      : 0;

  const clipCount = project.timeline.tracks.reduce((n, t) => n + t.clips.length, 0);
  const todo = draft ? (
    <>Choose what to show and on which surface, then press &quot;Add to timeline&quot;.</>
  ) : clipCount === 0 ? (
    project.assets.length === 0 ? (
      <>
        &quot;Import&quot; a video or picture, or press &quot;Add clip&quot; to start with a
        ready-made effect.
      </>
    ) : (
      <>Press &quot;Add clip&quot;, or drag a file from Media onto the timeline.</>
    )
  ) : (
    <>
      Press &quot;Play&quot; to watch the show. Drag clips on the timeline to change when they play.
      When it looks right, go to &quot;Publish&quot;.
    </>
  );
  return (
    <>
      <EditorHeader
        title="Arrange"
        todo={todo}
        tools={<UndoButtons />}
        help={
          project.surfaces.length === 0 ? (
            <>
              Put videos, pictures and effects on the house. There are no surfaces yet, so clips can
              only cover the whole picture:{" "}
              <Link to={`/p/${project.id}/surfaces`}>add surfaces</Link>.
            </>
          ) : (
            "Put videos, pictures and effects on your surfaces, and set when each one plays."
          )
        }
        next={{
          to: `/p/${project.id}/publish`,
          label: "Publish",
          ready: clipCount > 0,
          hint: "Add a clip first.",
        }}
      />
      <div className={styles.page} data-testid="arrange-page">
        <div className={styles.library}>
          {/* T-216: the 12 built-in effects are browsable (with live preview) next to Media. */}
          <div role="tablist" aria-label="Library" className={styles.libraryTabs}>
            <button
              type="button"
              role="tab"
              id="library-tab-media"
              aria-selected={libraryTab === "media"}
              aria-controls="library-panel"
              tabIndex={libraryTab === "media" ? 0 : -1}
              onClick={() => setLibraryTab("media")}
            >
              Media
            </button>
            <button
              type="button"
              role="tab"
              id="library-tab-effects"
              aria-selected={libraryTab === "effects"}
              aria-controls="library-panel"
              tabIndex={libraryTab === "effects" ? 0 : -1}
              onClick={() => setLibraryTab("effects")}
            >
              Effects
            </button>
          </div>
          <div
            role="tabpanel"
            id="library-panel"
            aria-labelledby={
              libraryTab === "media" ? "library-tab-media" : "library-tab-effects"
            }
            className={styles.libraryPanel}
          >
            {libraryTab === "media" ? (
              <MediaLibrary
                projectId={project.id}
                assets={project.assets}
                audioAssetId={project.timeline.audio_asset_id}
                onUseAsAudio={useAudio}
              />
            ) : (
              <EffectsLibrary onAdd={startDraft} />
            )}
          </div>
        </div>
        <div className={styles.centre}>
          <h2 className={styles.inspectorTitle}>
            {formClip
              ? draft
                ? "New clip"
                : `Clip: ${clipLabel(project, formClip)}`
              : "Select a clip on the timeline, or press Add clip."}
          </h2>
          {formClip ? (
            <ClipForm
              clip={formClip}
              assets={project.assets}
              surfaces={project.surfaces}
              tracks={project.timeline.tracks}
              layer={layer}
              isNew={draft !== null}
              message={message}
              onPatch={patch}
              onLayer={setLayer}
              onSubmit={submitDraft}
              onCancel={() => {
                setDraft(null);
                setSelectedId(null);
              }}
              onRemove={() => {
                const id = formClip.id;
                update((p) => removeClip(p, id));
                setSelectedId(null);
                undoToast("Clip removed.");
              }}
            />
          ) : null}
        </div>
        <div className={styles.preview}>
          <PreviewPane project={project} transport={transport} />
        </div>
        <div className={styles.strip}>
          <ShowBar
            project={project}
            onAdd={() => startDraft()}
            onDuration={(ms) =>
              update((p) => {
                p.timeline.duration_ms = ms;
              })
            }
            onShowAudio={useAudio}
            onFindBeats={() => void findBeats()}
            beats={beats}
          />
          <Timeline
            project={project}
            transport={transport}
            selectedIds={selection}
            onSelect={(ids) => {
              setDraft(null);
              setSelection(ids);
            }}
            onOpen={(id) => {
              setDraft(null);
              setSelectedId(id);
            }}
            onRemoved={(n) => undoToast(n === 1 ? "Clip removed." : `${n} clips removed.`)}
          />
        </div>
      </div>
    </>
  );
}
