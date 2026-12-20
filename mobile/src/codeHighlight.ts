export type SyntaxTokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'type'
  | 'number'
  | 'function'
  | 'property'
  | 'diffAdd'
  | 'diffDel'
  | 'diffHunk';

export type SyntaxToken = {
  kind: SyntaxTokenKind;
  value: string;
};

export const SYNTAX_DARK_COLORS: Record<SyntaxTokenKind, string> = {
  plain: '#eef2f7',
  comment: '#8b949e',
  string: '#a5d6ff',
  keyword: '#d2a8ff',
  type: '#ffa657',
  number: '#79c0ff',
  function: '#7ee787',
  property: '#56d4dd',
  diffAdd: '#7ee787',
  diffDel: '#ff7b72',
  diffHunk: '#79c0ff',
};

const KEYWORDS_BY_FAMILY: Record<string, Set<string>> = {
  js: new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
    'case', 'break', 'continue', 'default', 'try', 'catch', 'finally', 'throw', 'new', 'class',
    'extends', 'implements', 'interface', 'type', 'enum', 'import', 'export', 'from', 'as',
    'async', 'await', 'typeof', 'instanceof', 'in', 'of', 'void', 'true', 'false', 'null',
    'undefined', 'this', 'super', 'readonly', 'private', 'public', 'protected', 'static',
  ]),
  py: new Set([
    'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'pass',
    'try', 'except', 'finally', 'raise', 'with', 'as', 'import', 'from', 'lambda', 'yield',
    'async', 'await', 'and', 'or', 'not', 'in', 'is', 'True', 'False', 'None', 'self', 'global',
  ]),
  swift: new Set([
    'func', 'let', 'var', 'class', 'struct', 'enum', 'protocol', 'extension', 'import', 'return',
    'if', 'else', 'guard', 'switch', 'case', 'default', 'for', 'in', 'while', 'repeat', 'break',
    'continue', 'do', 'try', 'catch', 'throw', 'throws', 'async', 'await', 'public', 'private',
    'fileprivate', 'internal', 'final', 'static', 'override', 'init', 'deinit', 'self', 'Self',
    'super', 'true', 'false', 'nil', 'weak', 'unowned', 'defer', 'where', 'actor',
  ]),
  go: new Set([
    'package', 'import', 'func', 'return', 'var', 'const', 'type', 'struct', 'interface', 'map',
    'chan', 'go', 'defer', 'select', 'if', 'else', 'for', 'range', 'switch', 'case', 'default',
    'break', 'continue', 'true', 'false', 'nil', 'make', 'len', 'cap', 'append', 'error',
  ]),
  rust: new Set([
    'fn', 'let', 'mut', 'const', 'pub', 'struct', 'enum', 'impl', 'trait', 'type', 'use', 'mod',
    'crate', 'match', 'if', 'else', 'for', 'in', 'while', 'loop', 'break', 'continue', 'return',
    'async', 'await', 'where', 'self', 'Self', 'true', 'false', 'Some', 'None', 'Ok', 'Err',
  ]),
  shell: new Set([
    'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'case', 'esac',
    'function', 'return', 'export', 'local', 'readonly', 'exit', 'true', 'false', 'set', 'echo',
    'param', 'foreach', 'try', 'catch', 'finally',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE',
    'TABLE', 'VIRTUAL', 'INDEX', 'DROP', 'ALTER', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'AS',
    'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'ORDER', 'BY', 'GROUP', 'LIMIT', 'DESC', 'ASC',
    'DISTINCT', 'COUNT', 'PRIMARY', 'KEY', 'IF', 'EXISTS', 'BEGIN', 'COMMIT', 'ROLLBACK',
    'MATCH', 'USING', 'CONFLICT', 'PRAGMA',
  ]),
};

function resolveFamily(rawLang: string): string {
  const l = String(rawLang || '').trim().toLowerCase();
  if (!l) return 'js';
  if (['diff', 'patch'].includes(l)) return 'diff';
  if (['json', 'jsonc', 'json5'].includes(l)) return 'json';
  if (['yaml', 'yml', 'toml'].includes(l)) return 'yaml';
  if (['py', 'python'].includes(l)) return 'py';
  if (['swift'].includes(l)) return 'swift';
  if (['go', 'golang'].includes(l)) return 'go';
  if (['rs', 'rust'].includes(l)) return 'rust';
  if (['sh', 'bash', 'zsh', 'shell', 'ps1', 'powershell', 'pwsh', 'cmd'].includes(l)) return 'shell';
  if (['sql', 'sqlite', 'postgres', 'mysql'].includes(l)) return 'sql';
  return 'js';
}

