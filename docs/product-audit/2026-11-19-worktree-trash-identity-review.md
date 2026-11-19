# Worktree Trash Identity Review

## Change Evidence Card

- Reported symptom: `worktrees:preview-trash-deletion` rejects a retained item with
  "Worktree Trash contents changed identity" before it can be reviewed.
- Governing contract: explicit cleanup must remain accessible without unrelated
  Git checks; changed paths cannot inherit a previous deletion confirmation.
- Owner: Worktree disposal journals and issued, single-use cleanup previews.
- Siblings: Trash listing, Empty Trash, partial-deletion retries, concurrent
  restore, path redirection, and original-path reuse.
- Evidence required: failing stale-identity reproduction, directory replacement
  and journal race tests, actual Electron confirmation and filesystem receipts,
  and minimum/default/large windows in all three UI locales.

## Confirmed Defect And Boundary

Both reproduced cases failed before the fix: a stale persisted device ID removed
the item from the recovery list, and a new Trash preview rejected it immediately.
The supplied production error does not include expected/current device and inode
values, so it cannot distinguish remount/reboot renumbering from real replacement.
No production identity record was found in this development environment. The fix
does not claim either unverified cause as fact or silently trust an old inode.

The same confirmation UI now reviews the exact retained path with a warning when
its current identity differs from the journal. Listing and preview are read-only.
Confirmation rechecks the newly pinned directory and unchanged journal, then
persists deletion-only authority before attempting removal. Old Git registration
authority is discarded. No backup or whole-tree scan is required. A renewed grant
cannot authorize restore, follow a symlink, cross redirected parents, or delete
anything newly placed at the original Worktree path. Subsequent replacement still
requires another preview. Errors from strict identity validation include the
retained path and expected/observed device and inode values.

## Verification

- Red proof: both new stale-identity tests failed against the original code. One
  lost the retained record from the list; the other reproduced the supplied error
  in `validateStorage` during preview.
- Final scoped regression: 259 passed across disposal, owned removal processes,
  Worktree IPC, the service and renderer, zero failures. Device, inode and legacy
  identities, replacement after review, changed journals, concurrent restore,
  redirected folders/parents and deletion-only cancellation are covered.
  Report: `/tmp/agentenv-trash-identity-regressions.json`.
- Final native macOS Electron: eight passed, including all three locales' new
  Trash review flow, real ASAR removal and fourteen-item Stop/timeout queues.
  Persistence checks confirm preview is read-only, explicit deletion removes the
  retained path, reused originals survive, old Git administration is untouched,
  and successfully removed items leave Trash. Changed but valid Trash slots stay
  out of the ordinary Worktree inventory.
  Report: `/tmp/agentenv-trash-identity-native.json`.
- The nine 920/1180/1440 captures are under
  `/tmp/agentenv-trash-identity-review`. Current minimum Chinese and large English
  renders were inspected; geometry checks retain visible, executable confirmation
  actions and no horizontal overflow. No new CSS or component style.
- TypeScript and production build passed; build `98877247f5ca` matches the final
  676 production inputs. Translation, module, UI, feature, Target, CSS and diff
  checks passed. These are local source-build and fixture proofs, not a newly
  packaged release, Windows/Linux native proof or a reproduction on the reporting
  device. No real user Worktree or Trash record was changed.
