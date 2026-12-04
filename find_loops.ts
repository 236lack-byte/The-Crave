import fs from 'fs';
import path from 'path';

function walk(dir: string): string[] {
  let results: string[] = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat && stat.isDirectory()) {
      results = results.concat(walk(fullPath));
    } else if (file.endsWith(".tsx") || file.endsWith(".ts")) {
      results.push(fullPath);
    }
  });
  return results;
}

const files = walk("./src");

for (const file of files) {
  const content = fs.readFileSync(file, 'utf8');
  // Find all setState calls: const [xxx, setXxx] = useState
  const setFunctions = new Set<string>();
  const stateRegex = /const\s+\[\s*(\w+)\s*,\s*(\w+)\s*\]\s*=\s*useState/g;
  let m;
  while ((m = stateRegex.exec(content)) !== null) {
    setFunctions.add(m[2]);
  }

  // Also custom setters or common dispatch
  // Find all useEffect blocks
  let idx = 0;
  while ((idx = content.indexOf('useEffect(', idx)) !== -1) {
    const lineNo = content.substring(0, idx).split('\n').length;
    let depth = 0;
    let inStr = false;
    let strChar = '';
    let endIdx = -1;
    for (let i = idx + 9; i < content.length; i++) {
      const c = content[i];
      if (inStr) {
        if (c === strChar && content[i - 1] !== '\\') inStr = false;
      } else if (c === '"' || c === "'" || c === '`') {
        inStr = true;
        strChar = c;
      } else if (c === '(') {
        depth++;
      } else if (c === ')') {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (endIdx !== -1) {
      const block = content.substring(idx, endIdx + 1);
      // Check which setFunctions are called inside block
      const calledSetters: string[] = [];
      setFunctions.forEach(fn => {
        if (block.includes(fn + '(')) {
          calledSetters.push(fn);
        }
      });

      // Find deps
      let dParen = 0, dBrace = 0, dBracket = 0;
      let lastComma = -1;
      let inS = false, sC = '';
      for (let i = 10; i < block.length - 1; i++) {
        const c = block[i];
        if (inS) {
          if (c === sC && block[i - 1] !== '\\') inS = false;
        } else if (c === '"' || c === "'" || c === '`') {
          inS = true;
          sC = c;
        } else if (c === '(') dParen++;
        else if (c === ')') dParen--;
        else if (c === '{') dBrace++;
        else if (c === '}') dBrace--;
        else if (c === '[') dBracket++;
        else if (c === ']') dBracket--;
        else if (c === ',' && dParen === 0 && dBrace === 0 && dBracket === 0) {
          lastComma = i;
        }
      }

      let deps = "NO_DEPS_ARRAY";
      if (lastComma !== -1) {
        deps = block.substring(lastComma + 1, block.length - 1).trim();
      }

      if (calledSetters.length > 0 && deps !== "[]") {
        console.log(`${file}:${lineNo} calls [${calledSetters.join(', ')}] with deps: ${deps.replace(/\s+/g, ' ')}`);
      }
    }
    idx += 10;
  }
}
