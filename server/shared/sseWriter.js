export function createSseWriter(res, onClose, maxBufferedBytes = 128 * 1024) {
  let closed = false;
  return frame => {
    if (closed || res.writableEnded || res.destroyed) return false;
    const close = () => {
      closed = true;
      onClose();
      res.destroy?.();
      return false;
    };
    if ((res.writableLength || 0) + Buffer.byteLength(frame) > maxBufferedBytes) return close();
    try { if (res.write(frame) === false) return close(); }
    catch { return close(); }
    return true;
  };
}
