<p align="center">
  <img src="assets/icon.png" width="96" alt="JNbot logo" />
</p>

<h1 align="center">JNbot</h1>

<p align="center">
  Desktop app for running Minecraft bots, scripts and macros, with built-in
  automation.
</p>

<p align="center">
  <a href="https://github.com/usserwout/JNbot-updater/releases/latest">Download</a> ·
  <a href="src/common/types/plugin-authoring.md">Plugin docs</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<!-- TODO: add a screenshot or GIF of the app here -->

## Features

- **Bots** – run and manage multiple Minecraft bots from one dashboard.
- **Scripts & macros** – built-in server-specific scripts plus your own.
- **Profiles** – per-server configuration, action slots and scripts.
- **Plugins** – extend JNbot with signed plugins ([authoring guide](src/common/types/plugin-authoring.md)).
- **Triggers** – react to in-game events, e.g. with Discord webhook notifications.
- **Recording & learned bots** – record gameplay and train bots to imitate it.
- **Remote access** – control JNbot from the mobile app, a browser or the CLI.
- **Themes** – multiple built-in themes.

Runs on Windows, macOS and Linux.

## Installation

Download the latest installer for your platform from the
[releases page](https://github.com/usserwout/JNbot-updater/releases/latest).
The app updates itself automatically.

## Building from source

Requirements: Node.js 22 (see `.nvmrc`) and npm. Building the Fabric mod also
requires a JDK.

```sh
git clone https://github.com/JNbot-app/JNbot-desktop.git
cd JNbot-desktop
nvm use
npm install
npm start          # development mode with hot reload
npm run package    # build installers into release/build
```

Run the tests with `npm test` and the linter with `npm run lint`.

To enable TURN, put `JNBOT_TURN_USERNAME` and `JNBOT_TURN_CREDENTIAL` in a
`.env` file at the repository root. Cloud backups use the signaling API.
For local development, `JNBOT_CLOUD_BACKUP_API` can point to another instance
of its `/v1/cloud-backups` endpoint.

### Web releases

`npm run release` and `npm run frelease` deploy the remote-access renderer to
Netlify and the JNbot-web UI and browser backend to Cloudflare Pages after
publishing the desktop release. The relay services deploy separately.

Keep the desktop checkout named `app` and install the dependencies in the
sibling `JNbot-web` checkout with `npm ci`. Authenticate Netlify with
`npx netlify-cli@27.20.1 login` and Wrangler from the web checkout with
`npx wrangler login`. The logins need access to `jnbot-app` on Netlify and
`jnbot-web` on Cloudflare Pages. You can also supply `NETLIFY_AUTH_TOKEN` and
`CLOUDFLARE_API_TOKEN` in the release shell. The Netlify bundle includes the
browser TURN credentials, which anyone can read in the published assets.

Run `npm run release:web -- --dry-run` to build both web targets locally.
Run `npm run release:web` to deploy them again without publishing desktop installers.

## CLI

Build the CLI with `npm run build:cli`, then start the dashboard with:

```sh
./release/app/dist/cli/jnbot
```

The dashboard is designed for narrow SSH and phone terminals. Logs and errors
appear in its Activity view instead of overwriting your input.

For automation or servers, use explicit commands:

```sh
jnbot serve --remote-access
jnbot script list --json
jnbot plugin import plugin.jnp --trust-unverified
jnbot data export JNbotBackup.json
jnbot cloud import --user USER_ID --share-key SHARE_KEY --yes
```

Run `jnbot --help` for all commands. Headless processes remain in the
foreground; use tmux, systemd, or Docker to keep them running. Closing the
owning CLI stops its scripts, bots, and remote access.

## Project structure

| Path | Description |
| --- | --- |
| `src/main` | Electron main process, bot runtime, scripts and IPC |
| `src/renderer` | React + Ant Design UI |
| `src/cli` | Headless CLI |
| `minecraft-mods` | Fabric mod used by the JNbot client |
| `cloud` | Cloudflare relay |
| `docs` | Plugin docs and architecture decision records |
| `examples` | Example plugins and profile UI extensions |

## Contributing

Contributions are welcome! Read [CONTRIBUTING.md](CONTRIBUTING.md) to get
started, and [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## Disclaimer

Not an official Minecraft product. Not approved by or associated with Mojang
or Microsoft. JNbot is not affiliated with JartexNetwork or PikaNetwork.
Block and item textures are from [Faithful 32x](https://faithfulpack.net) by the
Faithful team, used under the [Faithful License](https://faithfulpack.net/license).
Using bots or automation may break the rules of the server you play on. You are
responsible for how you use this software.

## License

[MIT](LICENSE)
