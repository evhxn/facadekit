import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import MediaLibrary from "./MediaLibrary";

describe("MediaLibrary (T-224)", () => {
  afterEach(cleanup);

  it("has no visible heading of its own: the tab already says Media", () => {
    render(
      <MediaLibrary projectId="prj_1" assets={[]} audioAssetId={null} onUseAsAudio={() => {}} />,
    );
    const section = screen.getByRole("region", { name: "Media library" });
    expect(within(section).queryAllByRole("heading")).toHaveLength(0);
    // The panel is still named and still has its import control.
    expect(within(section).getByLabelText("Import files")).toBeTruthy();
  });
});
