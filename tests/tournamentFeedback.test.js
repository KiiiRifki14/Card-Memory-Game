import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFeedbackStore } from '../server/shared/feedbackStore.js';
import { createEmailService } from '../server/shared/emailService.js';
import { createTournamentStore } from '../server/shared/tournamentStore.js';
import { createAppServer } from '../server.js';
import { RoomManager } from '../server/games/meja-memori/roomManager.js';
import {
  normalizeFeedbackText,
  detectLowQuality,
  validateWinnerClaimFeedback,
  WINNER_FEEDBACK_REMINDER_HOURS
} from '../public/js/core/feedbackValidation.js';

const CONTRACT = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'shared', 'feedbackContract.json'), 'utf8')
);

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mejamain-fb-'));
}

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

function extractOtp(emailObj) {
  const m = String(emailObj?.text || '').match(/\b(\d{6})\b/);
  return m ? m[1] : '';
}

function extractQueryParam(emailObj, key) {
  const re = new RegExp(`[?&]${key}=([A-Za-z0-9_-]+)`);
  const m = String(emailObj?.text || '').match(re);
  return m ? m[1] : '';
}

async function setupCompletedTwoPlayerHttp(dir, { feedbackRequired = true, failFeedbackPersist = false } = {}) {
  const emails = [];
  const feedbackStore = createFeedbackStore({
    storePath: path.join(dir, 'feedback.jsonl'),
    adminKey: 'owner-key-99',
    onBeforePersist: failFeedbackPersist
      ? () => {
          throw new Error('Disk full simulation');
        }
      : null
  });
  const rm = new RoomManager();
  const server = createAppServer(rm, {
    disableRateLimit: true,
    feedbackStore,
    feedbackAdminKey: 'owner-key-99',
    tournamentStorePath: path.join(dir, 'tournaments.json'),
    tournamentAdminKey: 'owner-key-99',
    payoutEncryptionKey: 'test-aes-key-99',
    onSendEmail: (msg) => emails.push(msg)
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  const createRes = await fetch(`${base}/api/tournaments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'owner-key-99' },
    body: JSON.stringify({
      title: 'Piala Uji Feedback',
      hostName: 'Panitia',
      gameId: 'catur',
      format: 'bracket',
      minPlayers: 2,
      maxPlayers: 2,
      prize: 'Rp 10.000',
      disputeWindowHours: 0,
      feedbackRequired
    })
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();

  const registerPlayer = async (fullName, email) => {
    const reqRes = await fetch(`${base}/api/tournaments/${created.code}/register/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName,
        email,
        ageConfirmed: true,
        rulesAccepted: true,
        feedbackAccepted: true
      })
    });
    assert.equal(reqRes.status, 201);
    const { pendingId } = await reqRes.json();
    const otp = extractOtp(emails.at(-1));
    const verRes = await fetch(`${base}/api/tournaments/${created.code}/register/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pendingId, otp })
    });
    assert.equal(verRes.status, 201);
    return verRes.json();
  };

  const p1 = await registerPlayer('Juara Satu', 'juara1@example.com');
  const p2 = await registerPlayer('Peserta Dua', 'peserta2@example.com');

  for (const act of ['close-registration', 'draw-bracket', 'publish-bracket', 'start']) {
    const r = await fetch(`${base}/api/tournaments/${created.code}/${act}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
      body: JSON.stringify({})
    });
    assert.equal(r.status, 200);
  }

  const detailRes = await fetch(`${base}/api/tournaments/${created.code}`, {
    headers: { 'X-Host-Token': created.hostToken }
  });
  const detail = await detailRes.json();
  const matchId = detail.tournament.matches[0].id;

  const winRes = await fetch(`${base}/api/tournaments/${created.code}/matches/${matchId}/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
    body: JSON.stringify({ winnerId: p1.participantId, reasonType: 'SELESAI_NORMAL' })
  });
  assert.equal(winRes.status, 200);
  await server.tournamentStore.flushPendingEmails();

  const sendClaimRes = await fetch(`${base}/api/tournaments/${created.code}/payout/send-claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
    body: JSON.stringify({})
  });
  assert.equal(sendClaimRes.status, 200);
  const claimEmail = emails.find((e) => e.tag === 'winner_claim');
  const claimToken = extractQueryParam(claimEmail, 'claim');
  assert.ok(claimToken);

  const surveyEmail = emails.find((e) => e.tag === 'tournament_survey' && e.to === 'peserta2@example.com');
  const surveyToken = surveyEmail ? extractQueryParam(surveyEmail, 'survey') : '';

  return {
    server,
    rm,
    base,
    code: created.code,
    hostToken: created.hostToken,
    p1,
    p2,
    matchId,
    claimToken,
    surveyToken,
    emails,
    feedbackStore
  };
}

