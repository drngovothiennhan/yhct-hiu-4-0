// Gộp thẻ ôn giữa hai thiết bị: không thẻ nào bị mất khi máy kia có snapshot mới hơn.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const code=ts.transpileModule(fs.readFileSync('src/services/adaptiveReview.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {mergeReviewCards,scheduleReview,latestReviewAt,REVIEW_CARD_LIMIT}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const base={topic:'t',stem:'Q',answer:'A',source:'s',due:0,interval:0,streak:0,lastAttempt:''};
const card=(id,reviewedAt,extra={})=>({...base,id,...(reviewedAt===undefined?{}:{reviewedAt}),...extra});

// 1. Thẻ chỉ có trên mỗi máy đều được giữ.
const merged=mergeReviewCards([card('phone',100)],[card('laptop',200)]);
assert.deepEqual(merged.map(c=>c.id).sort(),['laptop','phone']);
// 2. Cùng thẻ: bản ôn gần nhất thắng, bất kể nằm ở máy nào.
assert.equal(mergeReviewCards([card('q',300,{streak:3})],[card('q',200,{streak:1})])[0].streak,3);
assert.equal(mergeReviewCards([card('q',200,{streak:1})],[card('q',300,{streak:4})])[0].streak,4);
// 3. Hòa hoặc thẻ cũ không có reviewedAt: giữ bản trên máy này.
assert.equal(mergeReviewCards([card('q',undefined,{streak:2})],[card('q',undefined,{streak:9})])[0].streak,2);
// 4. Thẻ hỏng từ máy chủ bị bỏ, thẻ tốt vẫn vào.
assert.deepEqual(mergeReviewCards([],[{id:'bad'},null,card('ok',1)]).map(c=>c.id),['ok']);
assert.deepEqual(mergeReviewCards([card('a',1)],'not-an-array').map(c=>c.id),['a']);
// 5. Vượt giới hạn: giữ các thẻ được ôn gần nhất.
const many=Array.from({length:REVIEW_CARD_LIMIT+20},(_,i)=>card(`c${i}`,i));
const capped=mergeReviewCards([],many);
assert.equal(capped.length,REVIEW_CARD_LIMIT);
assert.equal(capped[0].id,`c${REVIEW_CARD_LIMIT+19}`);
assert.ok(!capped.some(c=>c.id==='c0'));
// 6. scheduleReview ghi mốc ôn; latestReviewAt đọc được mốc đó.
const reviewed=scheduleReview(card('x',undefined),true,'a1',5000);
assert.equal(reviewed.reviewedAt,5000);
assert.equal(latestReviewAt([card('a',7),reviewed]),5000);
console.log('Review merge PASS: per-card union, newest wins, tie keeps local, corrupt input, cap keeps newest, reviewedAt stamp');