function pushToken(out: SyntaxToken[], kind: SyntaxTokenKind, value: string): void {
  if (!value) return;
  const last = out[out.length - 1];
  if (last && last.kind === kind) {
    last.value += value;
  } else {
    out.push({ kind, value });
  }
}

export function highlightCodeLine(line: string, rawLang: string): SyntaxToken[] {
  if (!line) return [{ kind: 'plain', value: '' }];
  const family = resolveFamily(rawLang);

  if (family === 'diff') {
    if (line.startsWith('@@')) return [{ kind: 'diffHunk', value: line }];
    if (line.startsWith('+++') || line.startsWith('---')) return [{ kind: 'comment', value: line }];
    if (line.startsWith('+')) return [{ kind: 'diffAdd', value: line }];
    if (line.startsWith('-')) return [{ kind: 'diffDel', value: line }];
    return [{ kind: 'plain', value: line }];
  }

  const keywords = KEYWORDS_BY_FAMILY[family] || KEYWORDS_BY_FAMILY.js;
  const supportsHashComment = family === 'py' || family === 'shell' || family === 'yaml';
  const supportsSlashComment = family !== 'py' && family !== 'yaml' && family !== 'sql';
  const supportsDashComment = family === 'sql';

  const out: SyntaxToken[] = [];
  let i = 0;
  const n = line.length;

  while (i < n) {
    const ch = line[i];
    const next = line[i + 1] || '';

    // Line comments
    if (
      (supportsSlashComment && ch === '/' && next === '/') ||
      (supportsDashComment && ch === '-' && next === '-') ||
      (supportsHashComment && ch === '#')
    ) {
      pushToken(out, 'comment', line.slice(i));
      break;
    }

    // Inline block comments /* ... */
    if (supportsSlashComment && ch === '/' && next === '*') {
      const end = line.indexOf('*/', i + 2);
      const sliceEnd = end >= 0 ? end + 2 : n;
      pushToken(out, 'comment', line.slice(i, sliceEnd));
      i = sliceEnd;
      continue;
    }

    // Quoted strings (single, double, backtick)
    if (ch === '"' || ch === '\'' || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < n) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      const literal = line.slice(i, j);
      // JSON / JS object keys before ":"
      let look = j;
      while (look < n && line[look] === ' ') look += 1;
      const isJsonKey = (family === 'json' || family === 'yaml') && line[look] === ':';
      pushToken(out, isJsonKey ? 'property' : 'string', literal);
      i = j;
      continue;
    }

    // Numbers (int, float, hex)
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-FxX._]/.test(line[j])) j += 1;
      pushToken(out, 'number', line.slice(i, j));
      i = j;
      continue;
    }

    // Decorators / Swift attributes / shell variables
    if ((ch === '@' || ch === '$') && /[a-zA-Z_]/.test(next)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_]/.test(line[j])) j += 1;
      pushToken(out, ch === '@' ? 'type' : 'property', line.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers, keywords, types, functions, YAML keys
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_-]/.test(line[j]) && (family === 'yaml' || line[j] !== '-')) {
        j += 1;
      }
      const word = line.slice(i, j);
      const isSqlKw = family === 'sql' && keywords.has(word.toUpperCase());
      if (keywords.has(word) || isSqlKw) {
        pushToken(out, 'keyword', word);
      } else if (family === 'yaml' && line[j] === ':') {
        pushToken(out, 'property', word);
      } else if (line[j] === '(') {
        pushToken(out, 'function', word);
      } else if (/^[A-Z][a-zA-Z0-9_]*$/.test(word) && word.length > 1) {
        pushToken(out, 'type', word);
      } else {
        pushToken(out, 'plain', word);
      }
      i = j;
      continue;
    }

    pushToken(out, 'plain', ch);
    i += 1;
  }

  return out;
}

export function highlightCodeBlock(code: string, rawLang: string, maxChars = 12000): SyntaxToken[][] | null {
  const source = String(code || '');
  if (!source || source.length > maxChars) return null;
  return source.split('\n').map(line => highlightCodeLine(line, rawLang));
}
