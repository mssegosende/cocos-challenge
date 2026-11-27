// Error messages can include the database host: logs show only the code.
export function getErrorCode(error: unknown): string {
  if (error instanceof Error && 'code' in error) {
    return String(error.code);
  }
  return 'UNKNOWN';
}
