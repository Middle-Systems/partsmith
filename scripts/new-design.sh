#!/usr/bin/env bash
# Scaffold a new design from designs/_template.
# Usage: scripts/new-design.sh <kebab-case-name>
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
name="${1:?usage: new-design.sh <kebab-case-name>}"
[[ "$name" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "error: name must be kebab-case" >&2; exit 1; }
dest="$root/designs/$name"
[[ ! -e "$dest" && ! -e "$root/calibration/$name" ]] || { echo "error: a design named $name already exists" >&2; exit 1; }

cp -r "$root/designs/_template" "$dest"
sed -i "s/__NAME__/$name/g; s/__DATE__/$(date +%F)/g" "$dest/design.md" "$dest/model.scad"
echo "created $dest"
