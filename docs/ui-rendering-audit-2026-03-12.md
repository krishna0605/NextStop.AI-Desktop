# UI Rendering Audit

Date: 2026-03-12

## Summary

The UI problem was not a single "CSS is broken" issue. It was a combination of:

1. Built assets being emitted with host-root assumptions instead of safer relative paths.
2. Global CSS being imported from the app component instead of the entrypoint.
3. A desktop window that launched at 800x600, which compressed the layout immediately.
4. Core views using fixed widths and always-on multi-column layouts with almost no responsive breakpoints.
5. The implemented home screen structure being materially different from the reference composition.
6. A mixed design system file containing undefined legacy color tokens, which caused inconsistent styling in some components.

## What I Verified

- The main stylesheet does compile and load in both Vite dev and the production build served through `vite preview`.
- The previous "unstyled" look in practice was a mix of cramped layout, low-contrast typography, and mismatched structure rather than Tailwind failing to compile.
- The production build now renders correctly through `vite preview`, which confirms the final bundle is usable after build.

## Root Causes

### 1. Asset pathing was fragile for built output

The Vite config did not set a relative `base`, so built assets were emitted with root-based assumptions. That is brittle for desktop/custom-protocol/subpath hosting and is one of the classic reasons CSS or JS appears missing after build.

Relevant file:

- `vite.config.ts`

### 2. Global CSS was wired too deep in the tree

`App.css` was imported from `src/App.tsx` instead of the application entrypoint. Vite can still bundle it, but importing global CSS from `src/main.tsx` is the safer and more predictable setup, especially when diagnosing styling issues.

Relevant files:

- `src/main.tsx`
- `src/App.tsx`

### 3. The desktop shell opened far smaller than the target design

The Tauri window was configured for `800x600`. Your reference is much closer to a wide dashboard layout. Even correct CSS will look wrong when the app always boots into a cramped viewport.

Relevant file:

- `src-tauri/tauri.conf.json`

### 4. The views were not responsive

Several layouts hard-coded widths or used fixed two-column grids with no breakpoint fallback. Examples included:

- narrow max-width content containers
- fixed-width side panels
- `grid-cols-2` layouts with no `lg/xl` breakpoint behavior
- desktop-only spacing and text sizing

Relevant files:

- `src/views/HomeView.tsx`
- `src/views/ReviewView.tsx`
- `src/views/IntegrationsView.tsx`
- `src/App.tsx`
- `src/components/NavSidebar.tsx`

### 5. The implemented UI did not match the reference hierarchy

The home screen structure was simply not the same design. The reference uses:

- a wider shell
- stronger typography
- fuller-width cards
- larger control sizing
- higher contrast
- cleaner spacing cadence

The previous implementation used a smaller max width, denser text, and a more compact card composition, so even when CSS loaded it could not resemble the target.

Relevant file:

- `src/views/HomeView.tsx`

### 6. Legacy theme tokens were incomplete

`src/App.css` referenced legacy variables like `--accent-indigo` and `--accent-cyan` without defining them. That does not break the whole app, but it does create silent styling failures in any component that depends on those tokens.

Relevant file:

- `src/App.css`

## Changes Applied

### Delivery and setup

- Set Vite `base` to `./` so built assets are emitted with relative paths.
- Moved the global CSS import into `src/main.tsx`.

### Desktop defaults

- Increased the default Tauri window size to `1440x920`.
- Added `minWidth` and `minHeight` so the UI does not immediately collapse on launch.

### Responsive shell and view updates

- Rebuilt the home screen layout to be much closer to the reference.
- Reworked the sidebar to use a more production-ready dashboard rail.
- Added responsive breakpoint behavior to review and integrations screens.
- Relaxed a few fixed desktop-only layout assumptions in `src/App.tsx`.

### Styling cleanup

- Added the missing legacy accent tokens in `src/App.css`.
- Reduced decorative spotlight usage in places where it was contributing visual noise.

## Current Status

- Dev render verified at `http://127.0.0.1:1420`
- Production build verified with `npm run build`
- Production bundle verified through `vite preview` at `http://127.0.0.1:4173`

## Remaining Gaps

- The home screen is now materially closer to the reference, but it is still not a pixel-perfect reproduction.
- The codebase still contains a large mixed-purpose `src/App.css` file with both current styles and older overlay-era styles. Long term, that file should be split into clearer layers.
- The JS bundle is still large and Vite reports a chunk-size warning. That is separate from the CSS issue, but worth addressing later.
