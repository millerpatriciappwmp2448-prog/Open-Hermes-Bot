/**
 * Lightweight, zero-dependency LaTeX math formatter for React Native.
 * Turns inline ($...$, \(...\)) and display ($$...$$, \[...\]) expressions
 * into crisp Unicode math with optional structured top-level fractions.
 */

const SYMBOLS: Record<string, string> = {
  // Greek lowercase
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ',
  varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'φ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  // Greek uppercase
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  // Relations & operators
  times: '×', div: '÷', pm: '±', mp: '∓', cdot: '·', ast: '∗', star: '⋆',
  circ: '∘', bullet: '•', oplus: '⊕', otimes: '⊗',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
  equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫',
  // Calculus & big operators
  infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', coprod: '∐',
  int: '∫', iint: '∬', iiint: '∭', oint: '∮',
  // Logic & sets
  forall: '∀', exists: '∃', nexists: '∄', neg: '¬', lnot: '¬', land: '∧', lor: '∨',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇',
  cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅',
  // Arrows
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦',
  uparrow: '↑', downarrow: '↓',
  // Misc
  ldots: '…', cdots: '⋯', dots: '…', vdots: '⋮', ddots: '⋱',
  angle: '∠', perp: '⊥', parallel: '∥', degree: '°', prime: '′',
  hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', therefore: '∴', because: '∵',
};

const BLACKBOARD: Record<string, string> = {
  R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', E: '𝔼', F: '𝔽', H: 'ℍ',
};

const SUPERSCRIPTS: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', f: 'ᶠ', g: 'ᵍ', h: 'ʰ', i: 'ⁱ', j: 'ʲ',
  k: 'ᵏ', l: 'ˡ', m: 'ᵐ', n: 'ⁿ', o: 'ᵒ', p: 'ᵖ', r: 'ʳ', s: 'ˢ', t: 'ᵗ', u: 'ᵘ',
  v: 'ᵛ', w: 'ʷ', x: 'ˣ', y: 'ʸ', z: 'ᶻ', T: 'ᵀ', '*': '⁎',
};

const SUBSCRIPTS: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ',
  p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ',
};

const TEXT_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'limsup', 'liminf',
  'max', 'min', 'sup', 'inf', 'arg', 'det', 'dim', 'gcd', 'lcm', 'ker', 'Pr', 'mod',
]);

function readGroup(input: string, start: number): { content: string; end: number } | null {
  let idx = start;
  while (idx < input.length && input[idx] === ' ') idx += 1;
  if (idx >= input.length) return null;
  if (input[idx] !== '{') {
    if (input[idx] === '\\') {
      const m = input.slice(idx).match(/^\\[a-zA-Z]+/);
      if (m) return { content: m[0], end: idx + m[0].length };
    }
    return { content: input[idx], end: idx + 1 };
  }
  let depth = 0;
  for (let i = idx; i < input.length; i += 1) {
    if (input[i] === '{' && input[i - 1] !== '\\') depth += 1;
    else if (input[i] === '}' && input[i - 1] !== '\\') {
      depth -= 1;
      if (depth === 0) return { content: input.slice(idx + 1, i), end: i + 1 };
    }
  }
  return { content: input.slice(idx + 1), end: input.length };
}

function toMappedScript(value: string, table: Record<string, string>, fallbackPrefix: string): string {
  const clean = value.trim();
  if (!clean) return '';
  let out = '';
  for (const ch of clean) {
    if (ch === ' ') continue;
    const mapped = table[ch];
    if (!mapped) return `${fallbackPrefix}(${clean})`;
    out += mapped;
  }
  return out;
}

