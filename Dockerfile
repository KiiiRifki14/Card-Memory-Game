FROM node:22-alpine

ENV NODE_ENV=production
ENV PORT=3000

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js ./
COPY server ./server
COPY public ./public
COPY data ./data

ARG SAMBUNG_KATA_SNAPSHOT_URL=""
RUN if [ -n "$SAMBUNG_KATA_SNAPSHOT_URL" ]; then \
      node -e "fetch(process.argv[1]).then(async r => { if (!r.ok) throw new Error('HTTP ' + r.status); const b = Buffer.from(await r.arrayBuffer()); require('node:fs').writeFileSync('/app/data/sambung-kata-snapshot.json.gz', b); console.log('Downloaded snapshot bytes:', b.length); }).catch(e => { console.error('Snapshot download failed:', e); process.exit(1); })" "$SAMBUNG_KATA_SNAPSHOT_URL"; \
    fi

RUN chown -R node:node /app
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
