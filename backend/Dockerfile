# Build-Kontext: ./backend (siehe .github/workflows/ci.yml)

FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /src/dist ./dist
# /version liest die Version aus der package.json; im Image steht dort die Version aus dem Git-Tag.
ARG APP_VERSION=0.0.0-local
RUN npm pkg set version="$APP_VERSION"
# Ein neues Volume übernimmt die Rechte dieses Verzeichnisses. Für alle beschreibbar, damit der Container
# auch unter einer anderen UID laufen kann (`user:` in der Compose-Datei).
RUN mkdir -m 1777 /data
ENV NODE_ENV=production DATA_DIR=/data PORT=8080
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
