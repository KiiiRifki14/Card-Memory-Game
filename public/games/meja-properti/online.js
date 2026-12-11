import { MejaSocket } from '../../js/core/wsClient.js?v=property1';

export const SESSION_KEY='meja-properti-session-v1';
export function actionEnvelope(state,type,payload={},actionId=globalThis.crypto?.randomUUID?.() || `p_${Date.now()}_${Math.random().toString(36).slice(2)}`){
  if(!state?.matchId)throw new Error('Keadaan pertandingan belum tersedia.');
  return {roomId:state.roomCode,matchId:state.matchId,actionId,expectedRevision:state.revision,turnId:state.turnId,decisionId:state.decisionId??null,type,payload};
}
export class PropertyOnlineClient {
  constructor({onChange=()=>{},onError=()=>{},onChat=()=>{},onEmote=()=>{},onVoice=()=>{},onRoomState=()=>{},socket=new MejaSocket(),storage=globalThis.sessionStorage}={}) {
    this.socket=socket;this.storage=storage;this.onChange=onChange;this.onError=onError;this.onChat=onChat;this.onEmote=onEmote;this.onVoice=onVoice;this.onRoomState=onRoomState;this.room=null;this.publicState=null;this.privateState=null;this.pending=new Map();this.status='idle';this.bindings=[];this.session=null;this.syncing=false;this.privateFuture=null;
    const bind=(event,fn)=>{socket.on(event,fn);this.bindings.push([event,fn]);};
    bind('RoomJoined',p=>{if(p.gameId!=='meja-properti')return;this.session={code:p.code,playerId:p.playerId,playerToken:p.playerToken,expectedGameId:'meja-properti'};this.save();socket.setReconnectSession(this.session,()=>this.invalidate('Sesi tidak lagi tersedia.'));this.applyRoom(p.room);this.retryPending();});
    bind('RoomState',room=>{if(room?.publicState?.matchId===this.publicState?.matchId||room?.code===this.session?.code)this.applyRoom(room);});
    bind('ChatMessage',p=>{if(this.code)this.onChat(p);});
    bind('EmoteCast',p=>{if(this.code)this.onEmote(p);});
    bind('VoiceSignal',p=>{if(this.code)this.onVoice(p);});
    bind('property.snapshot',p=>this.applySnapshot(p));
    bind('property.event',p=>{if(p.matchId!==this.publicState?.matchId)return;if(p.revision>this.publicState.revision)this.queueSync(p.revision);});
    bind('property.private',p=>{if(p.matchId!==this.publicState?.matchId)return;if(p.revision===this.publicState.revision){this.privateState=p.privateDelta;this.changed();}else if(p.revision>this.publicState.revision){this.privateFuture=p;this.queueSync(p.revision);}});
    bind('property.receipt',p=>{const pending=this.pending.get(p.actionId);if(!pending)return;clearTimeout(pending.timer);this.pending.delete(p.actionId);if(!p.accepted)this.onError(new Error(p.message||'Aksi ditolak. Silakan periksa keadaan meja.'));this.queueSync(p.revision);this.changed();});
    bind('connection',s=>{this.status=s;this.changed();});
    bind('Error',p=>{if(this.session){this.onError(new Error(p.message||'Permintaan gagal.'));if(['ROOM_NOT_FOUND','UNAUTHORIZED','FORBIDDEN','ROOM_CLOSED'].includes(p.code))this.invalidate(p.message);}});
    bind('SessionTakenOver',p=>this.invalidate(p.message||'Sesi diambil alih oleh tab lain.'));
    bind('Kicked',p=>this.invalidate(p.message||'Anda keluar dari meja.'));
  }
  get code(){return this.session?.code||this.room?.code||'';}
  get playerId(){return this.session?.playerId||'';}
  get isSpectator(){return Boolean(this.room?.isSpectator);}
  changed(){this.onChange(this);}
  save(){try{this.storage?.setItem(SESSION_KEY,JSON.stringify(this.session));}catch{}}
  invalidate(message){this.socket.clearReconnectSession();this.session=null;this.room=null;this.publicState=null;this.privateState=null;for(const p of this.pending.values())clearTimeout(p.timer);this.pending.clear();try{this.storage?.removeItem(SESSION_KEY);}catch{}this.onError(new Error(message));this.changed();}
  applyRoom(room){if(!room)return;this.room=room;this.onRoomState(room);if(room.publicState)this.applySnapshot({publicState:room.publicState,privateState:room.privateState,matchId:room.publicState.matchId,revision:room.publicState.revision,serverTime:room.publicState.serverTime});else {this.publicState=null;this.privateState=null;this.changed();}}
  applySnapshot(p){
    if(!p.publicState)return;
    if(this.session?.code&&p.publicState.roomCode!==this.session.code)return;
    if(this.publicState?.matchId===p.matchId&&p.revision<this.publicState.revision)return;
    this.publicState=p.publicState;this.privateState=p.privateState?.revision===p.revision&&p.privateState.matchId===p.matchId?p.privateState:null;this.timeOffset=(p.serverTime??p.publicState.serverTime??Date.now())-Date.now();
    if(this.privateFuture?.matchId===p.matchId&&this.privateFuture.revision===p.revision){this.privateState=this.privateFuture.privateDelta;this.privateFuture=null;}
    this.changed();
  }
  async resume(){let saved;try{saved=JSON.parse(this.storage?.getItem(SESSION_KEY)||'null');}catch{}if(!saved?.code||!saved.playerToken)return false;await this.socket.request('JoinRoom',{...saved,expectedGameId:'meja-properti'},'RoomJoined');return true;}
  async create({name,maxPlayers,visibility,config}){await this.socket.request('CreateRoom',{game:'meja-properti',playerName:name,maxPlayers,visibility,config},'RoomJoined');}
  async join(code,name,viaDirectory=false){const clean=code.trim().toUpperCase();try{await this.socket.request('JoinRoom',{code:clean,guestName:name,expectedGameId:'meja-properti',viaDirectory},'RoomJoined');}catch(e){if(e.code!=='PRIVATE_ROOM_REQUIRES_APPROVAL')throw e;const {payload}=await this.socket.request('RequestJoin',{code:clean,guestName:name,expectedGameId:'meja-properti'},'JoinRequestCreated');this.joinRequest={code:clean,requestId:payload.requestId,requestToken:payload.requestToken,hostName:payload.hostName};this.changed();this.pollJoin();}}
  pollJoin(){clearTimeout(this.joinTimer);this.joinTimer=setTimeout(async()=>{if(!this.joinRequest)return;try{const {payload}=await this.socket.request('CheckJoinRequest',this.joinRequest,'JoinRequestStatus');if(payload.status==='approved'){const code=payload.code||this.joinRequest.code;this.joinRequest=null;await this.socket.request('JoinRoom',{code,playerId:payload.playerId,playerToken:payload.playerToken,expectedGameId:'meja-properti'},'RoomJoined');}else if(payload.status==='pending'){this.pollJoin();}else{this.joinRequest=null;this.onError(new Error(payload.message||'Permintaan masuk ditolak atau kedaluwarsa.'));this.changed();}}catch(e){this.onError(e);this.pollJoin();}},1800);}
  cancelJoin(){clearTimeout(this.joinTimer);if(this.joinRequest){const {code,requestId,requestToken}=this.joinRequest;this.socket.emit('CancelJoinRequest',{code,requestId,requestToken});}this.joinRequest=null;this.changed();}
  async list(){const {payload}=await this.socket.request('ListRooms',{game:'meja-properti'},'RoomList');return payload.rooms||[];}
  queueSync(revision){clearTimeout(this.syncTimer);this.syncTimer=setTimeout(()=>{if(this.publicState&&(this.publicState.revision<revision||!this.privateState))this.sync();},1100);}
  async sync(){if(!this.publicState||!this.session||this.syncing)return;this.syncing=true;try{const wait=Math.max(0,1100-(Date.now()-(this.lastSyncAt||0)));if(wait)await new Promise(resolve=>setTimeout(resolve,wait));if(!this.session||!this.publicState)return;this.lastSyncAt=Date.now();await this.socket.request('property.sync',{roomId:this.session.code,matchId:this.publicState.matchId,lastRevision:this.publicState.revision},'property.snapshot');}catch(e){this.onError(e);}finally{this.syncing=false;}}
  action(type,payload={}){
    if(this.pending.size)throw new Error('Menunggu tanda terima aksi sebelumnya.');
    if(this.status!=='connected')throw new Error('Koneksi terputus. Tunggu sambungan pulih.');
    if(this.publicState?.pause)throw new Error('Meja sedang dijeda. Tunggu permainan dilanjutkan.');
    if(this.privateState?.controller!=='HUMAN')throw new Error('Kursi sedang dikendalikan bot.');
    if(!this.privateState?.legalActions?.includes(type))throw new Error('Aksi ini belum tersedia untuk kursi Anda.');
    const envelope=actionEnvelope(this.publicState,type,payload);this.pending.set(envelope.actionId,{envelope,attempts:0,timer:null});this.sendPending(envelope.actionId);this.changed();return envelope.actionId;
  }
  sendPending(id){const p=this.pending.get(id);if(!p)return;clearTimeout(p.timer);if(this.socket.isOpen()){this.socket.emit('property.action',p.envelope);p.attempts++;}p.timer=setTimeout(()=>{if(p.attempts>=4){this.onError(new Error('Tanda terima belum diterima. Sambungkan ulang untuk memeriksa aksi.'));this.sync();return;}this.sendPending(id);},4000);}
  retryPending(){for(const id of this.pending.keys())this.sendPending(id);}
  command(type,payload){if(!this.socket.emit(type,payload))throw new Error('Koneksi belum siap.');}
  async sendChat(message){if(!this.code||!this.playerId)throw new Error('Belum berada di room.');const {payload}=await this.socket.request('SendChat',{message},'ChatMessage');return {ok:true,message:payload};}
  async sendEmote(emoteId){if(!this.code||!this.playerId)return null;return {ok:this.socket.emit('SendEmote',{emoteId})};}
  async sendVoiceSignal({kind,toPeer=null,data=null}={}){if(!this.code||!this.playerId)return null;return {ok:this.socket.emit('VoiceSignal',{kind,toPeer,data})};}
  leave(){this.cancelJoin();this.socket.emit('LeaveRoom');this.socket.clearReconnectSession();try{this.storage?.removeItem(SESSION_KEY);}catch{}this.session=null;this.room=null;this.publicState=null;this.privateState=null;for(const p of this.pending.values())clearTimeout(p.timer);this.pending.clear();this.changed();}
  destroy(){clearTimeout(this.joinTimer);clearTimeout(this.syncTimer);for(const p of this.pending.values())clearTimeout(p.timer);for(const [event,fn]of this.bindings)this.socket.off(event,fn);this.socket.disconnect();}
}

