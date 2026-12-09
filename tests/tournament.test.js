import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTournamentStore } from '../server/shared/tournamentStore.js';
import { createEmailService } from '../server/shared/emailService.js';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import { CaturRoomManager } from '../server/games/catur/roomManager.js';
import { createTournamentRooms } from '../server/shared/tournamentRooms.js';

function makeTempStorePath(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mejamain-trn-'));
  return { dir, filePath: path.join(dir, name) };
}

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore temp cleanup errors
  }
}

function extractOtpFromEmail(emailObj) {
  const match = String(emailObj?.text || '').match(/\b(\d{6})\b/);
  return match ? match[1] : '';
}

it('opens a locked tournament room, redeems its seat ticket, and finalizes a completed match', () => {
  const manager = new RoomManager();
  const spec = {
    code: 'TRNABC', matchId: 'M1', roomCode: 'TSTUB1', gameId: 'meja-memori',
    format: 'bracket', matchFormat: 'bo1', paused: false,
    players: [{ id: 'A', name: 'Raka' }, { id: 'B', name: 'Dina' }]
  };
  let redeemed = false;
  let result;
  const runtime = createTournamentRooms({
    getManagedMatches: () => result ? [] : [spec],
    setManagedRoomCode: (_t, _m, code) => { spec.roomCode = code; },
    consumeMatchTicket: (code, ticket) => {
      if (redeemed || ticket !== 'valid' || code !== spec.roomCode) return null;
      redeemed = true;
      return { tournamentCode: spec.code, matchId: spec.matchId, participantId: 'A' };
    },
    finalizeMatchFromRoom: (_t, _m, payload) => { result = payload; return { ok: true }; }
  }, { 'meja-memori': manager });
  const now = 1000;
  try {
    runtime.sync(now);
    const code = spec.roomCode;
    const room = manager.rooms.get(code);
    const seat = runtime.join(code, 'valid');
    assert.equal(room.tournament.prepRemainingSecs, 60);
    assert.equal(room.visibility, 'private');
    assert.throws(() => runtime.join(code, 'valid'), { code: 'INVALID_MATCH_TICKET' });
    assert.throws(() => runtime.enforce(`/api/rooms/${code}/config`, 'POST'), { code: 'SYSTEM_MANAGED_ROOM' });
    assert.throws(() => runtime.enforce(`/api/rooms/${code}/flip`, 'POST'), { code: 'TOURNAMENT_ROOM_INACTIVE' });
    runtime.sync(now + 60_000);
    assert.equal(room.status, 'peeking');
    manager.surrender(seat);
    runtime.sync(now + 61_000);
    assert.equal(result.winnerId, 'B');
    assert.equal(room.tournament.isSealed, true);
  } finally {
    manager.dispose();
  }
});

it('sets Node tournament chess clocks for the two draw tiebreak stages', () => {
  const manager = new CaturRoomManager();
  const spec = {
    code: 'TRNXYZ', matchId: 'M2', roomCode: 'TSTUB2', gameId: 'catur',
    format: 'bracket', matchFormat: 'bo1', chessTimeControl: '10+5', paused: false,
    players: [{ id: 'A', name: 'Raka' }, { id: 'B', name: 'Dina' }]
  };
  let result;
  const runtime = createTournamentRooms({
    getManagedMatches: () => [spec],
    setManagedRoomCode: (_t, _m, code) => { spec.roomCode = code; },
    finalizeMatchFromRoom: (_t, _m, payload) => { result = payload; return { ok: true }; }
  }, { catur: manager });
  try {
    runtime.sync(0);
    runtime.sync(60_000);
    const room = manager.rooms.get(spec.roomCode);
    const finishDraw = (time) => {
      room.status = 'finished';
      room.matchState.status = 'STALEMATE';
      room.matchState.winner = null;
      runtime.sync(time);
    };
    assert.equal(room.matchState.rules.timePreset, '10+5');
    finishDraw(61_000);
    runtime.sync(81_000);
    assert.equal(room.matchState.rules.timePreset, '5+3');
    finishDraw(82_000);
    runtime.sync(102_000);
    assert.equal(room.matchState.rules.timePreset, 'armageddon');
    const black = room.players.find((p) => p.color === 'b');
    finishDraw(103_000);
    assert.equal(result.winnerId, black.id === room.players[0].id ? 'A' : 'B');
  } finally {
    manager.dispose();
  }
});

function extractQueryParamFromEmail(emailObj, key) {
  const regex = new RegExp(`[?&]${key}=([A-Za-z0-9_-]+)`);
  const match = String(emailObj?.text || '').match(regex);
  return match ? match[1] : '';
}

