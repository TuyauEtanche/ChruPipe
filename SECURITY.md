# Security Policy

StaveCast is a self-hosted application. Since you run your own instance and control your own data, most of your security posture depends on how you deploy it, not just the code itself. This document covers both how to report a vulnerability and how to deploy safely.

## Supported versions

Only the latest `main` branch is supported with security fixes. If you're running an older version, please update before reporting an issue, it may already be fixed.

## Reporting a vulnerability

If you find a security issue, **please do not open a public GitHub issue for it**. Public issues make the vulnerability visible before a fix is available.

Instead, report it privately using [GitHub's private vulnerability reporting](../../security/advisories/new) (Security tab → Report a vulnerability). If that's not available for any reason, open a regular issue with as few technical details as possible, just enough to say "I found a security issue," and ask to be contacted privately.

Please include:
- A description of the vulnerability and its potential impact
- Steps to reproduce, or a proof of concept if possible
- The version/commit you tested against

You can expect an initial response within a few days. This is a community project maintained in spare time, so please be patient, a fix will be prioritized once confirmed.

## Deployment security notes

A few things worth knowing if you're self-hosting:

* **CORS is private-network-only by default.** The backend only trusts `localhost` and RFC-1918 private IPs (`10.x`, `172.16-31.x`, `192.168.x`) out of the box. If you expose the app through a reverse proxy on a public domain, you must explicitly add that domain via the `ALLOWED_ORIGINS` environment variable, nothing is trusted automatically. See the [README's Configuration section](./README.md#configuration).
* **Sign-in is by profile.** Every profile but those made by Tailscale sign-in has a password, and everything outside the sign-in routes needs a session. Use HTTPS (e.g. Tailscale) if you reach it beyond your local network.
* **Tailscale sign-in (off unless `TAILSCALE_SIGN_IN=on`)** trusts the identity headers Tailscale Serve adds. nginx passes them on only from port 8081, which Docker publishes on `127.0.0.1`, and empties them everywhere else. Accepted risk: a program on the server itself, including a container on the host network, can reach that port or the backend's own local port and pose as any linked user. Don't turn it on for a server that runs software you don't trust, and never point Funnel or another public proxy at that port.
* **Downloaded files and your database are stored unencrypted** in the `./data/` and `./downloads/` directories. Treat access to the host machine accordingly.
* **Environment variables containing secrets should never be committed.** Use `.env` (gitignored) rather than hardcoding anything in `docker-compose.yml` or source files.

## Scope

This policy covers the StaveCast backend, frontend, and desktop app in this repository. It does not cover [NewPipeExtractor](https://github.com/TeamNewPipe/NewPipeExtractor) itself, report issues with that library to its own maintainers, we are not affiliated with the NewPipe team.
