FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
COPY build.mjs tsconfig.json ./
COPY src/ ./src/
COPY public/ ./public/
COPY server/ ./server/
RUN npm run build

# El servidor de QA y las dos interfaces compiladas, sin SQLite ni credenciales.
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /app/dist/Atempo.html ./dist/Atempo.html
COPY --from=build /app/dist/index.html /app/dist/pilot.js /app/dist/pilot.css /app/dist/mark.svg /app/dist/geist.woff2 ./dist/
COPY deploy/server.mjs deploy/guard.mjs deploy/mercadopago.mjs deploy/checkout.mjs ./deploy/
USER node
EXPOSE 8080
CMD ["node", "deploy/server.mjs"]
