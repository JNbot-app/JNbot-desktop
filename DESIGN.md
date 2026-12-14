---
name: JNbot
description: Calm, themeable Minecraft automation for focused desktop operation.
colors:
  night-base: "#050505"
  night-container: "#0f0f10"
  night-elevated: "#151518"
  night-border: "#27272a"
  obsidian-primary: "#7f5af0"
  gold-primary: "#f5b50a"
  light-primary: "#3461ff"
  mocha-primary: "#94e2d5"
  light-surface: "#f5f6fb"
  light-container: "#ffffff"
  success: "#22c55e"
  warning: "#f59e0b"
  error: "#ef4444"
typography:
  display:
    fontFamily: "'Space Grotesk', 'Geist', sans-serif"
    fontWeight: 600
  body:
    fontFamily: "'Exo 2', sans-serif"
    fontSize: "14px"
    fontWeight: 400
  mono:
    fontFamily: "'IBM Plex Mono', 'Menlo Regular', monospace"
  simple-display:
    fontSize: "56px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-1px"
  simple-button-big:
    fontSize: "20px"
    fontWeight: 700
    letterSpacing: "0.06em"
  simple-sheet-title:
    fontSize: "20px"
    fontWeight: 700
  simple-body:
    fontSize: "15px"
    fontWeight: 600
  simple-small:
    fontSize: "13px"
    fontWeight: 600
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  panel: "12px"
  simple-tile: "22px"
  simple-sheet: "28px"
spacing:
  control: "40px"
  header: "48px"
  simple-header: "64px"
  simple-rail: "84px"
  simple-press-big: "64px"
  simple-press: "44px"
components:
  button-primary:
    backgroundColor: "{colors.gold-primary}"
    textColor: "#1a1200"
    rounded: "{rounded.sm}"
    height: "{spacing.control}"
  card:
    backgroundColor: "{colors.night-container}"
    rounded: "{rounded.md}"
  simple-press-primary:
    backgroundColor: "{colors.gold-primary}"
    textColor: "#1a1200"
    typography: "{typography.simple-button-big}"
    rounded: "20px"
    height: "{spacing.simple-press-big}"
    padding: "0 29px"
  simple-press-plain:
    backgroundColor: "{colors.night-elevated}"
    rounded: "14px"
    height: "{spacing.simple-press}"
    padding: "0 20px"
  simple-sheet:
    backgroundColor: "{colors.night-elevated}"
    rounded: "{rounded.simple-sheet}"
    padding: "24px"
---

# Design System: JNbot

## Overview

**Creative North Star: "The Minecraft Automation App"**

JNbot is a calm, approachable control surface for Minecraft automation. The interface should feel like a reliable automation station: atmospheric enough to acknowledge the game world, but quiet enough that users can always tell which bot, profile, script, or server state they are operating.

The system is themeable rather than tied to one fixed palette. Ant Design provides the shared interaction grammar while the active theme controls surfaces, accents, semantic states, and contrast. Dark themes use layered near-black or tinted surfaces; the light theme uses cool, pale surfaces. Atmospheric depth comes from restrained tonal separation, borders, and soft shadows—not decoration that competes with controls.

**Key Characteristics:**
- Calm, operational, and readable
- Theme-driven accents with no single mandatory brand hue
- Layered surfaces with controlled atmospheric depth
- Desktop-first density and clear state feedback

## Colors

Color is an active-theme concern. Use Ant Design tokens and the selected theme rather than hard-coded colors in new UI.