describe('Tournament Feedback System (Bagian 1-9 & Contract)', () => {
  it('3. Contract test: shared JSON fixtures match Node validation & normalization rules identically', () => {
    assert.equal(CONTRACT.topics.length, 5);
    assert.deepEqual([...WINNER_FEEDBACK_REMINDER_HOURS], CONTRACT.reminderHours);

    for (const fx of CONTRACT.fixtures) {
      const rep = Number(fx.repeatJawaban || 1);
      const res = validateWinnerClaimFeedback({
        rating: fx.rating,
        topik: fx.topik,
        jawabanUtama: String(fx.jawabanUtama || '').repeat(rep),
        adaBug: fx.adaBug,
        detailBug: fx.detailBug || '',
        saranLain: fx.saranLain || ''
      });
      assert.equal(res.ok, fx.expectedOk, `Fixture ${fx.name} expectedOk=${fx.expectedOk}, got ${res.ok}: ${res.error}`);
      if (res.ok) {
        if (typeof fx.expectedLowQuality === 'boolean') {
          assert.equal(res.data.lowQuality, fx.expectedLowQuality, `Fixture ${fx.name} lowQuality mismatch`);
        }
        if (typeof fx.expectedNormalized === 'string') {
          assert.equal(res.data.jawabanUtama, fx.expectedNormalized, `Fixture ${fx.name} normalized mismatch`);
        }
      }
    }

    assert.equal(normalizeFeedbackText('kafe\u0301   enak\u200B\u202E  sekali'), 'kafé enak sekali');
    assert.equal(detectLowQuality('aaaaaaaaaaaaaaaaaaaaaaaa'), true);
    assert.equal(detectLowQuality('bagus bagus bagus sekali mantap'), false);
  });

  it('1, 2, 4, 12, 14. Two-step claim persistence on reload, soft validation, idempotency, privacy/XSS & 403 non-winner check', async () => {
    const dir = makeTempDir();
    let ctx;
    try {
      ctx = await setupCompletedTwoPlayerHttp(dir);
      const { base, code, p1, p2, claimToken } = ctx;

      // Test 14: non-winner (p2) cannot submit winner claim feedback (403)
      const nonWinnerRes = await fetch(`${base}/api/tournaments/${code}/payout/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': p2.playerToken },
        body: JSON.stringify({
          rating: 5,
          topik: 'Gameplay & Aturan',
          jawabanUtama: 'Ini percobaan dari peserta lain bukan pemenang.',
          adaBug: false
        })
      });
      assert.equal(nonWinnerRes.status, 403);

      // Step 1: submit payout data
      const step1Res = await fetch(`${base}/api/tournaments/${code}/payout/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claimToken,
          methodType: 'ewallet',
          providerName: 'DANA',
          accountNumber: '081234567890',
          accountName: 'Juara Satu'
        })
      });
      assert.equal(step1Res.status, 200);
      const step1Data = await step1Res.json();
      assert.equal(step1Data.nextStep, 'feedback');
      assert.equal(step1Data.tournament.payout.status, 'payout_submitted');
      assert.equal(step1Data.tournament.payout.readyToPay, false);

      // Test 1: Close browser & reopen with claimToken or playerToken -> payout_submitted + claimTokenValid still true (resumes Step 2)
      const reloadRes = await fetch(`${base}/api/tournaments/${code}`, {
        headers: { 'X-Player-Token': p1.playerToken, 'X-Claim-Token': claimToken }
      });
      assert.equal(reloadRes.status, 200);
      const reloadData = await reloadRes.json();
      assert.equal(reloadData.claimTokenValid, true);
      assert.equal(reloadData.tournament.payout.status, 'payout_submitted');
      assert.equal(reloadData.viewerFeedback.winnerClaimSubmitted, false);

      // Test 2a: text < 20 chars rejected (400)
      const shortRes = await fetch(`${base}/api/tournaments/${code}/payout/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Claim-Token': claimToken },
        body: JSON.stringify({
          rating: 5,
          topik: 'Alur Turnamen',
          jawabanUtama: 'terlalu pendek',
          adaBug: false
        })
      });
      assert.equal(shortRes.status, 400);

      // Test 2b + 4 + 12: 24x 'a' accepted with lowQuality=true, plus HTML tags preserved literally & idempotent double click!
      const reqPayload = {
        rating: 4,
        topik: 'Alur Turnamen',
        jawabanUtama: 'aaaaaaaaaaaaaaaaaaaaaaaa',
        adaBug: false,
        saranLain: '<script>alert(1)</script>',
        konteksTeknis: {
          browserFamily: 'Chrome 120',
          viewport: '390x844',
          appVersion: '2026.12',
          timestamp: '2026-12-09T02:00:00Z',
          ip: '192.168.1.99',
          email: 'leak@example.com',
          accountNumber: '081234567890'
        },
        clientRequestId: 'req-double-click-001'
      };
      const [fbRes1, fbRes2] = await Promise.all([
        fetch(`${base}/api/tournaments/${code}/payout/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Claim-Token': claimToken },
          body: JSON.stringify(reqPayload)
        }),
        fetch(`${base}/api/tournaments/${code}/payout/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Claim-Token': claimToken },
          body: JSON.stringify(reqPayload)
        })
      ]);
      assert.equal(fbRes1.status, 200);
      assert.equal(fbRes2.status, 200);
      const fb1 = await fbRes1.json();
      const fb2 = await fbRes2.json();
      assert.equal(fb1.entry.id, fb2.entry.id);
      assert.equal(fb1.entry.lowQuality, true);
      assert.equal(fb1.entry.claimKind, 'winner_original');
      assert.equal(fb1.entry.sourceLabel, `Juara Turnamen ${code} - Catur Kayu`);
      assert.equal(fb1.tournament.payout.status, 'claim_complete');
      assert.equal(fb1.tournament.payout.feedbackStatus, 'submitted');
      assert.equal(fb1.tournament.payout.readyToPay, true);

      // Privacy & XSS check: no IP/email/bank leaked into konteksTeknis, public detail never contains feedback text
      assert.equal(fb1.entry.konteksTeknis.ip, undefined);
      assert.equal(fb1.entry.konteksTeknis.email, undefined);
      assert.equal(fb1.entry.konteksTeknis.accountNumber, undefined);

      const p2ViewRes = await fetch(`${base}/api/tournaments/${code}`, {
        headers: { 'X-Player-Token': p2.playerToken }
      });
      const p2View = await p2ViewRes.json();
      assert.equal(JSON.stringify(p2View).includes('aaaaaaaaaaaaaaaaaaaaaaaa'), false);
      assert.equal(JSON.stringify(p2View).includes('<script>alert(1)</script>'), false);

      // Owner list sees exact escaped-ready raw text + only 1 entry
      const ownerRes = await fetch(`${base}/api/feedback/admin`, {
        headers: { 'X-Admin-Key': 'owner-key-99' }
      });
      const ownerData = await ownerRes.json();
      assert.equal(ownerData.total, 1);
      assert.equal(ownerData.items[0].saranLain, '<script>alert(1)</script>');
      assert.equal(ownerData.summary.winnerCount, 1);
      assert.equal(ownerData.summary.winnerAvgRating, 4);
    } finally {
      if (ctx) {
        ctx.server.close();
        ctx.server.closeAllConnections?.();
        ctx.rm.dispose();
      }
      cleanupDir(dir);
    }
  });

  it('5 & 6. Storage failure preserves payout data and allows retry; correction_requested skips re-asking feedback', async () => {
    const dir = makeTempDir();
    let failWrite = true;
    const emails = [];
    const feedbackStore = createFeedbackStore({
      storePath: path.join(dir, 'feedback.jsonl'),
      adminKey: 'owner-key-99',
      onBeforePersist: () => {
        if (failWrite) throw new Error('Simulated disk error');
      }
    });
    const rm = new RoomManager();
    const server = createAppServer(rm, {
      disableRateLimit: true,
      feedbackStore,
      tournamentStorePath: path.join(dir, 'tournaments.json'),
      tournamentAdminKey: 'owner-key-99',
      payoutEncryptionKey: 'test-aes-key-99',
      onSendEmail: (msg) => emails.push(msg)
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const cRes = await fetch(`${base}/api/tournaments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'owner-key-99' },
        body: JSON.stringify({
          title: 'Resilience Cup',
          gameId: 'catur',
          minPlayers: 2,
          maxPlayers: 2,
          disputeWindowHours: 0
        })
      });
      const created = await cRes.json();
      const j1 = await (await fetch(`${base}/api/tournaments/${created.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({ name: 'JuaraSatu', fullName: 'Juara Satu' })
      })).json();
      await fetch(`${base}/api/tournaments/${created.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({ name: 'PemainDua', fullName: 'Pemain Dua' })
      });
      for (const act of ['close-registration', 'draw-bracket', 'publish-bracket', 'start']) {
        await fetch(`${base}/api/tournaments/${created.code}/${act}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
          body: JSON.stringify({})
        });
      }
      const det = await (await fetch(`${base}/api/tournaments/${created.code}`, { headers: { 'X-Host-Token': created.hostToken } })).json();
      await fetch(`${base}/api/tournaments/${created.code}/matches/${det.tournament.matches[0].id}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({ winnerId: j1.participantId })
      });
      const claimData = await (await fetch(`${base}/api/tournaments/${created.code}/payout/send-claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({})
      })).json();

      // Step 1 succeeds
      await fetch(`${base}/api/tournaments/${created.code}/payout/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claimToken: claimData.claimToken,
          methodType: 'ewallet',
          providerName: 'DANA',
          accountNumber: '081234567890',
          accountName: 'Juara Satu'
        })
      });

      // Test 5: Step 2 persist fails -> returns 500, payout remains intact
      const failFbRes = await fetch(`${base}/api/tournaments/${created.code}/payout/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Claim-Token': claimData.claimToken },
        body: JSON.stringify({
          rating: 5,
          topik: 'Gameplay & Aturan',
          jawabanUtama: 'Papan catur berjalan sangat mulus dan mudah dimengerti',
          adaBug: false,
          clientRequestId: 'retry-01'
        })
      });
      assert.equal(failFbRes.status, 500);
      const adminPayoutCheck = await (await fetch(`${base}/api/tournaments/${created.code}/payout/admin`, {
        headers: { 'X-Host-Token': created.hostToken }
      })).json();
      assert.equal(adminPayoutCheck.payoutDetail.accountNumber, '081234567890');
      assert.equal(adminPayoutCheck.payoutDetail.feedbackStatus, 'pending');

      // Retry succeeds once storage recovers
      failWrite = false;
      const okFbRes = await fetch(`${base}/api/tournaments/${created.code}/payout/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Claim-Token': claimData.claimToken },
        body: JSON.stringify({
          rating: 5,
          topik: 'Gameplay & Aturan',
          jawabanUtama: 'Papan catur berjalan sangat mulus dan mudah dimengerti',
          adaBug: false,
          clientRequestId: 'retry-01'
        })
      });
      assert.equal(okFbRes.status, 200);
      assert.equal((await okFbRes.json()).tournament.payout.status, 'claim_complete');

      // Test 6: correction_requested -> winner updates account -> goes directly to claim_complete without re-asking feedback
      const corrRes = await fetch(`${base}/api/tournaments/${created.code}/payout/request-correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': created.hostToken },
        body: JSON.stringify({ reason: 'Nomor salah satu digit' })
      });
      assert.equal(corrRes.status, 200);
      const corrSubmitRes = await fetch(`${base}/api/tournaments/${created.code}/payout/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claimToken: claimData.claimToken,
          methodType: 'ewallet',
          providerName: 'DANA',
          accountNumber: '081299998888',
          accountName: 'Juara Satu'
        })
      });
      assert.equal(corrSubmitRes.status, 200);
      const corrSubmitData = await corrSubmitRes.json();
      assert.equal(corrSubmitData.nextStep, 'complete');
      assert.equal(corrSubmitData.tournament.payout.status, 'claim_complete');
      assert.equal(corrSubmitData.tournament.payout.feedbackStatus, 'submitted');
    } finally {
      server.close();
      server.closeAllConnections?.();
      rm.dispose();
      cleanupDir(dir);
    }
  });

  it('7, 8, 9, 13. Runner-up transfer, legacy feedbackRequired=false, registration checkbox guard, admin exempt & reminders', async () => {
    const dir = makeTempDir();
    let ctx;
    try {
      ctx = await setupCompletedTwoPlayerHttp(dir, { feedbackRequired: true });
      const { base, code, hostToken, claimToken, server } = ctx;

      // Test 9: Registration rejected if feedbackAccepted is false on tournament requiring feedback
      const badRegRes = await fetch(`${base}/api/tournaments/${code}/register/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Pendaftar Baru',
          email: 'baru@example.com',
          ageConfirmed: true,
          rulesAccepted: true,
          feedbackAccepted: false
        })
      });
      // Closed registration or check directly via store below on open tournament!
      assert.ok([400, 409].includes(badRegRes.status));

      const openCreate = await (await fetch(`${base}/api/tournaments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'owner-key-99' },
        body: JSON.stringify({ title: 'Open Check', gameId: 'catur', feedbackRequired: true })
      })).json();
      const missCbRes = await fetch(`${base}/api/tournaments/${openCreate.code}/register/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Pendaftar Tanpa Centang',
          email: 'nocheck@example.com',
          ageConfirmed: true,
          rulesAccepted: true,
          feedbackAccepted: false
        })
      });
      assert.equal(missCbRes.status, 400);
      assert.equal((await missCbRes.json()).code, 'FEEDBACK_ACK_REQUIRED');

      // Winner 1 submits payout + feedback
      await fetch(`${base}/api/tournaments/${code}/payout/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claimToken,
          methodType: 'ewallet',
          providerName: 'OVO',
          accountNumber: '081277776666',
          accountName: 'Juara Satu'
        })
      });
      await fetch(`${base}/api/tournaments/${code}/payout/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Claim-Token': claimToken },
        body: JSON.stringify({
          rating: 5,
          topik: 'Gameplay & Aturan',
          jawabanUtama: 'Masukan awal dari juara satu sebelum dialihkan',
          adaBug: false
        })
      });

      // Test 7: Transfer payout to runner-up -> runner-up must fill own feedback; winner 1 keeps winner_original
      const trfRes = await fetch(`${base}/api/tournaments/${code}/payout/forfeit-to-runnerup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': hostToken },
        body: JSON.stringify({})
      });
      assert.equal(trfRes.status, 200);
      const trfData = await trfRes.json();
      assert.equal(trfData.tournament.payout.transferredToRunnerUp, true);
      assert.equal(trfData.tournament.payout.feedbackStatus, 'pending');

      await fetch(`${base}/api/tournaments/${code}/payout/send-claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': hostToken },
        body: JSON.stringify({})
      });
      const claimToken2 = extractQueryParam(ctx.emails.at(-1), 'claim');
      assert.ok(claimToken2);
      const ruStep1 = await (await fetch(`${base}/api/tournaments/${code}/payout/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          claimToken: claimToken2,
          methodType: 'ewallet',
          providerName: 'DANA',
          accountNumber: '081244443333',
          accountName: 'Peserta Dua'
        })
      })).json();
      assert.equal(ruStep1.nextStep, 'feedback');
      assert.equal(ruStep1.tournament.payout.status, 'payout_submitted');

      // Reminder emails sent at 24h and 72h without auto-forfeit
      const submittedAt = ruStep1.tournament.payout.submittedAt;
      server.tournamentStore.tickTimers(submittedAt + 24 * 60 * 60 * 1000 + 1000);
      await server.tournamentStore.flushPendingEmails();
      assert.equal(ctx.emails.filter((e) => e.tag === 'winner_feedback_reminder').length, 1);

      server.tournamentStore.tickTimers(submittedAt + 72 * 60 * 60 * 1000 + 1000);
      await server.tournamentStore.flushPendingEmails();
      assert.equal(ctx.emails.filter((e) => e.tag === 'winner_feedback_reminder').length, 2);
      const afterRem = await (await fetch(`${base}/api/tournaments/${code}`, {
        headers: { 'X-Host-Token': hostToken }
      })).json();
      assert.equal(afterRem.tournament.payout.status, 'payout_submitted');

      const ruStep2 = await (await fetch(`${base}/api/tournaments/${code}/payout/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Claim-Token': claimToken2 },
        body: JSON.stringify({
          rating: 4,
          topik: 'Alur Turnamen',
          jawabanUtama: 'Masukan resmi dari juara dua hasil pengalihan hadiah',
          adaBug: false
        })
      })).json();
      assert.equal(ruStep2.entry.claimKind, 'runner_up_transfer');

      const ownerAll = await (await fetch(`${base}/api/feedback/admin`, {
        headers: { 'X-Admin-Key': 'owner-key-99' }
      })).json();
      assert.ok(ownerAll.items.some((x) => x.claimKind === 'winner_original'));
      assert.ok(ownerAll.items.some((x) => x.claimKind === 'runner_up_transfer'));

      // Test 8 + 13: Legacy tournament (no feedbackRequired field on disk) + Admin exempt_winner_feedback
      const legDir = makeTempDir();
      const legPath = path.join(legDir, 'legacy.json');
      const legStore = createTournamentStore({ storePath: legPath, adminKey: 'adm123', payoutKey: 'k' });
      const legT = legStore.createTournament({
        title: 'Legacy',
        gameId: 'catur',
        minPlayers: 2,
        maxPlayers: 2,
        feedbackRequired: false,
        disputeWindowHours: 0
      });
      // Also verify legacy JSON stored on disk without feedbackRequired loads as feedbackRequired=false
      const persisted = JSON.parse(fs.readFileSync(legPath, 'utf8'));
      delete persisted.tournaments[0].feedbackRequired;
      fs.writeFileSync(legPath, JSON.stringify(persisted, null, 2), 'utf8');
      const reloadedLegStore = createTournamentStore({ storePath: legPath, adminKey: 'adm123', payoutKey: 'k' });
      assert.equal(reloadedLegStore.getTournament(legT.code).tournament.feedbackRequired, false);

      const lp1 = reloadedLegStore.joinTournament(legT.code, { name: 'Alpha', fullName: 'Alpha Satu' }, { hostToken: legT.hostToken });
      reloadedLegStore.joinTournament(legT.code, { name: 'Beta', fullName: 'Beta Dua' }, { hostToken: legT.hostToken });
      await reloadedLegStore.closeRegistration(legT.code, { hostToken: legT.hostToken });
      reloadedLegStore.drawBracket(legT.code, { hostToken: legT.hostToken });
      await reloadedLegStore.publishBracket(legT.code, { hostToken: legT.hostToken });
      const st = reloadedLegStore.startTournament(legT.code, { hostToken: legT.hostToken });
      reloadedLegStore.setMatchResult(legT.code, st.tournament.matches[0].id, { winnerId: lp1.participantId, hostToken: legT.hostToken });
      const lc = await reloadedLegStore.sendWinnerClaim(legT.code, { hostToken: legT.hostToken });
      const lsub = reloadedLegStore.submitWinnerPayout(legT.code, {
        claimToken: lc.claimToken,
        methodType: 'ewallet',
        providerName: 'DANA',
        accountNumber: '081255551111',
        accountName: 'Alpha Satu'
      });
      assert.equal(lsub.nextStep, 'complete');
      assert.equal(lsub.tournament.payout.status, 'claim_complete');
      assert.equal(lsub.tournament.payout.readyToPay, true);

      // Exempt test on a feedbackRequired=true tournament pending payout
      const exDir = makeTempDir();
      const exStore = createTournamentStore({ storePath: path.join(exDir, 'ex.json'), adminKey: 'adm123', payoutKey: 'k' });
      const exT = exStore.createTournament({ title: 'Exempt Test', gameId: 'catur', minPlayers: 2, maxPlayers: 2, disputeWindowHours: 0 });
      const ep1 = exStore.joinTournament(exT.code, { name: 'Gamma', fullName: 'Gamma Satu' }, { hostToken: exT.hostToken });
      exStore.joinTournament(exT.code, { name: 'Delta', fullName: 'Delta Dua' }, { hostToken: exT.hostToken });
      await exStore.closeRegistration(exT.code, { hostToken: exT.hostToken });
      exStore.drawBracket(exT.code, { hostToken: exT.hostToken });
      await exStore.publishBracket(exT.code, { hostToken: exT.hostToken });
      const exSt = exStore.startTournament(exT.code, { hostToken: exT.hostToken });
      exStore.setMatchResult(exT.code, exSt.tournament.matches[0].id, { winnerId: ep1.participantId, hostToken: exT.hostToken });
      const exc = await exStore.sendWinnerClaim(exT.code, { hostToken: exT.hostToken });
      const exSub = exStore.submitWinnerPayout(exT.code, {
        claimToken: exc.claimToken,
        methodType: 'ewallet',
        providerName: 'DANA',
        accountNumber: '081266661111',
        accountName: 'Gamma Satu'
      });
      assert.equal(exSub.tournament.payout.status, 'payout_submitted');
      assert.equal(exSub.tournament.payout.readyToPay, false);
      const exRes = exStore.exemptWinnerFeedback(exT.code, {
        reason: 'Kendala jaringan berat pada perangkat pemenang',
        hostToken: exT.hostToken
      });
      assert.equal(exRes.ok, true);
      assert.equal(exRes.tournament.payout.feedbackStatus, 'exempted');
      assert.equal(exRes.tournament.payout.status, 'claim_complete');
      assert.equal(exRes.tournament.payout.readyToPay, true);
      assert.ok(exRes.tournament.auditLog.some((a) => a.action === 'PAYOUT_FEEDBACK_EXEMPTED'));
      cleanupDir(exDir);
      cleanupDir(legDir);
    } finally {
      if (ctx) {
        ctx.server.close();
        ctx.server.closeAllConnections?.();
        ctx.rm.dispose();
      }
      cleanupDir(dir);
    }
  });

  it('10, 11 & Owner Summary/Filter/Read/Anonymization: non-winner post-match, survey, problem report with matchId', async () => {
    const dir = makeTempDir();
    let ctx;
    try {
      ctx = await setupCompletedTwoPlayerHttp(dir);
      const { base, code, p2, matchId, surveyToken, feedbackStore, server } = ctx;

      // Test 10: post-match quick card eligibility flag for loser/non-winner p2
      const beforeRes = await (await fetch(`${base}/api/tournaments/${code}`, {
        headers: { 'X-Player-Token': p2.playerToken }
      })).json();
      assert.equal(beforeRes.viewerFeedback.eligibleForPostMatch, true);
      assert.equal(beforeRes.viewerFeedback.lastCompletedMatchId, matchId);

      const pmRes = await fetch(`${base}/api/tournaments/${code}/feedback/post-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': p2.playerToken },
        body: JSON.stringify({
          rating: 2,
          jawabanUtama: 'Cepat selesai tapi sempat bingung lihat jam catur',
          matchId
        })
      });
      assert.equal(pmRes.status, 200);
      const pmData = await pmRes.json();
      assert.equal(pmData.entry.rewardEligible, true);
      assert.equal(pmData.viewerFeedback.eligibleForPostMatch, false);
      assert.equal(pmData.viewerFeedback.postMatchSubmitted, true);

      // Survey token single-use flow
      assert.ok(surveyToken);
      const svGet = await fetch(`${base}/api/tournaments/${code}/feedback/survey?token=${encodeURIComponent(surveyToken)}`);
      assert.equal(svGet.status, 200);
      const svPost = await fetch(`${base}/api/tournaments/${code}/feedback/survey`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          surveyToken,
          rating: 3,
          jawabanUtama: 'Penjelasan check-in perlu lebih besar',
          adaBug: false
        })
      });
      assert.equal(svPost.status, 200);
      const svReuse = await fetch(`${base}/api/tournaments/${code}/feedback/survey?token=${encodeURIComponent(surveyToken)}`);
      assert.equal(svReuse.status, 409);

      // Test 11: Problem report attaches matchId automatically
      const prRes = await fetch(`${base}/api/tournaments/${code}/feedback/problem-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Player-Token': p2.playerToken },
        body: JSON.stringify({
          topik: 'Bug / Delay / Koneksi',
          jawabanUtama: 'Koneksi sempat putus sebentar di ronde awal',
          matchId
        })
      });
      assert.equal(prRes.status, 200);
      const prData = await prRes.json();
      assert.equal(prData.entry.matchId, matchId);
      assert.equal(prData.entry.sourceType, 'problem_report');

      // Owner summary, filters & mark read
      const filteredRes = await (await fetch(`${base}/api/feedback/admin?sourceType=participant_post_match&unreadOnly=true`, {
        headers: { 'X-Admin-Key': 'owner-key-99' }
      })).json();
      assert.equal(filteredRes.total, 1);
      assert.equal(filteredRes.summary.otherCount, 2);
      assert.equal(filteredRes.summary.otherAvgRating, 2.5);

      const markReadRes = await fetch(`${base}/api/feedback/admin/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'owner-key-99' },
        body: JSON.stringify({ id: pmData.entry.id, dibaca: true })
      });
      assert.equal(markReadRes.status, 200);
      assert.equal((await markReadRes.json()).entry.dibaca, true);

      // Anonymization hook
      const anonRes = server.tournamentStore.anonymizeParticipantData(code, p2.participantId, feedbackStore);
      assert.equal(anonRes.anonymizedCount, 3);
      const afterAnon = feedbackStore.list({ tournamentCode: code });
      assert.ok(afterAnon.every((item) => item.displayName === 'Peserta Dihapus' && item.participantId === null));

      // Frontend DOM & XSS-safety structure checks
      const indexHtml = fs.readFileSync(path.join(process.cwd(), 'public', 'index.html'), 'utf8');
      assert.ok(indexHtml.includes('id="trn-reg-feedback" required'));
      assert.ok(indexHtml.includes('id="trn-match-problem-btn"'));
      assert.ok(indexHtml.includes('Masukan ini hanya dibaca penyelenggara, tidak dipublikasikan.'));
      const appJs = fs.readFileSync(path.join(process.cwd(), 'public', 'js', 'core', 'app.js'), 'utf8');
      assert.equal(appJs.includes('feedbackOwnerList.innerHTML'), false);
    } finally {
      if (ctx) {
        ctx.server.close();
        ctx.server.closeAllConnections?.();
        ctx.rm.dispose();
      }
      cleanupDir(dir);
    }
  });

  it('12. hides feedback older than 30 days from default web list, supports category filter, and exports archived date ranges', async () => {
    const dir = makeTempDir();
    let server;
    try {
      const storePath = path.join(dir, 'feedback.jsonl');
      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      const oldCreatedAt = now - 45 * dayMs;
      const recentCreatedAt = now - 5 * dayMs;

      const oldLine = JSON.stringify({
        id: 'fb_old_45d',
        category: 'ui',
        name: 'Arsip',
        displayName: 'Arsip',
        message: 'Masukan arsip lama 45 hari lalu',
        sourceType: 'general',
        dibaca: false,
        createdAt: oldCreatedAt
      });
      const recentLine = JSON.stringify({
        id: 'fb_new_5d',
        category: 'bug',
        name: 'Baru',
        displayName: 'Baru',
        message: 'Laporan bug 5 hari lalu',
        sourceType: 'general',
        dibaca: false,
        createdAt: recentCreatedAt
      });
      fs.writeFileSync(storePath, `${oldLine}\n${recentLine}\n`, 'utf8');

      const feedbackStore = createFeedbackStore({ storePath, adminKey: 'owner-key-99' });
      const rm = new RoomManager();
      server = createAppServer(rm, {
        disableRateLimit: true,
        feedbackStore,
        feedbackAdminKey: 'owner-key-99'
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const base = `http://127.0.0.1:${server.address().port}`;

      // Default web view hides >30 day archive but reports archivedCount in summary
      const defaultRes = await (
        await fetch(`${base}/api/feedback/admin`, {
          headers: { 'X-Admin-Key': 'owner-key-99' }
        })
      ).json();
      assert.equal(defaultRes.total, 1);
      assert.equal(defaultRes.items[0].id, 'fb_new_5d');
      assert.equal(defaultRes.summary.totalCount, 1);
      assert.equal(defaultRes.summary.archivedCount, 1);
      assert.equal(defaultRes.summary.allTimeCount, 2);

      // Category filter works cleanly
      const uiRes = await (
        await fetch(`${base}/api/feedback/admin?category=ui`, {
          headers: { 'X-Admin-Key': 'owner-key-99' }
        })
      ).json();
      assert.equal(uiRes.total, 0);

      const bugRes = await (
        await fetch(`${base}/api/feedback/admin?category=bug`, {
          headers: { 'X-Admin-Key': 'owner-key-99' }
        })
      ).json();
      assert.equal(bugRes.total, 1);
      assert.equal(bugRes.items[0].category, 'bug');

      // Archived items remain downloadable with includeArchived=true or custom from/to date range
      const allRes = await (
        await fetch(`${base}/api/feedback/admin?includeArchived=true`, {
          headers: { 'X-Admin-Key': 'owner-key-99' }
        })
      ).json();
      assert.equal(allRes.total, 2);

      const oldFrom = new Date(oldCreatedAt - dayMs).toISOString().slice(0, 10);
      const oldTo = new Date(oldCreatedAt + dayMs).toISOString().slice(0, 10);
      const rangeRes = await (
        await fetch(`${base}/api/feedback/admin?includeArchived=true&from=${oldFrom}&to=${oldTo}`, {
          headers: { 'X-Admin-Key': 'owner-key-99' }
        })
      ).json();
      assert.equal(rangeRes.total, 1);
      assert.equal(rangeRes.items[0].id, 'fb_old_45d');
    } finally {
      if (server) {
        server.close();
        server.closeAllConnections?.();
      }
      cleanupDir(dir);
    }
  });
});
