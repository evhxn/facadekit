import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, projectorShow, projectorStatus, projectorTransport } from "../../api/client";
import { useProjectStore } from "../../state/projectStore";
import { type Project, type ProjectorStatus } from "../../api/types";
import { Transport } from "./transport";
import { useHouseMirror } from "./houseMirror";

const events = vi.hoisted(() => {
  const handlers: ((msg: { type: string; status: ProjectorStatus }) => void)[] = [];
  return {
    handlers,
    connectEvents: (cb: (msg: { type: string; status: ProjectorStatus }) => void) => {
      handlers.push(cb);
      return () => {
        const i = handlers.indexOf(cb);
        if (i >= 0) handlers.splice(i, 1);
      };
    },
  };
});

vi.mock("../../api/events", () => ({ connectEvents: events.connectEvents }));

vi.mock("../../api/client", () => ({
  ApiError: class ApiError extends Error {
    code: string;
    status: number;
    requestId: string | null;
    constructor(code: string, message: string, status = 502, requestId: string | null = null) {
      super(message);
      this.code = code;
      this.status = status;
      this.requestId = requestId;
    }
  },
  projectorStatus: vi.fn(),
  projectorShow: vi.fn().mockResolvedValue(status(true)),
  projectorTransport: vi.fn().mockResolvedValue(undefined),
  getProject: vi.fn(),
  putProject: vi.fn().mockResolvedValue({}),
}));

function status(connected: boolean): ProjectorStatus {
  return { connected, width: 1920, height: 1080, dpr: 1, mode: "blank" };
}

const project: Project = {
  schema_version: 1,
  id: "prj_1",
  name: "House",
  revision: 3,
  projector: { width: 1920, height: 1080, fps: 30 },
  calibration_id: null,
  surfaces: [],
  assets: [],
  timeline: { duration_ms: 60000, audio_asset_id: null, tracks: [] },
  markers: [],
  fpp: { host: null, playlist_name: null },
};

function Probe({ transport }: { transport: Transport }) {
  const { state, note } = useHouseMirror(transport, "prj_1", project.revision);
  return (
    <div>
      <div data-testid="state">{state}</div>
      {note ? <p role="alert">{note}</p> : null}
    </div>
  );
}

const stateText = () => screen.getByTestId("state").textContent;

/** Flush the microtask chain (saveNow -> show -> transport) inside an act. */
async function flush(turns = 6) {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve();
  });
}

