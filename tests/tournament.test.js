import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTournamentStore } from '../server/shared/tournamentStore.js';
import { createEmailService } from '../server/shared/emailService.js';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';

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

function extractQueryParamFromEmail(emailObj, key) {
  const regex = new RegExp(`[?&]${key}=([A-Za-z0-9_-]+)`);
  const match = String(emailObj?.text || '').match(regex);
  return match ? match[1] : '';
}

describe('Mini Turnamen Phase 1 Store & HTTP API', () => {
  it('generates valid top-seed BYE brackets without BYE-vs-BYE for N = 2..8 and completes with commit-reveal', () => {
    const { dir, filePath } = makeTempStorePath('brackets.json');
    try {
      const store = createTournamentStore({ storePath: filePath, adminKey: 'adm123' });

      for (let n = 2; n <= 8; n += 1) {
        const created = store.createTournament({
          title: `Bracket ${n}`,
          hostName: 'Host',
          gameId: 'catur',
          format: 'bracket',
          maxPlayers: n <= 4 ? 4 : 8,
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

        const started = store.startTournament(created.code, { hostToken: created.hostToken });
        assert.equal(started.ok, true);
        assert.ok(started.tournament.drawCommitHash);
        assert.equal(started.tournament.status, 'active');

        const r1Matches = started.tournament.matches.filter((m) => m.round === 1);
        assert.ok(r1Matches.length >= 1);
        for (const m of r1Matches) {
          const realCount = m.playerIds.filter(Boolean).length;
          assert.ok(realCount >= 1, `N=${n}: Round 1 match ${m.id} must not be BYE vs BYE`);
        }

        let current = started.tournament;
        let guard = 0;
        while (current.status === 'active' && guard < 20) {
          guard += 1;
          const nextReady = current.matches.find((m) => m.status === 'ready');
          assert.ok(nextReady, `N=${n}: Expected ready match while tournament is active`);
          const winnerId = nextReady.playerIds.find(Boolean);
          const res = store.setMatchResult(created.code, nextReady.id, {
            winnerId,
            reasonType: 'normal',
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

  it('partitions balanced tables in points mode, computes idempotent standings, and filters availableGames', () => {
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

      const started = store.startTournament(created.code, { hostToken: created.hostToken });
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
        rulesAccepted: true
      });
      assert.equal(disp.ok, false);
      assert.equal(disp.status, 400);

      // Impersonation displayName blocked
      const imp = await store.requestRegistrationOtp(created.code, {
        fullName: 'Tester Satu',
        displayName: 'Admin Resmi',
        email: 'tester1@gmail.com',
        ageConfirmed: true,
        rulesAccepted: true
      });
      assert.equal(imp.ok, false);
      assert.equal(imp.status, 400);

      // Valid OTP request
      const req1 = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Santoso',
        email: 'Budi.Santoso+promo@gmail.com',
        whatsapp: '081234567890',
        ageConfirmed: true,
        rulesAccepted: true
      });
      assert.equal(req1.ok, true);
      assert.equal(emails.length, 1);

      // Same normalized Gmail blocked by cooldown while OTP pending (429)
      const dupPending = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Duplikat',
        email: 'budisantoso@googlemail.com',
        ageConfirmed: true,
        rulesAccepted: true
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
        rulesAccepted: true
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
        rulesAccepted: true
      });
      assert.equal(badFullName.ok, false);
      assert.equal(badFullName.status, 400);
      assert.equal(badFullName.code, 'INVALID_FULL_NAME');

      const badDisplayName = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Santoso',
        displayName: 'Budi_99',
        email: 'budi.valid@gmail.com',
        ageConfirmed: true,
        rulesAccepted: true
      });
      assert.equal(badDisplayName.ok, false);
      assert.equal(badDisplayName.status, 400);
      assert.equal(badDisplayName.code, 'INVALID_DISPLAY_NAME');

      const badWa = await store.requestRegistrationOtp(created.code, {
        fullName: 'Budi Santoso',
        email: 'budi.valid@gmail.com',
        whatsapp: '0812-abc',
        ageConfirmed: true,
        rulesAccepted: true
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
        rulesAccepted: true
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
        rulesAccepted: true
      });
      const verB = await store.verifyRegistrationOtp(created.code, {
        pendingId: reqB.pendingId,
        otp: extractOtpFromEmail(emails.at(-1))
      });

      // Re-login with participantCode and magicToken
      const authCodeRes = store.authByCode(created.code, { participantCode: verA.participantCode });
      assert.equal(authCodeRes.ok, true);
      assert.equal(authCodeRes.participantId, verA.participantId);

      const magicRes = store.authByCode(created.code, { magicToken: magicA });
      assert.equal(magicRes.ok, true);
      assert.equal(magicRes.participantId, verA.participantId);

      const started = store.startTournament(created.code, { hostToken: created.hostToken });
      assert.equal(started.ok, true);
      const match = started.tournament.matches[0];

      // Check-in + Dispute
      const ci = store.checkInMatch(created.code, match.id, { playerToken: verA.playerToken });
      assert.equal(ci.ok, true);
      assert.ok(ci.tournament.matches[0].checkedInPlayerIds.includes(verA.participantId));

      const disp = store.disputeMatch(created.code, match.id, {
        reason: 'Lawan tidak hadir 10 menit',
        playerToken: verA.playerToken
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
      assert.equal(submitted.tournament.payout.status, 'submitted');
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
          rulesAccepted: true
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
});
