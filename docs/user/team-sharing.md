# Share threads across a team

Threadcrew lets you share selected conversations from a MacBook, Mac mini, teammate’s computer or VPS. Choose one always-on machine as the **hub**. Everyone visits its `/team` page in a desktop or phone browser. Each machine keeps its own agents, files and conversation history. You can run the hub and your first project on the same machine.

**Keep personal pairing credentials private.** Full host sessions can manage sharing and see all local work. Even a personal connection with only `orchestration:read` can reveal private threads. Use team invitations for teammates. Use ordinary T3 Code pairing only for your own devices.

This feature is experimental and off by default. Use a separate data directory with test threads first. These examples use this fork’s `t3` executable with its matching web app. For a source checkout, substitute `node apps/server/src/bin.ts` for `t3` and make sure the matching web build is available.

## Set up the hub

For a local trial, run the following commands and open the server address it prints.

```sh
export T3CODE_HOME="$HOME/.threadcrew-pilot"
export THREADCREW_TEAM_SHARING=1
t3 serve
```

For a team, give the hub a trusted HTTPS address and configure sign-in **before inviting anyone**. Serve the web app, `/api/team` and WebSocket traffic from the same origin. The machine connection uses requests that can stay open for 10 seconds. Keep the hub on a single server instance.

1. Register a confidential OpenID Connect (OIDC) client with your identity provider. Set the exact callback to `https://team.example.com/team` using your own hostname. The provider must support discovery, authorization code with PKCE, client secret basic authentication and a verified email address in the ID token.
2. Save the following JSON outside your repositories in `$HOME/.threadcrew-hub.json`. Replace the example values. The issuer must match your provider’s issuer exactly.
3. Restrict file permissions and start the hub with that configuration. Restart the server when you change it.

```json
{
  "name": "Studio Mac mini",
  "owner": "Mohsin",
  "oidc": {
    "issuer": "https://login.example.com",
    "clientId": "your-client-id",
    "clientSecret": "your-client-secret",
    "redirectUri": "https://team.example.com/team"
  }
}
```

```sh
chmod 600 "$HOME/.threadcrew-hub.json"
export T3CODE_HOME="$HOME/.threadcrew-pilot"
export THREADCREW_TEAM_SHARING=1
export THREADCREW_TEAM_CONFIG="$HOME/.threadcrew-hub.json"
t3 serve
```

If your provider verifies every address but refuses sign-in because it leaves out `email_verified`, add `"trustEmail": true` to `oidc`. Cloudflare Access with **One-time PIN** as its only login method may need this. Don't use it with a provider where people can enter an address without proving it's theirs.

Without `oidc`, anyone who redeems a code first gets access under the name you entered. Reserve this mode for trusted trials. Never put invitations, machine keys or viewer tokens in links.

## Give the whole team full access

For a small team that shares everything, add `"fullAccess": true` to the hub’s configuration and restart. Members then use the normal app instead of the `/team` viewer, with every thread and project on that server. The sharing choices below no longer apply.

**Full access means full trust.** Members can run agents and commands, read the server’s files and manage the team. Use a dedicated account that holds only company work and limited credentials.

