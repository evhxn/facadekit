import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlayerBar from "./PlayerBar";
import { Transport } from "./transport";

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
  projectorStatus: vi.fn().mockResolvedValue({
    connected: false,
    width: null,
    height: null,
    dpr: null,
    mode: "blank",
  }),
  projectorShow: vi.fn().mockResolvedValue({}),
  projectorTransport: vi.fn().mockResolvedValue(undefined),
  assetThumbUrl: vi.fn((pid: string, aid: string) => `/api/v1/projects/${pid}/assets/${aid}/thumb`),
  uploadAsset: vi.fn(),
  deleteAsset: vi.fn(),
}));

vi.mock("../../api/events", () => ({ connectEvents: vi.fn(() => () => {}) }));

/** A controllable clock, so ticks are exact. */
let clock = 0;

function bar() {
  const transport = new Transport({ duration: () => 30000, now: () => clock });
  const view = render(
    <PlayerBar transport={transport} durationMs={30000} projectId="p1" revision={1} />,
  );
  return { transport, view };
}

describe("PlayerBar (T-214)", () => {
  beforeEach(() => {
    clock = 0;
  });

  afterEach(() => {
    cleanup();
  });

  it("dragging the scrubber seeks the transport to the new position", () => {
    const { transport } = bar();
    const seek = vi.spyOn(transport, "seek");
    const scrub = screen.getByRole("slider");
    fireEvent.input(scrub, { target: { value: "7000" } });
    expect(seek).toHaveBeenCalledWith(7000);
    expect(transport.tMs).toBe(7000);
  });

  it("a transport tick moves the scrubber", () => {
    const { transport } = bar();
    const scrub = screen.getByRole("slider") as HTMLInputElement;
    act(() => {
      transport.play();
    });
    clock += 5000;
    act(() => {
      transport.tick();
    });
    expect(scrub.value).toBe("5000");
  });

  it("the time label shows the current time and the total", () => {
    const { transport } = bar();
    expect(screen.getByText("0:00.0 / 0:30.0")).toBeTruthy();
    act(() => {
      transport.seek(3500);
    });
    expect(screen.getByText("0:03.5 / 0:30.0")).toBeTruthy();
  });

  it("the scrubber is keyboard operable: one arrow step moves the playhead", () => {
    const { transport } = bar();
    const seek = vi.spyOn(transport, "seek");
    const scrub = screen.getByRole("slider") as HTMLInputElement;
    expect(scrub.getAttribute("aria-label")).toBe("Playhead");
    expect(scrub.min).toBe("0");
    expect(scrub.max).toBe("30000");
    expect(scrub.step).toBe("10");
    // A browser moves a range input one step per arrow key; jsdom does not, so simulate
    // exactly what it does: the value moves on by one step and an input event is fired.
    act(() => {
      scrub.value = String(Number(scrub.value) + Number(scrub.step));
      fireEvent.input(scrub);
    });
    expect(seek).toHaveBeenCalledWith(10);
  });

  it("Play starts the transport, and the button switches to Pause", () => {
    const { transport } = bar();
    const play = screen.getByRole("button", { name: /Play/ });
    expect(transport.playing).toBe(false);
    act(() => {
      play.click();
    });
    expect(transport.playing).toBe(true);
    expect(screen.getByRole("button", { name: /Pause/ })).toBeTruthy();
  });

  it("Back to start pauses and rewinds to zero", () => {
    const { transport } = bar();
    act(() => {
      transport.play();
    });
    clock += 4000;
    act(() => {
      transport.tick();
    });
    expect(transport.tMs).toBe(4000);
    act(() => {
      screen.getByRole("button", { name: "Back to start" }).click();
    });
    expect(transport.playing).toBe(false);
    expect(transport.tMs).toBe(0);
  });
});
