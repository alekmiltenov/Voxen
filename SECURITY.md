# Security

Voxen runs on the person's own computer. There is no Voxen server in the cloud.

Only the newest version on `main` gets fixes.

## What the project does itself

- Other devices on the network can only send sensor data (the eye camera and head sensor). Everything else answers this computer only, unless you set `VOXEN_ALLOW_LAN=1` yourself.
- Sensor data can control Voxen and is not encrypted. Use the headset only in a network you trust.
- Keys and phone numbers stay in `.env`, which is never committed.

## Report a problem

Open an issue that says only that you found a security problem. Do not write any details. A maintainer will arrange a private way to talk.
