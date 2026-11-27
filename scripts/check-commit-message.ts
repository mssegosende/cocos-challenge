import { readFileSync } from 'node:fs';

// Commits follow the plan's numbering. git merge --no-ff runs this hook too, with "Merge branch '…'".
const VALID_FIRST_LINE = /^(\d{2}: \S|Merge branch ')/;

export function isValidCommitMessage(message: string): boolean {
  const [firstLine] = message.split(/\r?\n/);
  return VALID_FIRST_LINE.test(firstLine);
}

if (require.main === module) {
  const message = readFileSync(process.argv[2], 'utf8');
  if (!isValidCommitMessage(message)) {
    console.error('The commit message must start with "NN: " and a summary, for example "11: Add quality gates".');
    process.exit(1);
  }
}
