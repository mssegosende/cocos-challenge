import { isValidCommitMessage } from '../../scripts/check-commit-message';

describe('commit-msg hook', () => {
  it.each([
    ['a numbered summary', '11: Add lint, format, coverage and architecture gates'],
    ['a numbered summary with details', '11: Add quality gates\n\n* Format the codebase with Prettier\n'],
    ['the message of git merge --no-ff', "Merge branch 'chore/quality-gates'"],
  ])('accepts %s', (_case, message) => {
    expect(isValidCommitMessage(message)).toBe(true);
  });

  it.each([
    ['a Conventional Commits type', 'feat: add quality gates'],
    ['a single digit', '1: Add quality gates'],
    ['no colon', '11 Add quality gates'],
    ['no space after the colon', '11:Add quality gates'],
    ['no summary', '11: '],
    ['an empty message', ''],
    ['the number only on a later line', 'Add quality gates\n\n11: details'],
  ])('rejects %s', (_case, message) => {
    expect(isValidCommitMessage(message)).toBe(false);
  });
});
