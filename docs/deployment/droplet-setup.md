# Droplet setup (#261)

Hassan owns the DigitalOcean account, billing, firewall and server access.
Follow the shared plan in [#259](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/issues/259).
Prepare this setup now. Create the paid server after #270's Docker packaging
and #271's basic CI checks are ready. This guide does not provision resources.

## Create the server when the team is ready

1. Confirm the available credit, expiry and current price in Hassan's account.
   Credit is not a spending cap. Include setup and grading time in the budget.
2. Choose one Basic Regular Droplet with 1 GB RAM, 1 vCPU and 25 GB disk,
   using Ubuntu LTS. Use SSH key authentication. Keep private keys on their
   owners' computers. Do not enable paid backups, extra disks or other paid
   services for this course setup.
3. Record the server region, creation time and planned removal date privately.
   Keep account identifiers and credentials out of the repository.
4. Install Ubuntu security updates during initial setup. Keep the provider
   console available for recovery. Reboot if required before application setup.

## Arrange individual access

Use a named account and a separate public SSH key for each teammate who needs
server access. Follow DigitalOcean's [recommended user and SSH setup](https://docs.digitalocean.com/products/droplets/getting-started/recommended-droplet-setup/).
Hassan installs each public key in that user's `~/.ssh/authorized_keys`.
The `.ssh` directory must belong to that user with mode `700`, and the file
with mode `600`. Share the host and username privately. Never share the
DigitalOcean password or a private SSH key.

Samuel needs access for #262/#272, Yutong for #263/#270 and Aayan for #269.
Grant sudo only when their task needs it. Docker group membership also grants
effective administrative access. Remove temporary access when it is no longer
needed. CD access belongs to Samuel's #272 and needs its own agreed key policy.

Keep the first working SSH session open. Verify a second independent key login
on the default TCP port 22 before changing firewalls or SSH authentication.
This helper supports port 22 only. Do not use it on a server with custom SSH
ports. It does not modify SSH authentication settings.

## Attach a DigitalOcean Cloud Firewall

Configure and attach the firewall to this Droplet in Hassan's account:

- Inbound TCP 22: only the current approved administrator IPs or CIDR ranges.
- Inbound TCP 80 and 443: all IPv4 and IPv6 sources for the public site.
- Outbound: allow TCP, UDP and ICMP to all IPv4 and IPv6 destinations for
  DNS, package updates, Atlas, Brevo and registry access.
- Add no inbound application, database or Docker daemon ports. In particular,
  do not expose 3001, 5173, 27017, 2375 or 2376.

Check that the firewall is attached, rather than only saved in the account.
If an administrator's public IP changes, Hassan updates the SSH source rule
before the next login. Remove stale sources after testing the replacement.
The host helper below does not configure this cloud firewall.

## Preview and apply the host firewall

Use the reviewed repository checkout on the server. The helper requires Bash
and installed UFW on Ubuntu. If UFW is missing, install the Ubuntu `ufw`
package during setup. It does not install packages itself.

Preview from the repository root on any development machine without sudo:

```bash
bash scripts/droplet-firewall.sh
```

On the intended Ubuntu server, confirm SSH uses port 22, inspect existing rules
and confirm IPv6 filtering:

```bash
sudo sshd -T | grep '^port '
sudo ufw status numbered
sudo grep '^IPV6=' /etc/default/ufw
```

Require `IPV6=yes` before proceeding. Review unexpected existing allow rules
manually. The helper preserves them, so success does not mean only three ports
are allowed. Do not use it as an automatic migration for an existing server.

After the second SSH login works and provider console recovery is available:

```bash
sudo --preserve-env=SSH_CONNECTION bash scripts/droplet-firewall.sh --apply --ssh-tested
```

Preserving `SSH_CONNECTION` lets the helper reject a detected custom SSH port
after sudo. An absent value is treated as console use. The `--ssh-tested` flag
is your acknowledgment of the tested login and recovery path; the helper
cannot verify those for you.

The helper adds TCP 22, 80 and 443 rules, denies other incoming connections by
default, allows outgoing connections, then enables UFW. It stops on any failed
command. Earlier successful commands remain in effect if a later command fails.
It never resets, deletes or disables firewall rules. Repeating it uses UFW's
existing rule handling without clearing rules.

Keep the current session open and test another SSH login after activation.
If access fails, use the provider console and inspect both firewalls and the
SSH service. Correct the specific rule and retest before closing the console.

## Handoff and live evidence

Docker can bypass UFW for published container ports. Yutong's #270 must bind
the app to host loopback, such as `127.0.0.1:3001:3001`, for Samuel's host
Nginx upstream in #262. Use a current supported Docker Engine. The cloud
firewall is a separate boundary. Do not rely on UFW alone to protect a
container accidentally published on all interfaces.

Use the [production runbook](runbook.md) for the team handoff. Once
[PR #273](https://github.com/agile-students-fall2026/generic-mern-stack-project-dormshare/pull/273)
is merged, run its production configuration preflight with the same private
runtime environment as the app before launch. It rejects `dormshare_test` and
`dormshare_test_` prefixed database names. Omer must still confirm the intended
production Atlas target under #266; an accepted name does not prove connectivity
or that the correct database was selected. Keep private values out of evidence.

Keep #261 open until the intended server has been provisioned and checked:

- [ ] Confirm the selected plan, active credit and grading window privately.
- [ ] Confirm each required teammate can log in using their own key.
- [ ] Run the reviewed helper on the intended Ubuntu server and record its
  commit and date, plus a sanitized summary of `sudo ufw status verbose`.
- [ ] Verify the attached cloud firewall and IPv6 rules. Retest SSH access.
- [ ] After Nginx/HTTPS are ready, test public HTTP/HTTPS from another machine.
  Confirm application and database ports are unreachable externally, and
  inspect Docker's port bindings with the deployment owner.

Private runtime settings belong to #265, Atlas access to #266, Nginx to #262,
HTTPS/DuckDNS to #269 and automatic deployment to #272. Do not install a
competing host application process or seed data during setup.

Hassan checks billing during the grading window. Once the team confirms
grading is complete, delete the Droplet and review remaining paid resources.
Powering it off does not end compute billing.

## Local checks

```bash
bash -n scripts/droplet-firewall.sh
node --test scripts/test/droplet-firewall.test.cjs
```

The tests use temporary command stubs. They do not change the local firewall
or prove the live server's network policy.

## References

- [DigitalOcean Cloud Firewall quickstart](https://docs.digitalocean.com/products/networking/firewalls/getting-started/quickstart/)
- [Ubuntu UFW guide](https://ubuntu.com/server/docs/how-to/security/firewalls/)
- [Docker and host firewalls](https://docs.docker.com/engine/network/packet-filtering-firewalls/)
- [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)
- [DigitalOcean billing rules](https://docs.digitalocean.com/products/droplets/details/pricing/)
