FROM node:22-alpine

# Install Jest + TypeScript runner offline inside the image so containers execute with --network=none
WORKDIR /opt/runner
RUN npm init -y >/dev/null 2>&1 && \
    npm install --no-audit --no-fund jest@29.7.0 ts-jest@29.2.6 typescript@5.8.2 @types/jest@29.5.14 && \
    npm cache clean --force

ENV NODE_PATH=/opt/runner/node_modules
ENV PATH="/opt/runner/node_modules/.bin:${PATH}"
ENV HOME=/tmp

# Pre-create mount/tmpfs target owned by non-root user
RUN mkdir -p /sandbox && chown -R node:node /sandbox

USER node
WORKDIR /sandbox
