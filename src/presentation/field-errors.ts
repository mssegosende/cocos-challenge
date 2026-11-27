import type { z } from 'zod';

// Field names and messages only, never the values sent.
export function toFieldErrors(error: z.ZodError) {
  return error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ field: key, message: 'Unknown field' }));
    }
    return [{ field: issue.path.length === 0 ? 'body' : issue.path.join('.'), message: issue.message }];
  });
}
