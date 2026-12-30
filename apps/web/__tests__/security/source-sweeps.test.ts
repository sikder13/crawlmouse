/**
 * Runs two guards that read the source tree with the sweep tests (S-699).
 *
 * They import none of the files they check, so choosing tests by what a change is imported by does not
 * choose them. The tests in this folder are the ones `scripts/fast-tests.mjs` lists for every push
 * (`SECURITY_DIR`), so importing the guards here puts them in that list.
 */
import '../crawled-text-cut-guard.test';
import '../../lib/analytics-registry.test';
