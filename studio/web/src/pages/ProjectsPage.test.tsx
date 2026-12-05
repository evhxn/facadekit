import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "../api/client";
import ProjectsPage from "./ProjectsPage";

vi.mock("../api/client", async (orig) => ({
  ...(await orig<typeof import("../api/client")>()),
  listProjects: vi.fn(),
  createProject: vi.fn(),
  deleteProject: vi.fn(),
}));

const m = vi.mocked(client);

beforeEach(() => {
  m.listProjects.mockResolvedValue([
    { id: "p1", name: "Front yard", modified_at: "2026-10-01T10:00:00Z" },
    { id: "p2", name: "Roof", modified_at: "2026-10-02T10:00:00Z" },
  ]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/p/:id/setup" element={<div>setup route</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProjectsPage", () => {
  it("lists projects", async () => {
    renderPage();
    expect(await screen.findByText("Front yard")).toBeTruthy();
    expect(screen.getByText("Roof")).toBeTruthy();
  });

  it("creates a project and navigates to setup", async () => {
    m.createProject.mockResolvedValue({ id: "new1" } as never);
    renderPage();
    await screen.findByText("Front yard");
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Garage" } });
    fireEvent.change(screen.getByLabelText("Projector resolution"), {
      target: { value: "1280x720" },
    });
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    expect(await screen.findByText("setup route")).toBeTruthy();
    expect(m.createProject).toHaveBeenCalledWith("Garage", { width: 1280, height: 720, fps: 30 });
  });

  it("asks in the app's own dialog, not window.confirm, and deletes on confirm (T-223)", async () => {
    m.deleteProject.mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm");
    renderPage();
    await screen.findByText("Front yard");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Front yard");
    expect(confirm).not.toHaveBeenCalled();
    expect(m.deleteProject).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(m.deleteProject).toHaveBeenCalledWith("p1"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Cancel and Escape keep the project (T-223)", async () => {
    renderPage();
    await screen.findByText("Front yard");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(m.deleteProject).not.toHaveBeenCalled();
    expect(screen.getByText("Front yard")).toBeTruthy();
  });

  it("a first visit shows the four steps and Start takes you to the name field", async () => {
    m.listProjects.mockResolvedValue([]);
    renderPage();
    const guide = await screen.findByRole("region", { name: /Welcome/ });
    for (const step of ["Setup", "Surfaces", "Arrange", "Publish"]) {
      expect(guide.textContent).toContain(step);
    }
    fireEvent.click(screen.getByRole("button", { name: "Start your first project" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Project name"));
  });

  it("with projects, the steps are folded away", async () => {
    renderPage();
    await screen.findByText("Front yard");
    expect(screen.queryByRole("region", { name: /Welcome/ })).toBeNull();
    expect(screen.getByText("How FacadeKit works (4 steps)")).toBeTruthy();
  });

  it("first-run guide points to the sample project", async () => {
    m.listProjects.mockResolvedValue([]);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "See a sample show" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Theme"));
    expect(screen.getByRole("button", { name: "Try a sample project" })).toBeTruthy();
  });
});
