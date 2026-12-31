# Character Forge pre-publication audit

Reviewed 31 December 2026 against main at `83e5c848` and licensing PR #194 at
`7aed6b5f`. This is a snapshot of the private repository before the audit PR.
No visibility, access, history or repository settings were changed.

**Recommendation — keep the repository private until the owner reviews the
remaining publication decisions below.** No live credential was confirmed in
the inspected content. Pattern matching and OCR can miss sensitive information.
This review did not test credentials, establish asset ownership or assess
application exploitability.

## Decisions before publication

1. **Approve the public record.** Commit metadata includes personal names and
   an email address. PR #194 also publishes the owner's contact address.
   Review the identity history, automated contributions, archived branches,
   screenshots, external links and private development discussions for material
   you would prefer to keep private. A clean default branch alone does not
   address old copies.
2. **Resolve the log coverage gap.** Review any additional retained runs and
   attachments in the GitHub UI. If private development history must stay
   private, consider a new repository from a reviewed snapshot. Changing
   visibility exposes [Actions history and logs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility).
3. **Review dependencies before inviting users to open images.** Plan a
   tested Pillow upgrade, review remaining advisories and refresh the
   frontend lockfile. Repeat the checks below on the actual release commit.
4. **Confirm rights and choose the licensing terms.** Check prior submissions,
   model instructions, example content and screenshot permissions. Confirm
   licensing and contribution instructions are present on the default branch
   before accepting external changes.
5. **Prepare GitHub controls.** Review Actions secrets and environments in
   Settings. Require review of outside workflows, restrict workflow changes,
   protect main and enable available security alerts. Check the settings again
   after a visibility change because some controls depend on plan and visibility.

## Evidence and limits

### Git and repository content

- Fetched 29 remote branches, 121 pull request heads and five available
  synthetic merge refs. No release or tag was listed. Gitleaks 8.30.1 scanned
  Git history and a separate extraction covering 938 commit objects and
  3,487 file blobs. Binary files were checked using printable strings and
  image OCR. No rule matches were reported in these scans.
- Reviewed historical filenames, deleted files, commit messages, author and
  co-author identities, environment examples, local paths and generated files.
  Historical SQLite sidecars contained schema and demo settings. Archived
  logs included local paths. No provider credentials were identified in them.
  The new Git and Docker exclusions reduce future accidental inclusion.
  They do not remove historical files.
- The main history has two human author labels sharing an email and one
  automation author label. Author labels and automated co-author trailers
  cannot prove rights. Reviewed the ten developer sample profiles, their
  starter cards, built-in presets and the prompt assembly files. No bundled character images or
  model weights were identified on main. Confirm provenance separately,
  including any third-party inputs used to create example material.

### GitHub discussions and images

- Checked 183 available issue and PR records (including 121 PRs), 93 issue
  comments, 161 inline review comments and 129 reviews. No commit comments
  were returned. Scanned text and inspected external link destinations.
  Some comments link to external coding sessions. Confirm what readers can
  access before publication. Linked sessions were outside the review.
- Extracted text from 173 authenticated GitHub attachments, 141 externally
  hosted images accessible without sign-in and eight historical PNGs.
  Reviewed low-text thumbnails and credential-related matches. The latter
  showed configuration status or labels. OCR does not establish whether faces,
  character artwork, names or other visual details are suitable for publication.
  External images can remain accessible independently of GitHub visibility.
- Wiki, Pages and Discussions were disabled. This review covered API-visible
  content, not deleted discussions, every edit revision, local stashes,
  unrelated hosting accounts or all historical copies held by others.

### Actions and access

- Of 958 runs inventoried, 844 returned nonempty logs, 13 returned no
  usable text and 101 had unavailable downloads. Five of 69 requests for
  earlier attempts returned additional text. Also scanned the subsequent
  licensing run. Three Gitleaks matches were model identifiers. Sampled
  signed URL parameters were masked. No retained Actions artifacts were
  listed. Six dependency caches were listed but their contents were not read.
- The current workflow uses hosted runners and read-only contents access.
  No self-hosted runners were listed. The default token was read-only with
  PR approval disabled. All actions were allowed, main was unprotected and
  actions used version tags. Consider [pinning actions to reviewed commit
  IDs](https://docs.github.com/en/actions/reference/security/secure-use).
  Check untrusted changes in an isolated clone as described in
  [SECURITY.md](../SECURITY.md).
- Secret scanning and Dependabot alerts were disabled. Two environments were
  listed. The API denied access to the repository secret inventory and
  rulesets. Fork approval settings were unavailable while private. No
  secret values were requested from repository settings.

### Dependency and distribution review

- Audited 35 registry versions from `uv.lock` with pip-audit 2.10.1 using
  exact pins and no dependency resolution. Pillow 12.3.0 produced 43 advisory
  records. Of these, 42 listed 13.0.0 as a fix. The remaining
  [ImageMath advisory](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9)
  also covered 13.0.0. No direct ImageMath use was found. The application
  does decode uploaded and provider images. The current constraint excludes
  Pillow 13, so review [breaking changes](https://pillow.readthedocs.io/en/stable/releasenotes/13.0.0.html)
  and test upload, generation, framing and export before changing that bound.
- `npm audit` reported one moderate transitive development package,
  minimatch, with three advisories and a fix available. Review a lockfile
  update and rerun checks. Advisory counts describe package matches, not
  confirmed reachable flaws.
- Inspected Python release license metadata and 298 frontend lockfile
  package entries. Runtime frontend entries declared MIT, ISC or Apache-2.0.
  The Python set includes certifi under MPL-2.0. Keep upstream license and
  attribution notices and review source availability obligations before
  distributing built applications or containers. This was a metadata review,
  excluding container OS packages, downloaded models and user workflows.

## Repeat at the publication boundary

Fetch current branches, tags and PR refs into an isolated repository. Repeat
the redacted history and file scans, review new or edited GitHub content,
and check new workflow runs and artifacts. Run `npm audit` under `frontend/`
and audit exact registry pins from the updated Python lockfile. Record the
reviewed commit IDs and unresolved exceptions privately. Keep scan reports,
logs and credentials out of Git. If a secret is confirmed, [rotate it
first](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
and assess all remaining copies before publishing.
