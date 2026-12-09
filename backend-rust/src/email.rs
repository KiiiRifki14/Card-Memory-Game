use std::io::Write;
use std::process::{Command, Stdio};
use std::time::Duration;

use serde_json::json;

#[derive(Debug, Clone)]
pub struct EmailService {
    provider: String,
    resend_api_key: Option<String>,
    brevo_api_key: Option<String>,
    from_address: String,
    public_base_url: String,
}

fn escape_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
    out
}

fn escape_curl_cfg(raw: &str) -> String {
    raw.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', "")
}

fn parse_from_header(raw_from: &str) -> (String, String) {
    let clean = raw_from.trim();
    if let (Some(lt), Some(gt)) = (clean.find('<'), clean.rfind('>')) {
        if lt < gt {
            let name = clean[..lt].trim().trim_matches('"').to_string();
            let email = clean[lt + 1..gt].trim().to_string();
            return (
                if name.is_empty() {
                    "Meja Main".to_string()
                } else {
                    name
                },
                email,
            );
        }
    }
    ("Meja Main".to_string(), clean.to_string())
}

fn url_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

impl EmailService {
    pub fn new(
        provider: Option<String>,
        resend_api_key: Option<String>,
        brevo_api_key: Option<String>,
        from_address: String,
        public_base_url: String,
    ) -> Self {
        let r_key = resend_api_key.filter(|s| !s.trim().is_empty());
        let b_key = brevo_api_key.filter(|s| !s.trim().is_empty());
        let resolved = provider
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if r_key.is_some() {
                    "resend".to_string()
                } else if b_key.is_some() {
                    "brevo".to_string()
                } else {
                    "console".to_string()
                }
            });

        Self {
            provider: resolved,
            resend_api_key: r_key,
            brevo_api_key: b_key,
            from_address: from_address.trim().to_string(),
            public_base_url: public_base_url.trim().trim_end_matches('/').to_string(),
        }
    }

    pub fn provider_name(&self) -> &str {
        &self.provider
    }

    fn build_link(&self, query: &str) -> String {
        format!("{}/?{query}", self.public_base_url)
    }

    fn wrap_html(title: &str, body_html: &str) -> String {
        format!(
            "<!DOCTYPE html><html lang=\"id\"><body style=\"font-family:Arial,sans-serif;background:#FBF1DE;color:#2B1A0F;padding:20px;margin:0;\"><div style=\"max-width:520px;margin:0 auto;background:#FFFDF8;border:2px solid #CFAF7A;border-radius:12px;padding:20px;\"><h2 style=\"margin:0 0 12px;color:#3A2415;font-size:18px;\">{}</h2>{body_html}<hr style=\"border:0;border-top:1px solid #E2CCA4;margin:18px 0 12px;\" /><p style=\"margin:0;font-size:12px;color:#6E492B;\">Email otomatis dari Meja Main (mejamain.web.id). Jangan balas email ini.</p></div></body></html>",
            escape_html(title)
        )
    }

    async fn send_via_curl(
        &self,
        url: &str,
        auth_header: &str,
        body_json: &str,
    ) -> Result<(), String> {
        let url_owned = url.to_string();
        let cfg = format!(
            "header = \"Content-Type: application/json\"\nheader = \"{}\"\ndata-binary = \"{}\"\n",
            escape_curl_cfg(auth_header),
            escape_curl_cfg(body_json)
        );
        let handle = tokio::task::spawn_blocking(move || -> Result<(), String> {
            let mut child = Command::new("curl")
                .args([
                    "-sS",
                    "-f",
                    "-X",
                    "POST",
                    "--max-time",
                    "12",
                    "-K",
                    "-",
                    &url_owned,
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| format!("Gagal menjalankan curl: {e}"))?;

            if let Some(mut stdin) = child.stdin.take() {
                stdin
                    .write_all(cfg.as_bytes())
                    .map_err(|e| format!("Gagal mengirim payload email: {e}"))?;
            }

            let output = child
                .wait_with_output()
                .map_err(|e| format!("Gagal menunggu curl: {e}"))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(format!("Pengiriman email gagal: {}", stderr.trim()));
            }
            Ok(())
        });

        tokio::time::timeout(Duration::from_secs(15), handle)
            .await
            .map_err(|_| "Timeout mengirim email.".to_string())?
            .map_err(|e| format!("Gagal menjalankan task email: {e}"))?
    }

    pub async fn send_email(
        &self,
        to: &str,
        subject: &str,
        text: &str,
        html: &str,
        tag: &str,
    ) -> Result<(), String> {
        let recipient = to.trim();
        if recipient.is_empty() {
            return Err("Alamat email penerima kosong.".to_string());
        }

        if self.provider == "resend" {
            let key = self
                .resend_api_key
                .as_deref()
                .ok_or_else(|| "RESEND_API_KEY belum dikonfigurasi di server.".to_string())?;
            let body = json!({
                "from": self.from_address,
                "to": [recipient],
                "subject": subject,
                "text": text,
                "html": html
            })
            .to_string();
            return self
                .send_via_curl(
                    "https://api.resend.com/emails",
                    &format!("Authorization: Bearer {key}"),
                    &body,
                )
                .await;
        }

        if self.provider == "brevo" {
            let key = self
                .brevo_api_key
                .as_deref()
                .ok_or_else(|| "BREVO_API_KEY belum dikonfigurasi di server.".to_string())?;
            let (name, email) = parse_from_header(&self.from_address);
            let body = json!({
                "sender": { "name": name, "email": email },
                "to": [{ "email": recipient }],
                "subject": subject,
                "textContent": text,
                "htmlContent": html
            })
            .to_string();
            return self
                .send_via_curl(
                    "https://api.brevo.com/v3/smtp/email",
                    &format!("api-key: {key}"),
                    &body,
                )
                .await;
        }

        tracing::info!(target = "email", tag = %tag, to = %recipient, subject = %subject, body = %text, "Console email dispatched");
        Ok(())
    }

    pub async fn send_otp_email(
        &self,
        to: &str,
        full_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        otp: &str,
    ) -> Result<(), String> {
        let subject = format!("[Meja Main] Kode OTP {otp} - {tournament_title}");
        let text = format!(
            "Halo {full_name},\n\nKode verifikasi (OTP) pendaftaran turnamen \"{tournament_title}\" ({tournament_code}):\n\nKODE OTP: {otp}\n\nBerlaku selama 10 menit. Jangan bagikan kode ini kepada siapa pun."
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>Masukkan kode OTP 6 digit di bawah ini untuk mengonfirmasi pendaftaran turnamen <strong>{}</strong> ({}):</p><div style=\"font-size:28px;font-weight:800;letter-spacing:6px;background:#FBF1DE;border:1px solid #D4B27A;border-radius:10px;padding:12px 16px;text-align:center;color:#2B1A0F;margin:14px 0;\">{}</div><p style=\"font-size:13px;color:#5A3A21;\">Berlaku 10 menit. Jika kamu tidak merasa mendaftar, abaikan email ini.</p>",
            escape_html(full_name),
            escape_html(tournament_title),
            escape_html(tournament_code),
            escape_html(otp)
        );
        let html = Self::wrap_html("Kode OTP Pendaftaran Turnamen", &body);
        self.send_email(to, &subject, &text, &html, "otp").await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn send_registration_confirmed_email(
        &self,
        to: &str,
        full_name: &str,
        display_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        participant_code: &str,
        magic_token: &str,
        schedule_text: &str,
        prize: &str,
    ) -> Result<(), String> {
        let magic_url = self.build_link(&format!(
            "tournament={}&magic={}",
            url_encode_component(tournament_code),
            url_encode_component(magic_token)
        ));
        let subject = format!("[Meja Main] Pendaftaran Sah: {tournament_title} ({tournament_code})");
        let sched_line = if schedule_text.is_empty() {
            String::new()
        } else {
            format!("\nJadwal: {schedule_text}")
        };
        let text = format!(
            "Halo {full_name} (Nama Tampilan: {display_name}),\n\nPendaftaranmu di turnamen \"{tournament_title}\" sudah TERKONFIRMASI!\nHadiah: {prize}{sched_line}\n\nKode Turnamen (publik): {tournament_code}\nKode Peserta (PRIBADI - JANGAN DIBAGIKAN): {participant_code}\n\nTautan masuk langsung (Magic Link): {magic_url}\n\nPENTING: Jangan bagikan Kode Peserta atau Magic Link kepada siapa pun."
        );
        let sched_row = if schedule_text.is_empty() {
            String::new()
        } else {
            format!(
                "<tr><td style=\"padding:6px 0;color:#6E492B;\">Jadwal</td><td style=\"padding:6px 0;\">{}</td></tr>",
                escape_html(schedule_text)
            )
        };
        let body = format!(
            "<p>Halo <strong>{}</strong> (nama publik: <strong>{}</strong>),</p><p>Slot kamu di turnamen <strong>{}</strong> sudah terkunci!</p><table style=\"width:100%;border-collapse:collapse;margin:12px 0;font-size:14px;\"><tr><td style=\"padding:6px 0;color:#6E492B;\">Kode Turnamen</td><td style=\"padding:6px 0;font-weight:700;\">{}</td></tr><tr><td style=\"padding:6px 0;color:#6E492B;\">Kode Peserta (Pribadi)</td><td style=\"padding:6px 0;font-weight:800;color:#1C4A2D;letter-spacing:2px;\">{}</td></tr><tr><td style=\"padding:6px 0;color:#6E492B;\">Hadiah</td><td style=\"padding:6px 0;font-weight:700;\">{}</td></tr>{sched_row}</table><p style=\"margin:14px 0;\"><a href=\"{}\" style=\"display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;border:1px solid #C68A14;\">Masuk ke Halaman Turnamen</a></p><p style=\"font-size:12px;color:#8C2F23;font-weight:700;\">Jangan bagikan Kode Peserta atau tombol masuk di atas kepada siapa pun.</p>",
            escape_html(full_name),
            escape_html(display_name),
            escape_html(tournament_title),
            escape_html(tournament_code),
            escape_html(participant_code),
            escape_html(prize),
            escape_html(&magic_url)
        );
        let html = Self::wrap_html("Pendaftaran Turnamen Terkonfirmasi", &body);
        self.send_email(to, &subject, &text, &html, "confirmed")
            .await
    }

    pub async fn send_bracket_announced_email(
        &self,
        to: &str,
        display_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        opponent_text: &str,
        schedule_text: &str,
    ) -> Result<(), String> {
        let url = self.build_link(&format!(
            "tournament={}",
            url_encode_component(tournament_code)
        ));
        let subject = format!("[Meja Main] Bagan Diumumkan: {tournament_title}");
        let text = format!(
            "Halo {display_name},\n\nBagan turnamen \"{tournament_title}\" ({tournament_code}) sudah diundi!\nStatus Ronde 1: {opponent_text}\nJadwal: {schedule_text}\n\nBuka bagan & Check-in di: {url}"
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>Undian bagan <strong>{}</strong> ({}) sudah selesai.</p><p><strong>Ronde 1:</strong> {}</p><p style=\"margin:14px 0;\"><a href=\"{}\" style=\"display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;\">Lihat Bagan &amp; Check-in</a></p>",
            escape_html(display_name),
            escape_html(tournament_title),
            escape_html(tournament_code),
            escape_html(opponent_text),
            escape_html(&url)
        );
        let html = Self::wrap_html("Bagan Turnamen Sudah Diumumkan", &body);
        self.send_email(to, &subject, &text, &html, "bracket").await
    }

    pub async fn send_winner_claim_email(
        &self,
        to: &str,
        full_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        prize: &str,
        claim_token: &str,
    ) -> Result<(), String> {
        let claim_url = self.build_link(&format!(
            "tournament={}&claim={}",
            url_encode_component(tournament_code),
            url_encode_component(claim_token)
        ));
        let subject = format!("[Meja Main] Selamat Juara! Klaim Hadiah {tournament_title}");
        let text = format!(
            "Selamat {full_name}!\n\nKamu resmi menjadi JUARA 1 di turnamen \"{tournament_title}\" ({tournament_code}) dengan hadiah {prize}.\nBuka tautan pribadi berikut (berlaku 72 jam) untuk mengisi tujuan pencairan e-wallet/rekening:\n{claim_url}"
        );
        let body = format!(
            "<p>Selamat <strong>{}</strong>!</p><p>Kamu resmi memenangkan <strong>{}</strong> dengan hadiah <strong>{}</strong>.</p><p>Klik tombol di bawah (berlaku 72 jam) untuk mengisi nomor e-wallet atau rekening atas nama <strong>{}</strong>:</p><p style=\"margin:14px 0;\"><a href=\"{}\" style=\"display:inline-block;background:#1F4D36;color:#FFF9EE;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;\">Isi Data Pencairan Hadiah</a></p>",
            escape_html(full_name),
            escape_html(tournament_title),
            escape_html(prize),
            escape_html(full_name),
            escape_html(&claim_url)
        );
        let html = Self::wrap_html("Selamat, Kamu Juara Turnamen!", &body);
        self.send_email(to, &subject, &text, &html, "winner_claim")
            .await
    }

    pub async fn send_payout_paid_email(
        &self,
        to: &str,
        full_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        prize: &str,
        account_masked: &str,
        proof_note: &str,
    ) -> Result<(), String> {
        let url = self.build_link(&format!(
            "tournament={}",
            url_encode_component(tournament_code)
        ));
        let subject = format!("[Meja Main] Hadiah Sudah Dikirim: {tournament_title}");
        let text = format!(
            "Halo {full_name},\n\nHadiah {prize} untuk turnamen \"{tournament_title}\" ({tournament_code}) sudah dikirim ke tujuan {account_masked}.\nCatatan: {proof_note}\nHalaman turnamen: {url}"
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>Hadiah <strong>{}</strong> untuk <strong>{}</strong> sudah ditransfer ke tujuan <strong>{}</strong>.</p><p><strong>Referensi / Catatan:</strong> {}</p>",
            escape_html(full_name),
            escape_html(prize),
            escape_html(tournament_title),
            escape_html(account_masked),
            escape_html(proof_note)
        );
        let html = Self::wrap_html("Hadiah Turnamen Sudah Dikirim", &body);
        self.send_email(to, &subject, &text, &html, "payout_paid")
            .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn send_resend_access_email(
        &self,
        to: &str,
        display_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        participant_code: &str,
        magic_token: &str,
    ) -> Result<(), String> {
        let magic_url = self.build_link(&format!(
            "tournament={}&magic={}",
            url_encode_component(tournament_code),
            url_encode_component(magic_token)
        ));
        let subject = format!("[Meja Main] Akses Masuk Turnamen: {tournament_title} ({tournament_code})");
        let text = format!(
            "Halo {display_name},\n\nBerikut akses masuk terbaru untuk turnamen \"{tournament_title}\" ({tournament_code}):\nKode Peserta (PRIBADI): {participant_code}\nMagic Link (berlaku 7 hari, sekali pakai): {magic_url}\n\nTautan masuk sebelumnya otomatis tidak berlaku."
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>Berikut akses masuk terbaru untuk turnamen <strong>{}</strong> ({}):</p><p><strong>Kode Peserta:</strong> <span style=\"letter-spacing:2px;font-weight:800;\">{}</span></p><p style=\"margin:14px 0;\"><a href=\"{}\" style=\"display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;\">Masuk ke Turnamen</a></p><p style=\"font-size:12px;color:#6E492B;\">Tautan berlaku 7 hari (sekali pakai) dan membatalkan tautan sebelumnya.</p>",
            escape_html(display_name),
            escape_html(tournament_title),
            escape_html(tournament_code),
            escape_html(participant_code),
            escape_html(&magic_url)
        );
        let html = Self::wrap_html("Akses Masuk Turnamen", &body);
        self.send_email(to, &subject, &text, &html, "resend_access")
            .await
    }

    pub async fn send_waitlist_confirmed_email(
        &self,
        to: &str,
        display_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        position: usize,
    ) -> Result<(), String> {
        let url = self.build_link(&format!("tournament={}", url_encode_component(tournament_code)));
        let subject = format!("[Meja Main] Masuk Daftar Tunggu (#{position}): {tournament_title}");
        let text = format!(
            "Halo {display_name},\n\nKamu berada di urutan #{position} daftar tunggu untuk turnamen \"{tournament_title}\" ({tournament_code}). Jika ada slot kosong sebelum pendaftaran ditutup, kamu otomatis naik menjadi peserta dan menerima Kode Peserta.\nLihat turnamen: {url}"
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>Email kamu terverifikasi di <strong>urutan #{}</strong> daftar tunggu turnamen <strong>{}</strong> ({}).</p><p>Jika ada slot kosong sebelum pendaftaran ditutup, kamu otomatis menjadi peserta.</p>",
            escape_html(display_name),
            position,
            escape_html(tournament_title),
            escape_html(tournament_code)
        );
        let html = Self::wrap_html("Terdaftar di Daftar Tunggu", &body);
        self.send_email(to, &subject, &text, &html, "waitlist_confirmed")
            .await
    }

    pub async fn send_generic_notice_email(
        &self,
        to: &str,
        display_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        heading: &str,
        message: &str,
        tag: &str,
    ) -> Result<(), String> {
        let url = self.build_link(&format!("tournament={}", url_encode_component(tournament_code)));
        let subject = format!("[Meja Main] {heading}: {tournament_title}");
        let text = format!(
            "Halo {display_name},\n\n{message}\n\nTurnamen: {tournament_title} ({tournament_code})\nBuka halaman turnamen: {url}"
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>{}</p><p style=\"margin:14px 0;\"><a href=\"{}\" style=\"display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;\">Buka Halaman Turnamen</a></p>",
            escape_html(display_name),
            escape_html(message),
            escape_html(&url)
        );
        let html = Self::wrap_html(heading, &body);
        self.send_email(to, &subject, &text, &html, tag).await
    }

    pub async fn send_winner_feedback_reminder_email(
        &self,
        to: &str,
        full_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        hours_elapsed: u64,
    ) -> Result<(), String> {
        let url = self.build_link(&format!("tournament={}", url_encode_component(tournament_code)));
        let subject = format!(
            "[Meja Main] Pengingat Masukan Juara ({hours_elapsed} Jam): {tournament_title}"
        );
        let text = format!(
            "Halo {full_name},\n\nData pencairan hadiahmu untuk turnamen \"{tournament_title}\" ({tournament_code}) sudah kami terima dan aman.\nTinggal 1 langkah lagi: isi masukan singkat pemenang agar klaim hadiahmu berstatus lengkap dan siap dibayarkan panitia.\n\nBuka halaman turnamen: {url}"
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>Data pencairan hadiahmu untuk <strong>{}</strong> ({}) sudah tersimpan aman.</p><p>Tinggal selesaikan <strong>Langkah 2 dari 2</strong> (masukan singkat pemenang) agar klaim hadiahmu berstatus lengkap dan siap diproses panitia.</p><p style=\"margin:14px 0;\"><a href=\"{}\" style=\"display:inline-block;background:#1F4D36;color:#FFF9EE;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;\">Lanjutkan Masukan Juara</a></p>",
            escape_html(full_name),
            escape_html(tournament_title),
            escape_html(tournament_code),
            escape_html(&url)
        );
        let html = Self::wrap_html("Pengingat Langkah 2: Masukan Juara", &body);
        self.send_email(to, &subject, &text, &html, "winner_feedback_reminder")
            .await
    }

    pub async fn send_tournament_survey_email(
        &self,
        to: &str,
        display_name: &str,
        tournament_title: &str,
        tournament_code: &str,
        survey_token: &str,
    ) -> Result<(), String> {
        let survey_url = self.build_link(&format!(
            "tournament={}&survey={}",
            url_encode_component(tournament_code),
            url_encode_component(survey_token)
        ));
        let subject = format!("[Meja Main] Survei Singkat Peserta: {tournament_title}");
        let text = format!(
            "Halo {display_name},\n\nTerima kasih sudah berpartisipasi di turnamen \"{tournament_title}\" ({tournament_code}).\nJika berkenan (opsional, 3 pertanyaan singkat), bagikan pengalamanmu lewat tautan sekali pakai berikut agar sistem Meja Main makin baik:\n{survey_url}"
        );
        let body = format!(
            "<p>Halo <strong>{}</strong>,</p><p>Terima kasih sudah ikut bertanding di <strong>{}</strong> ({}).</p><p>Punya 1 menit? Isi survei opsional 3 pertanyaan singkat lewat tombol di bawah (tautan khusus peserta, sekali pakai):</p><p style=\"margin:14px 0;\"><a href=\"{}\" style=\"display:inline-block;background:#F5B83D;color:#2B1A0F;text-decoration:none;font-weight:800;padding:10px 16px;border-radius:8px;\">Isi Survei Singkat</a></p>",
            escape_html(display_name),
            escape_html(tournament_title),
            escape_html(tournament_code),
            escape_html(&survey_url)
        );
        let html = Self::wrap_html("Bagikan Pengalaman Turnamenmu (Opsional)", &body);
        self.send_email(to, &subject, &text, &html, "tournament_survey")
            .await
    }
}
