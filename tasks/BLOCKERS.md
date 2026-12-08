# Blockers

None open.

## Known differences (accepted, not blockers)

### T-221: bottom-right toasts briefly cover the inspector's bottom row (recorded 2026-12-03)

Bottom-right was chosen as the least-covered corner, but it is not empty: on
Arrange the inspector column spans both grid rows, so its bottom row (the Close /
Remove clip buttons) sits near the viewport bottom, and a stack of two toasts
(24 rem wide) covers that row for the stack's lifetime; three toasts additionally
clip the "Fit" zoom button's edge and the tail of the static two-line hint. What
the old bottom-centre covered — the Add-clip button, the start of the ruler and
the clips, where the user's attention is the moment "Imported …" / "Clip added …"
fire (docs/21 N3, the owner-visible complaint) — is now clear in the 11/11b shots.
The alternative corners are strictly worse: bottom-left covers the Media tiles and
the clips (clips start at 0 s, left edge), top corners cover the Next-step banner
and the inspector's live form fields, and the ticket forbids per-page special
casing. Accepted: Close/Remove clip is unreachable for the few seconds the stack
is alive, exactly on the add-clip moment; if a future flow needs Remove while a
stack is up, shorten the stack's lifetime or width rather than reverting the
placement.

### T-219: the 3-column layout holds only for 996–1100 px wide, one column below (recorded 2026-12-02)

The ticket assumed the preview column could shrink freely, but the transport bar sets a
hard floor. Measured at 1024 x 700: the preview column is W - 524 (160 + 16 + 16 + 300
of grid math minus the page's 16 px padding each side) = 500 px; the bar's controls
(play 7rem min, "Back to start", the scrubber, the time readout, gaps) need ~500 px
to stay one row, and the scrubber's 12rem flex-basis made the wrapping row drop to
2–3 rows (measured 92–185 px tall), growing the preview column to 433.5 px and putting
the zoom-group bottom at 706 of 700. The fix: the controls render in a
`flex-wrap: nowrap` row (scrubber `flex: 1 1 8rem; min-width: 4rem`, the failed-mirror
note moved to a block line below it), so the bar is always one row (52 px); the 3-column
grid therefore holds for 996–1100 px only, with the one-column stack below 996 (where
the bar is allowed to wrap again — its controls cannot fit a phone, and the stacked page
scrolls anyway). After the fix, measured: laptop row 1 = 306 px (the T-216 library cap
and the preview column tie exactly), zoom-group bottom 672 of 700 (28 px margin, better
than T-215's 18), page 809 px; the walkthrough passed 8/8 twice, all four viewports.

### T-216: the library column scrolls internally; the Media list's own 60 vh no longer bounds the column (recorded 2026-12-02)

The left column is now the tab container (Media / Effects, per spec 1), capped at
`min(60vh, calc(100vh - 394px))`, with the active tab's panel scrolling inside it
(`flex: 1 1 auto; min-height: 0; overflow: auto`). The 394 px is T-214's 460 px chrome
budget minus the 66 px stage chrome, so the cap equals the T-215 preview-row height and
the preview still drives row 1:

- Laptop 1024 x 700: cap = min(420, 306) = 306 px, exactly the T-215 preview row (240
  px stage minimum + 66 px chrome). Row 1 is unchanged; the tab bar row consumes budget
  *inside* the column, not from the page. The timeline keeps the T-215 fit (zoom-group
  bottom 682 of 700 laptop, 671 of 720 desktop).
- Desktop 1280 x 720: cap = min(432, 326) = 326 px < the 363 px preview row; the preview
  drives it, unchanged.
- The Media library's own 60 vh cap is now redundant but harmless (it is nested inside
  the scrolling panel).

Deliberate layout change: a long media list can no longer make the page taller. The
library column stays preview-sized and the list scrolls inside the panel. The phone
walkthrough viewport has no vertical-fit assertion (only the no-sideways-scroll and a11y
checks), which passed.

### T-216: the milestone walkthrough ran although the ticket's acceptance does not include it (recorded 2026-12-02)

The ticket's acceptance is lint/typecheck/test only, but the v1.2 plan requires the
walkthrough green and this ticket closes the plan, so it ran after the build: 8/8 both
times (dark, light, laptop, phone; ~4 min each). The risks it covers: the new tab bar
row (row 1 unchanged, see the layout entry above) and the a11y Tab x 4 flow, whose first
stops are now the library tabs — visible, so the check passes as before.

### T-215: the "pick a song first" hint is a tooltip + screen-reader text, not a visible <p> (recorded 2026-12-02)

The old bar showed the hint as a visible line. That line is a second row of the bar: it
pushed the timeline far enough down that the timeline zoom group fell below the fold in
both walkthrough viewports (measured: desktop 725.6 > 720, laptop 712 > 700). The hint is
now a `title` tooltip on the disabled Find beats button plus a visually hidden span
connected by `aria-describedby`, so screen readers still hear it and the DOM still contains
the text (the ClipList test asserts on it). The message itself is unchanged.

### T-215: the one-row Show bar squeezes the vertical budget; measured fits (recorded 2026-12-02)

The bar must be a single row: the preview row is 306 px on the 1024 x 700 laptop (the stage
at its T-214 240 px minimum), so the bar plus the timeline must fit in the remaining 378 px.
Measured in the walkthrough after the fit: laptop zoom-group bottom 682 of 700 (18 px
margin), desktop 671 of 720 (49 px), page not scrolled.

What it took, all measured:

- The bar's number input is `width: 7ch`. An unstyled number input is ~180 px wide and by
  itself overflows the bar's 654 px column at 1024, wrapping the bar to two rows (+48 px of
  height, which put the zoom group 6 px below the fold). One row: 580 px of content + gaps
  + padding = 646 px against 654 px (8 px to spare).
