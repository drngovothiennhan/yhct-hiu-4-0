// PWA/SEO dưới hiutmc.com/apps/study (2026-11-29): lối tắt manifest phải nằm trong scope
// cả khi chạy trực tiếp trên Vercel (/api/manifest) lẫn qua gateway (/apps/study/api/manifest).
import fs from 'node:fs';
const api=fs.readFileSync('api/manifest.js','utf8');
const html=fs.readFileSync('index.html','utf8');
const urls=[...api.matchAll(/[{,]url:'([^']+)'/g)].map(m=>m[1]);
const resolveUnder=(manifestUrl,scope)=>urls.every(u=>new URL(u,manifestUrl).pathname.startsWith(scope));
const checks=[
  ['manifest has shortcuts',urls.length>=4],
  ['shortcuts stay in scope on Vercel',resolveUnder('https://yhct-hiu-final4-stage.vercel.app/api/manifest','/')],
  ['shortcuts stay in scope behind hiutmc.com gateway',resolveUnder('https://hiutmc.com/apps/study/api/manifest','/apps/study/')],
  ['gateway research shortcut lands on Study OS research',new URL(urls.find(u=>u.includes('research')),'https://hiutmc.com/apps/study/api/manifest').pathname==='/apps/study/research'],
  ['one product name in manifest, title and social tags',api.includes("name:'HIU TMC · Study OS'")&&/<title>HIU TMC · Study OS/.test(html)&&html.includes('og:title" content="HIU TMC · Study OS"')&&html.includes('twitter:title" content="HIU TMC · Study OS"')],
  ['canonical points at the public ecosystem URL',html.includes('<link rel="canonical" href="https://hiutmc.com/apps/study/"/>')],
];
let failed=0;for(const [name,ok] of checks){console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok)failed++}
if(failed){console.error(`PWA/SEO identity contract failed: ${failed}`);process.exit(1)}
console.log('PWA/SEO identity contract passed.');
