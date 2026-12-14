# 0003 — Build the viewer first

**Status:** accepted (2026-12-14)

## Context
Working through Claude Code in a terminal meant "flying blind": the agent described renders, the
user uploaded G-code by hand, and problems were found from photos the user took.

## Decision
First milestone is a containerised web viewer for the workshop repo: per-design 3D view, sliders
from the OpenSCAD customizer parameters (re-render on change), `design.md` as the project page,
slice stats, thumbnails, G-code preview, print folders. It's useful alongside Claude Code
immediately (fits decision 0001's default mode) and becomes the shell of the full app.
