#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${DEPLOY_HOST:?}" "${DEPLOY_KEY:?}" "${KNOWN_HOSTS:?}" "${RUNNER_TEMP:?}"
[[ "$DEPLOY_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || exit 2
[[ "$BACKEND_SHA" =~ ^[a-f0-9]{40}$ && "$FRONTEND_SHA" =~ ^[a-f0-9]{40}$ ]] || exit 2
[[ "$BACKEND_SHA" == "$(git -C backend rev-parse HEAD)" ]] || exit 2
[[ "$FRONTEND_SHA" == "$(git -C frontend rev-parse HEAD)" ]] || exit 2
[[ "$GITHUB_EVENT_NAME" == push || "$GITHUB_EVENT_NAME" == workflow_dispatch ]] || exit 2
node_version=$(node -p 'process.versions.node')
[[ "$node_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2

private=$(mktemp -d "$RUNNER_TEMP/portfolio-ssh.XXXXXXXX")
trap 'rm -f -- "$private/key" "$private/known_hosts"; rmdir -- "$private"' EXIT
printf '%s\n' "$DEPLOY_KEY" > "$private/key"
printf '%s\n' "$KNOWN_HOSTS" > "$private/known_hosts"
unset DEPLOY_KEY KNOWN_HOSTS

tar -C "$RUNNER_TEMP/portfolio" -cf - backend.tar.gz frontend.tar.gz | \
  ssh -T -F /dev/null -i "$private/key" -o IdentitiesOnly=yes -o BatchMode=yes \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$private/known_hosts" \
    -o GlobalKnownHostsFile=/dev/null -o UpdateHostKeys=no -o ConnectTimeout=15 \
    -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "portfolio-deploy@$DEPLOY_HOST" \
    "release $BACKEND_SHA $FRONTEND_SHA $node_version $GITHUB_EVENT_NAME"
