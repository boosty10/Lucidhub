// Run: node sanity.cjs. No packages, browser, network, or build step required.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const tasks=[];let now=0,serial=0;
class Element{constructor(){this.style={};this.dataset={};this.classList={add(){},remove(){}};this.value='';this.open=false;}set innerHTML(v){this.html=v;}get innerHTML(){return this.html||'';}querySelectorAll(){return [];}addEventListener(){}append(){}remove(){}showModal(){this.open=true;}close(){this.open=false;}}
const els=new Map(),document={querySelector(s){if(!els.has(s))els.set(s,new Element());return els.get(s);},createElement(){return new Element();},body:new Element()};
const context={window:{},document,navigator:{},console,setTimeout(fn,ms=0){const t={fn,at:now+ms,id:++serial};tasks.push(t);return t.id;},clearTimeout(id){const i=tasks.findIndex(t=>t.id===id);if(i>=0)tasks.splice(i,1);},Math};
vm.createContext(context);vm.runInContext(fs.readFileSync(__dirname+'/public/game.js','utf8'),context);
const api=context.window.JFLO,R=api.rules;
function setup(n=2){tasks.length=0;api.startQuickGame(n);tasks.length=0;return api.state;}
let s=setup(),p=s.players[0],q=s.players[1];assert.equal(s.board.length,40);for(const [type,n]of [['property',22],['metro',4],['utility',2],['crown',3],['fund',3]])assert.equal(s.board.filter(t=>t.type===type).length,n);assert.equal(s.decks.crown.length,16);assert.equal(s.decks.fund.length,16);
const a=s.board[1],b=s.board[3];a.owner=b.owner=p.id;assert.equal(R.rent(a,7),4);assert(R.canBuild(p,a));R.build(p,a);assert(!R.canBuild(p,a));assert(R.canBuild(p,b));assert(!R.canMortgage(p,b));R.build(p,b);assert(R.canSell(p,a));R.sell(p,a);assert(!R.canSell(p,a));R.sell(p,b);assert(R.canMortgage(p,a));const cash=p.cash;R.mortgage(p,a);assert.equal(p.cash,cash+30);assert.equal(R.rent(a,7),0);R.mortgage(p,a);assert.equal(p.cash,cash-3);
for(let level=0;level<5;level++){p.cash=5000;R.build(p,a);R.build(p,b);}assert.equal(a.houses,5);assert.equal(R.rent(a,7),250);assert(!R.canBuild(p,a));
s=setup();p=s.players[0];q=s.players[1];for(const i of [5,15,25,35])s.board[i].owner=p.id;assert.equal(R.rent(s.board[5],7),200);assert.equal(R.rent(s.board[5],7,2),400);s.board[12].owner=p.id;assert.equal(R.rent(s.board[12],7),28);s.board[28].owner=p.id;assert.equal(R.rent(s.board[12],7),70);assert(Number.isFinite(R.netWorth(p)));
s=setup();p=s.players[0];q=s.players[1];s.board[1].owner=s.board[3].owner=p.id;p.cash=1000;R.build(p,s.board[1]);p.cash=0;assert(R.pay(p,40,q));assert.equal(s.board[1].houses,0);assert(s.board[1].mortgaged);assert.equal(q.cash,1540);assert(!R.pay(p,10000,q));assert(p.out);assert.equal(s.board[1].owner,q.id);assert.equal(p.cash,0);
s=setup();p=s.players[0];s.board[1].owner=p.id;p.cash=0;R.pay(p,50000);assert.equal(s.board[1].owner,null);assert(!s.board[1].mortgaged);
s=setup();p=s.players[0];R.jail(p);assert.equal(p.pos,10);assert(p.jail);p.bot=false;s.phase='roll';R.leaveJail(false);assert(!p.jail);assert.equal(p.cash,1450);
console.log('PASS: board and decks; set rent; even building/selling; hotels; mortgages and interest; station and utility rent; net worth; forced liquidation; creditor and bank bankruptcy; jail payment.');
async function tick(){if(!tasks.length)return false;tasks.sort((a,b)=>a.at-b.at);const t=tasks.shift();now=t.at;t.fn();await Promise.resolve();await Promise.resolve();return true;}
async function simulate(n,seed=1,quiet=false){let value=seed>>>0;context.Math=Object.create(Math);context.Math.random=()=>{value=(Math.imul(value,1664525)+1013904223)>>>0;return value/4294967296;};s=setup(n);api.setSpeed(4); // Trigger scheduling through an actual roll, then let the bot scheduler drive.
const promise=R.roll();let iterations=0;while(api.state.phase!=='winner'&&iterations++<200000){if(!await tick()){await Promise.resolve();if(!tasks.length)throw Error('Soft lock at '+api.state.phase+' turn '+api.state.turn);}}await promise;assert.equal(api.state.phase,'winner');assert(api.state.turn<=401);for(const player of api.state.players){assert(Number.isFinite(R.netWorth(player)));assert(player.cash>=0);}if(!quiet)console.log(`PASS: ${n}-bot complete game, ${api.state.turn} turns, ${iterations} scheduled steps.`);return {turns:api.state.turn,bankruptcy:api.state.players.filter(p=>!p.out).length===1};}
async function finish(promise){let done=false,error;promise.then(()=>done=true,e=>{done=true;error=e;});let cap=1000;while(!done&&cap-->0){for(let flush=0;flush<20&&!done;flush++)await Promise.resolve();if(!done)await tick();}assert(done,'Async action finished');if(error)throw error;tasks.length=0;}
async function edgeCases(){
s=setup();p=s.players[0];const oldRandom=context.Math.random;let rolls=[0,0];context.Math=Object.create(Math);context.Math.random=()=>rolls.length?rolls.shift():0.1;
s.decks.fund=[3];await finish(R.roll());assert.equal(s.doubles,1);assert.equal(s.phase,'roll');rolls=[0,0];await finish(R.roll());assert.equal(s.doubles,2);rolls=[0,0];await finish(R.roll());assert(p.jail);assert.equal(p.pos,10);assert.equal(s.phase,'end');
s=setup();p=s.players[0];R.jail(p);for(let i=0;i<3;i++){s.phase='roll';rolls=[0,0.2];await finish(R.roll());}assert(!p.jail);assert.equal(p.pos,13);assert.equal(p.cash,1450);assert.equal(s.phase,'buy');await finish(R.purchase(false));assert.equal(s.phase,'end');
s=setup();p=s.players[0];R.jail(p);rolls=[0,0];await finish(R.roll());assert(!p.jail);assert.equal(p.pos,12);await finish(R.purchase(false));assert.equal(s.phase,'end');
s=setup();p=s.players[0];p.pos=39;s.phase='busy';// Force Crown's advance to GO and ensure passing pays once.
s.decks.crown=[0];await finish(R.drawCard(p,'crown',7,0));assert.equal(p.pos,0);assert.equal(p.cash,1700);
s=setup();p=s.players[0];p.pos=36;s.phase='busy';s.decks.crown=[11];s.decks.fund=[3];await finish(R.drawCard(p,'crown',7,0));assert.equal(p.pos,33);assert.equal(p.cash,1550);
s=setup();p=s.players[0];q=s.players[1];p.pos=7;s.phase='busy';s.board[15].owner=q.id;for(const id of [8,9,11,12,13,14])s.board[id].owner=p.id;s.decks.crown=[4];await finish(R.drawCard(p,'crown',7,0));assert.equal(p.pos,15);assert.equal(p.cash,1450);assert.equal(q.cash,1550);
s=setup();p=s.players[0];s.phase='busy';s.decks.crown=[9];await finish(R.drawCard(p,'crown',7,0));assert.equal(p.cards.length,1);assert.equal(s.decks.crown.length,0);R.jail(p);s.phase='roll';R.leaveJail(true);assert(!p.jail);assert.equal(p.cards.length,0);assert.equal(s.decks.crown[0],9);
context.Math.random=oldRandom;tasks.length=0;
console.log('PASS: triple doubles; third jail attempt; escaping doubles ends turn; advance GO; chained back-three card; nearest Metro double rent; retained and returned jail card.');
}
async function strategyCases(){
s=setup(4);p=s.players[0];q=s.players[1];const t=s.board[1];s.board[3].owner=q.id;const cap=R.bidCap(q,t);assert(cap>R.bidCap(s.players[2],t),'Completing a set earns a stronger bid');await R.auction(t,p);assert.equal(t.owner,q.id);assert.equal(p.cash,1500,'Passing player is excluded');assert.equal(q.cash,1500-Math.floor(cap/10)*10);
p.cash=q.cash=0;s.board[6].owner=null;await R.auction(s.board[6],p);assert.notEqual(s.board[6].owner,p.id);
s=setup();p=s.players[0];s.board[1].owner=s.board[3].owner=p.id;R.botManage(p);assert.equal(s.board[1].houses,5);assert.equal(s.board[3].houses,5);assert(p.cash>=100);
s.board[5].owner=p.id;s.board[5].mortgaged=true;p.cash=1000;R.botManage(p);assert(!s.board[5].mortgaged);
s=setup();p=s.players[0];q=s.players[1];q.bot=false;q.cash=60;const bidding=R.auction(s.board[1],p);document.querySelector('#bid-fifty').onclick();document.querySelector('#bid-submit').onclick();await bidding;assert.equal(s.board[1].owner,q.id);assert.equal(q.cash,0);
const skipped=R.auction(s.board[3],p);await skipped;assert.equal(s.board[3].owner,null);
q.cash=100;const dismiss=R.auction(s.board[3],p);document.querySelector('.close').onclick();await dismiss;assert.equal(s.board[3].owner,null);
console.log('PASS: sealed auction excludes mover, rewards set completion, respects cash; human bid and skip; aggressive hotels and redemption.');
}
(async()=>{await edgeCases();await strategyCases();for(const n of [2,4,6])await simulate(n);const results=[];for(let seed=1;seed<=20;seed++)results.push(await simulate(4,seed,true));const bankrupt=results.filter(r=>r.bankruptcy);assert(bankrupt.filter(r=>r.turns<250).length>10,'Most seeded games finish by bankruptcy before turn 250');console.log(`20 seeded 4-bot games: ${bankrupt.length} bankruptcy / ${20-bankrupt.length} cap; ${bankrupt.filter(r=>r.turns<250).length} bankruptcy before turn 250; median ${results.map(r=>r.turns).sort((a,b)=>a-b)[10]} turns.`);})().catch(e=>{console.error(e);process.exitCode=1;});
