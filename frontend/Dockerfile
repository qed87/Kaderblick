# Build-Kontext: ./frontend (siehe .github/workflows/ci.yml). Vom Backend werden nur Typen
# gebraucht; der Build entfernt sie, die Typprüfung läuft in der CI.

FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts ./
COPY public ./public
COPY src ./src
ARG APP_VERSION=0.0.0-local
RUN APP_VERSION="$APP_VERSION" npm run build

FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 8080
