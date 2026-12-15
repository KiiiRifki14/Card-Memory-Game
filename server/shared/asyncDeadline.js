export async function withDeadline(task, timeoutMs, code = 'VALIDATION_TIMEOUT') {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Verifikasi sedang lambat. Coba kata lain atau kirim ulang.'), { code, statusCode: 503 })), timeoutMs);
      })
    ]);
  } finally { clearTimeout(timer); }
}
