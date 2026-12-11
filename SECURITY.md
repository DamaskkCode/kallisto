# Security policy

Kallisto runs locally: there is no server, no accounts and no telemetry, and data
never leaves the user's machine. The attack surface is therefore limited to local
files the app opens (boards, images, backup archives) and the embedded YouTube player.

## Reporting a vulnerability

Please do not open a public issue. Contact the repository owner —
[@DamaskkCode](https://github.com/DamaskkCode) — with:

- the app version (shown in “About”);
- steps to reproduce;
- what happens and why it is dangerous.

You can expect a reply within 7 days. After the fix the issue is described in the
release notes; credit is given on request.

## In scope

- Code execution or reading files outside the folder the user selected.
- Bypassing the limits of the local servers (`app-server.ps1`, `server.ps1`).
- Tampering with board data that leads to loss of user files.
- XSS/HTML injection through board content, file names or imports.
