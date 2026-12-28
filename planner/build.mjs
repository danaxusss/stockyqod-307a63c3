// Builds the kitchen planner from planner/src: one page for Stocky
// (public/planner/index.html) and the same page for the websites
// (planner/wordpress/, copied by hand to the WordPress plugin "cgk").
// Run `npm run planner` after any change in planner/, and commit the result.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = name => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
// A function as replacement: "$" has no special meaning in the sources then.
const fill = (page, marks) => Object.entries(marks).reduce((text, [mark, value]) => {
  if (!text.includes(mark)) throw new Error(`${mark} not found`);
  return text.replace(mark, () => value);
}, page);
const inScript = text => text.replaceAll('</', '<\\/');

/** The page before its data: __LIB__, __THREE__ and __DATA__ are still to fill. */
export function buildPage() {
  const ui = fill(read('ui.js'), {
    '/*SYMBOLS*/': read('symbols.js'),
    '/*MODELS*/': read('models.js'),
    '/*PHOTO*/': read('photo.js') + read('style.js') + read('people.js'),
    '/*EXP*/': fill(read('exp.js'), { '/*VUES*/': read('vues.js') + read('video.js') }),
    '/*AI*/': read('ai.js'),
    '/*PWA*/': read('wait.js') + read('pwa.js'),
    '/*EASY*/': read('easy.js'),
    '/*AGENT*/': read('agent.js'),
    '/*TEAM*/': read('team.js'),
  });
  const app = ['i18n', 'engine', 'chef', 'boutique', 'objets', 'niveaux'].map(name => read(`${name}.js`)).join('') + ui;
  const words = ['ui', 'prod'].flatMap(name => fs.readFileSync(path.join(ROOT, 'i18n', `${name}.txt`), 'utf8').split('\n')).filter(line => line.trim()).join('\n');
  const css = ['style', 'ai', 'easy', 'exp', 'theme', 'touch', 'wait', 'team', 'agent'].map(name => read(`${name}.css`)).join('');
  return { page: fill(read('body.html'), { '/*CSS*/': css, '/*TR*/': inScript(JSON.stringify(words)), '/*APP*/': app }), words };
}

/** Stocky's page: the data comes from the page that opens it in a frame. */
export function stockyPage(page) {
  return page.replaceAll('__LIB__', '/planner/').replaceAll('__THREE__', '/planner/three.min.js')
    .replace('window.CGK=__DATA__;', () => 'window.CGK=window.parent!==window&&window.parent.stockyPlanner||{cat:[]};');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { page, words } = buildPage();
  fs.writeFileSync(path.join(ROOT, '../public/planner/index.html'), stockyPage(page));
  fs.mkdirSync(path.join(ROOT, 'wordpress'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'wordpress/page.tpl'), page);
  fs.writeFileSync(path.join(ROOT, 'wordpress/tr.txt'), words);
  console.log(`planner: ${page.length} characters`);
}
