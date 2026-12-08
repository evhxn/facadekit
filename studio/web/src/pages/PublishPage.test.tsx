import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeProject } from "../api/client.test";
import type { Job, Project, RenderInfo } from "../api/types";
import { useProjectStore } from "../state/projectStore";
import PublishPage from "./PublishPage";

const api = vi.hoisted(() => ({
  startRender: vi.fn(),
  listRenders: vi.fn(),
  renderFileUrl: vi.fn((p: string, r: string) => `/r/${p}/${r}`),
  fppProbe: vi.fn(),
  fppStatus: vi.fn(),
  fppSequences: vi.fn(),
  fppPlugin: vi.fn(),
  publish: vi.fn(),
  cancelJob: vi.fn(),
}));
const waitForJob = vi.hoisted(() => vi.fn());

vi.mock("../api/client", async (orig) => ({
  ...(await orig<typeof import("../api/client")>()),
  ...api,
}));
vi.mock("../api/events", () => ({ waitForJob, connectEvents: vi.fn(() => () => {}) }));

function job(over: Partial<Job> = {}): Job {
  return {
    id: "j1",
    kind: "render",
    state: "succeeded",
    progress: 1,
    message: "",
    error: null,
    result: null,
    created_at: "",
    ...over,
  };
}

const r1: RenderInfo = {
  render_id: "r1",
  filename: "old.mp4",
  size_bytes: 3 * 1048576,
  modified_at: "2026-01-01T00:00:00Z",
};
const r2: RenderInfo = { ...r1, render_id: "r2", filename: "new.mp4" };

function project(): Project {
  return makeProject({
    calibration_id: "cal_1",
    timeline: { duration_ms: 1000, audio_asset_id: "ast_a", tracks: [] },
  });
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/p/prj_1/publish"]}>
      <Routes>
        <Route path="/p/:projectId/publish" element={<PublishPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const saveNow = vi.fn(() => Promise.resolve());

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.fppSequences.mockResolvedValue({ sequences: [] });
  api.fppPlugin.mockResolvedValue({
    present: false,
    version: null,
    api: null,
    paired: false,
    token_stored: false,
    configured: false,
    health: null,
    problem: "not installed",
    reason: "absent",
  });
  api.listRenders.mockResolvedValue([r1]);
  api.fppStatus.mockResolvedValue({
    status_name: "idle",
    current_playlist: null,
    seconds_played: null,
  });
  useProjectStore.setState({ project: project(), dirty: false, saveNow });
});
afterEach(cleanup);

async function connect(ok = true) {
  api.fppProbe.mockResolvedValue({
    reachable: true,
    version: "9.4",
    major: 9,
    ok,
    problems: ok ? [] : ["FPP 9.4 is too old…"],
  });
  fireEvent.change(screen.getByPlaceholderText("fpp.local"), {
    target: { value: "http://fpp.local/" },
  });
  fireEvent.click(screen.getByText("Connect"));
  await waitFor(() => expect(api.fppProbe).toHaveBeenCalledWith("fpp.local"));
}

