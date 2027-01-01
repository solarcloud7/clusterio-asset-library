# Release Clusterio Asset Library

Use [Publish Clusterio Asset Library](../.github/workflows/publish.yml) on `main`. Three workspace packages publish publicly in lockstep (`asset-library` -> `service` -> `plugin`): `@solarcloud7/clusterio-asset-library`, `@solarcloud7/factorio-asset-service`, and `@solarcloud7/clusterio-asset-library-plugin`. The workspace root and `packages/capture` stay private.

After checks pass, the current `main` push publishes `0.0.1-canary.<N>` under npm `@canary` without a Git tag or GitHub Release. The build number is the larger of the workflow run number and one more than the highest published canary number, including older version lines. A push to a tag never starts this workflow.

Manual runs share one queue from version planning through approval, soak and release. Finish or cancel an abandoned manual run before starting another promotion. Canaries publish in a separate queue and can proceed during the soak. Standalone CI and the checks called by the publish workflow run independently.

**First promotion after the canary migration.** Choose `minor` for `0.11.0-beta.1` or a later version. The old `0.10.2-canary.*` builds sort above `0.10.2-beta.*` and can satisfy a beta caret range on that base. Planning rejects a base already used for a published canary. Normal patch bumps resume after the first stable promotion.

> [!NOTE]
> `@beta` -> `@latest` promotion remains paused until visual sign-off for Greenfield v2 completes. Continuous `@canary` builds on `main` remain active.

## Before the first promotion

1. Protect changes to release workflows on `main`. Protect release tags against updates and deletion, and allow the GitHub release jobs to create tags.
2. Create the GitHub environments `approve-beta` and `approve-production`. Configure required reviewers on each and restrict deployments to the `main` branch. Verify both gates before dispatching. An environment name by itself does not require a review.
3. In the GitHub environment `npm-publish`, select the **Branch** rule for `main` and remove the old `v*` tag rule. This is a GitHub setting. Keep the existing npm Trusted Publisher unchanged.
4. Configure [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions on all three npm packages (`@solarcloud7/clusterio-asset-library`, `@solarcloud7/factorio-asset-service`, and `@solarcloud7/clusterio-asset-library-plugin`). Use owner `solarcloud7`, repository `clusterio-asset-library`, workflow file `publish.yml` and environment `npm-publish`. Enable direct `npm publish`. Leave separate dist-tag management disabled. No stored npm credential is needed. For a one-time npm bootstrap of a brand-new package before enabling Trusted Publishing, prefer publishing a low stable placeholder (`0.0.0`) so `latest` starts on the stable channel. The workflow requests provenance so a consumer can trace each npm archive to the source and GitHub run.

## Verify a candidate

From a clean checkout with Node 24 and pnpm, run `pnpm install --frozen-lockfile` and `pnpm run release:prepare`. The package job writes the tested archive and manifest to `dist/asset-library/`. To check a local repack, use a fresh output folder for each version.

```sh
node ci/promote.mjs repack v0.11.0-beta.1 dist/asset-library dist/check-beta
node ci/promote.mjs repack v0.11.0 dist/asset-library dist/check-production
```

## Promote a release

1. Confirm the reviewed commit on `main`. In Actions, run **Publish Clusterio Asset Library** from `main` and choose `patch`, `minor`, or `major` (or supply an optional explicit stable `version` override). The workflow runs [CI](../.github/workflows/ci.yml) once, retains the package artifact for 30 days, resolves the next stable version from npm and Git tags, and selects the next unused beta number.
2. Review the commit, checks and version before approving **approve-beta**. The npm job verifies all three downloaded candidate tarballs against their manifest, updates the top-level `package.json` version and internal lockstep dependencies (the federated web bundle keeps its build-time version), validates all three archives and publishes with provenance under `beta` in order (`asset-library` -> `service` -> `plugin`). A separate job verifies npm and attaches all three archives to a GitHub prerelease.
3. Install that exact beta on a development or staging cluster. Verify the affected consumer workflows and record the result. If the candidate needs changes, reject the pending promotion and start a new run after review.
4. After the soak, approve **approve-production** on the same run. Production downloads the same CI artifact by ID, sets the stable version and publishes under `latest`. The GitHub release job attaches the verified stable tarball. The npm jobs alone receive OIDC permission. The GitHub release jobs alone can write repository contents.

## Recover an interrupted run

For a canary, check the commit first. If `main` has advanced, the older run refuses to publish. Follow the newer push instead. For a stale promotion plan or a beta version claimed by another run, investigate the conflicting version, then start a new dispatch so planning reads the registry and tags again. Retrying a failed publish job would reuse the old plan.

For a current candidate, open the original run and choose **Re-run failed jobs**. The npm job polls public metadata for up to eight minutes after submission. A matching promotion version, channel and checksums allow it to resume without a second upload. A canary retry can select a higher build number if the prior upload is already visible.

If only the GitHub job failed, retry that job while the retained archive is available. It resumes a matching draft and checks the attachment size and digest. If the candidate expires before production, start a new candidate and repeat beta verification and approval. Never move a release tag or replace a published version with different bytes.
