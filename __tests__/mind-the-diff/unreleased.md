# Unreleased

## policy-behavior-floor

A policy `false` for `behavior.require_explicit_vault_upgrade` or `behavior.restrict_to_configured_vaults` no longer
turns off a user's `true`. Each policy `behavior.*` value is a floor: the stricter of the user's value and the policy's
applies, and `true` is the stricter value.

### Where

The policy fragments in `/etc/dotsecenv/policy.d/` and the user's config, `~/.config/dotsecenv/config.yaml`. Every user
of the machine reads the policy fragments.

### Detect

A place is affected when a policy fragment sets one of the two keys to `false` and the user's config sets the same key
to `true`:

```shell
grep -rnE '(require_explicit_vault_upgrade|restrict_to_configured_vaults): *false' /etc/dotsecenv/policy.d/
grep -nE '(require_explicit_vault_upgrade|restrict_to_configured_vaults): *true' ~/.config/dotsecenv/config.yaml
```

### Ask first

- Ask whether the toggle stays on, which is what the new release does, or is turned off for this user.

### Change

To keep the toggle on, change nothing. To turn it off, set the key to `false` in `~/.config/dotsecenv/config.yaml`.

### Verify

This prints the value that was chosen for each key the user's config sets:

```shell
grep -nE '(require_explicit_vault_upgrade|restrict_to_configured_vaults):' ~/.config/dotsecenv/config.yaml
```
