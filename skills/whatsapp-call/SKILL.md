---
name: whatsapp-call
version: 0.1.0
audience: agent
description: >-
  Start a WhatsApp Web voice or video call to a specifically requested contact
  using Desktop Commander's existing Chrome DevTools MCP bridge. Use when the
  user says "liga para fulano no WhatsApp", "faz chamada no wpp",
  "inicia videochamada" or equivalent. Verify the exact chat, click the
  correct call control once, and report the observed call state.
---

# WhatsApp Call

Use the already-authenticated Chrome tab at `https://web.whatsapp.com/`.
No WhatsApp unofficial APIs, no new browser profile, no contact-number guessing.
This skill performs a **one-off user-requested call**, not unattended calling.

## Preferred execution

Use Desktop Commander's `chrome_devtools` proxy:
- `{tool:"list_pages",arguments:{}}`
- `{tool:"take_snapshot",arguments:{pageUrl:"https://web.whatsapp.com/"}}`
- `{tool:"click",arguments:{pageUrl:"https://web.whatsapp.com/",uid:"<current uid>"}}`

Individual `chrome_list_pages`, `chrome_take_snapshot`, and
`chrome_click` tools are equivalent when available. With the remote device
connector, first check connectivity; it handles files/terminal, while the
Chrome actions are provided by the Desktop Commander Chrome bridge.

## Steps

1. Check that the existing WhatsApp Web tab is present with `list_pages`.
   Never navigate the foreground tab or create a new unauthenticated session.
2. Take a snapshot. Find the requested contact in the chat list, or use
   WhatsApp's search box if not visible. If multiple matches exist, do not
   guess: identify the intended one before calling.
3. Click the intended chat, take a NEW snapshot, and **verify the header**
   matches the requested recipient. Do not reuse a stale UID.
4. Determine call type: "ligar" means **voice**; use video only when
   requested. Locate the chat header's `Ligação de voz` or
   `Ligação de vídeo` button.
5. Click that button **exactly once**. If a menu or permission prompt
   appears, inspect a new snapshot and proceed only with the requested
   type of call.
6. Take a fresh snapshot. In the call UI check the contact name and state
   (for example `Chamando…`, `Conectando…`, `Em chamada`).
   Report precisely what is visible: "iniciada/chamando" is NOT "atendida".
7. Leave the call open unless the user requests to end it.

## Error handling / anti-duplication

- If a call action times out or the Chrome MCP reports
  `MCP server is not initialized`, **do not click the call button again**.
  Run `list_pages` and take a new snapshot first; look for an active call
  picture-in-picture or a recent outgoing call record in the intended chat.
- If an active call is present, report that state without dialing again.
- If the connection remains inaccessible, explain that it could not be
  verified. Never claim the call was placed merely because the click
  operation returned success.
- Do not inspect other conversations beyond what is necessary to identify
  the recipient. Do not read messages or send texts as part of this workflow.
- Do not silently change between voice and video calls.
- Do not use a persistent background loop to wait indefinitely for pickup.

## Verified example (Yuuri)

```text
chrome_devtools(list_pages)
  -> existing https://web.whatsapp.com/
chrome_devtools(take_snapshot, pageUrl=WhatsApp)
  -> gridcell "Yuuri"
chrome_devtools(click, uid=<Yuuri gridcell>)
chrome_devtools(take_snapshot)
  -> header "Yuuri"
  -> button "Ligação de voz"
chrome_devtools(click, uid=<voice-call button>)
chrome_devtools(take_snapshot)
  -> picture-in-picture "Yuuri" / "Chamando…"
  -> outgoing voice call entry in chat
report: "Iniciei a ligação de voz para Yuuri. Status: chamando."
```

## Response format

- Success (ringing): `📞 Ligação de voz iniciada para **<contato>**. Status: chamando.`
- Connected: `📞 Ligação com **<contato>** conectada.`
- Failed: `Não consegui iniciar a ligação: <reason>.`
- Uncertain: `A conexão falhou durante a tentativa; não vou ligar outra vez sem verificar se a chamada já está ativa.`
