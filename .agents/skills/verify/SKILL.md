---
name: verify
description: Check that a change to SproutCode (T3 Code fork) works in the built web app, desktop app, or iPhone simulator. Use before you say that threads, bots, Inbox requests, cold start, desktop or mobile work, are fixed or are done.
---

# Verify a SproutCode change

Never touch `~/.t3`, `~/.t3-fork`, or a live T3 database.

```bash
~/Documents/milad-vault/ClaudeConfig/bin/proof run        # built web app in a browser, before and after pictures
~/Documents/milad-vault/ClaudeConfig/bin/proof job all    # Chief of staff launch, cold start, bot groups, and Inbox request
~/Documents/milad-vault/ClaudeConfig/bin/proof say        # lines and pictures for your reply
```

| Surface                 | Check                                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web app in browser      | `proof run` and `proof job bots` (built server and web app on a throwaway home with a stand-in agent)                                              |
| Desktop app (Electron)  | `scripts/fork/check.sh` (format, lint, types, desktop tests, `readme-check.sh`); for interactive drives use [test-t3-app](../test-t3-app/SKILL.md) |
| iPhone app in simulator | [test-t3-mobile](../test-t3-mobile/SKILL.md) via T3's Device panel (`device_list`, `device_open`, `vp run mobile:install ios`)                     |

`proof` uses a throwaway home and a local stand-in agent, so it never spends tokens or touches real threads. It cannot prove real provider CLIs, signed desktop auto-updates on the Mac Mini, or live iPhone hardware.
