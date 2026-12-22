---
name: powershell-shared-session
version: 0.1.0
audience: agent
description: Use when user explicitly requests direct access to an already-open PowerShell or Windows Terminal session via PowerShell.MCP, rather than a new RDC terminal process.
---
# Shared PowerShell session via RDC

When the user asks to control an already-open PowerShell tab, do NOT claim that RDC start_process attaches to that tab. PowerShell.MCP 1.16.0 is installed locally and the user has imported it in their existing tab, but importing does not establish MCP ownership.

First check whether RDC exposes a verified PowerShell.MCP bridge and whether the target console is discoverable/claimed. If not, report that the direct-session integration is not yet wired and do not silently substitute a new shell. The PowerShell.MCP.Proxy.exe path is obtained with `Get-MCPProxyPath` in PowerShell 7. Never assume the proxy can be used as a remote ChatGPT endpoint without an explicit transport adapter.

For a console shared through PowerShell.MCP, preserve the user's variables, working directory and running processes. Prefer read-only inspection; coordinate input to avoid typing collisions. Ask before destructive actions or interruption of ongoing work. Do not assume scrollback predating connection is accessible. `Enable-MCPRemoteControl` requires explicit confirmation in the user's interactive console and cannot be silently approved by the agent. Never expose pairing codes or open an unrestricted public port.

Once a bridge is implemented, expose explicit discover/status/read/execute/interrupt operations with per-session identifiers, clear errors and timeouts. Distinguish user-controlled/occupied sessions from MCP initialization failures. Do not terminate the user's existing terminal as part of setup.