export function renderLatexToUnicode(rawTex: string): string {
  let src = (rawTex || '').trim();
  if (!src) return '';

  // Remove display sizing & spacing macros
  src = src
    .replace(/\\(?:left|right|big|Big|bigg|Bigg)\b/g, '')
    .replace(/\\[,;:!]\s*/g, ' ')
    .replace(/\\q?quad\b/g, '  ')
    .replace(/\\\\/g, '\n')
    .replace(/\\(?:begin|end)\{(?:aligned|align\*?|gather\*?|equation\*?|cases|pmatrix|bmatrix|matrix)\}/g, '');

  // Recursively expand \frac, \dfrac, \tfrac, \sqrt, \text, \mathrm, \mathbb, \mathbf
  let result = '';
  let i = 0;
  while (i < src.length) {
    if (src[i] === '\\') {
      const cmdMatch = src.slice(i + 1).match(/^([a-zA-Z]+)/);
      if (!cmdMatch) {
        // Escaped punctuation like \{, \}, \%, \_
        if (i + 1 < src.length) {
          result += src[i + 1];
          i += 2;
        } else {
          i += 1;
        }
        continue;
      }
      const cmd = cmdMatch[1];
      const afterCmd = i + 1 + cmd.length;

      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const num = readGroup(src, afterCmd);
        const den = num ? readGroup(src, num.end) : null;
        if (num && den) {
          const a = renderLatexToUnicode(num.content);
          const b = renderLatexToUnicode(den.content);
          const wrapA = /[+\-\s]/.test(a) ? `(${a})` : a;
          const wrapB = /[+\-\s]/.test(b) ? `(${b})` : b;
          result += `${wrapA}/${wrapB}`;
          i = den.end;
          continue;
        }
      }

      if (cmd === 'sqrt') {
        let pos = afterCmd;
        let rootPrefix = '';
        if (src[pos] === '[') {
          const closeBracket = src.indexOf(']', pos + 1);
          if (closeBracket !== -1) {
            const idxText = renderLatexToUnicode(src.slice(pos + 1, closeBracket));
            rootPrefix = toMappedScript(idxText, SUPERSCRIPTS, '');
            pos = closeBracket + 1;
          }
        }
        const arg = readGroup(src, pos);
        if (arg) {
          const inner = renderLatexToUnicode(arg.content);
          result += `${rootPrefix}√(${inner})`;
          i = arg.end;
          continue;
        }
      }

      if (cmd === 'mathbb') {
        const arg = readGroup(src, afterCmd);
        if (arg) {
          result += [...arg.content.trim()].map(c => BLACKBOARD[c] ?? c).join('');
          i = arg.end;
          continue;
        }
      }

      if (['text', 'mathrm', 'mathbf', 'textbf', 'mathit', 'mathcal', 'operatorname', 'boldsymbol', 'hat', 'bar', 'vec', 'tilde', 'overline'].includes(cmd)) {
        const arg = readGroup(src, afterCmd);
        if (arg) {
          const inner = cmd === 'text' ? arg.content : renderLatexToUnicode(arg.content);
          if (cmd === 'vec') result += `${inner}⃗`;
          else if (cmd === 'hat') result += `${inner}̂`;
          else if (cmd === 'bar' || cmd === 'overline') result += `${inner}̄`;
          else if (cmd === 'tilde') result += `${inner}̃`;
          else result += inner;
          i = arg.end;
          continue;
        }
      }

      if (SYMBOLS[cmd]) {
        result += SYMBOLS[cmd];
        i = afterCmd;
        continue;
      }

      if (TEXT_FUNCTIONS.has(cmd)) {
        result += cmd;
        i = afterCmd;
        continue;
      }

      result += cmd;
      i = afterCmd;
      continue;
    }

    if (src[i] === '^' || src[i] === '_') {
      const op = src[i];
      const arg = readGroup(src, i + 1);
      if (arg) {
        const rendered = renderLatexToUnicode(arg.content);
        result += op === '^'
          ? toMappedScript(rendered, SUPERSCRIPTS, '^')
          : toMappedScript(rendered, SUBSCRIPTS, '_');
        i = arg.end;
        continue;
      }
    }

    if (src[i] === '{' || src[i] === '}') {
      i += 1;
      continue;
    }

    if (src[i] === '&') {
      result += ' ';
      i += 1;
      continue;
    }

    result += src[i];
    i += 1;
  }

  return result
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s*([=≠≤≥≈≡→⇒⇔])\s*/g, ' $1 ')
    .trim();
}

export type StructuredDisplayMath =
  | { kind: 'fraction'; prefix: string; numerator: string; denominator: string; suffix: string }
  | { kind: 'text'; value: string };

/**
 * Detects equations like `f(x) = \frac{a+b}{c}` so display math can render
 * a real vertical fraction bar with numerator over denominator.
 */
export function parseDisplayMathLayout(rawTex: string): StructuredDisplayMath {
  const src = (rawTex || '').trim();
  const fracMatch = src.match(/\\(?:d|t)?frac(?=\s*\{)/);
  if (fracMatch && fracMatch.index !== undefined) {
    const start = fracMatch.index;
    const afterCmd = start + fracMatch[0].length;
    const num = readGroup(src, afterCmd);
    const den = num ? readGroup(src, num.end) : null;
    if (num && den) {
      const rest = src.slice(den.end);
      // Only use stacked layout if there are no other \frac in prefix/suffix.
      if (!/\\(?:d|t)?frac/.test(src.slice(0, start)) && !/\\(?:d|t)?frac/.test(rest)) {
        return {
          kind: 'fraction',
          prefix: renderLatexToUnicode(src.slice(0, start)),
          numerator: renderLatexToUnicode(num.content),
          denominator: renderLatexToUnicode(den.content),
          suffix: renderLatexToUnicode(rest),
        };
      }
    }
  }
  return { kind: 'text', value: renderLatexToUnicode(src) };
}
