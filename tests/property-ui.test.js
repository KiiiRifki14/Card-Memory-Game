import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD,tileAt,tileRect,cardDescription,tradeTitleDescription } from '../public/games/meja-properti/board.js';
import { PropertyOnlineClient,actionEnvelope,SESSION_KEY } from '../public/games/meja-properti/online.js';
import { MejaSocket } from '../public/js/core/wsClient.js';

class Socket {
  listeners=new Map();sent=[];open=true;
  on(event,fn){const list=this.listeners.get(event)||[];list.push(fn);this.listeners.set(event,list);}
  off(event,fn){this.listeners.set(event,(this.listeners.get(event)||[]).filter(v=>v!==fn));}
  trigger(event,payload){for(const fn of this.listeners.get(event)||[])fn(payload);}
  emit(type,payload){this.sent.push({type,payload});return this.open;}
  isOpen(){return this.open;}
  setReconnectSession(session){this.reconnectSession=session;}
  clearReconnectSession(){this.reconnectSession=null;}
  disconnect(){this.open=false;}
  async request(type,payload){this.sent.push({type,payload});return {payload:{rooms:[]}};}
}
function fixture(){const socket=new Socket(),data=new Map(),storage={setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k),removeItem:k=>data.delete(k)},errors=[];const client=new PropertyOnlineClient({socket,storage,onError:e=>errors.push(e.message)});const pub={matchId:'pm_a',roomCode:'ABC123',revision:8,turnId:3,decisionId:4,players:[],titles:[]},priv={matchId:'pm_a',revision:8,playerId:'p1',seat:0,controller:'HUMAN',legalActions:['BUY']};socket.trigger('RoomJoined',{gameId:'meja-properti',code:'ABC123',playerId:'p1',playerToken:'secret',room:{code:'ABC123',publicState:pub,privateState:priv}});socket.trigger('connection','connected');return {client,socket,data,errors,pub,priv};}
test('property board has 40 perimeter tiles, 28 purchasable titles and exact hit targets',()=>{assert.equal(BOARD.length,40);assert.equal(BOARD.filter(t=>t.price>0).length,28);for(const t of BOARD){const r=tileRect(t.id);assert.equal(tileAt(r.x+r.w/2,r.y+r.h/2),t.id);}assert.equal(tileAt(440,440),null);assert.equal(tileAt(-1,1),null);assert.equal(BOARD[39].price,400);});
test('card effects cover both 16-card decks and mortgage preview matches rounded Rust fees',()=>{for(const deck of ['K','D'])for(let n=1;n<=16;n++){const id=deck+String(n).padStart(2,'0');assert.notEqual(cardDescription(id),id);assert.equal(cardDescription(id).includes('tidak dikenal'),false);}assert.match(cardDescription('K07'),/pengali 10/);assert.match(cardDescription('D14'),/40 setiap rumah dan 115 setiap hotel/);assert.match(tradeTitleDescription(37,{37:'Keep'}),/bayar 18/);assert.match(tradeTitleDescription(6,{6:'REDEEM'}),/bayar 55/);});
test('property envelopes retain server revision and decision identity without hidden state',()=>{const wire=actionEnvelope({matchId:'m',roomCode:'r',revision:9,turnId:2,decisionId:5,privateSecret:'x'},'BUY',{},'id-1');assert.deepEqual(wire,{roomId:'r',matchId:'m',actionId:'id-1',expectedRevision:9,turnId:2,decisionId:5,type:'BUY',payload:{}});assert.throws(()=>actionEnvelope(null,'ROLL'));});
test('retry sends identical action envelope; matching receipt clears pending',()=>{const {client,socket}=fixture();try{const id=client.action('BUY');const original=socket.sent.at(-1);client.sendPending(id);assert.deepEqual(socket.sent.at(-1),original);assert.throws(()=>client.action('BUY'),/tanda terima/);socket.trigger('property.receipt',{actionId:'unrelated',accepted:true});assert.equal(client.pending.size,1);socket.trigger('property.receipt',{actionId:id,accepted:true,revision:9});assert.equal(client.pending.size,0);}finally{client.destroy();}});
test('stale and cross-room snapshots cannot replace current state; private DTO must match revision',()=>{const {client,pub,priv}=fixture();try{client.applySnapshot({matchId:'pm_a',revision:7,publicState:{...pub,revision:7},privateState:{...priv,revision:7}});assert.equal(client.publicState.revision,8);client.applySnapshot({matchId:'other',revision:20,publicState:{...pub,matchId:'other',roomCode:'OTHER1',revision:20},privateState:null});assert.equal(client.publicState.matchId,'pm_a');client.applySnapshot({matchId:'pm_a',revision:9,publicState:{...pub,revision:9},privateState:priv});assert.equal(client.privateState,null);assert.throws(()=>client.action('BUY'),/bot/);}finally{client.destroy();}});
test('private updates arriving before public snapshot wait for matching revision',()=>{const {client,socket,pub,priv}=fixture();try{socket.trigger('property.private',{matchId:'pm_a',revision:9,privateDelta:{...priv,revision:9,legalActions:['END_TURN']}});assert.deepEqual(client.privateState.legalActions,['BUY']);client.applySnapshot({matchId:'pm_a',revision:9,publicState:{...pub,revision:9},privateState:null});assert.deepEqual(client.privateState.legalActions,['END_TURN']);socket.trigger('property.private',{matchId:'pm_a',revision:8,privateDelta:priv});assert.deepEqual(client.privateState.legalActions,['END_TURN']);}finally{client.destroy();}});
test('paused and bot-controlled seats cannot dispatch manual actions',()=>{const {client}=fixture();try{client.publicState.pause={pausedAt:1};assert.throws(()=>client.action('BUY'),/dijeda/);client.publicState.pause=null;client.privateState.controller='BOT';assert.throws(()=>client.action('BUY'),/bot/);client.privateState.controller='HUMAN';assert.throws(()=>client.action('ROLL'),/belum tersedia/);}finally{client.destroy();}});
test('session stores only reconnect credentials and takeover removes them',()=>{const {client,socket,data,errors}=fixture();try{const saved=JSON.parse(data.get(SESSION_KEY));assert.equal(saved.playerToken,'secret');assert.equal(saved.publicState,undefined);assert.equal(saved.privateState,undefined);socket.trigger('SessionTakenOver',{message:'Sesi diambil alih'});assert.equal(data.has(SESSION_KEY),false);assert.equal(client.publicState,null);assert.deepEqual(errors,['Sesi diambil alih']);}finally{client.destroy();}});
test('rejected receipt clears retry and surfaces reason',()=>{const {client,socket,errors}=fixture();try{const id=client.action('BUY');socket.trigger('property.receipt',{actionId:id,accepted:false,message:'Kas tidak cukup',errorCode:'INSUFFICIENT_FUNDS',revision:8});assert.equal(client.pending.size,0);assert.deepEqual(errors,['Kas tidak cukup']);}finally{client.destroy();}});
test('actual Rust property protocol: bot lobby, public/private snapshots, duplicate receipt, sync and result',{skip:!process.env.PROPERTY_E2E_URL,timeout:60000},async()=>{
  const socket=new MejaSocket(process.env.PROPERTY_E2E_URL.replace(/^http/,'ws')+'/ws'),errors=[],receipts=[];
  const client=new PropertyOnlineClient({socket,storage:null,onError:e=>errors.push(e.message)});
  const wait=async predicate=>{const deadline=Date.now()+15000;while(!predicate()){if(Date.now()>deadline)throw new Error(`Property E2E timed out: ${errors.join('; ')}`);await new Promise(r=>setTimeout(r,50));}};
  socket.on('property.receipt',p=>receipts.push(p));
  try{
    await client.create({name:'Uji UI Properti',maxPlayers:2,visibility:'private',config:{fillWithBots:true,botDifficulty:'EASY',botTakeoverEnabled:true}});
    await wait(()=>client.room?.isHost);assert.equal(client.room.status,'lobby');
    client.command('StartGame',{config:{fillWithBots:true,botDifficulty:'EASY'}});
    await wait(()=>client.privateState?.legalActions?.includes('ROLL'));
    assert.equal(client.publicState.players.length,2);assert.equal(client.publicState.players.filter(p=>p.controller==='BOT').length,1);assert.equal(client.privateState.playerId,client.session.playerId);
    assert.equal(JSON.stringify(client.publicState).includes('heldCardIds'),false);assert.equal(JSON.stringify(client.publicState).includes('pendingTrade'),false);
    const before=client.publicState.revision,id=client.action('ROLL'),wire=client.pending.get(id).envelope;socket.emit('property.action',wire);
    await wait(()=>receipts.filter(p=>p.actionId===id).length>=2&&client.publicState.revision>before);
    assert.equal(receipts.filter(p=>p.actionId===id).every(p=>p.accepted),true);assert.equal(new Set(receipts.filter(p=>p.actionId===id).map(p=>p.revision)).size,1);
    await client.sync();assert.equal(client.publicState.revision,client.privateState.revision);assert.equal(client.publicState.matchId,client.privateState.matchId);
    if(client.privateState.legalActions.includes('BUY')){client.action('BUY');await wait(()=>client.pending.size===0);}
    await wait(()=>client.privateState?.legalActions?.includes('SURRENDER'));
    client.action('SURRENDER');await wait(()=>client.publicState?.result?.length===2);
    assert.equal(client.publicState.players.find(p=>p.playerId===client.session.playerId).status,'BANKRUPT');
    assert.equal(errors.length,0,errors.join('; '));
  }finally{client.leave();client.destroy();}
});
test('actual Rust private approval, bilateral counter/accept/cancel and authenticated reconnect',{skip:!process.env.PROPERTY_E2E_URL,timeout:60000},async()=>{
  const errors=[],clients=[];const make=(storage=null)=>{const c=new PropertyOnlineClient({socket:new MejaSocket(process.env.PROPERTY_E2E_URL.replace(/^http/,'ws')+'/ws'),storage,onError:e=>errors.push(e.message)});clients.push(c);return c;};
  const wait=async predicate=>{const deadline=Date.now()+18000;while(!predicate()){if(Date.now()>deadline)throw new Error(`Bilateral E2E timed out: ${errors.join('; ')}`);await new Promise(r=>setTimeout(r,50));}};
  let host=make();const data=new Map(),storage={setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k),removeItem:k=>data.delete(k)};let guest=make(storage);
  try{
    await host.create({name:'Host perdagangan',maxPlayers:2,visibility:'private',config:{fillWithBots:false}});await guest.join(host.session.code,'Tamu perdagangan');
    assert.ok(guest.joinRequest?.requestToken);await wait(()=>host.room.joinRequests?.length===1);
    host.command('RespondJoinRequest',{requestId:host.room.joinRequests[0].id,accept:true});await wait(()=>guest.session?.playerId);
    host.command('SetReady',{ready:true});guest.command('SetReady',{ready:true});await wait(()=>host.room.players?.every(p=>p.ready));host.command('StartGame',{config:{fillWithBots:false}});await wait(()=>host.publicState&&guest.privateState);
    const token=guest.session.playerToken;guest.destroy();guest=make(storage);assert.equal(await guest.resume(),true);await wait(()=>guest.privateState?.playerId);assert.equal(guest.session.playerToken,token);
    await wait(()=>[host,guest].some(c=>c.privateState?.legalActions?.includes('OFFER_TRADE')));
    const actor=[host,guest].find(c=>c.privateState.legalActions.includes('OFFER_TRADE')),other=actor===host?guest:host;
    actor.action('OFFER_TRADE',{targetSeat:other.privateState.seat,offer:{cash:100},request:{cash:50}});await wait(()=>other.privateState?.legalActions.includes('COUNTER_TRADE'));
    assert.equal(other.privateState.pendingTrade.terms.offer.cash,100);assert.equal(actor.publicState.decision.kind,'WAITING_DECISION');assert.equal(JSON.stringify(actor.publicState).includes('terms'),false);
    other.action('COUNTER_TRADE',{offer:{cash:60},request:{cash:30}});await wait(()=>actor.privateState?.legalActions.includes('ACCEPT_TRADE'));
    actor.action('ACCEPT_TRADE');await wait(()=>!actor.pending.size&&!other.privateState?.pendingTrade);
    await wait(()=>actor.privateState?.legalActions.includes('OFFER_TRADE'));
    actor.action('OFFER_TRADE',{targetSeat:other.privateState.seat,offer:{cash:1},request:{cash:0}});await wait(()=>actor.privateState?.legalActions.includes('CANCEL_TRADE')&&!actor.pending.size);actor.action('CANCEL_TRADE');await wait(()=>!actor.privateState?.pendingTrade&&!actor.pending.size);
    actor.action('SURRENDER');await wait(()=>actor.publicState.result);assert.equal(errors.length,0,errors.join('; '));
  }finally{for(const c of clients){c.leave();c.destroy();}}
});
