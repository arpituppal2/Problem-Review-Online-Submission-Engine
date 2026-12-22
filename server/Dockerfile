# PROSE API server. Alpine + tectonic so the exam builder's "Compile to PDF"
# endpoint (/api/compile) runs against the API server itself — no separate
# TeX service.
FROM node:22-alpine3.24 AS dependencies

WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY prisma ./prisma
# Prisma is a runtime dependency: db-setup needs the CLI before API startup.
# Keep test runners, esbuild, nodemon, and npm's download cache out of runtime.
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine3.24 AS runtime

# tectonic = LaTeX engine for /api/compile, pinned to the upstream musl
# release (Alpine's tectonic package trails upstream, which strands the
# Rust dependency tree on known CVEs — see the image scan).
# openssl = libssl required by Prisma's musl engine binaries at runtime.
# sudo = the ONLY privilege bridge: the API (user `prose`) may run exactly one
#        binary as `tex` — tectonic — with no password and no other command.
# tex   = the user tectonic runs AS: a second, distinct unprivileged account.
# --untrusted disables shell-escape but does NOT sandbox filesystem reads
# (verified empirically: \IfFileExists sees files outside the compile dir),
# so the engine runs under a uid that cannot read the API process's /proc
# environ (which carries DATABASE_URL) or the app's own files.
ARG TECTONIC_VERSION=0.17.0
RUN apk upgrade --no-cache \
  && apk add --no-cache openssl sudo poppler-utils \
  && addgroup -S prose && adduser -S prose -G prose \
  && addgroup -S tex && adduser -S tex -G tex \
  && echo "prose ALL=(tex) NOPASSWD:SETENV: /usr/bin/tectonic" > /etc/sudoers.d/prose-tex \
  && chmod 0440 /etc/sudoers.d/prose-tex \
  && case "$(uname -m)" in \
       aarch64) TECTONIC_ARCH=aarch64-unknown-linux-musl ;; \
       *) TECTONIC_ARCH=x86_64-unknown-linux-musl ;; \
     esac \
  && wget -qO /tmp/tectonic.tar.gz "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-${TECTONIC_ARCH}.tar.gz" \
  && tar -xzf /tmp/tectonic.tar.gz -C /tmp \
  && mv /tmp/tectonic /usr/bin/tectonic \
  && chmod 0755 /usr/bin/tectonic \
  && rm -f /tmp/tectonic.tar.gz \
  && /usr/bin/tectonic --version

WORKDIR /app

# Only production dependencies and the generated Prisma client cross stages.
COPY --from=dependencies /app/package.json /app/package-lock.json ./
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=dependencies /app/prisma ./prisma

# Setup invokes the installed Prisma CLI with Node directly. No package
# manager or installer is needed in runtime (nor its bundled dependencies).
RUN rm -rf /usr/local/lib/node_modules/npm /opt/yarn-* \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg

# db-setup.js reads prisma/migrations/*/migration.sql + supabase/registry-vectors.sql
# at deploy time to apply RLS policies; src/ is the API.
COPY src ./src
COPY supabase ./supabase

ENV NODE_ENV=production \
    PORT=5000 \
    TECTONIC_CACHE_DIR=/var/cache/tectonic \
    TECTONIC_USER=tex

# /app is owned by prose with other-read stripped — including directory
# traverse, so tex cannot reach anything under it. The tectonic package cache
# therefore lives OUTSIDE /app (tex-owned, /var/cache) so the engine, running
# as tex via sudo, can read and populate its bundle cache.
RUN mkdir -p /var/cache/tectonic \
  && chown -R prose:prose /app \
  && chmod -R o-rwx /app \
  && chown -R tex:tex /var/cache/tectonic

USER prose
EXPOSE 5000

# db:setup applies the schema + RLS policies idempotently, then start the API.
# node directly, not npm: npm's lifecycle adds a layer right at the seam where
# the boot chain was wedging (after db:setup printed "complete.", before npm
# start could print anything). The commands don't need npm's PATH magic.
CMD ["sh", "-c", "node src/scripts/db-setup.js && exec node src/index.js"]
