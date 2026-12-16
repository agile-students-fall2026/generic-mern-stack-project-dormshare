# Production proxy setup (#262)

[dormshare.conf](dormshare.conf) is the host Nginx site for DormShare. It proxies all public
traffic on ports 80/443 to the app container on `127.0.0.1:3001`
([docker-compose.yml](../../docker-compose.yml) publishes that port on loopback only).
HTTPS on `dormshare.duckdns.org` is #269; the app image and rollout are #270 and #272.

## Install on the Droplet

Run as a user with sudo, after Hassan's #261 server access and firewall setup. Images
are built on the CI runner, not the Droplet (see the
[runbook](../../docs/deployment/runbook.md)), so copy `dormshare.conf` to the server
from a reviewed checkout, for example with `scp`, and run the commands from the
directory that holds it. No competing host application process: only the Compose
service `dormshare` listens on 3001.

On a fresh server, get the certificate first ([HTTPS and renewal](#https-and-renewal-269)
below), because `nginx -t` fails while the certificate files this config points to are
missing. Then install the site:

```bash
sudo apt-get update && sudo apt-get install -y nginx
sudo cp dormshare.conf /etc/nginx/sites-available/dormshare
sudo ln -sf /etc/nginx/sites-available/dormshare /etc/nginx/sites-enabled/dormshare
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

`server_tokens off;` and the `upstream` block sit at the top level of the file, so
it must be included from `sites-enabled` (inside Nginx's `http` context), as above.

## HTTPS and renewal (#269)

`dormshare.duckdns.org` points at the Droplet. The config expects the Let's Encrypt
certificate to exist, so on a fresh server get it first, while a plain port 80 site
with `server_name dormshare.duckdns.org;` is active, then install this file:

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot certonly --nginx -d dormshare.duckdns.org -m <email> --agree-tos -n \
  --deploy-hook "systemctl reload nginx"
sudo certbot renew --dry-run          # renewal works through the HTTP redirect
systemctl list-timers certbot.timer   # automatic renewal is scheduled
```

`certonly` never edits this file, so the reviewed copy in the repo stays the source
of truth. Port 80 only redirects to HTTPS; the redirect is inside `location /` so
certbot's exact-match challenge location still answers during renewal.

## Check it

With the container running (`docker ps` shows `dormshare` healthy):

```bash
curl -si http://127.0.0.1:3001/api/health                 # the app directly, on the Droplet
curl -si https://dormshare.duckdns.org/api/health         # through Nginx over HTTPS, same JSON
curl -sI http://dormshare.duckdns.org/browse              # 301 to https://dormshare.duckdns.org/browse
curl -sI http://174.138.61.144:3001/                      # from another machine: must NOT connect
```

Direct visits to `/inbox` and `/browse` should return the app's HTML, and a missing
asset or unknown `/api/...` path should not return the HTML page as a success. Nginx
proxies every path unchanged, so Yutong verifies that fallback behavior in Express.

`deploy/public-check.sh https://dormshare.duckdns.org` runs the same public HTTPS checks
the deployment uses.
Do not record environment values or `docker inspect` output as evidence; record only
the non-secret results listed in the runbook's operator evidence handoff.

## Notes

- Nginx forwards `X-Forwarded-For` and `X-Forwarded-Proto`. Compose sets `TRUST_PROXY=1`,
  so Express trusts exactly this one proxy and `request.ip` is the real client address
  that the recovery and verification limits use. Without it every user would look like
  the Docker gateway. Leave `TRUST_PROXY` empty for local development, where nothing
  sits in front of Express.
- `client_max_body_size 6m` allows listing photo uploads (the app itself limits photos to 5 MB).

## Listing photos (#290)

- Formats: JPEG, PNG, WebP, up to 5 MB. The server re-encodes every photo as WebP (max 1600 px)
  and strips metadata such as GPS.
- Storage: files are on the Droplet disk in `/opt/dormshare/uploads/listings`, mounted into the
  container at `/data/uploads`. They are not in Git, the image or MongoDB (only the URL path is).
- Create the folder once, before the first deploy that includes this change:

  ```bash
  sudo mkdir -p /opt/dormshare/uploads
  sudo chown 1000:1000 /opt/dormshare/uploads
  ```

- Photos survive `docker restart`, redeploys and rollbacks. Back up `/opt/dormshare/uploads`
  with the rest of `/opt/dormshare`; photos can be private, so never copy them into the repo.
- Old picsum image URLs can be replaced with the placeholder (dry run first):

  The host does not load `/opt/dormshare/.env`, so run it inside the container, which has the
  production environment:

  ```bash
  sudo docker exec dormshare node back-end/repair-listing-images.js
  sudo docker exec dormshare node back-end/repair-listing-images.js --apply
  ```