- **Invite:** open **Settings → Team → Members** and enter a name and email. With OIDC, the person opens the server’s address and signs in with that address within 30 days. No code is needed. Without OIDC, send them the one-time code and use **Add device** for each extra device.
- **Add a phone or desktop app:** each member creates a pairing link from their own session in **Settings → Sharing & access**. Links the owner creates are logged under the device’s name instead of the member’s.
- **Name the workspace:** `name` in the configuration is what members see when they [switch workspaces](./thread-sidebar.md#switch-between-personal-and-team-workspaces). Give several servers the same name to show them as one team.
- **Plan together:** connect a GitHub project board to get a [Board](./board.md) page.
- **See who did what:** **Settings → Team → Activity** lists who started threads, sent prompts, approved plans, answered requests or stopped agents. Work started by schedules, webhooks or other agents is not listed. The log is a convenience, not tamper-proof evidence.
- **Remove someone:** choose **Remove** under **Members** to sign out all their devices. Change any credentials they could read on the server. Remove members before you turn `fullAccess` off, because their devices stay signed in otherwise.

## Invite people

On your personal connection to the hub, open **Settings → Team** and find the hub. This requires full host permissions.

1. Choose **Invite** with a name and, when using OIDC, the person’s email address. Send the code privately along with the hub’s `/team` address. Each code works once within 24 hours.
2. The invited person opens `/team`, enters the code and signs in. Their verified email must match. On later visits or another device they can leave the code blank and sign in with the same account. Without OIDC, use **Add device** under that member to issue another code.
3. Members start as viewers. To let someone suggest prompts, open their device and role controls and enable **Allow prompt proposals with owner approval**.

Each sign-in gives that browser a separate token valid for 30 days. Membership expires 30 days after the latest successful sign-in. Invite the person again if it expires. The browser keeps its token in the tab’s session storage when available. Signing out clears it and requests revocation. If the browser was offline, revoke the device from **Members**.

## Open the team on a phone

In a mobile build of this fork, choose **Add environment**, enter the hub’s full HTTPS address ending in `/team` in **Address** and choose **Open shared threads**. Leave **Pairing code** blank. Enter the invitation inside the team viewer. This opens a separate in-app web view. It does not add the hub to your personal connections. Sign out before closing the viewer. If the hub uses OIDC, use the globe button to sign in through your browser.

The published T3 Code apps do not include this change. Open `/team` in a phone browser instead. A server bound to `127.0.0.1` is reachable only on that computer. Physical phones and teammates need a private network route with trusted HTTPS.

## Connect another machine

On the hub, choose **Settings → Team → Machines → Add machine**. Enter a recognizable name and the machine owner’s name. Give the owner the private key shown once. Use a different key for each machine.

On that machine, save the following as `$HOME/.threadcrew-link.json`. Use the hub’s HTTPS origin without a path or trailing slash. Plain HTTP is supported only on loopback for local tests.

```json
{
  "hub": {
    "origin": "https://team.example.com",
    "key": "tc_host_replace_with_the_issued_key"
  }
}
```

```sh
chmod 600 "$HOME/.threadcrew-link.json"
export T3CODE_HOME="$HOME/.threadcrew-pilot"
export THREADCREW_TEAM_SHARING=1
export THREADCREW_TEAM_CONFIG="$HOME/.threadcrew-link.json"
t3 serve
```

The machine connects outbound. It needs no inbound team port. Check **Machines** on the hub to see when it’s online. Team access requires the hub and the source machine to be online. The hub relays shared content. Linked machines receive the team roster and requests for their own threads. Only connect machines and operators you trust.

## Choose what to share

Use your personal connection to the machine running the thread. Existing and new threads start **Private**. In **Settings → Team → Threads**, choose an audience beside the thread, or use **Share with team** in the thread menu or command palette.

- **Selected people** gives access only to the members you choose. On a linked machine you can explicitly include the hub owner.
- **Entire team** includes the hub owner and everyone who joins later.
- **Private** withdraws access. You can make a thread private even while the hub is unavailable. Changing the audience clears pending proposals. Archiving hides a thread until it is restored.

Review earlier messages for secrets and file contents first. Viewers can read up to 50 recent user and assistant messages, each limited to 16,000 characters. Attachments, tool events and terminal access are excluded. Revocation stops future reads. It cannot recall previously delivered copies or stop an agent already running.

The hub owner can open **Threads → Shared threads** to see work shared with them across machines. Members use `/team`. Filter by machine, owner, status or last activity. The viewer refreshes every 15 seconds while visible and when you return to it. Offline machines’ conversations disappear until they reconnect.

## Review suggested prompts

A contributor opens a shared thread and chooses **Propose a prompt**. They can withdraw it while it is pending. The machine owner opens **Settings → Team → Review** on the source machine and checks the requester, exact text, model and permissions. Choose **Dismiss** or **Approve and run**.

Approval runs the text using that thread’s current provider account and permissions. Treat it as a prompt you would run yourself. Contributors cannot directly start or stop agents, approve tool calls or operate a terminal. If dispatch fails after approval, check the thread and **Activity** before requesting another proposal.

## Give one person temporary control

By default all prompts sent to the original thread need approval. An owner who supplies a separate offline agent can also let one contributor run prompts directly in a disposable Docker workspace. The sandbox starts empty. It receives only the prompt you enter there. It cannot take over the original conversation, read its files or use its provider credentials.

1. On the machine hosting the thread, install Docker and a trusted local Linux image built for your offline agent. The image must provide `/bin/sleep` and an executable `/usr/local/bin/threadcrew-agent`. Each invocation reads one prompt from standard input until EOF and writes its answer to standard output. Keep any working files in `/workspace`. Do not bake secrets, personal projects or external service credentials into the image.
2. Get the local image ID with `docker image inspect --format '{{.Id}}' MY_IMAGE`. Add `"sandboxImage"` to the top level of that machine’s team configuration, set its value to the full `sha256:…` ID, then restart. The server never pulls an image. Test your image with synthetic work first. Docker access is a privileged capability, so use a dedicated worker account.
3. Share a thread with an active contributor. Reopen the saved audience and choose **Grant control** next to their name. One person at a time can control the sandbox on this machine. They open the shared thread and choose **Run in sandbox**. **Send for review** still goes to the original thread’s owner.
4. Use **Stop and revoke control** as the owner or **Stop and release** as the contributor. Stopping destroys the workspace. To hand off, stop first and grant control to the next person. They get a fresh workspace.

The image runs offline as UID 65534 with a read-only root filesystem, no host mounts, 2 GB of memory and temporary storage. The viewer shows the latest prompt and result. A run has five minutes and 65,536 characters of output. Control expires after 15 minutes or a minute without the contributor keeping the thread open. Changing sharing or removing the contributor ends the grant. Keep copies of results you need before stopping.

## End access

- Revoke one device under **Members**, or remove the member to invalidate every device and cancel their individual access. A returning member needs a fresh invitation and fresh individual grants.
- Choose **Disconnect** in **Machines** to revoke that machine’s key. Local threads remain intact. A new key starts with no shared threads.
- Stop the server and restart without `THREADCREW_TEAM_SHARING` to disable team access on that machine. Stored settings and grants remain for the next time you enable it. Revoke personal pairing credentials separately.

## Keep a private hub running

From the fork checkout, install dependencies with `vp i --frozen-lockfile` and build with `vp run --filter t3 build`. Keep the checkout’s dependencies with the server. Verify that `node apps/server/dist/bin.mjs --version` works. The [macOS LaunchAgent](../../deploy/threadcrew/local.threadcrew.hub.plist) and [Linux service](../../deploy/threadcrew/threadcrew.service) bind to `127.0.0.1:3783`. Adjust the executable, checkout, private configuration and data paths for the service account before loading a template. Keep configuration and state in a directory accessible only to that account.

- On macOS, replace `REPLACE_ME`, save the edited plist in `~/Library/LaunchAgents` and run `launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/local.threadcrew.hub.plist"`. It starts when you log in. To stop it, run `launchctl bootout gui/$(id -u)/local.threadcrew.hub`.
- On Linux, provide a dedicated `threadcrew` account, use the paths in the service file and keep projects under its writable state directory. Install the unit under `/etc/systemd/system`, then use `systemctl enable --now threadcrew.service`. To stop it, use `systemctl disable --now threadcrew.service`.

Check `http://127.0.0.1:3783/team` locally. For owner access, run `t3 auth pairing create --base-dir DATA_DIR --base-url http://127.0.0.1:3783 --ttl 5m` on that machine and open the resulting private pairing link yourself. Keep owner links away from viewers.

## Use the CLI

Use the same `T3CODE_HOME` as the running server. Run membership and machine commands on the hub, and sharing commands on the machine running the thread. Omit `--email` for a trial without OIDC.

```sh
t3 team invite Alex --email alex@example.com
t3 team list
t3 team host "Alex’s laptop" Alex
t3 team dashboard
t3 thread list --project .
t3 team share THREAD_ID --member MEMBER_ID
t3 team private THREAD_ID
```

Each share replaces the audience. Repeat `--member` for more people or use `--everyone` for current and future members. Use `t3 team remove MEMBER_ID` or `t3 team disconnect HOST_ID` to revoke access.

For a trial without OIDC, save the raw code privately in `invite.txt`. The following commands use `jq` to keep the viewer token out of the terminal. Use the machine and thread IDs returned by the first `view` command to read a specific thread.

```sh
umask 077
hub=https://team.example.com
t3 team join "$hub" < invite.txt | jq -er .token > viewer.token
t3 team view "$hub" < viewer.token
t3 team view "$hub" --host HOST_ID --thread THREAD_ID < viewer.token
```
