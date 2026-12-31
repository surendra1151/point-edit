# Who can open it

Dev Mode can change your files, so by default only the computer running the dev server can use it. There's nothing to set up.

| Where | Dev Mode |
| --- | --- |
| Your computer, on `localhost` | On |
| Another device on your Wi-Fi, even with `vite --host` | Off |
| Through a proxy or tunnel | Off |
| A production build | Not included |

## Let other computers in

For a shared dev machine or a remote container:

```ts
pointEdit({ enabled: true, network: true })
```

The dev server prints an **unlock link**. Open it once in each browser. The link carries an access token, which is kept in a cookie and removed from the address bar.

- The token is made once per machine, in `node_modules/.cache/point-edit/token`.
- To choose it yourself, set `POINT_EDIT_TOKEN` in `.env.local`.

::: danger Treat the link like a password
Anyone with it can read and change your project's files.
:::

## Turn it off

For one team, use [`teams`](/teams/roles#change-a-team-or-add-one). For everyone, take `enabled: true` out, or set:

```ts
pointEdit({ enabled: false })
```
