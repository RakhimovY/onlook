# Local control channel

A local program can send work to Onlook through the same command path the window uses. The channel is off unless Onlook starts with `ONLOOK_CONTROL=1`, or the state folder holds a `control.enabled` file.

## Enable

```sh
ONLOOK_CONTROL=1 bun dev                                  # source build
ONLOOK_CONTROL=1 /Applications/Onlook.app/Contents/MacOS/Onlook   # packaged build, from a shell
touch "$HOME/Library/Application Support/Onlook Studio/control.enabled"   # packaged build, any launch
```

`control.enabled` works where no environment variable reaches the app, such as opening it from the Dock or `open -a`. Its contents do not matter. Either way, set it before the app starts; a running app does not pick it up. A command that needs a session (`prompt`, `session.newChat`, `session.setModel`, `session.setEffort`) starts the project's agent session if none is running, as opening its tab does, so the project needs no window.

## Socket

`control.sock` lives in the state folder, the same one that holds the app's data. On macOS that is `~/Library/Application Support/Onlook Studio/control.sock` for both the official and the source build. `STUDIO_STATE_ROOT` moves it. The file is created with mode `0600` and removed on quit. Only the user who runs Onlook can connect.

## Protocol

One JSON object per line, one JSON response per line, answered in order.

| Request | Response `result` |
|---|---|
| `{"op":"projects"}` | `ControlProject[]`: `displayName`, `workspace`, `path`, `branch`, `harness`, `model`, `busy` |
| `{"op":"snapshot","project":"<p>","sinceSeq":0}` | the agent snapshot (events, `isStreaming`, `needsAttention`, `lastSeq`) |
| `{"op":"command","project":"<p>","command":{...}}` | `{"accepted": boolean}` |

A response is `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`.

`<p>` matches a project's path, display name or workspace name. It must match exactly one project.

Commands: `prompt` (`text`), `session.newChat`, `session.setModel` (`model`), `session.setEffort` (`effort`), `interrupt`, `permission.respond` (`requestId`, `optionId`). Any other command type is refused, and extra fields are dropped. The channel adds no agent logic and bypasses no permission prompt or grant.

## CLI

```sh
bun apps/studio/scripts/onlook.ts projects
bun apps/studio/scripts/onlook.ts send "Landing" "add a hero section" --model <id> --effort high
bun apps/studio/scripts/onlook.ts wait "Landing" --timeout 600   # 0 idle, 2 needs attention (prints the open requests), 1 timeout or error
bun apps/studio/scripts/onlook.ts read "Landing" --since 120     # permission requests print their command or file and description
bun apps/studio/scripts/onlook.ts pending "Landing"              # every open permission request, with its id and details
bun apps/studio/scripts/onlook.ts approve "Landing"              # or deny
bun apps/studio/scripts/onlook.ts chat new "Landing"
bun apps/studio/scripts/onlook.ts chats "Landing"
bun apps/studio/scripts/onlook.ts ship "Landing"                 # sends the fixed commit, push and open-PR prompt; never merges
```

The CLI uses `--socket <path>` or `ONLOOK_CONTROL_SOCKET` when either is set. Otherwise it uses the default socket in the `Onlook Studio` folder.

To run it as `onlook` from any folder, run `sh apps/studio/scripts/install-cli.sh` once. It writes `~/.local/bin/onlook`, which runs the CLI in the checkout at `ONLOOK_REPO` (default `~/projects/onlook`) with the `bun` found at install time. That checkout needs `bun install`, and `~/.local/bin` must be on `PATH`. Rerun the script if `bun` moves.

## Security

- Local user only: the socket is owner-only, and Onlook never listens on a network port.
- Off by default: no socket exists without `ONLOOK_CONTROL=1` or `control.enabled`.
- Nothing a window cannot do: a prompt is admitted the same way as a typed one, and a permission answer is checked against the open request.
