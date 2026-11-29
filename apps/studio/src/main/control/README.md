# Local control channel

A local program can send work to Onlook through the same command path the window uses. The channel is off unless Onlook starts with `ONLOOK_CONTROL=1`.

## Enable

```sh
ONLOOK_CONTROL=1 bun dev                                  # source build
ONLOOK_CONTROL=1 /Applications/Onlook.app/Contents/MacOS/Onlook   # packaged build, from a shell
```

Set it when the app starts; a running app does not pick it up. Each project must be open in a tab, because a prompt goes to the project's running agent session, as it does from the window.

## Socket

`control.sock` lives in the state folder, the same one that holds the app's data. The default on macOS is `~/Library/Application Support/Onlook Studio/control.sock` for the official build and `Onlook Studio Source` for a source build. `STUDIO_STATE_ROOT` moves it. The file is created with mode `0600` and removed on quit. Only the user who runs Onlook can connect.

## Protocol

One JSON object per line, one JSON response per line, answered in order.

| Request | Response `result` |
|---|---|
| `{"op":"projects"}` | `ControlProject[]`: `displayName`, `workspace`, `path`, `branch`, `harness`, `model`, `baseBranch`, `busy` |
| `{"op":"snapshot","project":"<p>","sinceSeq":0}` | the agent snapshot (events, `isStreaming`, `needsAttention`, `lastSeq`) |
| `{"op":"command","project":"<p>","command":{...}}` | `{"accepted": boolean}` |

A response is `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`.

`<p>` matches a project's path, display name or workspace name. It must match exactly one project.

Commands: `prompt` (`text`), `session.newChat`, `session.setModel` (`model`), `session.setEffort` (`effort`), `interrupt`, `permission.respond` (`requestId`, `optionId`). Any other command type is refused, and extra fields are dropped. The channel adds no agent logic and bypasses no permission prompt or grant.

## CLI

```sh
bun apps/studio/scripts/onlook.ts projects
bun apps/studio/scripts/onlook.ts send "Landing" "add a hero section" --model <id> --effort high
bun apps/studio/scripts/onlook.ts wait "Landing" --timeout 600   # 0 idle, 2 needs attention, 1 timeout or error
bun apps/studio/scripts/onlook.ts read "Landing" --since 120
bun apps/studio/scripts/onlook.ts approve "Landing"              # or deny
bun apps/studio/scripts/onlook.ts chat new "Landing"
bun apps/studio/scripts/onlook.ts chats "Landing"
bun apps/studio/scripts/onlook.ts ship "Landing"                 # sends the git pill's "open a pull request" prompt
```

`--socket <path>` or `ONLOOK_CONTROL_SOCKET` points the CLI at another socket.

## Security

- Local user only: the socket is owner-only, and Onlook never listens on a network port.
- Off by default: no socket exists without `ONLOOK_CONTROL=1`.
- Nothing a window cannot do: a prompt is admitted the same way as a typed one, and a permission answer is checked against the open request.