- Bar gap 12 → 8 px, bar vertical padding 8 → 4 px, strip gap 8 → 4 px, Arrange grid row gap
  16 → 8 px (column gap stays 16) — about 20 px of chrome the ticket's bar consumes.
- The audio select is capped at 180 px so a long song name cannot add a second row.

Related harness quirk (the reason "it passed" is not acceptable here): the in-view check
measures the zoom group after `a11yProblems()` presses Tab four times, which can scroll the
page; an element that is 6 px below the fold "passes" when that scroll happens to carry it
into view. The check is one-sided, so the layout must truly fit at scroll 0 — it does now.

### T-215: Enter selects first, second Enter opens (recorded 2026-12-02)

Contract change, per spec 1: the old clip table opened the clip form on the first Enter.
Now Enter (and Space) on an unselected timeline clip selects it, and Enter on the selected
clip opens it — the same split as click / double-click. Because the inspector follows the
single selection, both steps observationally end with the form shown; the test asserts the
intermediate selected state (selection count) between the two presses.

### T-215: inactive tabs unmount, so uncommitted seconds-field text is lost on tab switch (recorded 2026-12-02)

Clip/Look/Timing panels unmount when inactive (the ticket: only the active tab renders).
`SecondsInput` keeps local text state that is only written to the clip while the value is a
valid number; text typed but not yet valid (empty, or below the field's minimum) is dropped
when the panel unmounts, and the field re-initialises from the last committed value on
return. Committed values of course persist, since they live on the clip.

### T-217: refreshing the projector window while the show is paused renders from t=0 (recorded 2026-12-01)

The hello re-assert re-sends the `compositor` message, but `transport` is deliberately
never remembered: a window refresh while the show is **paused** re-asserts the compositor
yet the new window renders from t=0, and the T-213 drift timer is off while paused, so
nothing corrects the position until the user presses Play again (the play transition and
the drift then re-send the player's real position within one 2 s interval). The ticket
says "no ack" for the re-asserted message and never asks for a transport re-assert; the
player remains the single source of truth for position (D-1). Candidate follow-up (not
ticketed): have the hub also remember the last `transport` so a refresh while paused
lands on the paused frame instead of t=0.

Ticketed as T-227 (2026-12-07). Resolved by T-227 (2026-12-08).

### T-217: the mismatch note re-arms on every compositor message, not only connect/resize (recorded 2026-12-01)

The ticket says the note shows "after connect and after each resize"; the implementation
also re-arms it on every other compositor message (each re-asserted show, a revision
reload) because those re-run the same window/project comparison, and it is never wrong to
remind again while the window is genuinely non-exact — only 5 s long and auto-hiding.

### T-218: half-resolution parity tolerance (recorded 2026-11-30)

The `stretch-trapezoid @0.5` parity run (added by T-218 to pin the production preview
buffer size) measures `bigFraction = 1.23 %` against the 0.5 % limit that `scale=1`
uses (scale 1 measures 0.078 %). The run now asserts `bigFraction < 2.5 %` at
`scale=0.5` only; `mad < 4` is unchanged at both scales. This is a measured, justified
adjustment, not a blind one: the 2x-zoom regression that the run pins would produce
`mad >> 4` and `bigFraction` in the tens of percent, not 1.2 %.

Measured decomposition (240×135 frame, 240×240 checker asset, trapezoid quad, stretch;
backend frame rendered lossless via `Compositor` to remove the JPEG variable):

| pair | mad | fraction of pixels differing by > 24 |
|---|---|---|
| preview (GL, full 240 px texture, half-size buffer) vs **lossless** backend @0.5 | 0.297 | 0.99 % |
| JPEG backend @0.5 vs lossless backend @0.5 | 1.290 | 0.28 % |
| preview vs JPEG backend @0.5 (the pair the test compares) | 1.489 | 1.23 % |
| downscale(lossless @1) vs lossless @0.5 | 0.218 | 0.45 % |

The difference is dominated by genuine sub-pixel sampling disagreement between the two
renderers at half resolution, not the JPEG transport: the backend's `ClipSource`
resizes the source asset to fit the frame (`max_size = frame size`, INTER_AREA), so at
scale 0.5 it warps a ~135 px source while the preview samples the full 240 px texture,
and the backend's half-pixel conjugation adds a further fraction-of-a-px offset. The
magnitudes are small (304 px above 24, 2 px above 48, none above 80; concentrated
along the checker's internal cell grid), the pictures are visually identical, and on
real content (soft edges) the effect is imperceptible. At scale 1 the source is not
down-scaled, so the two renderers agree to 0.078 % and the scale-1 tolerances — the
T-037 contract — are untouched.

Not a product defect in scope of T-218: the backend renderer is out of scope, and the
down-scale exists to keep huge sources (4K video on a 1080 p projector) cheap. Follow-up
(owner decision, not ticketed): make `ClipSource` scale-invariant (resize only when the
source exceeds the frame by a large factor) so the `@0.5` runs can return to the 0.5 %
limit.

### T-212: the ticket's `croppedFraction` acceptance value was wrong (recorded 2026-11-30)

T-212's acceptance text says `croppedFraction(1920, 1080, 0.5625, "fill")` is 0, but a 16:9
picture drawn Fill on a 9:16 surface shows only the centred `0.5625 / (16/9) ≈ 31.6 %` of
itself, i.e. it crops ≈ 68.4 % — the exact "zoomed in" case the ticket's own Goal describes.
The test asserts the correct value (≈ 0.6836, and 0 for a same-shape fill); the ticket's
second value (`@0.5` greater than 0.4) was correct and is kept (measures 0.7188).

Related gap for a follow-up (not in T-212's file list, so left as is): dragging a file from
Media onto the timeline (`Timeline.onDrop`) still creates clips with `fit: "fill"` unconditionally;
that path should use `defaultFit` too.

**Closed by T-226 (2026-12-04):** the drop path now uses `defaultFit` too.

### T-214: the ticket's `house` chip prop was omitted (recorded 2026-12-01)

The ticket lists `house` (the T-213 chip element) among `PlayerBar`'s props. Owner decision D-1 (2026-11-29) says fully automatic, no control at all — no chip of any kind. `PlayerBar` therefore has no `house` prop; the T-213 passive house-mirror `note` (role=alert) is rendered in the bar instead, which is strictly more informative and still carries no user control.

### T-214: height cap realized as a viewport-relative cap (recorded 2026-12-01)

The ticket's spec 2 ("height at most 100dvh minus the page header, the transport bar and a 200 px timeline, never less than 240 px") is realized as `max-height: calc(100dvh - 460px)` + `min-height: 240px` on the aspect-ratio stage, where 460 px is a fixed budget for header + bar + 200 px timeline + gaps. CSS cannot subtract the *actual* rendered header/bar heights without a JS measurement loop; the fixed budget matches the measured chrome (app header ~63 px, editor header ~93-115 px, main padding 16 px, bar 36-48 px, timeline 200 px, gaps). Verified live: the stage letterboxes inside its black box when capped (the stage keeps the exact projector aspect ratio, so the picture is never stretched or zoomed), and the walkthrough asserts the timeline top is inside the viewport. The ticket says 100dvh; the CSS uses `100vh` with a `100dvh` fallback for browsers without dynamic viewport units.

### T-214: walkthrough "desktop" runs at 1280 x 720, not 1280 x 800 (recorded 2026-12-01)

In `playwright.walkthrough.config.ts` the `dark`/`light` projects spread `devices["Desktop Chrome"]`, whose `viewport: 1280x720` overrides the config's top-level `use.viewport: 1280x800`. So the desktop runs actually execute at 1280x**720**, where the 460 px chrome budget gives a 260 px stage (720 - 460). This is a known difference from the ticket's stated 1280 x 800, not a defect in T-214: the 720-tall run is the stricter check and it passes (stage 260 px, timeline top ~511-535 of 720, everything in view; measured live in Chromium with the walkthrough's exact swiftshader flags). The config file is not in T-214's file list, so it was left untouched; if the walkthrough's desktop viewport is ever changed, re-run the 11a assertions.

### T-213: test file named `.tsx` instead of the ticket's `.ts` (recorded 2026-12-01)

The ticket lists the new test as `houseMirror.test.ts`, but it renders a small `Probe`
component, so it must be `houseMirror.test.tsx`: the web eslint config uses the TypeScript
parser without an explicit `ecmaFeatures.jsx`, which only enables JSX for `.tsx` files (a
`.ts` file with JSX is a parse error). Vitest's default include pattern already picks up
`.test.tsx`, so no config change was needed.

## Resolved

### T-202 / R-005: sim e2e door-quad error at the 1.5 px limit (resolved 2026-11-11)

T-202's precheck reads two extra frames for the noise estimate, which shifts the simulator camera's noise stream; `facadekit sim e2e` (limit 1.5 px, unchanged) then reported 1.51 px at seed 0. Over scene seeds 0 to 5 the error had always been about 1.50 px (before T-202: 1.403, 1.44, 1.606, 1.524, 1.536, 1.502; with T-202: 1.51, 1.494, 1.479, 1.536, 1.481, 1.488), so the R-005 margin was never real.

Cause: not the door detector (true map: <= 0.47 px) and not hole filling (99.8 % of projector pixels measured) but a decode bias at reflectance edges. The camera blurs albedo x stripe, so every stripe edge's zero crossing moves towards the darker side (about 1 projector px next to the door's dark frame). The node averaging in `build_maps` turned that into a dipole of map error across every door edge (+0.31 camera px just inside, -0.16 just outside), which pulled all four detected corners inward. Confirmed by noise-free scans: the bias vanishes with `blur_sigma=0` and with a flat albedo.

Fix (`calib/maps.py`, commit "Decode: remove albedo-edge bias from the projector map"): pixels are weighted by `1 / (1 + (|grad log(white - black)| / 0.05)^2)`, weights are pooled per decoded block, and each node is a weighted local affine fit over 5x5 nodes. Door-quad error over seeds 0 to 5 with T-202: 0.725, 0.749, 0.775, 0.767, 0.698, 0.729 (max 0.775, mean 0.740); the remaining ~0.5 px is mostly the door detector's own inward bias. Full write-up, rejected ideas and hardware risks: `docs/07-scan-memory.md`, "Albedo-edge bias in the projector map".

Also part of T-202: `tests/test_calib_learn.py::test_cancelled_and_precheck_failures_are_not_logged` now expects `CAMERA_NO_PROJECTION` for its dim noisy scene (the new projection gate fires first); the test's purpose, that pre-strategy failures are not logged, is unchanged.

### T-037: preview/render parity (resolved)

Cause was two backend issues that masked each other (so the earlier half-pixel experiment alone looked useless):

1. `GET /frame` encoded JPEG with OpenCV's default 4:2:0 chroma subsampling, which smears colour across 2x2 blocks at hard edges (e.g. black next to red at x = 104|105 gave R = 62 in a black pixel). Now 4:4:4.
2. `render/compositor.py` used `cv2.warpPerspective` with pixel-index coordinates (integer = pixel centre) while the homography and WebGL use pixel-corner coordinates, and an alpha rect warped bilinearly against a constant black border (AA ramp at letterbox edges, darkened image border). Now the homography is conjugated by a half-pixel shift, colour uses BORDER_REPLICATE (CLAMP_TO_EDGE), and rect coverage is a hard nearest-sampled mask (matches the shader's discard).

All seven scenes pass with thresholds unchanged.
