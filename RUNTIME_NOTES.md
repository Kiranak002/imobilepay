# InstaCloud Runtime Notes

This snapshot was extracted from the running `imobile` project, compute service `web`.

## Startup

The configured InstaCloud start command is:

`DEMO_DB=/data/imobile.db node server.js`

The database should be restored under `/data/imobile.db` (or `DEMO_DB` changed to the desired local path). The local snapshot is in `runtime-data/`.

## Environment

No InstaCloud project, branch, or compute secret names are configured.

The runtime also provides platform/runtime variables, including `NODE_ENV`, `PORT`, and Node/Railpack and Kubernetes variables. These are platform-managed and not application secrets.

## Source and runtime data

- Application source is in the repository root, `public/`, and `src/`.
- `runtime-data/imobile.db` and `runtime-data/imobile.db-wal` contain the mounted `/data` database snapshot.
- `runtime-data/branding/` contains mounted branding data.
- `node_modules/` is not stored in Git. Restore it with `npm install`.

