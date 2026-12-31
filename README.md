# TCG Deck Builder

## Remote deployment (recommended)

The existing Cloudflare Pages project is `tcgbuilder`. Frontend deployment does not redeploy the account, repository or submission Workers, change R2 assets, or modify their secrets.

### One-time setup

1. Confirm in the Cloudflare Pages project that its production branch is `main`. If an existing Git integration is automatically deploying pushes, pause automatic production deployments if you want to publish only through Actions.
2. Create a Cloudflare API token limited to the correct account, with the **Cloudflare Pages: Edit** permission (not a global API key).
3. In this repository, go to **Settings → Secrets and variables → Actions**. Add repository secrets named `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Never commit their values or put them into a Vite environment file.
4. Go to **Actions → Deploy TCG Builder → Run workflow**, select `main`, and leave **publish** unchecked for a build-only test.
5. After the build succeeds, run the workflow again with **publish** checked to deploy to the live site. Only a manual run on `main` can publish. Pull requests targeting `main` run the build and verification without deploying.

If a production deployment needs to be reverted, select the previous successful production deployment in the Cloudflare Pages dashboard and use its rollback option.

### Configuration

- The checked-in `.env.production` contains only the three public production API URLs. Every `VITE_*` value is exposed in the browser; never put real credentials there.
- Deployment credentials live in GitHub Actions secrets. Backend credentials stay in the appropriate Cloudflare Workers.
- Local environment files, Worker `.dev.vars` files and backups are ignored by Git.
- The card-data repository is loaded at runtime; ordinary card/configuration updates do not require a frontend rebuild. Keep the remote set index updated when adding a new set. Website code and static assets in this repository do require a new deployment.

## Local development

Use Node.js 24 and the committed lockfile:

```sh
npm ci
npm run dev
```

If you need the production API endpoints locally, create an ignored `.env.local` using the public values in `.env.production` (do not overwrite an existing local configuration). Test account and repository services can instead be configured in an ignored mode-specific local file.

```sh
npm run build
npm run preview
```

The build automatically generates the set index and writes the frontend to `dist/`. Do not commit generated build output or `.wrangler/`.

For a deliberate local deployment only, authenticate Wrangler against the correct Cloudflare account and run `npm run deploy`. This builds first and deploys to the existing `tcgbuilder` Pages project; Wrangler infers the Git branch, which should be `main` for production. GitHub Actions avoids the need to keep that authentication on your computer.

### Refreshing cached card images

Card images use long-lived browser caching. To refresh a game's images without
rebuilding the website, first replace the image files in R2 (keeping their
names), then update the optional `imageVersion` string in that game's
`games/<game>/settings.json` in [TCG-Builder-Data](https://github.com/StormyWaters2021/TCG-Builder-Data).
For example: `"imageVersion": "20261231-02"`. Choose a new value for each
batch. Reloading the game will read the updated settings and add the version
to the card image URLs, including exports and mobile previews. Games without
a version keep their original URLs. Do not change the version unless images
need refreshing. Cloudflare's image cache must respect the version query
parameter; keep it in any custom cache key.
