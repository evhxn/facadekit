import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset, Project } from "../../api/types";
import ShowBar from "./ClipList";

const song: Asset = {
  id: "ast_a",
  kind: "audio",
  filename: "a.mp3",
  original_name: "song.mp3",
  width: null,
  height: null,
  duration_ms: 90000,
  fps: null,
  has_audio: true,
  has_alpha: false,
};
const quietVideo: Asset = {
  id: "ast_v",
  kind: "video",
  filename: "v.mp4",
  original_name: "clip.mp4",
  width: 640,
  height: 360,
  duration_ms: 8000,
  fps: 30,
  has_audio: false,
  has_alpha: false,
};
const talkingVideo: Asset = { ...quietVideo, id: "ast_t", has_audio: true };

function project(a: Partial<Project["timeline"]> = {}): Project {
  return {
    schema_version: 1,
    id: "prj_1",
    name: "Test",
    revision: 1,
    projector: { width: 1920, height: 1080, fps: 30 },
    calibration_id: null,
    surfaces: [],
    assets: [song, quietVideo, talkingVideo],
    timeline: {
      duration_ms: 60000,
      audio_asset_id: null,
      tracks: [],
      ...a,
    },
    markers: [],
    fpp: { host: null, playlist_name: null },
  };
}

const beats = { busy: false, progress: 0, error: null as string | null };

function renderBar(p: Project, over: Partial<typeof beats> = {}) {
  const onAdd = vi.fn();
  const onDuration = vi.fn();
  const onShowAudio = vi.fn();
  const onFindBeats = vi.fn();
  render(
    <ShowBar
      project={p}
      onAdd={onAdd}
      onDuration={onDuration}
      onShowAudio={onShowAudio}
      onFindBeats={onFindBeats}
      beats={{ ...beats, ...over }}
    />,
  );
  return { onAdd, onDuration, onShowAudio, onFindBeats };
}

describe("ShowBar (T-215)", () => {
  afterEach(cleanup);

  it("commits the show duration in integer milliseconds", () => {
    const { onDuration } = renderBar(project());
    fireEvent.change(screen.getByLabelText("Timeline duration (s)"), {
      target: { value: "12.5" },
    });
    expect(onDuration).toHaveBeenCalledWith(12500);
  });

  it("offers only audio assets as show audio and reports the pick", () => {
    const { onShowAudio } = renderBar(project());
    const select = screen.getByLabelText("Show audio");
    const options = [...select.querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["None", "song.mp3", "clip.mp4"]);
    fireEvent.change(select, { target: { value: "ast_a" } });
    expect(onShowAudio).toHaveBeenCalledWith(song);
    fireEvent.change(select, { target: { value: "" } });
    expect(onShowAudio).toHaveBeenLastCalledWith(null);
  });

  it("adds a clip", () => {
    const { onAdd } = renderBar(project());
    fireEvent.click(screen.getByText("Add clip"));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("finds beats, and stays disabled until show audio is picked", () => {
    const { onFindBeats } = renderBar(project());
    const button = screen.getByRole("button", { name: "Find beats" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/pick a song or video/)).toBeTruthy();
    expect(onFindBeats).not.toHaveBeenCalled();
  });

  it("finds beats once audio is picked, and shows progress and failures", () => {
    let buttons = renderBar(project({ audio_asset_id: "ast_a" }));
    const button = screen.getByRole("button", { name: "Find beats" });
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByText(/pick a song or video/)).toBeNull();
    fireEvent.click(button);
    expect(buttons.onFindBeats).toHaveBeenCalledTimes(1);
    cleanup();
    buttons = renderBar(project({ audio_asset_id: "ast_a" }), { busy: true, progress: 0.5 });
    expect(screen.getByRole("button", { name: "Finding beats… 50 %" })).toBeTruthy();
    cleanup();
    renderBar(project({ audio_asset_id: "ast_a" }), { error: "Beat detection is not installed." });
    expect(screen.getByRole("alert").textContent).toBe("Beat detection is not installed.");
  });
});
