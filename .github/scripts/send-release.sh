#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${DEPLOY_HOST:?}" "${DEPLOY_KEY:?}" "${KNOWN_HOSTS:?}" "${RUNNER_TEMP:?}"
[[ "$DEPLOY_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || exit 2
[[ "$GITHUB_EVENT_NAME" == push || "$GITHUB_EVENT_NAME" == workflow_dispatch ]] || exit 2
if [[ -n ${NODE_REQUEST:-} ]]; then
  [[ "$NODE_REQUEST" =~ ^[a-f0-9]{32}$ && "$GITHUB_EVENT_NAME" == workflow_dispatch &&
     "$GITHUB_REPOSITORY" == seungwoo505/Portfolio2 ]] || exit 2
fi

private=$(mktemp -d "$RUNNER_TEMP/portfolio-ssh.XXXXXXXX")
trap 'rm -f -- "$private/key" "$private/known_hosts"; rmdir -- "$private"' EXIT
printf '%s\n' "$DEPLOY_KEY" > "$private/key"
printf '%s\n' "$KNOWN_HOSTS" > "$private/known_hosts"
unset DEPLOY_KEY KNOWN_HOSTS

portfolio_ssh() {
  ssh -T -F /dev/null -i "$private/key" -o IdentitiesOnly=yes -o BatchMode=yes \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$private/known_hosts" \
    -o GlobalKnownHostsFile=/dev/null -o UpdateHostKeys=no -o ConnectTimeout=15 \
    -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "portfolio-deploy@$DEPLOY_HOST" "$1"
}

if [[ ${1:-} == runtime ]]; then
  version=$(portfolio_ssh "node-version${NODE_REQUEST:+ $NODE_REQUEST}" </dev/null)
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
  printf '%s\n' "$version"
  exit 0
fi

[[ $# == 0 ]] || exit 2
[[ "$BACKEND_SHA" =~ ^[a-f0-9]{40}$ && "$FRONTEND_SHA" =~ ^[a-f0-9]{40}$ ]] || exit 2
[[ "$BACKEND_SHA" == "$(git -C backend rev-parse HEAD)" ]] || exit 2
[[ "$FRONTEND_SHA" == "$(git -C frontend rev-parse HEAD)" ]] || exit 2
node_version=$(node -p 'process.versions.node')
[[ "$node_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
if [[ -n ${NODE_REQUEST:-} ]]; then
  command="prepare $NODE_REQUEST $BACKEND_SHA $FRONTEND_SHA $node_version"
else
  command="release $BACKEND_SHA $FRONTEND_SHA $node_version $GITHUB_EVENT_NAME"
fi
tar -C "$RUNNER_TEMP/portfolio" -cf - backend.tar.gz frontend.tar.gz | portfolio_ssh "$command"
