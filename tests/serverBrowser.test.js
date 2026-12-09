import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import { UnoRoomManager } from '../server/games/uno-klasik/roomManager.js';

async function httpJson(baseUrl, path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  return { status: res.status, data };
}

describe('Server Browser, Public/Private Visibility & Join Requests', () => {
  it('lists UNO public & private rooms and enforces approval on private directory joins', () => {
    const unoMgr = new UnoRoomManager();
    try {
      const pubRes = unoMgr.createRoom({
        hostName: 'HostPub',
        maxPlayers: 4,
        visibility: 'public',
        fillWithBots: true
      });
      const privRes = unoMgr.createRoom({
        hostName: 'HostPriv',
        maxPlayers: 3,
        visibility: 'private'
      });

      assert.equal(pubRes.room.visibility, 'public');
      assert.equal(privRes.room.visibility, 'private');

      const listed = unoMgr.listRooms();
      assert.equal(listed.length, 2);
      const privEntry = listed.find((r) => r.code === privRes.room.code);
      assert.equal(privEntry.visibility, 'private');
      assert.equal(privEntry.status, 'lobby');
      assert.equal(privEntry.hostName, 'HostPriv');
      assert.equal(privEntry.playerCount, 1);

      // Public room allows direct directory join
      const joinedPub = unoMgr.joinRoom({
        code: pubRes.room.code,
        guestName: 'TamuPub',
        viaDirectory: true
      });
      assert.equal(joinedPub.room.players.length, 2);

      // Private room rejects ALL direct joins (both directory and by-code) unless Host approves
      assert.throws(
        () =>
          unoMgr.joinRoom({
            code: privRes.room.code,
            guestName: 'TamuPriv',
            viaDirectory: true
          }),
        (err) => err.statusCode === 403 && err.code === 'PRIVATE_ROOM_REQUIRES_APPROVAL'
      );
      assert.throws(
        () =>
          unoMgr.joinRoom({
            code: privRes.room.code,
            guestName: 'TamuCodePriv',
            viaDirectory: false
          }),
        (err) => err.statusCode === 403 && err.code === 'PRIVATE_ROOM_REQUIRES_APPROVAL'
      );

      // Guest sends join request to private room
      const reqRes = unoMgr.requestJoin({
        code: privRes.room.code,
        guestName: 'BudiReq'
      });
      assert.equal(reqRes.status, 'pending');
      assert.ok(reqRes.requestId && reqRes.requestToken);

      // Host sees pending request; guest status is pending
      const hostView = unoMgr.getRoomState({
        code: privRes.room.code,
        playerId: privRes.playerId,
        playerToken: privRes.playerToken
      });
      assert.equal(hostView.joinRequests.length, 1);
      assert.equal(hostView.joinRequests[0].name, 'BudiReq');
      assert.equal(hostView.joinRequests[0].token, undefined);

      const pendingPoll = unoMgr.getJoinRequestStatus({
        code: privRes.room.code,
        requestId: reqRes.requestId,
        requestToken: reqRes.requestToken
      });
      assert.equal(pendingPoll.status, 'pending');

      // Host accepts request
      const afterApprove = unoMgr.respondJoinRequest({
        code: privRes.room.code,
        playerId: privRes.playerId,
        playerToken: privRes.playerToken,
        requestId: reqRes.requestId,
        accept: true
      });
      assert.equal(afterApprove.joinRequests.length, 0);
      assert.equal(afterApprove.players.length, 2);
      assert.equal(afterApprove.players[1].name, 'BudiReq');

      //Requester polls and receives credentials + serialized room
      const approvedPoll = unoMgr.getJoinRequestStatus({
        code: privRes.room.code,
        requestId: reqRes.requestId,
        requestToken: reqRes.requestToken
      });
      assert.equal(approvedPoll.status, 'approved');
      assert.ok(approvedPoll.playerId && approvedPoll.playerToken);
      assert.equal(approvedPoll.room.viewerPlayerId, approvedPoll.playerId);

      // Non-host cannot see or respond to another request
      const req2 = unoMgr.requestJoin({
        code: privRes.room.code,
        guestName: 'DitolakGuest'
      });
      const guestView = unoMgr.getRoomState({
        code: privRes.room.code,
        playerId: approvedPoll.playerId,
        playerToken: approvedPoll.playerToken
      });
      assert.deepEqual(guestView.joinRequests, []);

      assert.throws(
        () =>
          unoMgr.respondJoinRequest({
            code: privRes.room.code,
            playerId: approvedPoll.playerId,
            playerToken: approvedPoll.playerToken,
            requestId: req2.requestId,
            accept: true
          }),
        (err) => err.statusCode === 403
      );

      // Host rejects req2
      unoMgr.respondJoinRequest({
        code: privRes.room.code,
        playerId: privRes.playerId,
        playerToken: privRes.playerToken,
        requestId: req2.requestId,
        accept: false
      });
      const rejectedPoll = unoMgr.getJoinRequestStatus({
        code: privRes.room.code,
        requestId: req2.requestId,
        requestToken: req2.requestToken
      });
      assert.equal(rejectedPoll.status, 'rejected');

      // Pending req stays open when host starts game if empty seats remain, and host can ACC mid-game
      const req3 = unoMgr.requestJoin({
        code: privRes.room.code,
        guestName: 'LateGuest'
      });
      unoMgr.setReady({
        code: privRes.room.code,
        playerId: approvedPoll.playerId,
        playerToken: approvedPoll.playerToken,
        ready: true
      });
      unoMgr.startGame({
        code: privRes.room.code,
        playerId: privRes.playerId,
        playerToken: privRes.playerToken
      });
      const afterStartPoll = unoMgr.getJoinRequestStatus({
        code: privRes.room.code,
        requestId: req3.requestId,
        requestToken: req3.requestToken
      });
      assert.equal(afterStartPoll.status, 'pending');

      // Host approves LateGuest mid-game -> joins watching until next round
      const midAcc = unoMgr.respondJoinRequest({
        code: privRes.room.code,
        playerId: privRes.playerId,
        playerToken: privRes.playerToken,
        requestId: req3.requestId,
        accept: true
      });
      const lateSeat = midAcc.players.find((p) => p.name === 'LateGuest');
      assert.ok(lateSeat);
      assert.equal(lateSeat.waitingNextRound, true);

      const midAccPoll = unoMgr.getJoinRequestStatus({
        code: privRes.room.code,
        requestId: req3.requestId,
        requestToken: req3.requestToken
      });
      assert.equal(midAccPoll.status, 'approved');

      // Listed directory now shows privRes as playing
      const playingList = unoMgr.listRooms();
      const updatedPriv = playingList.find((r) => r.code === privRes.room.code);
      assert.equal(updatedPriv.status, 'playing');
    } finally {
      unoMgr.dispose();
    }
  });

  it('supports Meja Memori server directory, visibility config toggle, and HTTP request/approval lifecycle', async () => {
    const roomManager = new RoomManager();
    const unoRoomManager = new UnoRoomManager();
    const server = createAppServer(roomManager, { unoRoomManager, disableRateLimit: true });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Create private Meja Memori room via HTTP
      const createMem = await httpJson(baseUrl, '/api/rooms', {
        method: 'POST',
        body: {
          hostName: 'RakaHost',
          cardCount: 16,
          maxPlayers: 4,
          visibility: 'private'
        }
      });
      assert.equal(createMem.status, 201);
      const memCode = createMem.data.room.code;
      const hostId = createMem.data.playerId;
      assert.equal(createMem.data.room.visibility, 'private');

      // Create public UNO room via HTTP
      const createUno = await httpJson(baseUrl, '/api/uno/rooms', {
        method: 'POST',
        body: {
          hostName: 'SitiUno',
          visibility: 'public'
        }
      });
      assert.equal(createUno.status, 201);
      assert.equal(createUno.data.room.visibility, 'public');

      // Check GET /api/rooms and GET /api/uno/rooms
      const memList = await httpJson(baseUrl, '/api/rooms');
      assert.equal(memList.status, 200);
      assert.equal(memList.data.rooms.length, 1);
      assert.equal(memList.data.rooms[0].code, memCode);
      assert.equal(memList.data.rooms[0].visibility, 'private');
      assert.equal(memList.data.rooms[0].status, 'lobby');

      const unoList = await httpJson(baseUrl, '/api/uno/rooms');
      assert.equal(unoList.status, 200);
      assert.equal(unoList.data.rooms.length, 1);
      assert.equal(unoList.data.rooms[0].code, createUno.data.room.code);
      assert.equal(unoList.data.rooms[0].visibility, 'public');

      // Direct joins (directory & code) on private Meja Memori room blocked
      const directAttempt = await httpJson(baseUrl, `/api/rooms/${memCode}/join`, {
        method: 'POST',
        body: { guestName: 'IllegalDirect', viaDirectory: true }
      });
      assert.equal(directAttempt.status, 403);
      const codeAttempt = await httpJson(baseUrl, `/api/rooms/${memCode}/join`, {
        method: 'POST',
        body: { guestName: 'IllegalByCode', viaDirectory: false }
      });
      assert.equal(codeAttempt.status, 403);

      // Request join + cancel flow
      const reqCancel = await httpJson(baseUrl, `/api/rooms/${memCode}/request-join`, {
        method: 'POST',
        body: { guestName: 'CancelGuest' }
      });
      assert.equal(reqCancel.status, 201);
      const cancelRes = await httpJson(baseUrl, `/api/rooms/${memCode}/cancel-request`, {
        method: 'POST',
        body: { requestId: reqCancel.data.requestId, requestToken: reqCancel.data.requestToken }
      });
      assert.equal(cancelRes.status, 200);

      // Request join + Host ACC via HTTP
      const reqAcc = await httpJson(baseUrl, `/api/rooms/${memCode}/request-join`, {
        method: 'POST',
        body: { guestName: 'AcceptedMem' }
      });
      assert.equal(reqAcc.status, 201);

      const respondAcc = await httpJson(baseUrl, `/api/rooms/${memCode}/respond-request`, {
        method: 'POST',
        headers: { 'X-Player-Token': createMem.data.playerToken },
        body: {
          playerId: hostId,
          requestId: reqAcc.data.requestId,
          accept: true
        }
      });
      assert.equal(respondAcc.status, 200);
      assert.equal(respondAcc.data.room.players.length, 2);
      assert.equal(respondAcc.data.room.players[1].name, 'AcceptedMem');

      const pollMem = await httpJson(baseUrl, `/api/rooms/${memCode}/request-status`, {
        method: 'POST',
        body: {
          requestId: reqAcc.data.requestId,
          requestToken: reqAcc.data.requestToken
        }
      });
      assert.equal(pollMem.status, 200);
      assert.equal(pollMem.data.status, 'approved');
      assert.equal(pollMem.data.playerIndex, 1);

      // Host switches room visibility from private to public via /config
      const toggleVis = await httpJson(baseUrl, `/api/rooms/${memCode}/config`, {
        method: 'POST',
        headers: { 'X-Player-Token': createMem.data.playerToken },
        body: { playerId: hostId, visibility: 'public' }
      });
      assert.equal(toggleVis.status, 200);
      assert.equal(toggleVis.data.room.visibility, 'public');
    } finally {
      roomManager.dispose();
      unoRoomManager.dispose();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
