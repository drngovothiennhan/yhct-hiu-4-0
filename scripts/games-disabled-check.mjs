// Owner decision 2026-11-29: the game area (Gia Viên Dược Thảo, HIU Y Quán, Game Hub) is hidden
// from Study OS behind a build-time flag that defaults to OFF. Data and DB tables are untouched.
import fs from 'node:fs';
import ts from 'typescript';

const read=path=>fs.readFileSync(path,'utf8');
const app=read('src/App.tsx');
const features=read('src/config/features.ts');
const achievements=read('src/components/profile/ProfileAchievements.tsx');
const html=read('index.html');

// Evaluate the flag module with and without the env var to prove the default is OFF.
const js=ts.transpileModule(features,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText;
const evalFlag=async env=>{const code=js.replace(/import\.meta\.env/g,JSON.stringify(env));return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).GAMES_ENABLED};

// Each <button> that opens the game must be written as `{GAMES_ENABLED&&member&&<button ...>`.
function gardenButtonsGated(){
  const hits=[...app.matchAll(/go\('garden'\)|Game YHCT/g)];
  if(!hits.length)return false;
  return hits.every(hit=>{const start=app.lastIndexOf('<button',hit.index);return start>0&&app.slice(Math.max(0,start-24),start)==='{GAMES_ENABLED&&member&&'});
}

const checks=[
  ['flag defaults to OFF when VITE_GAMES_ENABLED is unset',(await evalFlag({}))===false],
  ['flag stays OFF for non-"true" values',(await evalFlag({VITE_GAMES_ENABLED:'1'}))===false&&(await evalFlag({VITE_GAMES_ENABLED:'false'}))===false],
  ['flag turns ON only with VITE_GAMES_ENABLED=true',(await evalFlag({VITE_GAMES_ENABLED:'true'}))===true],
  ['flag is a direct build-time comparison so the minifier drops game UI',/\.VITE_GAMES_ENABLED==='true';/.test(features)&&!/trim\(|toLowerCase\(/.test(features)],
  ['App imports the flag',app.includes("import {GAMES_ENABLED} from './config/features';")],
  ['/garden deep link falls back to feed when off',app.includes("return id==='garden'&&!GAMES_ENABLED?'feed':id")&&app.includes("if(!GAMES_ENABLED&&normalizeModulePath(window.location.pathname)==='/garden')replaceRoute('feed')")],
  ['programmatic go(garden) is redirected to feed when off',app.includes("const next:ModuleId=target==='garden'&&!GAMES_ENABLED?'feed':target")],
  ['game module only renders when the flag is on',app.includes("{GAMES_ENABLED&&tab==='garden'&&member&&(")],
  ['every Game YHCT / go(garden) button is gated',gardenButtonsGated()],
  ['profile hides HIU Y Quán section and sync button when off',achievements.includes('{GAMES_ENABLED&&<section className="profile-game-progress"')&&achievements.includes('{GAMES_ENABLED&&<button type="button" onClick={()=>void syncGame()}')&&achievements.includes('if(GAMES_ENABLED)void syncGame()')],
  ['SEO description no longer advertises the game',!/game YHCT/i.test(html)],
];

let failed=0;
for(const [name,ok] of checks){console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok)failed++}
if(failed){console.error(`Games-disabled contract failed: ${failed} check(s)`);process.exit(1)}
console.log('Study OS games-disabled contract passed.');
