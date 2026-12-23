# Contributing to Threadly

Start from the relevant package README and a reproducible example. Include expected behavior, failure cases and validation evidence in the change description. Keep changes small enough to review independently.

## Workflow

The initial checkout uses `main` only. Follow Git Flow naming for future feature, release and hotfix branches once the owner opens that workflow. Do not assume a `develop` branch exists. Check the target branch and existing work before merging. Never commit, push or release on someone else's behalf without authorization.

Use strict TypeScript and ESM. Add a workspace dependency only where a package uses it. Keep compiler dependencies out of runtime code. Write source, comments and documentation in English. Record important decisions and update the roadmap and docs in the same change.

## Source and test layout

Start at `packages/<package>/src/index.ts` for public exports. Follow direct imports into the modules that own each operation. The compiler and bundler plugin use explicit entry names in `tsdown.config.ts` so moving a CLI, loader or adapter within `src/` keeps its published path stable.

Package tests live in `tests/<package>/`. The runtime matrix lives in `tests/runtimes/` and end-to-end builds and packaging checks in `tests/integrations/`. Keep fixtures beside the tests that use them and put fixtures used by multiple suites in `tests/fixtures/`.

## Validate from the repository root

Use Node.js 24.18.1 or newer, pnpm 12.25.1 and Python 3.13. The browser tests build the documentation with MkDocs. Activate the Python environment in each new shell before running the tests or the docs server.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r apps/docs/requirements.txt
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps firefox webkit
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm docs:build
```

The integration suite uses Chrome stable, Playwright Firefox and WebKit, local HTTP listeners, and `tar` for the isolated package test. See [runtime checks](packages/runtime) for Bun and Deno. Run `node tests/integrations/npm-consumer.mjs` to install the public `latest` packages in a temporary project and exercise the Vite and esbuild tutorials. To test a release candidate, pack all eight packages into an empty directory and install those archives in the temporary project. This also exercises the browser package from the release archives.

```sh
pnpm --recursive --filter './packages/*' pack --pack-destination archives
node tests/integrations/npm-consumer.mjs archives
```

Use `pnpm format` to apply formatting. Add unit tests for each feature and real worker coverage for runtime behavior. Record host versions and seeds for concurrency failures. Do not infer thread safety from one successful run.

## Documentation and Pages

Run `pnpm docs:dev` for live reload at `http://127.0.0.1:4321/threadlyjs/`. To check the production site, run `pnpm docs:build` and then `pnpm docs:preview`. MkDocs renders the pages, Vite builds the interactive examples and Pagefind indexes both languages.

Keep English pages in `apps/docs/src/content/docs/` and Russian translations at matching paths under `ru/`. The language selector uses those paths to switch pages. Update both editions together and keep Markdown links relative to the rendered directory.

Use fenced `mermaid` blocks for architecture diagrams. Give each diagram a localized `accTitle` and `accDescr`, and explain its behavior in the surrounding prose so the page also works without client-side rendering.

1. In GitHub **Settings → Pages**, choose **GitHub Actions** as the source. Permit the Pages workflow and deployment to the `github-pages` environment.
2. The deployment workflow uses the URL returned by `actions/configure-pages`. The inferred project address is `https://yaroslavlky.github.io/threadlyjs/`. This is a target address, with no deployment implied.
3. For a custom domain, configure DNS and the Pages domain first. The workflow reads the new URL automatically. An optional repository variable `DOCS_URL` overrides the full URL including any subpath. For a local root-path build use `DOCS_URL=https://docs.example.org/ pnpm docs:build` and the same environment for preview. `GITHUB_REPOSITORY` defaults locally to the checkout's original GitHub owner and repository.
4. Pushes to `main` touching the docs or relevant build inputs and manual dispatches trigger the workflow. Verify navigation, search results, fonts, favicon and canonical links after a permitted deployment.

## Releases

The eight public `@threadlyjs` packages share one version. The workspace root and docs stay private. Use `latest` for regular releases and `next` for prereleases.

1. Run `pnpm changeset` for a user-facing change and commit the changeset with the code.
2. Run `pnpm changeset version` in the appropriate release mode. Review the versions, changelogs and `.changeset/pre`, then merge the release commit into `main`.
3. Merging a version bump into `main` starts [Release](https://github.com/yaroslavlky/threadlyjs/actions/workflows/release.yml) automatically. The workflow checks the shared version when the core manifest or release workflow changes. An existing `v<version>` tag skips publication. Leave tag creation to the workflow.
4. Release runs CI on the exact commit and publishes the eight tested archives through npm Trusted Publishing. It checks every name, version and dist-tag before uploading. Stable versions use `latest`. Alpha, beta and rc versions use `next`.
5. After npm succeeds, a separate job creates the tag and [GitHub Release](https://github.com/yaroslavlky/threadlyjs/releases) at that commit with generated notes. Prereleases are marked as such and leave the latest stable release in place.

For a dry run, dispatch **Release** on `main` with the default `verify` option. To recover from a partial upload, rerun the failed jobs on the original commit. The npm step verifies the integrity of any previously published archives before continuing. Manual `latest` and `next` runs require a matching version and an unused tag.

When leaving prerelease mode, run `pnpm changeset pre exit`, review the accumulated changesets and run `pnpm changeset version`. Set `publishConfig.tag` to `latest` in all eight manifests in that release change. Review the changelogs, update the install instructions and run the verification workflow before publishing. Keep prerelease manifests on `next`.

### Before merging a release with a new package

The npm scope owner must register the package and configure [Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) before the release workflow runs. The workflow checks that every package is visible in the public registry before uploading the first archive. Visibility alone does not confirm publishing permissions.

1. Register the name on npm using a separate prerelease version under `next`. Reserve the target release version for the workflow. Publishing that version manually, even under a different tag, can prevent the workflow from publishing the verified archive.
2. Grant the GitHub repository `yaroslavlky/threadlyjs` permission to publish from `release.yml`. For the browser package, an authenticated maintainer can run `npm trust github @threadlyjs/browser --repo yaroslavlky/threadlyjs --file release.yml --allow-publish`.
3. Check `npm view @threadlyjs/browser versions` and `npm trust list @threadlyjs/browser` before merging. Schedule the first automated publish within npm's 48-hour validation window for a new trust configuration.
