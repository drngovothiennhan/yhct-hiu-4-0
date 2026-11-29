// Ôn theo ngày thi: khoảng ôn không vượt quá ngày trước kỳ thi.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const code=ts.transpileModule(fs.readFileSync('src/services/adaptiveReview.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {scheduleReview,capIntervalForExam,parseExamDate,readExamAt,recordReview,readReviewCards}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const DAY=86400000;
const memory=new Map();globalThis.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};globalThis.window=new EventTarget();

// parseExamDate: chỉ nhận ngày hợp lệ dạng YYYY-MM-DD.
assert.ok(parseExamDate('2026-12-20')>0);
for(const bad of ['', '2026-02-30', '20-12-2026', 'abc', null, 42])assert.equal(parseExamDate(bad),null);

// Không đặt ngày thi: hành vi cũ giữ nguyên.
assert.equal(capIntervalForExam(32,0,null),32);
// Còn 10 ngày: khoảng tối đa 9 ngày.
assert.equal(capIntervalForExam(32,0,10*DAY),9);
assert.equal(capIntervalForExam(4,0,10*DAY),4);
// Sát ngày thi: tối thiểu 1 ngày; đã qua ngày thi: bỏ giới hạn.
assert.equal(capIntervalForExam(8,0,1.5*DAY),1);
assert.equal(capIntervalForExam(8,5*DAY,DAY),8);
// Trả lời sai: không bị ảnh hưởng (10 phút).
const card={id:'q',topic:'t',stem:'Q',answer:'A',source:'s',due:0,interval:16,streak:4,lastAttempt:''};
assert.equal(scheduleReview(card,false,'a',0,10*DAY).due,10*60000);
// Trả lời đúng: thẻ đến hạn trước ngày thi.
const next=scheduleReview(card,true,'b',0,10*DAY);
assert.equal(next.interval,9);assert.ok(next.due<10*DAY);
// recordReview đọc ngày thi từ journey của đúng người học.
memory.set('yhct-student-journey-v1:alice',JSON.stringify({preferences:{examDate:'2099-01-01'}}));
assert.ok(readExamAt('alice')>0);assert.equal(readExamAt('bob'),null);
memory.set('yhct-student-journey-v1:bob','not json');assert.equal(readExamAt('bob'),null);
recordReview('alice',{id:'r',topic:'t',stem:'Q'},'A','s',true,'x');
assert.equal(readReviewCards('alice')[0].interval,1);
console.log('Exam-date review PASS: date parsing, cap before exam, min 1 day, past exam, lapse unchanged, per-member exam date');
