# The production server for Cloud Run. How to deploy it: docs/NASADENIE.md

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Only for browser tests: connects the page to the local Firebase emulators.
ARG VITE_E2E=""
RUN VITE_E2E="$VITE_E2E" npm run build

FROM node:22-slim AS modules
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=modules /app/node_modules ./node_modules
COPY package.json firebase-applet-config.json server.ts ./
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist
# The server runs TypeScript directly, which an older Node than "engines" asks for cannot do.
RUN node -e "const [a, b] = process.versions.node.split('.'); if (a < 22 || (a == 22 && b < 18)) process.exit(1)"
# The files belong to root, so the running server cannot change its own code.
USER node
EXPOSE 3000
# Without the notice about TypeScript, every line of the log is JSON.
CMD ["node", "--disable-warning=ExperimentalWarning", "server.ts"]
