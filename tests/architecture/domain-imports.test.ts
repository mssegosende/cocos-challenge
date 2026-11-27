import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const DOMAIN_DIRECTORY = path.resolve(__dirname, '..', '..', 'src', 'domain');
// An allow-list, not a deny-list: anything new the domain imports fails until it's added here on purpose.
const ALLOWED_PACKAGES = new Set(['decimal.js']);

function listDomainFiles(): string[] {
  return readdirSync(DOMAIN_DIRECTORY, { recursive: true, encoding: 'utf8' })
    .filter((relativePath) => relativePath.endsWith('.ts'))
    .map((relativePath) => path.join(DOMAIN_DIRECTORY, relativePath));
}

// preProcessFile also lists `import type` and require(): a type from infrastructure is a dependency too.
function importsOf(file: string): string[] {
  return ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles.map((imported) => imported.fileName);
}

function isAllowed(file: string, specifier: string): boolean {
  if (specifier.startsWith('node:') || ALLOWED_PACKAGES.has(specifier)) {
    return true;
  }
  if (specifier.startsWith('.')) {
    return path.resolve(path.dirname(file), specifier).startsWith(DOMAIN_DIRECTORY + path.sep);
  }
  return false;
}

describe('architecture: the domain imports only itself, decimal.js and Node built-ins', () => {
  const domainFiles = listDomainFiles();

  // Without files, every case below would pass without checking anything.
  it('finds the domain files', () => {
    expect(domainFiles).not.toHaveLength(0);
  });

  it.each(domainFiles.map((file) => [path.relative(DOMAIN_DIRECTORY, file), file]))('%s', (_name, file) => {
    const outsideImports = importsOf(file).filter((specifier) => !isAllowed(file, specifier));

    expect(outsideImports).toEqual([]);
  });
});
