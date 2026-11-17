FROM node:22-alpine AS build
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate
WORKDIR /workspace

COPY docs/design/tokens.json ./docs/design/tokens.json
COPY frontend/package.json frontend/pnpm-lock.yaml ./frontend/

WORKDIR /workspace/frontend
RUN pnpm install --frozen-lockfile

COPY frontend/ ./

ARG VITE_API_BASE_URL=""
ARG VITE_APP_ENV="production"
ARG VITE_GLITCHTIP_DSN=""
ARG VITE_UMAMI_SCRIPT_URL=""
ARG VITE_UMAMI_WEBSITE_ID=""

ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_APP_ENV=${VITE_APP_ENV}
ENV VITE_GLITCHTIP_DSN=${VITE_GLITCHTIP_DSN}
ENV VITE_UMAMI_SCRIPT_URL=${VITE_UMAMI_SCRIPT_URL}
ENV VITE_UMAMI_WEBSITE_ID=${VITE_UMAMI_WEBSITE_ID}

RUN pnpm run build && pnpm run check:bundle

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/frontend/dist /usr/share/nginx/html

EXPOSE 8080
