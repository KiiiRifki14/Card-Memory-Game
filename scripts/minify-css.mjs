import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'public', 'styles.css');
const OUT = path.join(ROOT, 'public', 'styles.min.css');

/**
 * Tokenizes CSS so comments and whitespace are stripped safely without mutating
 * quoted strings, url(...) arguments, or arithmetic inside calc/min/max/clamp.
 */
function minifyCss(css) {
  let out = '';
  const len = css.length;
  let i = 0;
  let inString = null;
  let pendingSpace = false;

  const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
  const lastOut = () => (out.length > 0 ? out[out.length - 1] : '');

  while (i < len) {
    const ch = css[i];
    const next = css[i + 1];

    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += css[i + 1];
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (pendingSpace) {
        if (!'{:;,(>~+'.includes(lastOut())) out += ' ';
        pendingSpace = false;
      }
      inString = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(css[i] === '*' && css[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    if (isSpace(ch)) {
      pendingSpace = out.length > 0;
      i += 1;
      continue;
    }

    // Preserve url(...) verbatim without altering unquoted paths
    if (
      (ch === 'u' || ch === 'U') &&
      css.slice(i, i + 4).toLowerCase() === 'url('
    ) {
      if (pendingSpace && !'{:;,(>~+'.includes(lastOut())) {
        out += ' ';
      }
      pendingSpace = false;
      const closeIdx = css.indexOf(')', i + 4);
      if (closeIdx !== -1 && css.slice(i + 4, closeIdx).indexOf('"') === -1 && css.slice(i + 4, closeIdx).indexOf("'") === -1) {
        out += 'url(' + css.slice(i + 4, closeIdx).trim() + ')';
        i = closeIdx + 1;
        continue;
      }
    }

    if (pendingSpace) {
      const prev = lastOut();
      const noSpaceBefore = '{};:,)>~';
      const noSpaceAfter = '{};:,>~(';
      if (
        prev &&
        !noSpaceBefore.includes(ch) &&
        !noSpaceAfter.includes(prev)
      ) {
        out += ' ';
      } else if (prev === ')' && ch !== ')' && ch !== ';' && ch !== ',' && ch !== '}' && ch !== '{' && ch !== ':') {
        out += ' ';
      }
      pendingSpace = false;
    }

    if (ch === '}' && lastOut() === ';') {
      out = out.slice(0, -1);
    }

    out += ch;
    i += 1;
  }

  return out.trim() + '\n';
}

const raw = fs.readFileSync(SRC, 'utf8');
const minified = minifyCss(raw);
fs.writeFileSync(OUT, minified, 'utf8');

const pct = ((1 - minified.length / raw.length) * 100).toFixed(1);
console.log(`CSS minified: ${raw.length} B -> ${minified.length} B (-${pct}%) -> ${path.relative(ROOT, OUT)}`);