describe("PublishPage", () => {
  it("renders the show, then refreshes and selects the new render", async () => {
    api.startRender.mockResolvedValue({ job_id: "j1" });
    waitForJob.mockResolvedValue(job({ result: { render_id: "r2" } }));
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    api.listRenders.mockResolvedValue([r2, r1]);
    fireEvent.click(screen.getByText("Render show"));
    await waitFor(() =>
      expect(api.startRender).toHaveBeenCalledWith("prj_1", {
        preset: "pi3-1080p30",
        include_audio: true,
        kind: "show",
      }),
    );
    expect(saveNow).toHaveBeenCalled();
    await waitFor(() => expect(api.listRenders).toHaveBeenCalledTimes(2));
    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(2);
    await waitFor(() => expect((radios[0] as HTMLInputElement).checked).toBe(true));
    expect((radios[1] as HTMLInputElement).checked).toBe(false);
  });

  it("lists renders by date with a visible Send this one label, not the file name (T-223)", async () => {
    api.listRenders.mockResolvedValue([r2, r1]);
    renderPage();
    const list = await screen.findByRole("list", { name: "Renders" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.textContent).not.toMatch(/rnd_|\.mp4/);
      expect(row.textContent).toContain("Send this one");
      expect(row.textContent).toContain("Made ");
    }
    // The file name stays reachable for support, as the row's tooltip.
    expect(rows[0]!.getAttribute("title")).toBe("new.mp4");
    expect(rows[1]!.getAttribute("title")).toBe("old.mp4");
    // The radio's accessible name carries the visible label and the date.
    const radio = within(rows[0]!).getByRole("radio", { name: /Send this one.*Made/ });
    expect(radio.getAttribute("aria-label")).toBeNull();
  });

  it("shows an error banner for FFMPEG_FAILED", async () => {
    api.startRender.mockResolvedValue({ job_id: "j1" });
    waitForJob.mockResolvedValue(
      job({ state: "failed", error: { code: "FFMPEG_FAILED", message: "ffmpeg broke" } }),
    );
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    fireEvent.click(screen.getByText("Render show"));
    expect((await screen.findByRole("alert")).textContent).toContain("ffmpeg broke");
  });

  it("strips the scheme when probing and gates Send on ok", async () => {
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    expect(screen.getByText("Type the FPP address above and press Connect first.")).toBeTruthy();
    await connect(false);
    expect(await screen.findByText("FPP 9.4 is too old…")).toBeTruthy();
    expect((screen.getByText("Send to FPP") as HTMLButtonElement).disabled).toBe(true);
    await connect(true);
    await screen.findByText("Connected to FPP 9.4");
    expect((screen.getByText("Send to FPP") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText("Type the FPP address above and press Connect first.")).toBeNull();
    expect(useProjectStore.getState().project?.fpp.host).toBe("fpp.local");
  });

  it("publishes with and without a custom playlist name and shows the HDMI reminder", async () => {
    api.publish.mockResolvedValue({ job_id: "j2" });
    waitForJob.mockResolvedValue(
      job({ kind: "publish", result: { media_name: "m", playlist_name: "P", started: true } }),
    );
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    await connect();
    await screen.findByText("Connected to FPP 9.4");
    fireEvent.click(screen.getByText("Send to FPP"));
    await waitFor(() =>
      expect(api.publish).toHaveBeenCalledWith("prj_1", {
        host: "fpp.local",
        render_id: "r1",
        start: true,
      }),
    );
    await screen.findByText(/Move the projector's HDMI cable/);

    fireEvent.change(screen.getByLabelText(/Playlist name/), { target: { value: "Mine" } });
    fireEvent.click(screen.getByText("Send to FPP"));
    await waitFor(() =>
      expect(api.publish).toHaveBeenLastCalledWith("prj_1", {
        host: "fpp.local",
        render_id: "r1",
        start: true,
        playlist_name: "Mine",
      }),
    );
  });

  it("asks the paired plugin to switch the projectors on when sending", async () => {
    api.fppPlugin.mockResolvedValue({
      present: true,
      version: "0.1.0",
      api: 1,
      paired: true,
      token_stored: true,
      configured: true,
      health: {
        healthy: true,
        health: { healthy: true, reason: null },
        projectors: [{ id: "p1", name: "Left", ok: true, power: "standby" }],
        summary: { total: 1, on: 0, off: 1, transition: 0, error: 0 },
        player: { status_name: "idle", current_playlist: null },
        shows: [],
      },
      problem: null,
      reason: null,
    });
    api.publish.mockResolvedValue({ job_id: "j2" });
    waitForJob.mockResolvedValue(
      job({ kind: "publish", result: { media_name: "m", playlist_name: "P", started: true } }),
    );
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    await connect();
    await screen.findByText("Left: Off");
    expect((screen.getByLabelText("Switch the projectors on") as HTMLInputElement).checked).toBe(
      true,
    );
    fireEvent.click(screen.getByText("Send to FPP"));
    await waitFor(() =>
      expect(api.publish).toHaveBeenCalledWith("prj_1", {
        host: "fpp.local",
        render_id: "r1",
        start: true,
        power_on: true,
      }),
    );
  });

  it("alignment check renders then publishes the returned render", async () => {
    api.startRender.mockResolvedValue({ job_id: "j1" });
    api.publish.mockResolvedValue({ job_id: "j2" });
    waitForJob
      .mockResolvedValueOnce(job({ result: { render_id: "ra" } }))
      .mockResolvedValueOnce(job({ kind: "publish", result: {} }));
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    await connect();
    await screen.findByText("Connected to FPP 9.4");
    fireEvent.click(screen.getByText("Render and send alignment check"));
    await waitFor(() =>
      expect(api.publish).toHaveBeenCalledWith("prj_1", {
        host: "fpp.local",
        render_id: "ra",
        start: true,
      }),
    );
    expect(api.startRender).toHaveBeenCalledWith("prj_1", {
      preset: "pi3-1080p30",
      include_audio: false,
      kind: "alignment_check",
    });
    await screen.findByText(/Look at the house/);
  });

  it("lists light sequences after connect and sends the chosen one", async () => {
    api.fppSequences.mockResolvedValue({ sequences: ["A.fseq", "b.fseq"] });
    api.publish.mockResolvedValue({ job_id: "j2" });
    waitForJob.mockResolvedValue(job({ kind: "publish", result: {} }));
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    await connect();
    await screen.findByRole("option", { name: "b.fseq" });
    expect(api.fppSequences).toHaveBeenCalledWith("fpp.local");
    expect(screen.queryByText(/should not both play the song/)).toBeNull();

    fireEvent.change(screen.getByLabelText(/Play together with a light sequence/), {
      target: { value: "A.fseq" },
    });
    expect(window.localStorage.getItem("fk.seq.prj_1")).toBe("A.fseq");
    expect(await screen.findByText(/should not both play the song/)).toBeTruthy();
    fireEvent.click(screen.getByText("Send to FPP"));
    await waitFor(() =>
      expect(api.publish).toHaveBeenCalledWith("prj_1", {
        host: "fpp.local",
        render_id: "r1",
        start: true,
        sequence_name: "A.fseq",
        playlist_name: expect.stringMatching(/ \+ A$/),
      }),
    );
  });

  it("renders without audio from the sequence warning and selects the new render", async () => {
    api.fppSequences.mockResolvedValue({ sequences: ["A.fseq"] });
    api.startRender.mockResolvedValue({ job_id: "j3" });
    waitForJob.mockResolvedValue(job({ result: { render_id: "r3" } }));
    api.listRenders.mockResolvedValueOnce([r1]).mockResolvedValue([{ ...r1, render_id: "r3" }]);
    renderPage();
    await screen.findByRole("list", { name: "Renders" });
    await connect();
    await screen.findByRole("option", { name: "A.fseq" });
    fireEvent.change(screen.getByLabelText(/Play together with a light sequence/), {
      target: { value: "A.fseq" },
    });
    fireEvent.click(await screen.findByText("Render without audio now"));
    await waitFor(() =>
      expect(api.startRender).toHaveBeenCalledWith(
        "prj_1",
        expect.objectContaining({ include_audio: false, kind: "show" }),
      ),
    );
    await waitFor(() => expect(api.listRenders).toHaveBeenCalledTimes(2));
  });
});
