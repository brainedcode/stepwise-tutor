import 'katex/dist/katex.min.css';
import { InlineMath, BlockMath } from 'react-katex';

interface Props {
  text: string;
  className?: string;
}

/**
 * Wraps raw LaTeX (e.g. \frac{}{}, \sqrt[N]{}, \times) that appears without $ delimiters
 * so that splitMath/KaTeX can render it. Supports grade 1–12 and Olympiad-level math.
 *
 * Key design: skip existing $...$ and $$...$$ blocks entirely — only process the raw
 * text segments between them. This prevents double-wrapping like $$\sqrt...$ which
 * confuses the alternating text/math split logic and causes KaTeX parse errors.
 */
function preprocessRawLatex(input: string): string {
  // Normalize first: API/JSON often sends \\ for \, and sometimes \$ for $
  const s = input.replace(/\\\\/g, '\\').replace(/\\\$/g, '$');
  const out: string[] = [];
  let i = 0;

  while (i < s.length) {
    // Skip existing $$...$$ block math — pass through unchanged
    if (s[i] === '$' && i + 1 < s.length && s[i + 1] === '$') {
      const end = s.indexOf('$$', i + 2);
      if (end !== -1) {
        out.push(s.slice(i, end + 2));
        i = end + 2;
        continue;
      }
    }
    // Skip existing $...$ inline math — pass through unchanged
    if (s[i] === '$') {
      let j = i + 1;
      while (j < s.length && s[j] !== '$' && s[j] !== '\n') j++;
      if (j < s.length && s[j] === '$') {
        out.push(s.slice(i, j + 1));
        i = j + 1;
        continue;
      }
      // Unmatched $ — emit as literal and move on
      out.push('$');
      i++;
      continue;
    }

    // Process a raw-text segment up to the next $ (or end of string)
    let seg = '';
    while (i < s.length && s[i] !== '$') {
      // \frac{numerator}{denominator} — match with balanced braces
      if (s.slice(i).startsWith('\\frac{')) {
        const start = i;
        i += 6; // \frac{
        let depth = 1;
        while (i < s.length && depth > 0) {
          if (s[i] === '{') depth++;
          else if (s[i] === '}') depth--;
          i++;
        }
        if (i < s.length && s[i] === '{') {
          depth = 1;
          i++;
          while (i < s.length && depth > 0) {
            if (s[i] === '{') depth++;
            else if (s[i] === '}') depth--;
            i++;
          }
        }
        seg += '$' + s.slice(start, i) + '$';
        continue;
      }
      // \sqrt[optional]{...} — e.g. \sqrt[N]{...} or \sqrt{...}
      if (s.slice(i).startsWith('\\sqrt')) {
        const start = i;
        i += 5; // \sqrt
        if (i < s.length && s[i] === '[') {
          i++;
          while (i < s.length && s[i] !== ']') i++;
          if (i < s.length) i++; // consume ]
        }
        if (i < s.length && s[i] === '{') {
          i++; // skip opening {
          let depth = 1;
          while (i < s.length && depth > 0) {
            const c = s[i];
            if (c === '{') depth++;
            else if (c === '}') depth--;
            i++;
          }
        }
        const slice = s.slice(start, i);
        if (!slice.endsWith('\\') && !slice.endsWith('{')) {
          seg += '$' + slice + '$';
        } else {
          seg += slice;
        }
        continue;
      }
      // Single-command LaTeX (no args) — \le, \ge, \times etc.
      const cmdMatch = s.slice(i).match(/^\\(times|div|pm|mp|cdot|leq|geq|le|ge|neq|infty|ldots|quad|sin|cos|tan|left|right|alpha|beta|gamma|theta)\b/);
      if (cmdMatch) {
        seg += '$\\' + cmdMatch[1] + '$';
        i += cmdMatch[0].length;
        continue;
      }
      seg += s[i];
      i++;
    }
    // Second pass on this raw segment: wrap subscript/superscript runs (e.g. b_N, x^{2N})
    out.push(wrapLooseMathRuns(seg));
  }

  return out.join('');
}

/** Wrap runs that look like inline math (contain _ or ^) and aren't already inside $ $ */
function wrapLooseMathRuns(str: string): string {
  const parts = str.split(/\$/);
  const out: string[] = [];
  const mathLikeRun = /[a-zA-Z0-9_\^{}\[\](),.+\-*=]+/g;
  for (let p = 0; p < parts.length; p++) {
    const segment = parts[p];
    if (p % 2 === 1) {
      out.push('$', segment, '$');
      continue;
    }
    let lastEnd = 0;
    let m: RegExpExecArray | null;
    mathLikeRun.lastIndex = 0;
    while ((m = mathLikeRun.exec(segment)) !== null) {
      const run = m[0];
      if ((run.includes('_') || run.includes('^')) && /[\w\s{}\[\](),.+\-*=]/.test(run)) {
        out.push(segment.slice(lastEnd, m.index), '$', run, '$');
        lastEnd = m.index + run.length;
      }
    }
    out.push(segment.slice(lastEnd));
  }
  return out.join('');
}

/** KaTeX expects single backslashes; fix double-escaped LaTeX from API/JSON. */
function normalizeMathForKaTeX(math: string): string {
  return math.replace(/\\\\/g, '\\');
}

/**
 * Renders a string that may contain inline ($...$) or display ($$...$$) LaTeX,
 * and also raw LaTeX like \frac{2}{7} or \times from the tutor.
 */
export function MathText({ text, className }: Props) {
  const normalized = preprocessRawLatex(text);
  const parts = splitMath(normalized);

  return (
    <span className={className}>
      {parts.map((part, i) => {
        const rawMath = normalizeMathForKaTeX(part.value);
        if (part.type === 'block') {
          return <BlockMath key={i} math={rawMath} />;
        }
        if (part.type === 'inline') {
          return <InlineMath key={i} math={rawMath} />;
        }
        return <span key={i}>{part.value}</span>;
      })}
    </span>
  );
}

type Part = { type: 'text' | 'inline' | 'block'; value: string };

function splitMath(input: string): Part[] {
  const result: Part[] = [];
  // Regex: $$...$$ (block) | $...$ (inline) — non-greedy
  const re = /\$\$([^$]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(input)) !== null) {
    if (m.index > last) {
      result.push({ type: 'text', value: input.slice(last, m.index) });
    }
    if (m[1] !== undefined) {
      result.push({ type: 'block', value: m[1] });
    } else if (m[2] !== undefined) {
      result.push({ type: 'inline', value: m[2] });
    }
    last = m.index + m[0].length;
  }

  if (last < input.length) {
    result.push({ type: 'text', value: input.slice(last) });
  }

  return result;
}
