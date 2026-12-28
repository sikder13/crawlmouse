/**
 * The version of the rule behind each fix type (issue #627). A fix's originals are frozen under one
 * version, and a re-check is compared with them only under the same one: a rule that changed what it
 * finds cannot say that the pages the old rule failed are repaired. Raise a type's number when its
 * detector starts finding, or stops finding, pages it judged the other way before.
 *
 * This is not `checks.grade_version`, which says how a check was graded.
 */
import type { FixType } from '@crawlmouse/types/v2';

export const RULE_VERSIONS: Readonly<Record<FixType, number>> = {
  robots_txt_blocks_crawler: 1,
  edge_rule_blocks_crawler: 1,
  client_rendered_template: 2,
  orphan_pages: 1,
  quotable_opening: 1,
  generic_anchor_text: 1,
  deep_pages: 1,
  specs_as_images: 1,
  missing_author_date: 1,
  js_only_navigation: 2,
  redirect_chain: 1,
  duplicate_pagination: 1,
  canonical_mismatch: 2,
  hreflang_gap: 1,
  missing_schema_description: 1,
  no_question_headings: 1,
};
