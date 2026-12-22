---
layout: home
title: Point-and-Edit
titleTemplate: Your application is your editor
hero:
  name: Point-and-Edit
  text: Your application is your editor.
  tagline: Point at any part of your running React app, see the code behind it, and change it.
  image:
    src: /shots/live.webp
    alt: Dev Mode on a dashboard, with a card selected and the inspector open
  actions:
    - theme: brand
      text: Get started
      link: /start/install
    - theme: alt
      text: Your first edit
      link: /start/first-edit
    - theme: alt
      text: GitHub
      link: https://github.com/surendra1151/point-edit
features:
  - title: Inspect
    details: Click anything on the page to see its component, file, line and styles.
    link: /guides/inspect
  - title: Fix CSS problems
    details: CSS Detective says why a style doesn't work and offers a fix to preview. No AI needed.
    link: /guides/diagnose
  - title: Change it
    details: Describe a change, edit the text, resize, or drag. Compare before and after.
    link: /guides/change-with-ai
  - title: Build
    details: Drag in elements and your own components, or start a new component.
    link: /guides/add-elements
  - title: Hand it to an agent
    details: Send a change to Claude Code or Codex with the exact component, file and line.
    link: /ai/agents
  - title: Stay in control
    details: Review the diff before kept changes are written, and undo them after.
    link: /guides/review-and-undo
---

<div class="vp-doc" style="max-width: 1152px; margin: 64px auto 0">

## Watch the video {#video}

One minute, with sound.

<video src="/clips/launch.mp4" poster="/shots/launch-cover.webp" controls playsinline preload="none" aria-label="Point-and-Edit in one minute: the canvas, the live page, fixing a style, building a component and sending a change to an agent"></video>

## Try it

```sh
npx point-edit@beta init
npm run dev
```

Then press <kbd>Shift</kbd> + <kbd>D</kbd> in your app. You need React 18 or 19 and Vite 5 or newer. [Full install guide](/start/install)

</div>
