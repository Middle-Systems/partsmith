NAME    ?=
PROFILE ?= default
DEFS    ?=
FILAMENT ?=
# Extra prusa-slicer args, e.g. SLICE_ARGS="--perimeters 4 --fill-density 40%"
SLICE_ARGS ?=
# A named part of a design (model.scad's `part` parameter), e.g. PART=coupon → <name>_coupon.*
PART ?=
export PART

# A design lives in designs/<name> or calibration/<name> (scripts/design-dir.sh).
DIR   = $(firstword $(wildcard designs/$(NAME) calibration/$(NAME)) designs/$(NAME))
OUT   = $(DIR)/out
STEM  = $(NAME)$(if $(PART),_$(PART))
STL   = $(OUT)/$(STEM).stl
GCODE = $(OUT)/$(STEM).gcode

.PHONY: help new render check slice upload publish request-print wait-user print status list clean require-name

help:
	@echo "make new    NAME=<name>              scaffold a design"
	@echo "make render NAME=<name> [DEFS='-D x=1']  STL + preview.png"
	@echo "make check  NAME=<name>              mesh sanity check (admesh)"
	@echo "make slice  NAME=<name> [PROFILE=default] [FILAMENT=petg] [SLICE_ARGS=...]"
	@echo "make upload NAME=<name>              upload G-code to printer (no print)"
	@echo "make publish [NAME=<name>]          upload all sliced G-code into printer folders"
	@echo "make request-print NAME=<name> [REASON=...]  upload + ask the user to print (viewer card)"
	@echo "make wait-user [AFTER=<cursor>]            wait for the user's answer or note (run in the background)"
	@echo "make print  NAME=<name>              upload + start (confirms first)"
	@echo "make status | list | clean NAME=<name>"

require-name:
	@test -n "$(NAME)" || { echo "NAME is required"; exit 1; }

new: require-name
	@scripts/new-design.sh $(NAME)

render: require-name
	@scripts/render.sh $(NAME) $(DEFS)

check: require-name
	@command -v admesh >/dev/null || { echo "admesh not installed"; exit 1; }
	@admesh $(STL) | grep -E 'Number of (facets|parts)|Degenerate|Edges fixed|Facets (removed|added|reversed)|Backwards edges|Normals fixed|Size of'

slice: require-name
	@scripts/slice.sh $(NAME) $(PROFILE) $(if $(FILAMENT),--load config/slicer/filament-$(FILAMENT).ini) $(SLICE_ARGS)

upload: require-name
	@scripts/moonraker.sh upload $(GCODE)

publish:
	@scripts/moonraker.sh publish $(NAME)

# REASON reaches the shell as an environment variable, so any text (quotes, parentheses) is safe.
wait-user:
	@scripts/wait-user.sh $(AFTER)

request-print: export REASON := $(REASON)
request-print: require-name
	@scripts/moonraker.sh request $(GCODE) "$$REASON"

print: require-name
	@scripts/moonraker.sh print $(GCODE)

status:
	@scripts/moonraker.sh status

list:
	@ls designs | grep -v '^_'; ls calibration | sed 's/$$/  (calibration)/'

clean: require-name
	rm -rf $(OUT)
