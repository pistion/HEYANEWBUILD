#!/usr/bin/env bash
# SSH forced command for the dedicated deploy user.
#
# Install (once, by hand, as root):
#   install -o root -g root -m 0755 deploy/heya-deploy-ssh.sh /usr/local/bin/heya-deploy-ssh
# and in /home/<deploy-user>/.ssh/authorized_keys:
#   command="/usr/local/bin/heya-deploy-ssh",restrict ssh-ed25519 AAAA... github-actions-heya-deploy
#
# The key can then do exactly one thing: run "deploy <sha>", which streams the
# release tarball on stdin to the root-owned deploy script via one sudo rule.
# Shells, port forwarding, scp/sftp and any other command are refused.
set -euo pipefail

cmd="${SSH_ORIGINAL_COMMAND:-}"
if [[ "$cmd" =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
  exec sudo -n /usr/local/sbin/heya-deploy "${BASH_REMATCH[1]}"
fi

echo "heya-deploy-ssh: command not allowed" >&2
exit 1
