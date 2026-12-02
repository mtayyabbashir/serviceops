# Enterprise integration — 2026-12-01

Draft PR #43, branch release/enterprise-integration. Main remains unchanged. Consolidated new module files and shared updates from PRs 26–42, MFA and overview from 23/24; original PRs preserved. Earlier customer PR 18 overlaps main (three representative files byte-identical); remaining parity review required.

First integrated CI (46545386890): fresh migration replay succeeded, 41 pgTAP files, 942 assertions, 940 passed. Two failures: missing invoker notification_unread in explicit inventory; audit TRUNCATE test returned FK error because workflow/webhook rows reference audit rows. Migration 20261201003115_integration_audit_retention_compatibility applied to staging, retains immutable deduplication IDs and removes only two parent audit FKs; audit protection and tenant FKs unchanged. Inventory corrected after inspecting function. Regenerated schema. First integrated build reported three TypeScript errors from missing marketing_campaign schema in merged templates; restored schema. Retest required. Format check failed 172 files. Read-only CI diagnostics prepare formatting patch and run lint/types/unit despite formatting failure; original gate remains failing until source is formatted. Security run 46545386786: gitleaks and dependency audit passed; CodeQL pending at last check. No deployment or main merge. Independent review, exact local generated types parity, browser/mobile journeys and provider activation remain release gates.

## Combined CI rerun 46546081802

Fresh migrations and all 942 pgTAP assertions across 41 files passed; TypeScript and the E2E build passed. Unit suite: 432/436, with three stale navigation expectations and missing portal audit labels. Quality lint identified render-time clock calls, unescaped JSX and internal anchors. CodeQL run 46546081975 found one reflected-XSS warning on campaign unsubscribe GET. This follow-up adds the missing audit labels, an explicit navigation extension contract (notifications and support are available to active members; no permissions changed), captures one request timestamp per page, fixes internal links and JSX, and encodes the validated UUID before HTML interpolation. Verification pending. Formatting patch and local generated-schema parity still need resolution. No merge or deployment.

## Release gate follow-up

Commit 362efc2: quality, database and security workflows passed; browser run 46549163386 completed with 177 passed, 22 failed and 13 skipped. Failures included campaign mutations attempted without MFA, exact accessible names for select inputs, outdated support and suspended-business route expectations, mobile modal pointer interception, and visual baseline drift. Follow-up changes preserve the MFA requirement, exercise actual MFA enrollment and denial in the local campaign test, label controls, update business routing expectations and isolate shared suspension fixtures. Mobile modal scrolling is bounded; visual assertions and thresholds remain unchanged. All changes require rerun. Independent review and live staging/production acceptance are still blocked; no main merge or deployment performed.

## 2026-12-02 final integration pass

Latest integrated run 46841940977: 192 passed, 9 failed, 13 skipped (previously 177 passed, 22 failed, 13 skipped); DB 942 assertions passed and security jobs passed. Hotfix run 46844483527: 368 unit and 922 database assertions passed; 169 browser passed, 4 failed, 13 skipped. Both failed MFA recovery tests used the obsolete Send reset link label; the hotfix lockout test matched the toast status as well. Incorporate the exact latest staging auth files from 8ba9d05, scope the status assertion, correct the MFA test selector, and move the invitation actions into the modal footer outside its scrollable body. Industry checklist navigation now selects the page action, not the hidden mobile menu. Add explicit navigation checks across enterprise modules.

Visual review of artifact 15587260211: old desktop/mobile goldens display Workspace foundation and static rollout placeholders; actual renders display the intended live overview, expanded menu and unread badge. Counts differed between projects because the suite mutates synthetic business data. Preserve original goldens and prototype; create separate integrated-overview candidates, hide only changing numeric values in screenshot capture, retain 1% visual threshold. Prototype shell comparison remains at 2% for unchanged header/topbar; expanded navigation is tested by the new visual baseline and browser tests. Candidates require human/agent inspection before committing, never automatic approval. No staging alias or production changes.

### Visual acceptance and verification follow-up

Product owner approved the dashboard appearance and new visual reference direction in conversation on 2026-12-02. Preserve the original foundation images and 1% regression threshold. A TypeScript check caught an unsupported Playwright screenshot assertion option; use the supported stylePath for assertions and capture the same CSS in the fresh screenshot. A temporary PR-only diagnostic captures local synthetic screenshots before the mandatory full browser run. It cannot pass the release gate or automatically update the committed reference. Inspect actual candidates, commit exact verified images, remove the diagnostic, and rerun all checks.

## Phase 2 hardening

See [release hardening](RELEASE_HARDENING.md) on the stacked hardening branch. Keep Phase 1 CI running on its original head; integrate only verified changes after Phase 1 visual acceptance. No hosted database or staging deployment changes.

### Browser verification follow-up

The #45 browser log identified a keyboard-inaccessible scrolling customer profile and pointer interception in four invitation tests and one module-navigation test on mobile. The modal's scroll region now has a keyboard tab stop, and long mobile breadcrumbs can shrink while the menu and account controls keep their width. Full-suite verification is required to establish whether the layout change resolves all pointer failures.

The approved integrated dashboard images were recovered from the #43 job log after the artifact download returned HTTP 403. Their Git blob hashes match the hashes emitted by the capture job. The original foundation references and the integrated 1% threshold remain in place. Temporary candidate capture and formatter diagnostics were removed from CI.