### Primary
- **Gold Accent** (#f5b50a): The strongest current branded accent; used for primary actions, links, selected states, and the Gold theme.
- **Obsidian Violet** (#7f5af0): A distinct theme accent for the Obsidian theme.
- **Cool Blue** (#3461ff): The Light theme's primary action and selection color.
- **Soft Aqua** (#94e2d5): The Mocha theme's primary accent.

### Neutral
- **Night Base** (#050505): Deepest application and layout background in the Night theme.
- **Night Container** (#0f0f10): Default dark navigation and container surface.
- **Night Elevated** (#151518): Raised dark surfaces such as dialogs and elevated panels.
- **Light Surface** (#f5f6fb): Cool light-theme application surface.
- **Light Container** (#ffffff): Light cards, inputs, drawers, and modal surfaces.
- **Theme Border** (#27272a): Quiet structural separation in the Night theme; use the active theme's border token elsewhere.

### Named Rules
**The Active Theme Rule.** Every new color assignment must come from the active Ant Design theme or an existing semantic token; do not introduce a fixed visual palette that breaks theme switching.

## Typography

**Display Font:** Space Grotesk / Geist fallback (used selectively in the Gold theme)
**Body Font:** Exo 2, sans-serif (the main theme family)
**Label/Mono Font:** IBM Plex Mono / Menlo Regular for code and console-oriented content

**Character:** The typography is compact, modern, and friendly rather than editorial. Body text favors clear scanning; stronger weights and modest size changes establish hierarchy without oversized marketing-style type.

### Hierarchy
- **Display** (600, project-dependent): Reserved for prominent titles or full-screen modal headings.
- **Headline** (600–700): Page and section headings; use Ant Design Typography levels.
- **Title** (500–600): Card titles, modal titles, and navigation labels.
- **Body** (400, 14px base): Settings, descriptions, tables, and operational copy.
- **Label** (400–600): Controls, tabs, tags, and compact status copy; preserve Ant Design's readable contrast.
- **Mono** (regular): Code editor, console logs, script output, and technical identifiers.

## Layout

JNbot is desktop-first and intentionally keeps the main workspace visible alongside Minecraft. The app shell uses a compact 48px header, persistent navigation or sidebar regions, and scrollable content panes. Settings use a two-column layout with a 190px tab rail and a flexible content area; narrower windows can stack the settings navigation vertically, but phone layouts are out of scope.

Use Ant Design Layout, Grid, Space, Flex, Tabs, and Card primitives where possible. Maintain a clear primary workspace and avoid decorative layers that obscure bot state, active server, script output, or action controls. Common spacing is token-driven; existing custom surfaces use 8px, 12px, 16px, 20px, and 24px rhythms.

## Elevation & Depth

The system uses a layered atmospheric model. Depth is established first through tonal surface steps (`colorBgLayout` → `colorBgContainer` → `colorBgElevated`), then through quiet borders, and finally through soft shadows for cards, modals, drawers, and floating panels. Dark themes commonly use shadows in the 12–48px blur range; the Light theme uses cooler, lower-opacity shadows. Depth should clarify containment and focus, never become a decorative backdrop.

### Shadow Vocabulary
- **Secondary lift:** theme `boxShadowSecondary`, typically a soft 12–32px shadow for smaller raised surfaces.
- **Primary lift:** theme `boxShadow`, typically an 18–60px shadow for cards, dialogs, and major overlays.
- **Floating panel:** `0 8px 24px rgba(0, 0, 0, 0.35)` with a subtle translucent border for compact overlays.

### Named Rules
**The Atmospheric Restraint Rule.** Use enough tonal and shadow contrast to explain hierarchy, then stop; visual atmosphere must never reduce state legibility or control discoverability.

## Shapes

The form language is softly rounded and component-led. Theme radii range from 6px to 10px, with 8px as the common control and card radius; custom floating panels use 12px. Borders are quiet and usually low-contrast. Inputs, cards, modals, drawers, tabs, and menus should inherit Ant Design shape tokens and active-theme component overrides rather than inventing one-off silhouettes.

## Components

### Buttons
- **Shape:** Softly rounded, usually 6–8px; use Ant Design Button.
- **Primary:** Active-theme primary color, with primary text selected for contrast. The PlayButton uses a primary action and switches to a danger state while a script is active.
- **Hover / Focus:** Use Ant Design token states (`colorPrimaryHover`, `colorPrimaryActive`) and visible focus treatment.
- **Secondary / Ghost / Tertiary:** Use theme-aware default, text, or ghost variants; do not simulate hierarchy with arbitrary colors.

### Chips and Tags
- **Style:** Theme-derived muted surfaces with readable text; selected or semantic states use the active primary, success, warning, or error tokens.
- **State:** Selected, active, and status tags should remain distinguishable without relying on color alone.

### Cards / Containers
- **Corner Style:** 8px by default, 10px in the Mocha theme, with 12px reserved for floating custom panels.
- **Background:** Active `colorBgContainer` or `colorBgElevated`.
- **Shadow Strategy:** Use the theme's card or elevation shadow sparingly to separate a surface from its parent.
- **Border:** Use `colorBorderSecondary` for quiet structure.
- **Internal Padding:** Follow Ant Design Card defaults or an 8/16/24px rhythm.

### Inputs / Fields
- **Style:** Active-theme container background, theme border, and readable placeholder/text tokens.
- **Focus:** Primary token border/ring treatment with clear contrast; avoid bright ambient glow as the only focus cue.
- **Error / Disabled:** Use semantic error and disabled tokens, preserving text legibility and action affordance.

### Navigation
- **Style:** Compact dark or light sidebar/header surfaces, 48px header height, and active menu backgrounds derived from the current theme.
- **States:** Hover and selected states use low-contrast fills plus text/icon changes; selection should remain obvious in monochrome or low-saturation themes.

### Settings Modal
The settings modal is a signature operational composition: a titled header, a vertical tab rail on desktop, scrollable content, and a footer for actions. It uses theme surfaces, a subtle border, controlled padding, and a deep but soft shadow. Preserve the separation between setting description and control, with the control aligned to the right on wide layouts and stacked only when necessary.

### Console and Code Surfaces
Console logs, scripts, and code use mono-oriented typography and denser spacing than general settings. Preserve clear status colors and selection behavior, but keep technical output visually subordinate to the active operation controls.

## Do's and Don'ts

### Do:
- **Do** use Ant Design components and active-theme tokens as the first implementation choice.
- **Do** preserve theme switching across Light, Dark, Obsidian, Night, and Gold variants.
- **Do** use layered surfaces and soft shadows to clarify hierarchy around active work.
- **Do** keep bot status, server context, script state, and destructive actions immediately legible.
- **Do** use mono typography for code, logs, and technical identifiers.

### Don't:
- **Don't** introduce hard-coded colors that bypass the active theme.
- **Don't** add Minecraft decoration, textures, or effects that compete with operational information.
- **Don't** make every surface equally elevated; reserve the strongest depth for dialogs, drawers, and important focus areas.
- **Don't** optimize for phone layouts or compress the desktop workspace until it becomes ambiguous.
- **Don't** use color as the sole indicator of active, error, running, or stopped state.

## Simple mode

Simple mode (`src/renderer/components/simple/`, routed by `src/renderer/routing/SimpleApp.jsx`) is a separate world inside the same app: every bot is a pocket pet standing in the Minecraft world, with its body, its hearts, and a few big care buttons. Everything above describes the full (advanced) app and stays in force there. This section is the system for simple mode only.

**Scope of the Minecraft rule.** The full app's "Don't add Minecraft decoration" rule applies to the full app. Simple mode deliberately uses the game world: the version's pixel scene, skins, hearts and hunger pips are its material, not decoration.

**One theme.** Simple mode always renders Graphite, whatever theme the full app uses; its settings offer no theme choice.

**The Active Theme Rule holds in both modes.** Every simple-mode colour is read from the active Ant Design theme token at render time (`colorPrimary`, `colorBgElevated`, `colorFillSecondary`, `colorError`, `colorWarning`, preset hues). Simple mode adds no palette of its own; the frontmatter's `simple-*` entries show Gold/Night values only as a rendering example.

### World and surfaces
- **The world behind every page.** `VersionScene` for the selected launcher version fills the window behind every simple page. On Bots (`/`) and Play (`/launcher`) it is clear, animated, and fades to `colorBgLayout` at 92% along its bottom 45% so the stage text reads. On every other page it is static and scrimmed by `colorBgLayout` at about 85% opacity, so lists sit on a quiet ground. Editors (`/code`, `/macros`, `/recordings`) draw their own ground and get no scene.
- **Flat theme panels, no blur.** Surfaces are flat token fills: `colorBgElevated` for sheets and plain buttons, `colorFillQuaternary` for plugin and account tiles, `colorFillTertiary` for rail tiles, `colorBgContainer` at 80% for the bot rail with a `colorBorderSecondary` hairline. No `backdrop-filter` anywhere.
- **Text on the world** uses `onWorld`: a soft `colorBgLayout` halo (`0 2px 24px` plus `0 1px 2px`), never a panel behind it.
- **Skins carry their own lift** with `drop-shadow(0 8px 20px colorBgLayout)`; sheets use the theme `boxShadow`, speech bubbles `boxShadowSecondary`. Nothing else is shadowed apart from Press ledges.

### Layout
A 64px transparent top bar (server chip, four pill tabs Bots / Play / Accounts / Plugins, settings gear); below `lg` the tabs collapse to icons and the side slots shrink from 220px to 56px. Bots has an 84px left rail (Home tile, one 56px head tile per bot, a dashed + tile labelled Join) and a stage. Home: bottom-left the picked plugin's 56px title with START and options, bottom-right a dock: a Cooldowns Press that shows how many are ready (success dot) or when the next is due and unfolds a 340px list above it (remembered per device), and a Logs Press that opens the logs in a sheet, and below both a scrolling shelf of 96px plugin tiles (a dot marks a running one, a dashed + gets more). A bot's stage: bottom-left its name, status, pips and big buttons; right its last three chat lines as speech bubbles, never clamped. When a BotMachine drives the bot, the status line is its active task and status, with the tasks as 28px pills below (active `colorPrimaryBg` with a `colorPrimary` ring and dot, done `colorTextTertiary`, failing `colorErrorBg` with the error as a tooltip) and a `colorWarning` line when it looks stuck. A kicked bot shows `Kicked: reason` in `colorError` until it is back online. No standing skins on Bots: the rail already shows who is there. List pages use `Page`: centred, max 1200px, `paddingLG` sides. Spacing comes from theme tokens (`marginXS`, `marginSM`, `paddingSM`, `paddingLG`, `paddingXL`).

### Type ramp
Size carries importance on a fixed ramp; the family is the active theme's.
- **Display** (56px, 600, line-height 1.1, -1px tracking; 36px below `md`): the picked plugin on Home and the bot's name on its stage. Nothing else.
- **Big button labels** (20px, 700, 0.06em): Press at 56px and taller, e.g. START / STOP.
- **Sheet titles** (20px, 700).
- **Everything else** (13 to 15px): 15px for status lines, tile names, plugin descriptions and labels at 44 to 55px buttons; 14px for small buttons, chat and speech bubbles; 13px for account names under heads.

### Shapes
Round and chunky. Press radius is 0.32 of its height (20px at 64, 14px at 44). Sheets 28px; plugin tiles 22px; rail tiles 18px; account tiles and the chat log 16 to 18px; plugin emblems 12px (16px when fluid). Add-tiles (+ join, + plugin) are transparent with a 2px dashed `colorBorder`. Skin heads sit in 6 to 8px rounded corners; the active rail tile takes a 3px `colorPrimary` ring.

### Components

#### Press
Simple mode's only button: a pill on a ledge that sinks when pressed.
- **Ledge:** a solid `0 Npx 0` shadow, 4px at 56px and taller, 3px below, none on ghost. Pressed, it translates down by the ledge and the shadow drops out (90ms). Hover lifts brightness by 8%.
- **Tones:** `primary` (`colorPrimary`, ledge `colorPrimaryActive`, text from the theme's `components.Button.primaryColor`, else `colorTextLightSolid`); `plain` (`colorBgElevated` on `colorBorder`, for buttons on the world); `soft` (`colorFillSecondary` on `colorFill`, for buttons inside a sheet); `danger` (`colorError` on `colorErrorActive`); `ghost` (transparent, no ledge; tabs, gear, close).
- **Sizes:** 64 for stage actions, 44 for tabs and list actions, 40 inside sheets, 36 for chips. Square when it has only an icon.
- **Progress:** `fill` paints the ledge colour across the button from the left, so START shows its run percentage in place.
- **Focus:** 2px `colorPrimary` outline, 2px offset. **Disabled:** 60% opacity, 40% saturation.

#### Sheet
Anything that would open the side panel, a drawer or a modal opens as a Sheet in simple mode (`PanelSheet` routes plugin, account, alt-editor and extra page tabs into one). A centred `colorBgElevated` card, 28px radius, default 560px wide (640 and 720 for wider content), over a `colorBgMask` backdrop; Escape or a backdrop click closes it; a 40px ghost close sits in the header. A `bare` sheet is for content that is its own card (the inventory): no surface, header or padding, and a plain close above its top-right corner.

#### Pips
Ten 7x6 game hearts (`colorError`) or drumsticks (`colorWarning`) for a value out of 20, halves clipped, empties in `colorFillSecondary`, drawn crisp at 21x18 with 3px gaps. Labelled for screen readers as "N of 10".

#### Skin
Minecraft skins drawn with `image-rendering: pixelated` at whole multiples so each skin pixel lands on whole screen pixels: bodies at multiples of 32 tall (256 in the account sheet), heads at multiples of 8 (32 in the rail, 48 on account tiles).

#### Plugin art
A plugin's banner as a square, or, when it has none, a mirrored 5x5 pixel emblem hashed from its name: the shape in the theme preset hue step 6 on a step 2 tile, the hue picked from green, gold, cyan, volcano, purple, lime, magenta, geekblue, orange. Tiles read as faces, never as empty slots.

### Motion
- **Press sink:** 90ms `cubic-bezier(0.2, 0.8, 0.2, 1)`; colour and brightness 120ms ease-out.
- **Sheet rise:** 200ms `cubic-bezier(0.16, 1, 0.3, 1)` up 10px with opacity; backdrop fades in 160ms ease-out.
- **Idle bob:** standing skins breathe 2px up over 3.2s, ease-in-out, alternating.
- **The scene** animates only on Bots.
- **Calm:** the OS reduced-motion setting, or the app's Less motion setting (`.sp-calm` on the shell), turns off every press, rise, fade and idle animation and stills the scene.

### Simple mode Do's and Don'ts
- **Do** put every simple page over the version scene: clear on Bots, scrimmed behind lists.
- **Do** use Press for every simple-mode button, `soft` inside sheets and `plain` on the world.
- **Do** open sheets, never the side panel, drawers or modals, in simple mode.
- **Do** keep skins at multiples of 32 (bodies) and 8 (heads).
- **Do** keep to the ramp: 56 display, 20 big labels and sheet titles, 13 to 15 everything else.
- **Don't** blur or frost simple-mode panels; they are flat theme fills.
- **Don't** introduce colours outside the active theme tokens, including in emblems and pips.
- **Don't** add motion that `.sp-calm` and reduced motion don't switch off.
