#!/bin/zsh -f
# The web app and the server, built the way a release builds them. About 40 seconds.
set -eu
# proof runs a check twice on the same code, and building it once is enough.
[[ -n ${WORK:-} && -e $WORK/built ]] && exit 0
vp=$PWD/node_modules/.bin/vp
(cd apps/web && $vp build)
(cd apps/server && $vp pack)
[[ -z ${WORK:-} ]] || touch $WORK/built