describe("useHouseMirror (T-213)", () => {
  let transport: Transport;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(projectorStatus).mockClear().mockResolvedValue(status(false));
    vi.mocked(projectorShow).mockClear().mockResolvedValue(status(true));
    vi.mocked(projectorTransport).mockClear().mockResolvedValue(undefined);
    events.handlers.length = 0;
    useProjectStore.setState({ project, dirty: false, saving: false, error: null });
    transport = new Transport({ duration: () => project.timeline.duration_ms });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useProjectStore.setState({ project: null, dirty: false, saving: false, error: null });
  });

  it("sends nothing while no projector is connected, even on Play", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(false));
    render(<Probe transport={transport} />);
    await flush();
    expect(stateText()).toBe("no-projector");

    act(() => transport.play());
    await flush();
    expect(projectorShow).not.toHaveBeenCalled();
    expect(projectorTransport).not.toHaveBeenCalled();
    expect(stateText()).toBe("no-projector");
  });

  it("first Play when connected: saveNow, then show compositor, then transport", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    const calls: string[] = [];
    const saveNow = vi.spyOn(useProjectStore.getState(), "saveNow").mockImplementation(async () => {
      calls.push("save");
    });
    vi.mocked(projectorShow).mockImplementation(async () => {
      calls.push("show");
      return status(true);
    });
    vi.mocked(projectorTransport).mockImplementation(async () => {
      calls.push("transport");
    });

    render(<Probe transport={transport} />);
    await flush();
    expect(stateText()).toBe("ready");
    expect(projectorShow).not.toHaveBeenCalled(); // connected but idle: nothing is shown by itself

    act(() => transport.play());
    await flush();
    expect(calls).toEqual(["save", "show", "transport"]);
    expect(projectorShow).toHaveBeenCalledWith({ mode: "compositor", project_id: "prj_1" });
    expect(projectorTransport).toHaveBeenCalledTimes(1);
    expect(projectorTransport).toHaveBeenCalledWith(
      expect.objectContaining({ playing: true, project_id: "prj_1", revision: 3 }),
    );
    expect(stateText()).toBe("live");
    saveNow.mockRestore();
  });

  it("a second Play before the first start resolves shows the house once (T-226)", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    let release: (v: ProjectorStatus) => void = () => {};
    vi.mocked(projectorShow).mockImplementation(
      () => new Promise<ProjectorStatus>((resolve) => (release = resolve)),
    );
    render(<Probe transport={transport} />);
    await flush();
    act(() => transport.play());
    act(() => transport.pause());
    act(() => transport.play());
    await flush();
    expect(projectorShow).toHaveBeenCalledTimes(1);
    release(status(true));
    await flush();
    expect(projectorShow).toHaveBeenCalledTimes(1);
    expect(stateText()).toBe("live");
  });

  it("a failed start can be retried with the next Play (T-226)", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    vi.mocked(projectorShow).mockRejectedValueOnce(new Error("boom"));
    render(<Probe transport={transport} />);
    await flush();
    act(() => transport.play());
    await flush();
    expect(stateText()).toBe("ready");
    act(() => transport.pause());
    vi.mocked(projectorShow).mockResolvedValue(status(true));
    act(() => transport.play());
    await flush();
    expect(projectorShow).toHaveBeenCalledTimes(2);
    expect(stateText()).toBe("live");
  });

  it("pause keeps the house live and sends playing: false", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    render(<Probe transport={transport} />);
    await flush();
    act(() => transport.play());
    await flush();
    expect(stateText()).toBe("live");

    act(() => transport.pause());
    await flush();
    expect(stateText()).toBe("live");
    expect(projectorTransport).toHaveBeenLastCalledWith(
      expect.objectContaining({ playing: false }),
    );
  });

  it("drift re-sends the transport every 2 s only while playing", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    render(<Probe transport={transport} />);
    await flush();
    act(() => transport.play());
    await flush();
    expect(vi.mocked(projectorTransport)).toHaveBeenCalledTimes(1); // startLive

    await act(async () => {
      vi.advanceTimersByTime(4000);
      await Promise.resolve();
    });
    expect(vi.mocked(projectorTransport)).toHaveBeenCalledTimes(3); // +2 s, +4 s

    act(() => transport.pause());
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(4000);
      await Promise.resolve();
    });
    expect(vi.mocked(projectorTransport)).toHaveBeenCalledTimes(4); // the pause itself, then quiet
  });

  it("unmounting while live blanks the output once", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    const view = render(<Probe transport={transport} />);
    await flush();
    act(() => transport.play());
    await flush();
    expect(stateText()).toBe("live");

    view.unmount();
    await flush();
    expect(vi.mocked(projectorShow).mock.calls.filter((c) => c[0]?.mode === "blank")).toHaveLength(
      1,
    );
  });

  it("a not-connected transport failure ends in no-projector with the passive alert", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    render(<Probe transport={transport} />);
    await flush();
    act(() => transport.play());
    await flush();
    expect(stateText()).toBe("live");

    vi.mocked(projectorTransport).mockRejectedValueOnce(
      new ApiError("PROJECTOR_NOT_CONNECTED", "no window", 502),
    );
    act(() => transport.seek(1000));
    await flush();
    expect(stateText()).toBe("no-projector");
    expect(screen.getByRole("alert").textContent).toMatch(/projector window is not open/);
  });

  it("an SSE message with connected: false while live ends in no-projector", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(true));
    render(<Probe transport={transport} />);
    await flush();
    act(() => transport.play());
    await flush();
    expect(stateText()).toBe("live");

    act(() => {
      for (const fn of [...events.handlers]) fn({ type: "projector", status: status(false) });
    });
    expect(stateText()).toBe("no-projector");
  });

  it("a connecting projector while paused becomes ready, and the next Play takes it live", async () => {
    vi.mocked(projectorStatus).mockResolvedValue(status(false));
    render(<Probe transport={transport} />);
    await flush();
    expect(stateText()).toBe("no-projector");

    act(() => {
      for (const fn of [...events.handlers]) fn({ type: "projector", status: status(true) });
    });
    expect(stateText()).toBe("ready");
    expect(projectorShow).not.toHaveBeenCalled();

    act(() => transport.play());
    await flush();
    expect(stateText()).toBe("live");
  });
});
