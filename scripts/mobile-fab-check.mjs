// Mobile: nút nổi không che nội dung đọc (2026-11-29).
import fs from 'node:fs';
const css=fs.readFileSync('src/member-registration.css','utf8');
const portal=fs.readFileSync('src/components/auth/SelfRegistrationPortal.tsx','utf8');
const pet=fs.readFileSync('src/components/home/SpiritPetCard.tsx','utf8');
const mobile=css.slice(css.lastIndexOf('@media(max-width:720px){\n'));
const checks=[
  ['register launcher is a 48px icon button on mobile',/\.member-register-launch\{[^}]*width:48px;height:48px/.test(mobile)],
  ['register label stays available to screen readers',portal.includes('aria-label="Đăng ký thành viên"')&&/\.member-register-launch>span\{position:absolute;width:1px;height:1px/.test(mobile)],
  ['guest spirit pet launcher hidden on mobile',pet.includes('data-pet-status={state.status}')&&mobile.includes('.study-os-v2__spirit-pet[data-pet-status="guest"]{display:none}')],
  ['study page leaves room below content for the floating button',/\.study-os-v2\{padding-bottom:calc\(84px/.test(mobile)],
];
let failed=0;for(const [name,ok] of checks){console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok)failed++}
if(failed){console.error(`Mobile FAB contract failed: ${failed}`);process.exit(1)}
console.log('Mobile floating-button contract passed.');