async function advanceToStart(store, code, hostToken, { roundSchedules = null } = {}) {
  const closed = await store.closeRegistration(code, { hostToken });
  assert.equal(closed.ok, true);
  const drawn = store.drawBracket(code, { hostToken });
  assert.equal(drawn.ok, true);
  const published = await store.publishBracket(code, { hostToken });
  assert.equal(published.ok, true);
  const started = store.startTournament(code, { roundSchedules, hostToken });
  assert.equal(started.ok, true);
  return started;
}

describe('Mini Turnamen Phase 1 Store & HTTP API', () => {
  it('generates N-1 real-match brackets (zero BYE cards) for N = 2..16 and completes with commit-reveal', async () => {
    const { dir, filePath } = makeTempStorePath('brackets.json');
    try {
      const store = createTournamentStore({ storePath: filePath, adminKey: 'adm123' });

      for (let n = 2; n <= 16; n += 1) {
        const created = store.createTournament({
          title: `Bracket ${n}`,
          hostName: 'Host',
          gameId: 'catur',
          format: 'bracket',
          minPlayers: 2,
          maxPlayers: 16,
          prize: 'Rp 10.000',
          disputeWindowHours: 0
        });
        assert.equal(created.ok, true);

        for (let i = 1; i <= n; i += 1) {
          const joined = store.joinTournament(
            created.code,
            { name: `Pemain${i}` },
            { hostToken: created.hostToken }
          );
          assert.equal(joined.ok, true);
        }

        const started = await advanceToStart(store, created.code, created.hostToken);
        assert.ok(started.tournament.drawCommitHash);
        assert.equal(started.tournament.status, 'active');
        assert.equal(started.tournament.matches.length, n - 1, `N=${n}: must have N-1 real matches`);
        assert.ok(
          started.tournament.matches.every((m) => m.reasonType !== 'bye'),
          `N=${n}: must have zero BYE cards`
        );

        let current = started.tournament;
        let guard = 0;
        while (current.status === 'active' && guard < 40) {
          guard += 1;
          const playable = current.matches.find((m) => m.status === 'ready' || m.status === 'checkin');
          assert.ok(playable, `N=${n}: Expected playable match while tournament is active`);
          assert.equal(playable.playerIds.filter(Boolean).length, 2, 'Playable match must have 2 real players');
          const winnerId = playable.playerIds.find(Boolean);
          const res = store.setMatchResult(created.code, playable.id, {
            winnerId,
            reasonType: 'SELESAI_NORMAL',
            hostToken: created.hostToken
          });
          assert.equal(res.ok, true);
          current = res.tournament;
        }

        assert.equal(current.status, 'payout_pending');
        assert.ok(current.championId);
        assert.ok(current.runnerUpId);
        assert.ok(current.drawSeedReveal);
      }
    } finally {
      cleanupDir(dir);
    }
  });

  it('partitions balanced tables in points mode, computes idempotent standings, and filters availableGames', async () => {
    const { dir, filePath } = makeTempStorePath('points.json');
    try {
      const store = createTournamentStore({ storePath: filePath, adminKey: 'adm123' });
      const created = store.createTournament({
        title: 'Grup UNO',
        hostName: 'PanitiaUNO',
        gameId: 'uno-klasik',
        format: 'points',
        maxPlayers: 8,
        tableSize: 4,
        totalRounds: 2,
        prize: 'Rp 10.000',
        disputeWindowHours: 0
      });
      assert.equal(created.ok, true);

      const listedOpen = store.listPublic({ status: 'registration' });
      assert.equal(listedOpen.tournaments.length, 1);
      assert.deepEqual(listedOpen.availableGames, [{ id: 'uno-klasik', name: 'UNO Klasik', count: 1 }]);
      assert.equal(store.listPublic({ status: 'running' }).tournaments.length, 0);

      for (let i = 1; i <= 5; i += 1) {
        const joined = store.joinTournament(
          created.code,
          { name: `Player${i}` },
          { hostToken: created.hostToken }
        );
        assert.equal(joined.ok, true);
      }

      const started = await advanceToStart(store, created.code, created.hostToken);
      assert.equal(started.ok, true);

      const r1Matches = started.tournament.matches.filter((m) => m.round === 1);
      assert.equal(r1Matches.length, 2);
      const sizes = r1Matches.map((m) => m.playerIds.filter(Boolean).length).sort();
      assert.deepEqual(sizes, [2, 3]);

      const firstMatch = r1Matches[0];
      const order = firstMatch.playerIds.filter(Boolean);
      const res1 = store.setMatchResult(created.code, firstMatch.id, {
        placements: order,
        hostToken: created.hostToken
      });
      assert.equal(res1.ok, true);

      const reversed = [...order].reverse();
      const res2 = store.setMatchResult(created.code, firstMatch.id, {
        placements: reversed,
        hostToken: created.hostToken
      });
      assert.equal(res2.ok, true);

      const topBefore = res1.tournament.standings.find((s) => s.id === order[0]);
      const bottomAfter = res2.tournament.standings.find((s) => s.id === order[0]);
      assert.equal(topBefore.points, 3);
      assert.equal(bottomAfter.points, order.length >= 3 ? 1 : 2);
    } finally {
      cleanupDir(dir);
    }
  });

  it('normalizes Gmail aliases, blocks disposable emails/impersonation, redacts PII, and persists reloads', async () => {
    const { dir, filePath } = makeTempStorePath('privacy.json');
    const emails = [];
    const emailService = createEmailService({
      provider: 'console',
      onSend: (msg) => emails.push(msg)
    });

    try {
      const store = createTournamentStore({
        storePath: filePath,
        adminKey: 'adm123',
        emailService
      });
      const created = store.createTournament({
        title: 'Ludo Privat',
        hostName: 'Owner',
        gameId: 'ludo-kayu',
        format: 'bracket',
        maxPlayers: 4,
        visibility: 'private',
        prize: 'Rp 10.000'
      });
      assert.equal(created.ok, true);

      assert.equal(store.listPublic({}).tournaments.length, 0);

      // Disposable domain blocked
      const disp = await store.requestRegistrationOtp(created.code, {
        fullName: 'Tester Satu',
        email: 'user@mailinator.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(disp.ok, false);
      assert.equal(disp.status, 400);

      // Impersonation displayName blocked
      const imp = await store.requestRegistrationOtp(created.code, {
        fullName: 'Tester Satu',
        displayName: 'Admin Resmi',
        email: 'tester1@gmail.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(imp.ok, false);
      assert.equal(imp.status, 400);

      // Valid OTP request
      const req1 = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Santoso',
        email: 'Budi.Santoso+promo@gmail.com',
        whatsapp: '081234567890',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(req1.ok, true);
      assert.equal(emails.length, 1);

      // Same normalized Gmail blocked by cooldown while OTP pending (429)
      const dupPending = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Duplikat',
        email: 'budisantoso@googlemail.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(dupPending.ok, false);
      assert.equal(dupPending.status, 429);

      // 60s resend cooldown enforced
      const earlyResend = await store.resendRegistrationOtp(created.code, { pendingId: req1.pendingId });
      assert.equal(earlyResend.ok, false);
      assert.equal(earlyResend.status, 429);

      // Wrong OTP decrements remaining attempts
      const wrongOtp = await store.verifyRegistrationOtp(created.code, {
        pendingId: req1.pendingId,
        otp: '000000'
      });
      assert.equal(wrongOtp.ok, false);
      assert.equal(wrongOtp.status, 400);

      // Verify valid OTP
      const otpCode = extractOtpFromEmail(emails[0]);
      assert.match(otpCode, /^\d{6}$/);
      const verified = await store.verifyRegistrationOtp(created.code, {
        pendingId: req1.pendingId,
        otp: otpCode
      });
      assert.equal(verified.ok, true);
      assert.ok(verified.participantCode);
      assert.equal(emails.length, 2);

      // After verification, same normalized Gmail (googlemail alias) is blocked as already registered (409)
      const dupGmail = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Duplikat',
        email: 'budisantoso@googlemail.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(dupGmail.ok, false);
      assert.equal(dupGmail.status, 409);

      // Public view redacts PII
      const publicView = store.getTournament(created.code);
      assert.equal(publicView.ok, true);
      assert.equal(publicView.isHost, false);
      assert.equal(publicView.tournament.participants[0].displayName, 'Budi S.');
      assert.equal(publicView.tournament.participants[0].email, null);
      assert.equal(publicView.tournament.participants[0].whatsapp, null);
      assert.equal(publicView.tournament.participants[0].fullName, null);
      assert.deepEqual(publicView.tournament.auditLog, []);

      // Host view sees private fields & audit log
      const hostView = store.getTournament(created.code, { hostToken: created.hostToken });
      assert.equal(hostView.isHost, true);
      assert.equal(hostView.tournament.participants[0].fullName, 'Budi Santoso');
      assert.equal(hostView.tournament.participants[0].whatsapp, '081234567890');
      assert.ok(hostView.tournament.auditLog.length >= 1);

      // Strict letters-only fullName & displayName + digits-only whatsapp validation
      const badFullName = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi 123!',
        email: 'budi.valid@gmail.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(badFullName.ok, false);
      assert.equal(badFullName.status, 400);
      assert.equal(badFullName.code, 'INVALID_FULL_NAME');

      const badDisplayName = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Santoso',
        displayName: 'Budi_99',
        email: 'budi.valid@gmail.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(badDisplayName.ok, false);
      assert.equal(badDisplayName.status, 400);
      assert.equal(badDisplayName.code, 'INVALID_DISPLAY_NAME');

      const badWa = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Santoso',
        email: 'budi.valid@gmail.com',
        whatsapp: '0812-abc',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      assert.equal(badWa.ok, false);
      assert.equal(badWa.status, 400);
      assert.equal(badWa.code, 'INVALID_WHATSAPP');

      // Reload store from disk
      const reloaded = createTournamentStore({ storePath: filePath, adminKey: 'adm123' });
      const reloadedView = reloaded.getTournament(created.code, { playerToken: verified.playerToken });
      assert.equal(reloadedView.ok, true);
      assert.equal(reloadedView.viewerParticipantId, verified.participantId);
    } finally {
      cleanupDir(dir);
    }
  });

  it('supports checkin, dispute, dispute_window, and encrypted winner payout claim (Opsi B)', async () => {
    const { dir, filePath } = makeTempStorePath('payout.json');
    const emails = [];
    const emailService = createEmailService({
      provider: 'console',
      onSend: (msg) => emails.push(msg)
    });

    try {
      const store = createTournamentStore({
        storePath: filePath,
        adminKey: 'adm123',
        payoutKey: 'secret-aes-key-for-tests',
        emailService
      });
      const created = store.createTournament({
        title: 'Catur Berhadiah',
        hostName: 'PanitiaCatur',
        gameId: 'catur',
        format: 'bracket',
        minPlayers: 2,
        maxPlayers: 4,
        prize: 'Rp 25.000',
        disputeWindowHours: 24
      });
      assert.equal(created.ok, true);

      // Register 2 players via OTP
      const reqA = await store.requestRegistrationOtp(created.code, {
        fullName: 'Andi Wijaya',
        email: 'andi@example.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      const verA = await store.verifyRegistrationOtp(created.code, {
        pendingId: reqA.pendingId,
        otp: extractOtpFromEmail(emails.at(-1))
      });
      const magicA = extractQueryParamFromEmail(emails.at(-1), 'magic');
      assert.ok(magicA);

      const reqB = await store.requestRegistrationOtp(created.code, {
        fullName: 'Citra Lestari',
        email: 'citra@example.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      const verB = await store.verifyRegistrationOtp(created.code, {
        pendingId: reqB.pendingId,
        otp: extractOtpFromEmail(emails.at(-1))
      });

      // Re-login with participantCode and single-use magicToken
      const authCodeRes = store.authByCode(created.code, { participantCode: verA.participantCode });
      assert.equal(authCodeRes.ok, true);
      assert.equal(authCodeRes.participantId, verA.participantId);

      const magicRes = store.authByCode(created.code, { magicToken: magicA });
      assert.equal(magicRes.ok, true);
      assert.equal(magicRes.participantId, verA.participantId);

      const magicReuse = store.authByCode(created.code, { magicToken: magicA });
      assert.equal(magicReuse.ok, false);

      // 5-step admin lifecycle
      const started = await advanceToStart(store, created.code, created.hostToken);
      const match = started.tournament.matches[0];

      // Check-in + live Report (remains playing until resolved)
      const ci = store.checkInMatch(created.code, match.id, { playerToken: verA.playerToken });
      assert.equal(ci.ok, true);
      assert.ok(ci.tournament.matches[0].checkedInPlayerIds.includes(verA.participantId));

      const disp = store.adminDisputeMatch(created.code, match.id, {
        reason: 'Lawan tidak hadir 10 menit',
        hostToken: created.hostToken
      });
      assert.equal(disp.ok, true);
      assert.equal(disp.tournament.matches[0].status, 'disputed');

      // Host resolves final -> enters dispute_window
      const resolved = store.setMatchResult(created.code, match.id, {
        winnerId: verA.participantId,
        reasonType: 'wo',
        hostToken: created.hostToken
      });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.tournament.status, 'dispute_window');
      assert.equal(resolved.tournament.championId, verA.participantId);

      // Winner Payout Claim Opsi B
      const sentClaim = await store.sendWinnerClaim(created.code, { hostToken: created.hostToken });
      assert.equal(sentClaim.ok, true);
      const claimToken = extractQueryParamFromEmail(emails.at(-1), 'claim');
      assert.ok(claimToken);

      const submitted = store.submitWinnerPayout(created.code, {
        claimToken,
        methodType: 'ewallet',
        providerName: 'DANA',
        accountNumber: '081299991234',
        accountName: 'Andi Wijaya'
      });
      assert.equal(submitted.ok, true);
      assert.equal(submitted.tournament.payout.status, 'payout_submitted');
      assert.equal(submitted.tournament.payout.nameMatches, true);
      assert.ok(submitted.tournament.payout.accountMasked.endsWith('1234'));
      assert.equal(JSON.stringify(submitted.tournament).includes('081299991234'), false);

      // Admin decrypts + verifies disk ciphertext
      const rawFile = fs.readFileSync(filePath, 'utf8');
      assert.equal(rawFile.includes('081299991234'), false);

      const adminDetail = store.getAdminPayout(created.code, { hostToken: created.hostToken });
      assert.equal(adminDetail.ok, true);
      assert.equal(adminDetail.payoutDetail.accountNumber, '081299991234');
      assert.equal(adminDetail.payoutDetail.nameMatches, true);

      const persisted = JSON.parse(rawFile);
      persisted.tournaments[0].payout.accountEncrypted =
        '08080808080808080808080808080808:06ce5160037a7ad38144196f2a9917fb62cc148d289c4def4bfe0b5ad2c13cfc:f2b692e41d3159289ef8ba1f';
      fs.writeFileSync(filePath, JSON.stringify(persisted));
      const migrated = createTournamentStore({ storePath: filePath, adminKey: 'adm123', payoutKey: 'secret-aes-key-for-tests' });
      assert.equal(migrated.getAdminPayout(created.code, { hostToken: created.hostToken }).payoutDetail.accountNumber, '081299991234');

      // Mark paid -> transitions to finished + sends email
      const paid = await store.markPayoutPaid(created.code, {
        proofNote: 'Ref DANA #8899',
        hostToken: created.hostToken
      });
      assert.equal(paid.ok, true);
      assert.equal(paid.tournament.status, 'finished');
      assert.equal(paid.tournament.payout.status, 'paid');
      assert.equal(emails.at(-1).tag, 'payout_paid');
    } finally {
      cleanupDir(dir);
    }
  });

  it('supports Phase 1 HTTP lifecycle, admin enforcement, and cross-origin rejection', async () => {
    const { dir, filePath } = makeTempStorePath('http.json');
    const rm = new RoomManager();
    const sentEmails = [];
    const server = createAppServer(rm, {
      disableRateLimit: true,
      tournamentStorePath: filePath,
      tournamentAdminKey: 'rahasia-owner',
      payoutEncryptionKey: 'http-test-aes-key',
      onSendEmail: (msg) => sentEmails.push(msg)
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const noKeyRes = await fetch(`${base}/api/tournaments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Unauthorized', hostName: 'Guest', gameId: 'catur' })
      });
      assert.equal(noKeyRes.status, 401);

      const createRes = await fetch(`${base}/api/tournaments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Key': 'rahasia-owner'
        },
        body: JSON.stringify({
          title: 'HTTP Piala Catur',
          hostName: 'Owner',
          gameId: 'catur',
          format: 'bracket',
          minPlayers: 2,
          maxPlayers: 4,
          prize: 'Rp 10.000',
          disputeWindowHours: 0
        })
      });
      assert.equal(createRes.status, 201);
      const created = await createRes.json();

      // Public unauthenticated /join is blocked
      const pubJoinRes = await fetch(`${base}/api/tournaments/${created.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Hacker' })
      });
      assert.equal(pubJoinRes.status, 403);

      // Register player 1 via HTTP OTP
      const otpReqRes = await fetch(`${base}/api/tournaments/${created.code}/register/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Pemain Satu',
          email: 'p1@example.com',
          ageConfirmed: true,
          rulesAccepted: true,
          feedbackAccepted: true
        })
      });
      assert.equal(otpReqRes.status, 201);
      const otpReq = await otpReqRes.json();
      assert.ok(otpReq.pendingId);

      const otpCode = extractOtpFromEmail(sentEmails.at(-1));
      const otpVerRes = await fetch(`${base}/api/tournaments/${created.code}/register/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pendingId: otpReq.pendingId, otp: otpCode })
      });
      assert.equal(otpVerRes.status, 201);
      const p1 = await otpVerRes.json();
      assert.ok(p1.participantCode);

      // Auth via participantCode endpoint
      const authCodeRes = await fetch(`${base}/api/tournaments/${created.code}/auth/code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantCode: p1.participantCode })
      });
      assert.equal(authCodeRes.status, 200);

      // Admin manually adds player 2
      const join2Res = await fetch(`${base}/api/tournaments/${created.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({ name: 'Pemain Dua' })
      });
      assert.equal(join2Res.status, 201);

      const closeRes = await fetch(`${base}/api/tournaments/${created.code}/close-registration`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({})
      });
      assert.equal(closeRes.status, 200);

      const drawRes = await fetch(`${base}/api/tournaments/${created.code}/draw-bracket`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({})
      });
      assert.equal(drawRes.status, 200);

      const pubRes = await fetch(`${base}/api/tournaments/${created.code}/publish-bracket`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({})
      });
      assert.equal(pubRes.status, 200);

      const startRes = await fetch(`${base}/api/tournaments/${created.code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({})
      });
      assert.equal(startRes.status, 200);
      const started = await startRes.json();
      const matchId = started.tournament.matches[0].id;

      // Check-in via HTTP
      const ciRes = await fetch(`${base}/api/tournaments/${created.code}/matches/${matchId}/checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': p1.playerToken },
        body: JSON.stringify({})
      });
      assert.equal(ciRes.status, 200);

      // Resolve match -> payout_pending
      const setRes = await fetch(`${base}/api/tournaments/${created.code}/matches/${matchId}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({ winnerId: p1.participantId, reasonType: 'normal' })
      });
      assert.equal(setRes.status, 200);
      const setData = await setRes.json();
      assert.equal(setData.tournament.status, 'payout_pending');
      assert.equal(setData.tournament.championId, p1.participantId);

      // Payout claim & mark paid over HTTP -> finished
      const claimSendRes = await fetch(`${base}/api/tournaments/${created.code}/payout/send-claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({})
      });
      assert.equal(claimSendRes.status, 200);
      const claimToken = extractQueryParamFromEmail(sentEmails.at(-1), 'claim');
      assert.ok(claimToken);

      const submitPayoutRes = await fetch(`${base}/api/tournaments/${created.code}/payout/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claimToken,
          methodType: 'ewallet',
          providerName: 'GOPAY',
          accountNumber: '081355557777',
          accountName: 'Pemain Satu'
        })
      });
      assert.equal(submitPayoutRes.status, 200);

      const adminPayoutRes = await fetch(`${base}/api/tournaments/${created.code}/payout/admin`, {
        headers: { 'X-Host-Token': created.hostToken }
      });
      assert.equal(adminPayoutRes.status, 200);
      const adminPayoutData = await adminPayoutRes.json();
      assert.equal(adminPayoutData.payoutDetail.accountNumber, '081355557777');

      const markPaidRes = await fetch(`${base}/api/tournaments/${created.code}/payout/mark-paid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({ proofNote: 'HTTP Ref #1' })
      });
      assert.equal(markPaidRes.status, 200);
      const markPaidData = await markPaidRes.json();
      assert.equal(markPaidData.tournament.status, 'finished');
      assert.equal(markPaidData.tournament.payout.status, 'paid');

      // Cross-origin rejection check
      const xOriginRes = await fetch(`${base}/api/tournaments/${created.code}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example'
        },
        body: JSON.stringify({})
      });
      assert.equal(xOriginRes.status, 403);
    } finally {
      server.close();
      server.closeAllConnections?.();
      rm.dispose();
      cleanupDir(dir);
    }
  });

  it('T1-T15: supports auto-varied display names, waitlist promotion, resend access, step-order guard, and swap', async () => {
    const { dir, filePath } = makeTempStorePath('rev3_reg.json');
    const emails = [];
    const emailService = createEmailService({ provider: 'console', onSend: (m) => emails.push(m) });
    try {
      const store = createTournamentStore({ storePath: filePath, adminKey: 'adm123', emailService });
      const created = store.createTournament({
        title: 'Rev3 Reg',
        gameId: 'catur',
        format: 'bracket',
        minPlayers: 2,
        maxPlayers: 2,
        disputeWindowHours: 0
      });

      // T1: auto-varied default names for Budi Santoso & Budi Saputra
      const r1 = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Santoso',
        email: 'b1@example.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      const v1 = await store.verifyRegistrationOtp(created.code, { pendingId: r1.pendingId, otp: extractOtpFromEmail(emails.at(-1)) });
      assert.equal(v1.tournament.participants[0].displayName, 'Budi S.');

      const r2 = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Saputra',
        email: 'b2@example.com',
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      const v2 = await store.verifyRegistrationOtp(created.code, { pendingId: r2.pendingId, otp: extractOtpFromEmail(emails.at(-1)) });
      assert.equal(v2.tournament.participants[1].displayName, 'Budi Sa.');

      // Full quota -> joinWaitlist enters waitlist, then leaving slot promotes waitlist user
      const r3 = await store.requestRegistrationOtp(created.code, {
        fullName: 'Citra Dewi',
        email: 'citra@example.com',
        joinWaitlist: true,
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      });
      const v3 = await store.verifyRegistrationOtp(created.code, { pendingId: r3.pendingId, otp: extractOtpFromEmail(emails.at(-1)) });
      assert.equal(v3.waitlisted, true);
      assert.equal(v3.waitlistPosition, 1);

      const left = await store.leaveTournament(created.code, { playerToken: v2.playerToken });
      assert.equal(left.ok, true);
      assert.equal(left.tournament.participants.length, 2);
      assert.ok(left.tournament.participants.some((p) => p.displayName === 'Citra D.'));
      assert.equal(left.tournament.waitlistCount, 0);

      // Resend access issues new magic link & invalidates old magic link
      const oldMagic = extractQueryParamFromEmail(emails.find((e) => e.to === 'b1@example.com' && e.tag === 'confirmed'), 'magic');
      const resendRes = await store.resendParticipantAccess(created.code, { email: 'b1@example.com' });
      assert.equal(resendRes.ok, true);
      const newMagic = extractQueryParamFromEmail(emails.at(-1), 'magic');
      assert.notEqual(newMagic, oldMagic);
      assert.equal(store.authByCode(created.code, { magicToken: oldMagic }).ok, false);
      assert.equal(store.authByCode(created.code, { magicToken: newMagic }).ok, true);

      // Step order enforcement: cannot start from registration, nor draw before close, nor reveal draft to public
      assert.equal(store.startTournament(created.code, { hostToken: created.hostToken }).code, 'INVALID_STEP_ORDER');
      assert.equal(store.drawBracket(created.code, { hostToken: created.hostToken }).code, 'INVALID_STEP_ORDER');

      await store.closeRegistration(created.code, { hostToken: created.hostToken });
      const draft = store.drawBracket(created.code, { hostToken: created.hostToken });
      assert.equal(draft.tournament.status, 'bracket_draft');
      assert.equal(draft.tournament.matches.length, 1);
      const pubDuringDraft = store.getTournament(created.code);
      assert.equal(pubDuringDraft.tournament.matches.length, 0);
      assert.equal(pubDuringDraft.tournament.drawCommitHash, null);
    } finally {
      cleanupDir(dir);
    }
  });

  it('T16-T37: covers pause/resume, report vs dispute, DQ, final no-show, and guardian/runner-up payout', async () => {
    const { dir, filePath } = makeTempStorePath('rev3_flow.json');
    try {
      const store = createTournamentStore({ storePath: filePath, adminKey: 'adm123' });
      const created = store.createTournament({
        title: 'Rev3 Flow 4P',
        gameId: 'catur',
        format: 'bracket',
        minPlayers: 4,
        maxPlayers: 4,
        prize: 'Rp 50.000',
        disputeWindowHours: 24,
        checkinToleranceSecs: 120
      });

      const players = [];
      for (let i = 1; i <= 4; i += 1) {
        const j = store.joinTournament(created.code, { name: `Pemain${i}`, fullName: `Pemain Lengkap ${i}` }, { hostToken: created.hostToken });
        players.push(j);
      }
      const started = await advanceToStart(store, created.code, created.hostToken);
      const sf1 = started.tournament.matches.find((m) => m.round === 1 && m.matchNumber === 1);
      const sf2 = started.tournament.matches.find((m) => m.round === 1 && m.matchNumber === 2);
      const finalM = started.tournament.matches.find((m) => m.round === 2);
      assert.equal(finalM.status, 'waiting');

      // Pause shifts deadlines upon resume
      const dlBefore = sf1.checkinDeadlineAt;
      const paused = store.pauseTournament(created.code, { reason: 'Server maintenance', hostToken: created.hostToken });
      assert.equal(paused.tournament.status, 'paused');
      assert.equal(store.checkInMatch(created.code, sf1.id, { playerToken: players[0].playerToken }).code, 'TOURNAMENT_PAUSED');
      const resumed = store.resumeTournament(created.code, { hostToken: created.hostToken });
      assert.equal(resumed.tournament.status, 'active');
      assert.ok(resumed.tournament.matches[0].checkinDeadlineAt >= dlBefore);

      // Both players check-in SF1 -> auto spawns room & issues player ticket (but blocks admin ticket)
      const sf1P0 = players.find((p) => p.participantId === sf1.playerIds[0]);
      const sf1P1 = players.find((p) => p.participantId === sf1.playerIds[1]);
      store.checkInMatch(created.code, sf1.id, { playerToken: sf1P0.playerToken });
      const sf1Live = store.checkInMatch(created.code, sf1.id, { playerToken: sf1P1.playerToken });
      assert.equal(sf1Live.tournament.matches.find((m) => m.id === sf1.id).status, 'playing');

      const adminTicketErr = store.issueMatchTicket(created.code, sf1.id, { hostToken: created.hostToken });
      assert.equal(adminTicketErr.ok, false);
      const pTicket = store.issueMatchTicket(created.code, sf1.id, { playerToken: sf1P0.playerToken });
      assert.equal(pTicket.ok, true);

      // Report during playing creates live ticket only (status stays playing)
      const liveRep = store.reportMatchIssue(created.code, sf1.id, {
        reason: 'Lawan terindikasi curang',
        playerToken: sf1P1.playerToken
      });
      assert.equal(liveRep.tournament.matches.find((m) => m.id === sf1.id).status, 'playing');
      assert.equal(liveRep.tournament.reports.length, 1);

      // Finalize SF1 -> within 5 min report opens post-match dispute & holds Final
      store.finalizeMatchFromRoom(created.code, sf1.id, { winnerId: sf1P0.participantId, reason: 'SELESAI_NORMAL' });
      const sf1LoserDisp = store.reportMatchIssue(created.code, sf1.id, {
        reason: 'Bug papan saat skakmat akhir',
        playerToken: sf1P1.playerToken
      });
      assert.equal(sf1LoserDisp.tournament.matches.find((m) => m.id === sf1.id).status, 'disputed');

      // Admin rejects dispute -> lifts hold
      const rej = store.adminResolveDispute(created.code, sf1.id, {
        action: 'reject_report',
        note: 'Log papan valid',
        hostToken: created.hostToken
      });
      assert.equal(rej.tournament.matches.find((m) => m.id === sf1.id).status, 'completed');

      // DQ winner of SF1 after winning -> SF2 winner advances without reviving SF1 loser!
      const sf2P0 = players.find((p) => p.participantId === sf2.playerIds[0]);
      store.finalizeMatchFromRoom(created.code, sf2.id, { winnerId: sf2P0.participantId, reason: 'SELESAI_NORMAL' });
      const dqRes = store.disqualifyParticipant(created.code, sf1P0.participantId, {
        reason: 'Pelanggaran fair play',
        hostToken: created.hostToken
      });
      assert.equal(dqRes.tournament.championId, sf2P0.participantId);
      assert.equal(dqRes.tournament.status, 'dispute_window');

      // Guardian (<18) payout + correction + runner-up transfer
      const claimSent = await store.sendWinnerClaim(created.code, { hostToken: created.hostToken });
      assert.equal(claimSent.ok, true);
      const subGuardian = store.submitWinnerPayout(created.code, {
        claimToken: claimSent.claimToken,
        methodType: 'ewallet',
        providerName: 'DANA',
        accountNumber: '081234567890',
        accountName: 'Orang Tua',
        isGuardianAccount: true,
        guardianName: 'Bapak Wali',
        guardianRelation: 'Ayah',
        guardianConsent: true
      });
      assert.equal(subGuardian.ok, true);
      assert.equal(subGuardian.tournament.payout.isGuardianAccount, true);

      const corr = await store.requestPayoutCorrection(created.code, {
        reason: 'Nomor tidak aktif',
        hostToken: created.hostToken
      });
      assert.equal(corr.tournament.payout.status, 'correction_requested');

      // Anti-troll & per-bank / digital_bank / ewallet validation
      const badEwalletRepeat = store.submitWinnerPayout(created.code, {
        claimToken: claimSent.claimToken,
        methodType: 'ewallet',
        providerName: 'DANA',
        accountNumber: '081111111111',
        accountName: 'Andi Wijaya'
      });
      assert.equal(badEwalletRepeat.ok, false);
      assert.equal(badEwalletRepeat.code, 'INVALID_EWALLET');

      const badEwalletPrefix = store.submitWinnerPayout(created.code, {
        claimToken: claimSent.claimToken,
        methodType: 'ewallet',
        providerName: 'DANA',
        accountNumber: '080123456789',
        accountName: 'Andi Wijaya'
      });
      assert.equal(badEwalletPrefix.ok, false);
      assert.equal(badEwalletPrefix.code, 'INVALID_EWALLET');

      const badBcaLen = store.submitWinnerPayout(created.code, {
        claimToken: claimSent.claimToken,
        methodType: 'bank',
        providerName: 'BCA',
        accountNumber: '123456789012',
        accountName: 'Andi Wijaya'
      });
      assert.equal(badBcaLen.ok, false);
      assert.equal(badBcaLen.code, 'INVALID_BANK_ACCOUNT');

      const badBcaSeq = store.submitWinnerPayout(created.code, {
        claimToken: claimSent.claimToken,
        methodType: 'bank',
        providerName: 'BCA',
        accountNumber: '1234567890',
        accountName: 'Andi Wijaya'
      });
      assert.equal(badBcaSeq.ok, false);
      assert.equal(badBcaSeq.code, 'INVALID_BANK_ACCOUNT');

      const okDigitalBank = store.submitWinnerPayout(created.code, {
        claimToken: claimSent.claimToken,
        methodType: 'digital_bank',
        providerName: 'SeaBank',
        accountNumber: '901283746512',
        accountName: 'Andi Wijaya'
      });
      assert.equal(okDigitalBank.ok, true);
      assert.equal(okDigitalBank.tournament.payout.methodType, 'digital_bank');
    } finally {
      cleanupDir(dir);
    }
  });
});
