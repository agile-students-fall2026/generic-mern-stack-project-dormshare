# Production proxy setup (#262)

[dormshare.conf](dormshare.conf) is the host Nginx site for DormShare. It proxies all public
traffic on ports 80/443 to the app container on `127.0.0.1:3001`
([docker-compose.yml](../../docker-compose.yml) publishes that port on loopback only).
HTTPS and the DuckDNS hostname are #269; the app image and rollout are #270 and #272.

## Install on the Droplet

Run as a user with sudo, after Hassan's #261 server access and firewall setup. Images
are built on the CI runner, not the Droplet (see the
[runbook](../../docs/deployment/runbook.md)), so copy `dormshare.conf` to the server
from a reviewed checkout, for example with `scp`, and run the commands from the
directory that holds it. No competing host application process: only the Compose
service `dormshare` listens on 3001.

```bash
sudo apt-get update && sudo apt-get install -y nginx
sudo cp dormshare.conf /etc/nginx/sites-available/dormshare
sudo ln -sf /etc/nginx/sites-available/dormshare /etc/nginx/sites-enabled/dormshare
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

`server_tokens off;` and the `upstream` block sit at the top level of the file, so
it must be included from `sites-enabled` (inside Nginx's `http` context), as above.

## Check it

With the container running (`docker ps` shows `dormshare` healthy):

```bash
curl -si http://127.0.0.1:3001/api/health          # the app directly, on the Droplet
curl -si http://127.0.0.1/api/health               # through Nginx, same JSON
curl -si http://<droplet-ip>/api/health            # from another machine, same JSON
curl -sI http://<droplet-ip>:3001/                 # from another machine: must NOT connect
```

Direct visits to `/inbox` and `/browse` should return the app's HTML, and a missing
asset or unknown `/api/...` path should not return the HTML page as a success. Nginx
proxies every path unchanged, so Yutong verifies that fallback behavior in Express.

Public HTTPS checks, the DuckDNS hostname and certificate renewal are Aayan's #269.
Do not record environment values or `docker inspect` output as evidence; record only
the non-secret results listed in the runbook's operator evidence handoff.

## Notes

- Nginx forwards `X-Forwarded-For` and `X-Forwarded-Proto`. The app currently reads
  `request.socket.remoteAddress` for recovery and verification limits, which behind
  this proxy is always the Docker gateway. Express needs `app.set("trust proxy", ...)`
  and a switch to `request.ip` before those limits work per client. That is an app
  change for a separate PR.
- The default request body limit (1 MB) is used. Raise `client_max_body_size` only if
  the app starts accepting larger uploads.
- Replace `server_name _;` with the real hostname when #269 provides it.
