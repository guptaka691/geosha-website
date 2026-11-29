# geosha-website

Source of https://geosha.ai — the Geosha marketing site (static, served by GitHub Pages).

Public website files only. Never commit secrets, customer data or product code here.

## Security checks

Every commit and push is scanned by `.githooks/security_scan.py` (secrets, keys, personal
emails, phone/ID numbers, internal names, local paths, AI attribution, non-website file types,
author email must be the GitHub no-reply address). After cloning, turn the checks on once:

    git config core.hooksPath .githooks

Manual full scan: `python3 .githooks/security_scan.py all`

© 2026 Geosha. All rights reserved.
