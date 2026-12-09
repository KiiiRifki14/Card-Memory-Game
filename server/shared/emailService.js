/**
 * Transactional email service for Meja Main tournaments.
 * Zero external npm dependencies (uses Node 20+ native fetch).
 * Supports Resend HTTP API, Brevo HTTP API, and Console mode for local dev.
 */

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseFromHeader(rawFrom) {
  const clean = String(rawFrom || 'Meja Main <noreply@mejamain.web.id>').trim();
  const match = clean.match(/^(.*)<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].trim().replace(/^"|"$/g, '') || 'Meja Main',
      email: match[2].trim()
    };
  }
  return { name: 'Meja Main', email: clean };
}

export function createEmailService({
  provider = process.env.EMAIL_PROVIDER || '',
  resendApiKey = process.env.RESEND_API_KEY || '',
  brevoApiKey = process.env.BREVO_API_KEY || '',
  fromAddress = process.env.EMAIL_FROM || 'Meja Main <noreply@mejamain.web.id>',
  publicBaseUrl = process.env.PUBLIC_BASE_URL || 'https://mejamain.web.id',
  onSend = null
} = {}) {
  const cleanResendKey = String(resendApiKey || '').trim();
  const cleanBrevoKey = String(brevoApiKey || '').trim();
  const cleanFrom = String(fromAddress || 'Meja Main <noreply@mejamain.web.id>').trim();
  const cleanBaseUrl = String(publicBaseUrl || 'https://mejamain.web.id').trim().replace(/\/+$/, '');

  let resolvedProvider = String(provider || '').trim().toLowerCase();
  if (!resolvedProvider) {
    if (cleanResendKey) resolvedProvider = 'resend';
    else if (cleanBrevoKey) resolvedProvider = 'brevo';
    else resolvedProvider = 'console';
  }

  async function sendEmail({ to, subject, text, html, tag = 'tournament' }) {
    const recipient = String(to || '').trim();
    if (!recipient) {
      return { ok: false, error: 'Alamat email penerima kosong.' };
    }

    if (typeof onSend === 'function') {
      await onSend({ to: recipient, subject, text, html, tag, provider: resolvedProvider });
      return { ok: true, provider: 'hook' };
    }

    if (resolvedProvider === 'resend') {
      if (!cleanResendKey) {
        return { ok: false, error: 'RESEND_API_KEY belum dikonfigurasi di server.' };
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanResendKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: cleanFrom,
            to: [recipient],
            subject,
            text,
            html
          }),
          signal: controller.signal
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            ok: false,
            error: data?.message || data?.name || `Gagal mengirim email lewat Resend (${res.status}).`
          };
        }
        return { ok: true, id: data?.id || null, provider: 'resend' };
      } catch (err) {
        return { ok: false, error: err?.message || 'Koneksi ke Resend gagal.' };
      } finally {
        clearTimeout(timeout);
      }
    }

    if (resolvedProvider === 'brevo') {
      if (!cleanBrevoKey) {
        return { ok: false, error: 'BREVO_API_KEY belum dikonfigurasi di server.' };
      }
      const sender = parseFromHeader(cleanFrom);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': cleanBrevoKey,
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            sender,
            to: [{ email: recipient }],
            subject,
            textContent: text,
            htmlContent: html
          }),
          signal: controller.signal
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            ok: false,
            error: data?.message || `Gagal mengirim email lewat Brevo (${res.status}).`
          };
        }
        return { ok: true, id: data?.messageId || null, provider: 'brevo' };
      } catch (err) {
        return { ok: false, error: err?.message || 'Koneksi ke Brevo gagal.' };
      } finally {
        clearTimeout(timeout);
      }
    }

    console.log(`[EMAIL:${tag}] To=${recipient} | Subject="${subject}"\n${text}\n---`);
    return { ok: true, provider: 'console' };
  }

  function buildLink(query) {
    return `${cleanBaseUrl}/?${query}`;
  }

  function wrapSimpleHtml(title, bodyHtml) {
    return [
      '<!DOCTYPE html><html lang="id"><body style="font-family:Arial,sans-serif;background:#FBF1DE;color:#2B1A0F;padding:20px;margin:0;">',
      '<div style="max-width:520px;margin:0 auto;background:#FFFDF8;border:2px solid #CFAF7A;border-radius:12px;padding:20px;">',
      `<h2 style="margin:0 0 12px;color:#3A2415;font-size:18px;">${escapeHtml(title)}</h2>`,
      bodyHtml,
      '<hr style="border:0;border-top:1px solid #E2CCA4;margin:18px 0 12px;" />',
      '<p style="margin:0;font-size:12px;color:#6E492B;">Email otomatis dari Meja Main (mejamain.web.id). Jangan balas email ini.</p>',
      '</div></body></html>'
    ].join('');
  }

  async function sendOtpEmail({ to, fullName, tournamentTitle, tournamentCode, otp, expiresMinutes = 10 }) {
    const subject = `[Meja Main] Kode OTP ${otp} - ${tournamentTitle}`;
    const text = [
      `Halo ${fullName},`,
      '',
      `Kode verifikasi (OTP) pendaftaran turnamen "${tournamentTitle}" (${tournamentCode}):`,
      '',
      `KODE OTP: ${otp}`,
      '',
      `Berlaku selama ${expiresMinutes} menit. Jangan bagikan kode ini kepada siapa pun.`
    ].join('\n');
    const html = wrapSimpleHtml(
      'Kode OTP Pendaftaran Turnamen',
      `<p>Halo <strong>${escapeHtml(fullName)}</strong>,</p>
       <p>Masukkan kode OTP 6 digit di bawah ini untuk mengonfirmasi pendaftaran turnamen <strong>${escapeHtml(tournamentTitle)}</strong> (${escapeHtml(tournamentCode)}):</p>
       <div style="font-size:28px;font-weight:800;letter-spacing:6px;background:#FBF1DE;border:1px solid #D4B27A;border-radius:10px;padding:12px 16px;text-align:center;color:#2B1A0F;margin:14px 0;">${escapeHtml(otp)}</div>
       <p style="font-size:13px;color:#5A3A21;">Berlaku ${expiresMinutes} menit. Jika kamu tidak merasa mendaftar, abaikan email ini.</p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'otp' });
  }

  async function sendRegistrationConfirmedEmail({
    to,
    fullName,
    displayName,
    tournamentTitle,
    tournamentCode,
    participantCode,
    magicToken,
    scheduleText,
    prize,
    rules
  }) {
    const tournamentUrl = buildLink(`tournament=${encodeURIComponent(tournamentCode)}`);
    const magicUrl = buildLink(
      `tournament=${encodeURIComponent(tournamentCode)}&magic=${encodeURIComponent(magicToken)}`
    );
    const subject = `[Meja Main] Pendaftaran Sah: ${tournamentTitle} (${tournamentCode})`;
    const text = [
      `Halo ${fullName} (Nama Tampilan: ${displayName}),`,
      '',
      `Pendaftaranmu di turnamen "${tournamentTitle}" sudah TERKONFIRMASI!`,
      `Hadiah: ${prize}`,
      scheduleText ? `Jadwal: ${scheduleText}` : '',
      '',
      `Kode Turnamen (publik): ${tournamentCode}`,
      `Kode Peserta (PRIBADI - JANGAN DIBAGIKAN): ${participantCode}`,
      '',
      `Tautan masuk langsung (Magic Link): ${magicUrl}`,
      `Halaman turnamen: ${tournamentUrl}`,
      rules ? `\nAturan ringkas: ${rules}` : '',
      '',
      'PENTING: Jangan bagikan Kode Peserta atau Magic Link kepada siapa pun.'
    ]
      .filter(Boolean)
      .join('\n');

    const html = wrapSimpleHtml(
      'Pendaftaran Turnamen Terkonfirmasi',
      `<p>Halo <strong>${escapeHtml(fullName)}</strong> (nama publik: <strong>${escapeHtml(displayName)}</strong>),</p>
       <p>Slot kamu di turnamen <strong>${escapeHtml(tournamentTitle)}</strong> sudah terkunci!</p>
       <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:14px;">
         <tr><td style="padding:6px 0;color:#6E492B;">Kode Turnamen</td><td style="padding:6px 0;font-weight:700;">${escapeHtml(tournamentCode)}</td></tr>
         <tr><td style="padding:6px 0;color:#6E492B;">Kode Peserta (Pribadi)</td><td style="padding:6px 0;font-weight:800;color:#1C4A2D;letter-spacing:2px;">${escapeHtml(participantCode)}</td></tr>
         <tr><td style="padding:6px 0;color:#6E492B;">Hadiah</td><td style="padding:6px 0;font-weight:700;">${escapeHtml(prize)}</td></tr>
         ${scheduleText ? `<tr><td style="padding:6px 0;color:#6E492B;">Jadwal</td><td style="padding:6px 0;">${escapeHtml(scheduleText)}</td></tr>` : ''}
       </table>
       <p style="margin:14px 0;"><a href="${escapeHtml(magicUrl)}" style="display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;border:1px solid #C68A14;">Masuk ke Halaman Turnamen</a></p>
       <p style="font-size:12px;color:#8C2F23;font-weight:700;">Jangan bagikan Kode Peserta atau tombol masuk di atas kepada siapa pun.</p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'confirmed' });
  }

  async function sendBracketAnnouncedEmail({ to, displayName, tournamentTitle, tournamentCode, opponentText, scheduleText }) {
    const tournamentUrl = buildLink(`tournament=${encodeURIComponent(tournamentCode)}`);
    const subject = `[Meja Main] Bagan Diumumkan: ${tournamentTitle}`;
    const text = [
      `Halo ${displayName},`,
      '',
      `Bagan turnamen "${tournamentTitle}" (${tournamentCode}) sudah diundi!`,
      `Status Ronde 1 kamu: ${opponentText}`,
      scheduleText ? `Jadwal: ${scheduleText}` : '',
      '',
      `Buka bagan & lakukan Check-in di: ${tournamentUrl}`
    ]
      .filter(Boolean)
      .join('\n');

    const html = wrapSimpleHtml(
      'Bagan Turnamen Sudah Diumumkan',
      `<p>Halo <strong>${escapeHtml(displayName)}</strong>,</p>
       <p>Undian bagan <strong>${escapeHtml(tournamentTitle)}</strong> (${escapeHtml(tournamentCode)}) sudah selesai.</p>
       <p><strong>Ronde 1:</strong> ${escapeHtml(opponentText)}</p>
       ${scheduleText ? `<p><strong>Jadwal:</strong> ${escapeHtml(scheduleText)}</p>` : ''}
       <p style="margin:14px 0;"><a href="${escapeHtml(tournamentUrl)}" style="display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;">Lihat Bagan &amp; Check-in</a></p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'bracket' });
  }

  async function sendWinnerClaimEmail({ to, fullName, tournamentTitle, tournamentCode, prize, claimToken, expiresHours = 72 }) {
    const claimUrl = buildLink(
      `tournament=${encodeURIComponent(tournamentCode)}&claim=${encodeURIComponent(claimToken)}`
    );
    const subject = `[Meja Main] Selamat Juara! Klaim Hadiah ${tournamentTitle}`;
    const text = [
      `Selamat ${fullName}!`,
      '',
      `Kamu resmi menjadi JUARA 1 di turnamen "${tournamentTitle}" (${tournamentCode}) dengan hadiah ${prize}.`,
      `Buka tautan pribadi berikut (berlaku ${expiresHours} jam) untuk mengisi tujuan pencairan e-wallet/rekening (atas nama sesuai nama lengkap pendaftaran):`,
      claimUrl
    ].join('\n');

    const html = wrapSimpleHtml(
      'Selamat, Kamu Juara Turnamen!',
      `<p>Selamat <strong>${escapeHtml(fullName)}</strong>!</p>
       <p>Kamu resmi memenangkan <strong>${escapeHtml(tournamentTitle)}</strong> dengan hadiah <strong>${escapeHtml(prize)}</strong>.</p>
       <p>Klik tombol di bawah (berlaku ${expiresHours} jam) untuk mengisi nomor e-wallet atau rekening atas nama <strong>${escapeHtml(fullName)}</strong>:</p>
       <p style="margin:14px 0;"><a href="${escapeHtml(claimUrl)}" style="display:inline-block;background:#1F4D36;color:#FFF9EE;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;">Isi Data Pencairan Hadiah</a></p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'winner_claim' });
  }

  async function sendPayoutPaidEmail({ to, fullName, tournamentTitle, tournamentCode, prize, accountMasked, proofNote }) {
    const tournamentUrl = buildLink(`tournament=${encodeURIComponent(tournamentCode)}`);
    const subject = `[Meja Main] Hadiah Sudah Dikirim: ${tournamentTitle}`;
    const text = [
      `Halo ${fullName},`,
      '',
      `Hadiah ${prize} untuk turnamen "${tournamentTitle}" (${tournamentCode}) sudah dikirim ke tujuan ${accountMasked || '-'}.`,
      proofNote ? `Catatan / Referensi: ${proofNote}` : '',
      `Halaman turnamen: ${tournamentUrl}`
    ]
      .filter(Boolean)
      .join('\n');

    const html = wrapSimpleHtml(
      'Hadiah Turnamen Sudah Dikirim',
      `<p>Halo <strong>${escapeHtml(fullName)}</strong>,</p>
       <p>Hadiah <strong>${escapeHtml(prize)}</strong> untuk <strong>${escapeHtml(tournamentTitle)}</strong> sudah ditransfer ke tujuan <strong>${escapeHtml(accountMasked || '-')}</strong>.</p>
       ${proofNote ? `<p><strong>Referensi / Catatan:</strong> ${escapeHtml(proofNote)}</p>` : ''}
       <p><a href="${escapeHtml(tournamentUrl)}">Lihat halaman turnamen</a></p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'payout_paid' });
  }

  async function sendResendAccessEmail({ to, displayName, tournamentTitle, tournamentCode, participantCode, magicToken }) {
    const magicUrl = buildLink(
      `tournament=${encodeURIComponent(tournamentCode)}&magic=${encodeURIComponent(magicToken)}`
    );
    const subject = `[Meja Main] Akses Masuk Turnamen: ${tournamentTitle} (${tournamentCode})`;
    const text = `Halo ${displayName},\n\nBerikut akses masuk terbaru untuk turnamen "${tournamentTitle}" (${tournamentCode}):\nKode Peserta (PRIBADI): ${participantCode}\nMagic Link (berlaku 7 hari, sekali pakai): ${magicUrl}`;
    const html = wrapSimpleHtml(
      'Akses Masuk Turnamen',
      `<p>Halo <strong>${escapeHtml(displayName)}</strong>,</p>
       <p>Berikut akses masuk terbaru untuk turnamen <strong>${escapeHtml(tournamentTitle)}</strong> (${escapeHtml(tournamentCode)}):</p>
       <p><strong>Kode Peserta:</strong> <span style="letter-spacing:2px;font-weight:800;">${escapeHtml(participantCode)}</span></p>
       <p style="margin:14px 0;"><a href="${escapeHtml(magicUrl)}" style="display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;">Masuk ke Turnamen</a></p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'resend_access' });
  }

  async function sendWaitlistConfirmedEmail({ to, displayName, tournamentTitle, tournamentCode, position }) {
    const url = buildLink(`tournament=${encodeURIComponent(tournamentCode)}`);
    const subject = `[Meja Main] Masuk Daftar Tunggu (#${position}): ${tournamentTitle}`;
    const text = `Halo ${displayName},\n\nKamu berada di urutan #${position} daftar tunggu untuk turnamen "${tournamentTitle}" (${tournamentCode}).\nLihat turnamen: ${url}`;
    const html = wrapSimpleHtml(
      'Terdaftar di Daftar Tunggu',
      `<p>Halo <strong>${escapeHtml(displayName)}</strong>,</p>
       <p>Email kamu terverifikasi di <strong>urutan #${position}</strong> daftar tunggu turnamen <strong>${escapeHtml(tournamentTitle)}</strong> (${escapeHtml(tournamentCode)}).</p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'waitlist_confirmed' });
  }

  async function sendGenericNoticeEmail({ to, displayName, tournamentTitle, tournamentCode, heading, message, tag = 'notice' }) {
    const url = buildLink(`tournament=${encodeURIComponent(tournamentCode)}`);
    const subject = `[Meja Main] ${heading}: ${tournamentTitle}`;
    const text = `Halo ${displayName},\n\n${message}\n\nTurnamen: ${tournamentTitle} (${tournamentCode})\nBuka: ${url}`;
    const html = wrapSimpleHtml(
      heading,
      `<p>Halo <strong>${escapeHtml(displayName)}</strong>,</p><p>${escapeHtml(message)}</p>`
    );
    return sendEmail({ to, subject, text, html, tag });
  }

  async function sendWinnerFeedbackReminderEmail({ to, fullName, tournamentTitle, tournamentCode, hoursElapsed = 24 }) {
    const url = buildLink(`tournament=${encodeURIComponent(tournamentCode)}`);
    const subject = `[Meja Main] Pengingat Masukan Juara (${hoursElapsed} Jam): ${tournamentTitle}`;
    const text = [
      `Halo ${fullName},`,
      '',
      `Data pencairan hadiahmu untuk turnamen "${tournamentTitle}" (${tournamentCode}) sudah kami terima dan aman.`,
      'Tinggal 1 langkah lagi: isi masukan singkat pemenang agar klaim hadiahmu berstatus lengkap dan siap dibayarkan panitia.',
      '',
      `Buka halaman turnamen: ${url}`
    ].join('\n');
    const html = wrapSimpleHtml(
      'Pengingat Langkah 2: Masukan Juara',
      `<p>Halo <strong>${escapeHtml(fullName)}</strong>,</p>
       <p>Data pencairan hadiahmu untuk <strong>${escapeHtml(tournamentTitle)}</strong> (${escapeHtml(tournamentCode)}) sudah tersimpan aman.</p>
       <p>Tinggal selesaikan <strong>Langkah 2 dari 2</strong> (masukan singkat pemenang) agar klaim hadiahmu berstatus lengkap dan siap diproses panitia.</p>
       <p style="margin:14px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#1F4D36;color:#FFF9EE;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;">Lanjutkan Masukan Juara</a></p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'winner_feedback_reminder' });
  }

  async function sendTournamentSurveyEmail({ to, displayName, tournamentTitle, tournamentCode, surveyToken }) {
    const surveyUrl = buildLink(
      `tournament=${encodeURIComponent(tournamentCode)}&survey=${encodeURIComponent(surveyToken)}`
    );
    const subject = `[Meja Main] Survei Singkat Peserta: ${tournamentTitle}`;
    const text = [
      `Halo ${displayName},`,
      '',
      `Terima kasih sudah berpartisipasi di turnamen "${tournamentTitle}" (${tournamentCode}).`,
      'Jika berkenan (opsional, 3 pertanyaan singkat), bagikan pengalamanmu lewat tautan sekali pakai berikut agar sistem Meja Main makin baik:',
      surveyUrl
    ].join('\n');
    const html = wrapSimpleHtml(
      'Bagikan Pengalaman Turnamenmu (Opsional)',
      `<p>Halo <strong>${escapeHtml(displayName)}</strong>,</p>
       <p>Terima kasih sudah ikut bertanding di <strong>${escapeHtml(tournamentTitle)}</strong> (${escapeHtml(tournamentCode)}).</p>
       <p>Punya 1 menit? Isi survei opsional 3 pertanyaan singkat lewat tombol di bawah (tautan khusus peserta, sekali pakai):</p>
       <p style="margin:14px 0;"><a href="${escapeHtml(surveyUrl)}" style="display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;">Isi Survei Singkat</a></p>`
    );
    return sendEmail({ to, subject, text, html, tag: 'tournament_survey' });
  }

  return {
    provider: resolvedProvider,
    sendEmail,
    sendOtpEmail,
    sendRegistrationConfirmedEmail,
    sendBracketAnnouncedEmail,
    sendWinnerClaimEmail,
    sendPayoutPaidEmail,
    sendResendAccessEmail,
    sendWaitlistConfirmedEmail,
    sendGenericNoticeEmail,
    sendWinnerFeedbackReminderEmail,
    sendTournamentSurveyEmail
  };
}
