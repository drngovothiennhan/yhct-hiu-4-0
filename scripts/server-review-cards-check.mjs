// Máy chủ giữ lịch ôn theo từng thẻ (migration 20261129120000_learning_review_cards_server_v1).
// Kiểm: migration chỉ thêm và đúng quyền; hàm gộp phía client; client chịu được khi RPC chưa có.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const sql=fs.readFileSync('supabase/migrations/20261129120000_learning_review_cards_server_v1.sql','utf8');
const code=sql.replace(/--[^\n]*/g,'');
const leaderboard=fs.readFileSync('supabase/migrations/202609240300_learning_sync_encrypted_competition_v1.sql','utf8');
const service=fs.readFileSync('src/services/serverReviewCardsService.ts','utf8');
const cloud=fs.readFileSync('src/services/learningCloudSyncService.ts','utf8');
const profile=fs.readFileSync('src/components/profile/ProfileAchievements.tsx','utf8');
const fns=['learning_review_cards_list_v1','learning_review_cards_merge_v1','learning_progress_v1'];
const tables=['learning_review_cards','learning_review_events'];

const checks=[
  ['migration is additive only (no DROP, TRUNCATE, DELETE FROM, ALTER ... DROP, UPDATE of other tables)',
    !/\bdrop\b|\btruncate\b|\bdelete\s+from\b|\balter\s+table\b[^;]*\bdrop\b/i.test(code)&&!/\bupdate\s+public\.(?!learning_review_cards\b)/i.test(code)],
  ['new tables use if-not-exists guards',tables.every(t=>code.includes(`create table if not exists public.${t} (`))],
  ['RLS on both new tables',tables.every(t=>code.includes(`alter table public.${t} enable row level security;`))],
  ['anon has no table access, authenticated is select-only',tables.every(t=>code.includes(`revoke all on public.${t} from anon;`)&&code.includes(`revoke all on public.${t} from authenticated;`)&&code.includes(`grant select on public.${t} to authenticated;`))&&!/grant\s+(insert|update|delete|all)\b[^;]*learning_review/i.test(code)],
  ['read policies are owner-only',(code.match(/using \(member_id = private\.current_member_id\(\)\)/g)||[]).length===2&&!/has_min_role/.test(code)],
  ['every RPC is security definer with empty search_path',fns.every(f=>new RegExp(`function public\\.${f}\\([^)]*\\)[\\s\\S]*?security definer\\s*\\nset search_path = ''`).test(code))],
  ['every RPC: revoke from public/anon, execute only for authenticated',fns.every(f=>new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon;`).test(code)&&new RegExp(`grant execute on function public\\.${f}\\([^)]*\\) to authenticated;`).test(code))],
  ['merge keeps the newer review per card',code.includes('where excluded.reviewed_at > c.reviewed_at')&&code.includes('on conflict (member_id, card_id) do update')],
  ['merge requires an approved member, bounds payload and rejects future timestamps',code.includes('not private.is_approved()')&&code.includes('jsonb_array_length(p_cards) > 500')&&code.includes("now() + interval '5 minutes'")&&code.includes('v_reviewed > max_future')],
  ['review log is append-only and idempotent per attempt',code.includes('unique (member_id, card_id, attempt)')&&code.includes('on conflict (member_id, card_id, attempt) do nothing')],
  ['no question content stored on the server',!/\b(stem|answer|source)\b\s+text/.test(code)],
  ['server points reuse the leaderboard formula',code.includes('v_correct * 4 + greatest(v_questions - v_correct, 0) + v_submissions * 2 + v_quiz_days * 5')&&/coalesce\(q\.correct,0\)\*4\s*\+ greatest\(coalesce\(q\.questions,0\)-coalesce\(q\.correct,0\),0\)\s*\+ coalesce\(q\.submissions,0\)\*2\s*\+ coalesce\(q\.active_days,0\)\*5/.test(leaderboard)],
  ['client falls back to snapshot when RPC is missing',service.includes("if(isMissingRpc(error)){unavailable=true;return{status:'unavailable'")&&service.includes('if(unavailable)return')],
  ['snapshot sync still runs and triggers per-card sync',cloud.includes('learning-sync?snapshot=1')&&(cloud.match(/syncReviewCardsWithServer\(memberId\)/g)||[]).length===2],
  ['profile keeps device numbers when server progress is unavailable',profile.includes('server?server.streakDays:journey.streak')&&profile.includes('server?server.verifiedPoints:journey.xp')&&profile.includes('Lưu trên thiết bị này')],
];

// Hàm gộp phía client.
const load=async(path,strip=false)=>{let src=fs.readFileSync(path,'utf8');if(strip)src=src.replace(/^import[^\n]*\n/gm,'');const out=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;return import(`data:text/javascript;base64,${Buffer.from(out).toString('base64')}`)};
const review=await load('src/services/adaptiveReview.ts');
const base={topic:'t',stem:'Q',answer:'A',source:'s',due:0,interval:0,streak:0,lastAttempt:''};
const local=[{...base,id:'a',reviewedAt:100,interval:1,streak:1,lastAttempt:'p'},{...base,id:'b',reviewedAt:300,interval:4,streak:3,lastAttempt:'q'},{...base,id:'c'}];
const server=[{id:'a',due:9,interval:8,streak:4,lastAttempt:'x',reviewedAt:200},{id:'b',due:1,interval:1,streak:0,lastAttempt:'y',reviewedAt:250},{id:'z',due:1,interval:1,streak:1,lastAttempt:'z',reviewedAt:999},{id:'',due:1}];
const applied=review.applyServerCardStates(local,server);
assert.equal(applied.changed,1,'only the card with a newer server review changes');
assert.equal(applied.cards.find(c=>c.id==='a').interval,8);
assert.equal(applied.cards.find(c=>c.id==='a').stem,'Q','content stays local');
assert.equal(applied.cards.find(c=>c.id==='b').interval,4,'newer local review wins');
assert.equal(applied.cards.length,3,'server-only card without content is not invented');
assert.deepEqual(review.applyServerCardStates(local,'bad').cards,local);
const push=review.reviewCardsToPush(local,150);
assert.deepEqual(push.map(c=>c.id),['b'],'push only cards reviewed after the last push');
assert.equal(push[0].correct,true);
assert.ok(!('stem' in push[0])&&!('answer' in push[0])&&!('source' in push[0]),'no question content is sent');
assert.equal(review.reviewCardsToPush(local,0).length,2,'cards never reviewed are not pushed');

// Nhận diện RPC chưa có và đọc tiến độ máy chủ.
const svc=await load('src/services/serverReviewCardsService.ts',true);
assert.equal(svc.isMissingRpc({code:'PGRST202'}),true);
assert.equal(svc.isMissingRpc({message:'Could not find the function public.learning_progress_v1'}),true);
assert.equal(svc.isMissingRpc({code:'P0001',message:'Approved member required'}),false);
assert.deepEqual(svc.parseServerProgress({streakDays:3,activeDays:9,reviewEvents:20,verifiedQuestions:40,verifiedCorrect:30,verifiedPoints:160}),{streakDays:3,activeDays:9,reviewEvents:20,verifiedQuestions:40,verifiedCorrect:30,verifiedPoints:160});
assert.equal(svc.parseServerProgress({streakDays:-1}),null);
assert.equal(svc.parseServerProgress(null),null);

let failed=0;for(const [name,ok] of checks){console.log(`${ok?'PASS':'FAIL'} ${name}`);if(!ok)failed++}
if(failed){console.error(`Server review cards contract failed: ${failed}`);process.exit(1)}
console.log('Server review cards PASS: additive migration, owner-only RLS, minimal grants, per-card merge, snapshot fallback, server progress');
